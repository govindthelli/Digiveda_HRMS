import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ALLOW_ANY_AUTHENTICATED_KEY } from '../decorators/allow-any-authenticated.decorator';
import { PermissionsGuard } from './permissions.guard';

describe('PermissionsGuard', () => {
  let reflector: Reflector;
  let guard: PermissionsGuard;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as Reflector;
    guard = new PermissionsGuard(reflector);
  });

  function createContext(user?: unknown) {
    const handler = function listEmployees() {
      return undefined;
    };
    return {
      getHandler: () => handler,
      getClass: () => class EmployeesController {},
      switchToHttp: () => ({
        getRequest: () => ({
          user,
          method: 'GET',
          route: { path: '' },
        }),
      }),
    } as any;
  }

  it('denies a route with no authorization disposition (fail-closed default-deny)', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation(() => undefined);
    await expect(guard.canActivate(createContext())).rejects.toThrow(
      new ForbiddenException('Route has no authorization policy (fail-closed)')
    );
  });

  it('allows an authentication-only route (@AllowAnyAuthenticated) that requires no explicit permissions', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === ALLOW_ANY_AUTHENTICATED_KEY ? true : undefined
    );
    await expect(guard.canActivate(createContext())).resolves.toBe(true);
  });

  it('throws access denied when user permissions are missing', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read'] : undefined
    );
    await expect(guard.canActivate(createContext(undefined))).rejects.toThrow(
      new ForbiddenException('Access denied')
    );
  });

  it('throws insufficient permissions when user does not have all required permissions', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read', 'employees.update'] : undefined
    );

    await expect(
      guard.canActivate(
        createContext({
          permissions: ['employees.read'],
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient permissions'));
  });

  it('emits an AUTHZ_DENIED security log on denial without breaking the deny decision', async () => {
    const warnSpy = jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => undefined);
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read', 'employees.update'] : undefined
    );

    await expect(
      guard.canActivate(
        createContext({
          id: 'user-1',
          permissions: ['employees.read'],
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient permissions'));

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'AUTHZ_DENIED',
        guard: 'PermissionsGuard',
        reason: 'INSUFFICIENT_PERMISSIONS',
        actorId: 'user-1',
      })
    );
  });

  it('never throws from the authorization-denied logging path', async () => {
    jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => {
      throw new Error('logger boom');
    });
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read'] : undefined
    );

    await expect(guard.canActivate(createContext(undefined))).rejects.toThrow(
      new ForbiddenException('Access denied')
    );
  });

  it('allows request when user has all required permissions after normalizing separators', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read', 'employees:update'] : undefined
    );

    await expect(
      guard.canActivate(
        createContext({
          permissions: ['employees:read', 'employees.update', 'employees.delete'],
        })
      )
    ).resolves.toBe(true);
  });

  it('infers read permission for GET routes protected only by roles', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) => {
      if (key === PERMISSIONS_KEY) {
        return undefined;
      }
      if (key === ROLES_KEY) {
        return ['ADMIN'];
      }
      return undefined;
    });

    await expect(
      guard.canActivate(
        createContext({
          permissions: ['employees:read'],
        })
      )
    ).resolves.toBe(true);
  });

  it('accepts a permission held only by a role inherited via the company role hierarchy', async () => {
    // RolesGuard already clears the role gate through this hierarchy; without the same
    // expansion here the two gates disagree and the route is unreachable for ADMIN.
    const prisma = {
      company: {
        findUnique: jest.fn().mockResolvedValue({
          settings: {
            module25: { systemAdministration: { roleHierarchy: { ADMIN: ['HR_ADMIN'] } } },
          },
        }),
      },
      rolePermission: {
        findMany: jest.fn().mockResolvedValue([{ permission: { code: 'employees:update' } }]),
      },
      runAsSystem: jest.fn(<T>(cb: () => Promise<T> | T) => Promise.resolve(cb())),
    } as any;
    guard = new PermissionsGuard(reflector, undefined, prisma);

    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read', 'employees.update'] : undefined
    );

    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'ADMIN' },
          companyId: 'company-1',
          permissions: ['employees:read'],
        })
      )
    ).resolves.toBe(true);
    expect(prisma.rolePermission.findMany).toHaveBeenCalled();
  });

  it('does not let ADMIN skip a missing permission', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['iam.role.assign'] : undefined
    );
    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'ADMIN' },
          isSuperAdmin: false,
          permissions: [],
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient permissions'));
  });

  it('accepts a canonical permission when the user holds the legacy alias', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['performance.review.assign'] : undefined
    );
    await expect(
      guard.canActivate(
        createContext({
          permissions: ['performance-reviews:update'],
        })
      )
    ).resolves.toBe(true);
  });

  it('lets platform isSuperAdmin skip permission checks', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['iam.role.assign'] : undefined
    );
    await expect(
      guard.canActivate(createContext({ isSuperAdmin: true, permissions: [] }))
    ).resolves.toBe(true);
  });

  it('still denies when the company declares no role hierarchy to expand', async () => {
    const prisma = {
      company: { findUnique: jest.fn().mockResolvedValue({ settings: {} }) },
      rolePermission: { findMany: jest.fn() },
      runAsSystem: jest.fn(<T>(cb: () => Promise<T> | T) => Promise.resolve(cb())),
    } as any;
    guard = new PermissionsGuard(reflector, undefined, prisma);

    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read', 'employees.update'] : undefined
    );

    await expect(
      guard.canActivate(
        createContext({
          role: { code: 'ADMIN' },
          companyId: 'company-1',
          permissions: ['employees:read'],
        })
      )
    ).rejects.toThrow(new ForbiddenException('Insufficient permissions'));
    expect(prisma.rolePermission.findMany).not.toHaveBeenCalled();
  });

  it('redacts a feed token in the denial log and keeps another path', async () => {
    const audit = { create: jest.fn() };
    guard = new PermissionsGuard(reflector, audit as any);
    const warnSpy = jest.spyOn((guard as any).logger, 'warn').mockImplementation(() => undefined);
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) =>
      key === PERMISSIONS_KEY ? ['employees.read'] : undefined
    );
    const feed = '/api/v1/job-portals/linkedin/feed/abcDEF1234567890xyz.xml';
    const contextFor = (originalUrl: string) => ({
      getHandler: () => function listEmployees() { return undefined; },
      getClass: () => class EmployeesController {},
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-1', permissions: [] },
          method: 'GET',
          route: { path: '' },
          originalUrl,
        }),
      }),
    }) as any;

    await expect(guard.canActivate(contextFor(feed))).rejects.toThrow(ForbiddenException);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('abcDEF1234567890xyz');
    expect(JSON.stringify(warnSpy.mock.calls)).toContain('/job-portals/linkedin/feed/[redacted]');
    expect(JSON.stringify(audit.create.mock.calls)).not.toContain('abcDEF1234567890xyz');

    warnSpy.mockClear();
    audit.create.mockClear();
    await expect(guard.canActivate(contextFor('/api/v1/employees/123'))).rejects.toThrow(ForbiddenException);
    expect(JSON.stringify(warnSpy.mock.calls)).toContain('/api/v1/employees/123');
    expect(audit.create.mock.calls[0][0].requestPath).toBe('/api/v1/employees/123');
    warnSpy.mockRestore();
  });
});
