import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { EXACT_ROLES_KEY } from '../decorators/exact-roles.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

describe('RolesGuard', () => {
  let reflector: Reflector;
  let guard: RolesGuard;
  let prisma: { company: { findUnique: jest.Mock } };

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as Reflector;
    prisma = {
      company: {
        findUnique: jest.fn(),
      },
    };
    guard = new RolesGuard(reflector, prisma as any);
  });

  // Key-aware reflector mock: required roles for ROLES_KEY, and @Public flag for
  // IS_PUBLIC_KEY. The guard now reads both, so the mock must distinguish them.
  function reflect(roles: string[] | undefined, isPublic = false) {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) => {
      if (key === IS_PUBLIC_KEY) return isPublic;
      if (key === ROLES_KEY) return roles;
      return undefined;
    });
  }

  function createContext(user?: unknown) {
    return {
      getHandler: () => 'handler',
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    } as any;
  }

  it('allows request when no roles are required', async () => {
    reflect(undefined);
    await expect(guard.canActivate(createContext())).resolves.toBe(true);
  });

  it('allows a @Public route even when a class-level role is present (no user)', async () => {
    // Regression: @Public handlers on a @Roles-decorated controller must not inherit
    // those roles (JwtAuthGuard skips auth, so there is no req.user). Previously this
    // 403'd public career-portal routes / provider webhooks with "Access denied".
    reflect(['ADMIN'], true);
    await expect(guard.canActivate(createContext(undefined))).resolves.toBe(true);
  });

  it('throws access denied when user role is missing', async () => {
    reflect(['ADMIN']);
    await expect(guard.canActivate(createContext(undefined))).rejects.toThrow(
      new ForbiddenException('Access denied')
    );
  });

  it('throws insufficient role permissions when no required role matches', async () => {
    reflect(['ADMIN']);
    prisma.company.findUnique.mockResolvedValue(null);
    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'EMPLOYEE', name: 'Employee' },
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient role permissions'));
  });

  it('emits an AUTHZ_DENIED security log on denial without breaking the deny decision', async () => {
    const warnSpy = jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => undefined);
    reflect(['ADMIN']);
    prisma.company.findUnique.mockResolvedValue(null);

    await expect(
      guard.canActivate(
        createContext({
          id: 'user-1',
          role: { code: 'EMPLOYEE', name: 'Employee' },
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient role permissions'));

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'AUTHZ_DENIED',
        guard: 'RolesGuard',
        reason: 'INSUFFICIENT_ROLE',
        actorId: 'user-1',
      })
    );
  });

  it('never throws from the authorization-denied logging path', async () => {
    jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => {
      throw new Error('logger boom');
    });
    reflect(['ADMIN']);

    await expect(guard.canActivate(createContext(undefined))).rejects.toThrow(
      new ForbiddenException('Access denied')
    );
  });

  it('allows request when role matches by code', async () => {
    reflect(['ADMIN']);
    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'ADMIN', name: 'Administrator' },
        })
      )
    ).resolves.toBe(true);
  });

  it('allows request when a system role visible code changed but effectiveCode matches', async () => {
    reflect(['HR_ADMIN']);
    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'PEOPLE_ADMIN', effectiveCode: 'HR_ADMIN', name: 'People Admin' },
        })
      )
    ).resolves.toBe(true);
  });

  it('allows request when role matches by name', async () => {
    reflect(['Administrator']);
    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'ADMIN', name: 'Administrator' },
        })
      )
    ).resolves.toBe(true);
  });

  it('skips hierarchy when @ExactRoles is set on the handler', async () => {
    const exactReflector = {
      getAllAndOverride: jest.fn((key: string, _targets: unknown[]) => {
        if (key === IS_PUBLIC_KEY) return false;
        if (key === ROLES_KEY) return ['HR_MANAGER'];
        if (key === EXACT_ROLES_KEY) return true;
        return undefined;
      }),
    };
    const exactGuard = new RolesGuard(exactReflector as any, prisma as any);
    prisma.company.findUnique.mockResolvedValue({
      settings: {
        module25: {
          systemAdministration: {
            roleHierarchy: { HR_ADMIN: ['HR_MANAGER'] },
          },
        },
      },
    });

    await expect(
      exactGuard.canActivate(
        createContext({
          role: { code: 'HR_ADMIN', name: 'HR Admin' },
          employee: { companyId: 'company-1' },
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient role permissions'));
  });

  it('allows request via role hierarchy inheritance', async () => {
    reflect(['HR_ADMIN']);
    prisma.company.findUnique.mockResolvedValue({
      settings: {
        module25: {
          systemAdministration: {
            roleHierarchy: {
              HR_EXECUTIVE: ['HR_MANAGER'],
              HR_MANAGER: ['HR_ADMIN'],
            },
          },
        },
      },
    });

    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'HR_EXECUTIVE', name: 'HR Executive' },
          employee: { companyId: 'company-1' },
        })
      )
    ).resolves.toBe(true);
  });

  it('redacts a feed token in the denial log and keeps another path', async () => {
    const audit = { create: jest.fn() };
    guard = new RolesGuard(reflector, prisma as any, audit as any);
    const warnSpy = jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => undefined);
    reflect(['ADMIN']);
    const feed = '/api/v1/job-portals/linkedin/feed/abcDEF1234567890xyz.xml';
    const contextFor = (originalUrl: string) => ({
      getHandler: () => 'handler',
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-1', role: { code: 'EMPLOYEE' } },
          method: 'GET',
          originalUrl,
        }),
      }),
    }) as any;

    await expect(guard.canActivate(contextFor(feed))).rejects.toThrow(ForbiddenException);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('abcDEF1234567890xyz');
    expect(JSON.stringify(audit.create.mock.calls[0][0].requestPath)).toBe('"/api/v1/job-portals/linkedin/feed/[redacted]"');

    warnSpy.mockClear();
    audit.create.mockClear();
    await expect(guard.canActivate(contextFor('/api/v1/employees/123'))).rejects.toThrow(ForbiddenException);
    expect(audit.create.mock.calls[0][0].requestPath).toBe('/api/v1/employees/123');
    warnSpy.mockRestore();
  });
});
