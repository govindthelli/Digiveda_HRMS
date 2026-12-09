import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  const prisma = {
    refreshToken: {
      findUnique: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    // validate() runs its pre-scope reads inside a system (bypass) scope; the mock
    // simply executes the callback.
    runAsSystem: jest.fn(<T>(cb: () => Promise<T> | T) => Promise.resolve(cb())),
  };

  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'jwt.secret') {
        return 'unit-test-secret';
      }
      return undefined;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'jwt.secret') {
        return 'unit-test-secret';
      }
      throw new Error(`Missing config: ${key}`);
    }),
  };

  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(configService as unknown as ConfigService, prisma as any);
  });

  it('extracts JWT from cookie before header', () => {
    const token = (strategy as any)._jwtFromRequest({
      cookies: { accessToken: 'cookie-token' },
      headers: { authorization: 'Bearer header-token' },
    });

    expect(token).toBe('cookie-token');
  });

  it('falls back to Bearer authorization header when cookie is missing', () => {
    const token = (strategy as any)._jwtFromRequest({
      cookies: {},
      headers: { authorization: 'Bearer header-token' },
    });

    expect(token).toBe('header-token');
  });

  it('returns null when no token exists in cookie or header', () => {
    const token = (strategy as any)._jwtFromRequest({
      cookies: {},
      headers: {},
    });

    expect(token).toBeNull();
  });

  it('throws UnauthorizedException when user is not found', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        roleId: 'role-1',
        sid: 'session-1',
      })
    ).rejects.toThrow(new UnauthorizedException('User not found'));
  });

  it('throws UnauthorizedException when user account is deactivated', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      isActive: false,
    });

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        roleId: 'role-1',
        sid: 'session-1',
      })
    ).rejects.toThrow(new UnauthorizedException('Account is deactivated'));
  });

  it('throws UnauthorizedException when the user role is inactive', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: true,
      role: {
        id: 'role-1',
        name: 'Employee',
        code: 'EMPLOYEE',
        systemKey: 'EMPLOYEE',
        isActive: false,
        permissions: [],
      },
      employee: null,
    });

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        roleId: 'role-1',
        sid: 'session-1',
      })
    ).rejects.toThrow(new UnauthorizedException('User role is deactivated'));
  });

  it('throws when the access token session is missing or revoked', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        roleId: 'role-1',
        sid: 'session-1',
      })
    ).rejects.toThrow(new UnauthorizedException('Session is no longer active'));
  });

  it('returns transformed user payload; a tenant-bound SUPER_ADMIN is NOT a platform super admin', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'admin@example.com',
      isActive: true,
      companyId: null,
      role: {
        id: 'role-1',
        name: 'Super Admin',
        code: 'VISIBLE_SUPER_ADMIN',
        systemKey: 'SUPER_ADMIN',
        isActive: true,
        permissions: [{ permission: { code: 'users.read' } }],
      },
      employee: {
        id: 'emp-1',
        employeeCode: 'EMP001',
        firstName: 'Super',
        lastName: 'Admin',
        companyId: 'company-1',
      },
    });

    const result = await strategy.validate({
      sub: 'user-1',
      email: 'admin@example.com',
      roleId: 'role-1',
      sid: 'session-1',
    });

    expect(result).toEqual({
      id: 'user-1',
      email: 'admin@example.com',
      role: {
        id: 'role-1',
        name: 'Super Admin',
        code: 'SUPER_ADMIN',
        displayCode: 'VISIBLE_SUPER_ADMIN',
        systemKey: 'SUPER_ADMIN',
        effectiveCode: 'SUPER_ADMIN',
      },
      permissions: ['users.read'],
      permissionGrants: [],
      companyId: 'company-1',
      sessionId: 'session-1',
      employee: {
        id: 'emp-1',
        employeeCode: 'EMP001',
        firstName: 'Super',
        lastName: 'Admin',
        companyId: 'company-1',
      },
      // Bound to company-1 (via employee) -> must NOT receive the platform isolation-bypass flag.
      isSuperAdmin: false,
    });
  });

  it('does NOT grant the platform super-admin flag to a tenant-bound super_admin permission', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-2',
      userId: 'user-2',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-2',
      email: 'ops@example.com',
      isActive: true,
      companyId: 'company-2',
      role: {
        id: 'role-2',
        name: 'Ops',
        code: 'ADMIN',
        systemKey: null,
        isActive: true,
        permissions: [{ permission: { code: 'super_admin' } }],
      },
      employee: null,
    });

    const result = await strategy.validate({
      sub: 'user-2',
      email: 'ops@example.com',
      roleId: 'role-2',
      sid: 'session-2',
    });

    // company-2 bound -> tenant-scoped, NOT a platform super admin (no isolation bypass).
    expect(result.isSuperAdmin).toBe(false);
    expect(result.permissions).toEqual(['super_admin']);
    expect(result.companyId).toBe('company-2');
  });

  it('grants the platform super-admin flag ONLY to a tenant-unbound SUPER_ADMIN (companyId null)', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'session-3',
      userId: 'user-3',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-3',
      email: 'platform@example.com',
      isActive: true,
      companyId: null,
      role: {
        id: 'role-3',
        name: 'Super Admin',
        code: 'SUPER_ADMIN',
        systemKey: 'SUPER_ADMIN',
        isActive: true,
        permissions: [{ permission: { code: 'users.read' } }],
      },
      employee: null,
    });

    const result = await strategy.validate({
      sub: 'user-3',
      email: 'platform@example.com',
      roleId: 'role-3',
      sid: 'session-3',
    });

    // No tenant binding at all -> the genuine platform super admin that may bypass isolation.
    expect(result.isSuperAdmin).toBe(true);
    expect(result.companyId).toBeNull();
  });
});
