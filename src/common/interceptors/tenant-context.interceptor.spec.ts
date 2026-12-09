import { CallHandler, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { TenantContextInterceptor } from './tenant-context.interceptor';
import { observabilityMetrics } from '../observability/metrics.registry';

describe('TenantContextInterceptor', () => {
  let interceptor: TenantContextInterceptor;
  let tenantMiddleware: any;
  let reflector: Reflector;
  let prisma: any;
  let companyHierarchyCache: any;

  beforeEach(() => {
    observabilityMetrics.resetForTests();
    tenantMiddleware = {
      runWithContext: jest.fn((_ctx: any, callback: () => unknown) => callback()),
    };

    reflector = {
      getAllAndOverride: jest.fn(),
    } as any;

    prisma = {
      runInDatabaseRlsScope: jest.fn((_ctx: any, callback: () => unknown) => callback()),
      entityTransfer: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    companyHierarchyCache = {
      getRootCompanyId: jest.fn().mockResolvedValue('company-1'),
      getHierarchyIds: jest.fn().mockResolvedValue(['company-1']),
    };

    interceptor = new TenantContextInterceptor(
      tenantMiddleware,
      reflector,
      prisma,
      companyHierarchyCache
    );
  });

  function createContext(request: any) {
    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => 'handler',
      getClass: () => 'controller',
    } as unknown as ExecutionContext;
  }

  it('runs the request pipeline inside resolved tenant context', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);

    const request = {
      user: {
        id: 'user-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
        isSuperAdmin: false,
        isApiClient: true,
      },
      headers: { 'user-agent': 'jest-agent', 'x-session-id': 'session-1' },
      ip: '127.0.0.1',
      originalUrl: '/api/test',
      method: 'GET',
    };

    const next: CallHandler = {
      handle: () => of({ ok: true }),
    };

    await expect(
      lastValueFrom(interceptor.intercept(createContext(request), next))
    ).resolves.toEqual({ ok: true });

    expect(request.tenantContext).toEqual(
      expect.objectContaining({
        companyId: 'company-1',
        activeCompanyId: 'company-1',
        homeCompanyId: 'company-1',
      })
    );
    expect(request.user.employee).toEqual(
      expect.objectContaining({
        id: 'emp-1',
        companyId: 'company-1',
      })
    );
    expect(prisma.runInDatabaseRlsScope).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        homeCompanyId: 'company-1',
        activeCompanyId: 'company-1',
        accessibleCompanyIds: ['company-1'],
        isSuperAdmin: false,
        bypassTenantIsolation: true,
        ipAddress: '127.0.0.1',
        sessionId: 'session-1',
        requestPath: '/api/test',
        requestMethod: 'GET',
      }),
      expect.any(Function)
    );

    const metrics = await observabilityMetrics.renderMetrics();
    expect(metrics).toContain(
      'hrms_tenant_context_requests_total{principal_type="api_client",scope="home",bypass="true",service="hrms-api"} 1'
    );
  });

  it('accepts an allowed active company header and updates the active context', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    companyHierarchyCache.getHierarchyIds.mockResolvedValue(['company-1', 'company-2']);

    const request = {
      user: {
        id: 'user-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
        isSuperAdmin: false,
        isApiClient: true,
      },
      headers: {
        'user-agent': 'jest-agent',
        'x-active-company-id': 'company-2',
      },
      ip: '203.0.113.20',
      originalUrl: '/api/test',
      method: 'POST',
    };

    const next: CallHandler = {
      handle: () => of({ ok: true }),
    };

    await expect(
      lastValueFrom(interceptor.intercept(createContext(request), next))
    ).resolves.toEqual({ ok: true });

    expect(request.tenantContext).toEqual(
      expect.objectContaining({
        companyId: 'company-2',
        activeCompanyId: 'company-2',
        homeCompanyId: 'company-1',
      })
    );
    expect(request.user.employee).toEqual(
      expect.objectContaining({
        id: 'emp-1',
        companyId: 'company-1',
      })
    );
    expect(prisma.runInDatabaseRlsScope).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-2',
        activeCompanyId: 'company-2',
        accessibleCompanyIds: ['company-1', 'company-2'],
        ipAddress: '203.0.113.20',
      }),
      expect.any(Function)
    );
  });

  it('re-scopes a non-super-admin employee to a transfer-linked entity they switched to', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    companyHierarchyCache.getRootCompanyId.mockResolvedValue('company-1');
    companyHierarchyCache.getHierarchyIds.mockResolvedValue(['company-1']);
    // The employee has an approved inter-company transfer linking company-2.
    prisma.entityTransfer.findMany.mockResolvedValue([
      { fromCompanyId: 'company-1', toCompanyId: 'company-2' },
    ]);

    const request = {
      user: {
        id: 'user-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
        isSuperAdmin: false,
        isApiClient: false,
        role: { code: 'EMPLOYEE' },
      },
      headers: {
        'x-active-company-id': 'company-2',
      },
      ip: '203.0.113.21',
      originalUrl: '/api/test',
      method: 'GET',
    };

    const next: CallHandler = {
      handle: () => of({ ok: true }),
    };

    await expect(
      lastValueFrom(interceptor.intercept(createContext(request), next))
    ).resolves.toEqual({ ok: true });

    expect(request.tenantContext).toEqual(
      expect.objectContaining({
        companyId: 'company-2',
        activeCompanyId: 'company-2',
        homeCompanyId: 'company-1',
      })
    );
    expect(prisma.runInDatabaseRlsScope).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-2', activeCompanyId: 'company-2' }),
      expect.any(Function)
    );
  });

  it('keeps a non-super-admin employee on their home company when no switch header is sent', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    companyHierarchyCache.getHierarchyIds.mockResolvedValue(['company-1']);

    const request = {
      user: {
        id: 'user-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
        isSuperAdmin: false,
        isApiClient: false,
        role: { code: 'EMPLOYEE' },
      },
      headers: {},
      ip: '203.0.113.22',
      originalUrl: '/api/test',
      method: 'GET',
    };

    const next: CallHandler = { handle: () => of({ ok: true }) };

    await lastValueFrom(interceptor.intercept(createContext(request), next));

    expect(request.tenantContext).toEqual(
      expect.objectContaining({ companyId: 'company-1', activeCompanyId: 'company-1' })
    );
  });

  it('rejects an inaccessible active company header for non-superadmins', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);

    const request = {
      user: {
        id: 'user-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
        isSuperAdmin: false,
        isApiClient: true,
      },
      headers: {
        'x-active-company-id': 'company-9',
      },
      ip: '203.0.113.20',
      originalUrl: '/api/test',
      method: 'GET',
    };

    const next: CallHandler = {
      handle: () => of({ ok: true }),
    };

    await expect(
      lastValueFrom(interceptor.intercept(createContext(request), next))
    ).rejects.toBeInstanceOf(ForbiddenException);

    const metrics = await observabilityMetrics.renderMetrics();
    expect(metrics).toContain(
      'hrms_tenant_context_failures_total{reason="forbidden",service="hrms-api"} 1'
    );
  });

  it('does not open an RLS transaction for GET /auth/csrf-token', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);

    const next: CallHandler = {
      handle: () => of({ csrfToken: 'token' }),
    };

    await expect(
      lastValueFrom(
        interceptor.intercept(
          createContext({
            user: undefined,
            headers: {},
            ip: '10.0.0.1',
            originalUrl: '/api/v1/auth/csrf-token',
            url: '/api/v1/auth/csrf-token',
            method: 'GET',
          }),
          next
        )
      )
    ).resolves.toEqual({ csrfToken: 'token' });

    expect(prisma.runInDatabaseRlsScope).not.toHaveBeenCalled();
  });

  it('handles requests without an authenticated user', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);

    const next: CallHandler = {
      handle: () => of('done'),
    };

    await expect(
      lastValueFrom(
        interceptor.intercept(
          createContext({
            user: undefined,
            headers: {},
            ip: '10.0.0.1',
            originalUrl: '/api/public',
            method: 'GET',
          }),
          next
        )
      )
    ).resolves.toBe('done');

    expect((prisma.runInDatabaseRlsScope as jest.Mock).mock.calls[0][0]).toEqual(
      expect.objectContaining({
        companyId: undefined,
      })
    );
    expect(prisma.runInDatabaseRlsScope).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: undefined,
        isSuperAdmin: false,
        bypassTenantIsolation: false,
        ipAddress: '10.0.0.1',
        requestPath: '/api/public',
        requestMethod: 'GET',
      }),
      expect.any(Function)
    );
  });
});
