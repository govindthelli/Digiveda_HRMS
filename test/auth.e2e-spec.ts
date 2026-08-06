import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { createHash } from 'crypto';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { AdminConfigService } from '../src/modules/admin-config/admin-config.service';
import { EncryptionService } from '../src/common/utils/encryption.util';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { UsersService } from '../src/modules/users/users.service';
import { LocalStrategy } from '../src/modules/auth/strategies/local.strategy';
import {
  parseAuthUserResponse,
  parseLoginResponse,
} from '../../frontend/web/src/lib/auth-response';

import request from 'supertest';

describe('Authentication Flow (e2e)', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const mockUser = {
    id: '8d0f98a5-9b7f-4d5d-a28f-73926f8bb6f0',
    email: 'test@example.com',
    password: 'hashed-password',
    isActive: true,
    isVerified: true,
    roleId: 'b9f9a42b-df41-4338-b986-1f3f257a2815',
    lastLoginAt: null,
    createdAt: new Date(),
    role: {
      id: 'b9f9a42b-df41-4338-b986-1f3f257a2815',
      name: 'Employee',
      code: 'EMPLOYEE',
      permissions: [],
    },
    employee: {
      id: 'dd8dd2f8-5847-4f11-bd7c-2fe8dc6a8152',
      employeeCode: 'EMP001',
      firstName: 'Test',
      lastName: 'User',
      companyId: '1976451d-e410-4958-acd9-c712be0f7a7f',
      profilePhoto: null,
      designation: {
        id: '6c4a2529-160f-4c4d-bb8f-4a2d6de8f15c',
        name: 'Software Engineer',
      },
      department: {
        id: '86244f08-8cc0-4165-bd2d-9d8eb00a8a5f',
        name: 'Engineering',
      },
    },
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    company: {
      findFirst: jest.fn(),
    },
    employee: {
      findUnique: jest.fn().mockResolvedValue({
        companyId: mockUser.employee.companyId,
      }),
    },
    refreshToken: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const configServiceMock = {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        'jwt.expiresIn': '15m',
        'jwt.refreshExpiresIn': '7d',
        'jwt.resetExpiresIn': '1h',
        'jwt.secret': 'test-secret',
        'jwt.resetSecret': 'test-reset-secret',
        'app.nodeEnv': 'test',
        'app.baseUrl': 'https://api.example.test',
        WEB_URL: 'https://app.example.test',
        APP_BASE_URL: 'https://app.example.test',
      };
      return config[key];
    }),
    getOrThrow: jest.fn((key: string) => {
      const value = configServiceMock.get(key);
      if (value === undefined) {
        throw new Error(`Missing config key: ${key}`);
      }
      return value;
    }),
  };

  const notificationsServiceMock = {
    sendSystemNotification: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret: 'test-secret',
          signOptions: { expiresIn: '15m' },
        }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        LocalStrategy,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: UsersService,
          useValue: {
            findByEmail: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: configServiceMock,
        },
        {
          provide: NotificationsService,
          useValue: notificationsServiceMock,
        },
        {
          provide: AdminConfigService,
          useValue: {
            getSecurityPolicy: jest.fn().mockResolvedValue({
              allowLogin: true,
              minPasswordLength: 8,
              requireUppercase: true,
              requireLowercase: true,
              requireNumber: true,
              requireSpecial: true,
              passwordExpiryDays: 90,
              passwordHistoryCount: 5,
              mfaEnforced: false,
              ipWhitelistingEnabled: false,
              ipWhitelist: [],
              sessionTimeoutMinutes: 30,
              concurrentSessionLimit: 5,
              loginWindowEnabled: false,
              loginWindowStart: '00:00',
              loginWindowEnd: '23:59',
              loginTimezone: 'UTC',
            }),
            getDefaultSecurityPolicy: jest.fn().mockReturnValue({
              allowLogin: true,
              minPasswordLength: 8,
              requireUppercase: true,
              requireLowercase: true,
              requireNumber: true,
              requireSpecial: true,
              passwordExpiryDays: 90,
              passwordHistoryCount: 5,
              mfaEnforced: false,
              ipWhitelistingEnabled: false,
              ipWhitelist: [],
              sessionTimeoutMinutes: 30,
              concurrentSessionLimit: 5,
              loginWindowEnabled: false,
              loginWindowStart: '00:00',
              loginWindowEnd: '23:59',
              loginTimezone: 'UTC',
            }),
          },
        },
        {
          provide: EncryptionService,
          useValue: {
            encrypt: jest.fn(async (value: string) => `enc:${value}`),
            decrypt: jest.fn(async (value: string) => String(value).replace(/^enc:/, '')),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.use(cookieParser('test-cookie-secret-key-1234567890'));

    // e2e helper: emulate authenticated user for routes using @CurrentUser
    app.use((req: any, _res: any, next: () => void) => {
      if (req.headers.authorization === 'Bearer valid-access-token') {
        req.user = { id: mockUser.id };
      }
      next();
    });

    await app.init();
    jwtService = moduleRef.get<JwtService>(JwtService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.company.findFirst.mockResolvedValue({ id: mockUser.employee.companyId });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /auth/login', () => {
    it('logs in with valid credentials and sets cookies', async () => {
      const hashedPassword = await bcrypt.hash('ValidPassword123!', 12);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };

      prismaMock.user.findMany.mockResolvedValue([userWithHashedPassword]);
      prismaMock.user.update.mockResolvedValue(userWithHashedPassword);
      prismaMock.refreshToken.create.mockResolvedValue({
        id: 'e8d8b9fb-a6ef-4d80-a37c-ffb5b2394408',
        token: 'refresh-token-1',
        userId: mockUser.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        isRevoked: false,
        createdAt: new Date(),
      });
      prismaMock.auditLog.create.mockResolvedValue({});

      const response = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: mockUser.email,
          password: 'ValidPassword123!',
        })
        .expect(200);

      expect(response.body).toHaveProperty('user');
      expect(response.body.user.email).toBe(mockUser.email);
      expect(parseLoginResponse(response.body)).toEqual(
        expect.objectContaining({
          user: expect.objectContaining({
            email: mockUser.email,
          }),
        })
      );
      expect(response.headers['set-cookie']).toEqual(
        expect.arrayContaining([
          expect.stringContaining('accessToken='),
          expect.stringContaining('refreshToken='),
        ])
      );
    });

    it('rejects invalid credentials', async () => {
      prismaMock.user.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: 'missing@example.com',
          password: 'ValidPassword123!',
        })
        .expect(401);
    });
  });

  describe('POST /auth/refresh', () => {
    it('refreshes tokens using refreshToken cookie', async () => {
      prismaMock.refreshToken.findFirst.mockResolvedValue({
        id: 'old-token-id',
        token: 'refresh-token-1',
        userId: mockUser.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        isRevoked: false,
        createdAt: new Date(),
        user: {
          ...mockUser,
          role: mockUser.role,
        },
      });
      prismaMock.refreshToken.update.mockResolvedValue({});
      prismaMock.refreshToken.create.mockResolvedValue({
        id: 'new-token-id',
        token: 'refresh-token-2',
        userId: mockUser.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        isRevoked: false,
        createdAt: new Date(),
      });

      const response = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', ['refreshToken=refresh-token-1'])
        .expect(200);

      expect(response.body).toEqual({ success: true });
      expect(response.headers['set-cookie']).toEqual(
        expect.arrayContaining([
          expect.stringContaining('accessToken='),
          expect.stringContaining('refreshToken='),
        ])
      );
    });

    it('rejects refresh when cookie token is missing', async () => {
      await request(app.getHttpServer()).post('/auth/refresh').expect(401);
    });
  });

  describe('POST /auth/forgot-password and /auth/reset-password', () => {
    it('issues reset token and resets password', async () => {
      prismaMock.user.findMany.mockResolvedValue([
        {
          id: mockUser.id,
          email: mockUser.email,
          companyId: mockUser.employee.companyId,
        },
      ]);
      prismaMock.auditLog.create.mockResolvedValue({});

      const forgot = await request(app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email: mockUser.email })
        .expect(200);

      expect(forgot.body).toEqual({
        message: 'If the email exists, a password reset link has been sent',
      });
      expect(notificationsServiceMock.sendSystemNotification).toHaveBeenCalledTimes(1);

      const notificationPayload = notificationsServiceMock.sendSystemNotification.mock.calls[0][0];
      const resetToken = notificationPayload.templateVariables?.resetToken as string | undefined;
      expect(typeof resetToken).toBe('string');
      const resetPayload = jwtService.verify<{
        sub: string;
        type: 'password-reset';
        tokenId: string;
      }>(resetToken as string, {
        secret: 'test-reset-secret',
      });
      const existingHashedPassword = await bcrypt.hash('ValidPassword123!', 12);
      const passwordResetTokenHash = createHash('sha256')
        .update(resetPayload.tokenId)
        .digest('hex');

      prismaMock.user.update.mockResolvedValue({
        ...mockUser,
        password: 'new-hash',
      });
      prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.$transaction.mockImplementation(async (ops: any[]) => Promise.all(ops));
      prismaMock.user.findUnique.mockImplementation(({ where, select }: any) => {
        if (where?.id !== mockUser.id) {
          return Promise.resolve(null);
        }

        if (select?.password !== undefined || select?.passwordHistory !== undefined) {
          return Promise.resolve({
            password: existingHashedPassword,
            passwordHistory: [],
          });
        }

        if (select?.companyId || select?.employee) {
          return Promise.resolve({
            companyId: null,
            employee: {
              companyId: mockUser.employee.companyId,
            },
          });
        }

        return Promise.resolve({
          ...mockUser,
          companyId: null,
          password: existingHashedPassword,
          passwordHistory: [],
          passwordChangedAt: null,
          passwordResetTokenHash,
        });
      });

      const reset = await request(app.getHttpServer())
        .post('/auth/reset-password')
        .send({
          token: resetToken,
          password: 'NewValidPassword123!',
        })
        .expect(200);

      expect(reset.body.message).toBe('Password reset successful');
    });

    it('rejects invalid reset token', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/reset-password')
        .send({
          token: 'invalid-token',
          password: 'NewValidPassword123!',
        })
        .expect(400);

      expect(response.body.message).toContain('Invalid or expired password reset token');
    });
  });

  describe('GET /auth/me and POST /auth/logout', () => {
    it('returns profile for authenticated request context', async () => {
      prismaMock.user.findUnique.mockImplementation(({ where }: any) => {
        if (where?.id === mockUser.id) {
          return Promise.resolve(mockUser);
        }
        return Promise.resolve(null);
      });

      const response = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', 'Bearer valid-access-token')
        .expect(200);

      expect(response.body.email).toBe(mockUser.email);
      expect(parseAuthUserResponse(response.body)).toEqual(
        expect.objectContaining({
          email: mockUser.email,
        })
      );
    });

    it('rejects profile request without auth context', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      await request(app.getHttpServer()).get('/auth/me').expect(401);
    });

    it('logs out and clears cookies', async () => {
      prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.auditLog.create.mockResolvedValue({});

      const response = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', 'Bearer valid-access-token')
        .set('Cookie', ['refreshToken=refresh-token-1'])
        .expect(200);

      expect(response.body.message).toBe('Logged out successfully');
      expect(response.headers['set-cookie']).toEqual(
        expect.arrayContaining([
          expect.stringContaining('accessToken=;'),
          expect.stringContaining('refreshToken=;'),
        ])
      );
    });
  });

  describe('sanity: password reset token is verifiable', () => {
    it('creates a valid signed token for reset flow', async () => {
      const token = jwtService.sign(
        { sub: mockUser.id, type: 'password-reset', tokenId: 'test-reset-token-id' },
        { secret: 'test-reset-secret', expiresIn: '1h' }
      );
      expect(token).toBeDefined();
    });
  });
});
