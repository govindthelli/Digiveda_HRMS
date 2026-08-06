import { CallHandler, ExecutionContext } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { lastValueFrom } from 'rxjs';
import { AuditTrailInterceptor } from './audit-trail.interceptor';

describe('AuditTrailInterceptor', () => {
  let interceptor: AuditTrailInterceptor;
  const auditLogsService = {
    create: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    interceptor = new AuditTrailInterceptor(auditLogsService as any);
  });

  it('logs successful request', async () => {
    const request = {
      method: 'GET',
      originalUrl: '/api/v1/employees',
      headers: { 'user-agent': 'jest' },
      query: { page: '1' },
      params: {},
      body: {},
      ip: '198.51.100.11',
      tenantContext: { activeCompanyId: 'company-2' },
      user: { id: 'user-1', employee: { companyId: 'company-1' } },
    };
    const response = { statusCode: 200 };

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of({ ok: true }) };

    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toEqual({
      ok: true,
    });
    expect(auditLogsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-2',
        action: 'GET_SUCCESS',
        module: 'employees',
        requestMethod: 'GET',
        ipAddress: '198.51.100.11',
      })
    );
    expect(auditLogsService.create.mock.calls[0][0].newValue).toEqual(
      expect.objectContaining({
        requestBodyCaptured: false,
        requestContextCaptured: false,
      })
    );
    expect(auditLogsService.create.mock.calls[0][0].newValue.query).toBeUndefined();
    expect(auditLogsService.create.mock.calls[0][0].newValue.params).toBeUndefined();
  });

  it('logs failed request', async () => {
    const request = {
      method: 'POST',
      originalUrl: '/api/v1/compliance/data-requests',
      headers: { 'user-agent': 'jest' },
      query: { token: 'sensitive-token' },
      params: {},
      body: { employeeId: 'e1', password: 'Secret123!' },
      ip: '203.0.113.45',
      tenantContext: { activeCompanyId: 'company-3' },
      user: { id: 'user-1', employee: { companyId: 'company-1' } },
    };
    const response = { statusCode: 500 };

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => throwError(() => ({ status: 400, message: 'bad' })) };

    await expect(lastValueFrom(interceptor.intercept(context, next))).rejects.toEqual(
      expect.objectContaining({ status: 400 })
    );
    expect(auditLogsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-3',
        action: 'POST_FAILED',
        module: 'compliance',
        requestMethod: 'POST',
        ipAddress: '203.0.113.45',
      })
    );
    expect(auditLogsService.create.mock.calls[0][0].newValue).toEqual(
      expect.objectContaining({
        requestBodyCaptured: false,
        requestContextCaptured: true,
        query: { token: '[REDACTED]' },
      })
    );
    expect(auditLogsService.create.mock.calls[0][0].newValue.body).toBeUndefined();
  });
});
