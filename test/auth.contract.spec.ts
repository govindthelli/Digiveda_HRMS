import path from 'node:path';
import { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Verifier } from '@pact-foundation/pact';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { createCsrfProtectionMiddleware } from '../src/common/security/csrf-protection';

const cookieSecret = 'contract-test-cookie-secret-0123456789';
const pactFilePath = path.resolve(__dirname, '../contracts/pacts/hrms-web-hrms-api.json');

const authenticatedProfile = {
  id: 'user-contract-1',
  email: 'contract.user@example.com',
  role: {
    id: 'role-contract-1',
    name: 'Employee',
    code: 'EMPLOYEE',
  },
  employee: {
    id: 'employee-contract-1',
    firstName: 'Contract',
    lastName: 'User',
    employeeCode: 'EMP-9001',
    companyId: 'company-contract-1',
    departmentId: null,
    locationId: null,
    department: null,
    location: null,
  },
};

describe('Auth provider Pact verification', () => {
  let app: INestApplication;
  let providerBaseUrl: string;
  let currentState = '';

  beforeAll(async () => {
    const authService = {
      getProfile: jest.fn().mockResolvedValue(authenticatedProfile),
      // AuthController calls this on the profile route; without it the mock threw
      // "resolveActiveCompanyId is not a function" and /auth/me answered 500, so the
      // pact verification failed on the mock rather than on the contract.
      resolveActiveCompanyId: jest
        .fn()
        .mockImplementation(async ({ homeCompanyId }: { homeCompanyId?: string | null }) =>
          homeCompanyId ?? authenticatedProfile.employee?.companyId ?? null
        ),
    } as Partial<AuthService>;

    const testingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: authService,
        },
      ],
    }).compile();

    app = testingModule.createNestApplication();
    app.use(cookieParser(cookieSecret));
    app.use(createCsrfProtectionMiddleware({ cookieSecret, isProduction: false }));
    app.use((request: any, _response: any, next: () => void) => {
      if (
        currentState === 'an authenticated user profile is available' &&
        request.path === '/auth/me'
      ) {
        request.user = { id: authenticatedProfile.id };
      }

      next();
    });

    await app.init();
    await app.listen(0);

    const address = app.getHttpServer().address() as AddressInfo;
    providerBaseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('verifies the hrms-web auth session pact against the API provider', async () => {
    expect(existsSync(pactFilePath)).toBe(true);

    const verificationResult = await new Verifier({
      provider: 'hrms-api',
      providerBaseUrl,
      pactUrls: [pactFilePath],
      logLevel: 'warn',
      beforeEach: async () => {
        currentState = '';
      },
      afterEach: async () => {
        currentState = '';
      },
      stateHandlers: {
        'a browser session can request a csrf token': async () => {
          currentState = 'a browser session can request a csrf token';
        },
        'an authenticated user profile is available': async () => {
          currentState = 'an authenticated user profile is available';
        },
      },
    }).verifyProvider();

    expect(verificationResult).toEqual(expect.any(String));
  });
});
