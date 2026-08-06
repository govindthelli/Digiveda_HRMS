import { CallHandler, ExecutionContext } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { ApiPlatformUsageInterceptor } from './api-platform-usage.interceptor';

describe('ApiPlatformUsageInterceptor', () => {
  const apiPlatformService = {
    logUsage: jest.fn(),
  };

  const interceptor = new ApiPlatformUsageInterceptor(apiPlatformService as any);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function buildContext(request: Record<string, unknown>, statusCode = 200): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ statusCode }),
      }),
    } as unknown as ExecutionContext;
  }

  it('passes through when request is not API-authenticated', done => {
    const context = buildContext({
      method: 'GET',
      originalUrl: '/api/employees',
      headers: {},
    });

    interceptor
      .intercept(context, {
        handle: () => of({ ok: true }),
      } as CallHandler)
      .subscribe({
        next: () => {
          expect(apiPlatformService.logUsage).not.toHaveBeenCalled();
          done();
        },
      });
  });

  it('logs usage on successful response', done => {
    const context = buildContext({
      method: 'GET',
      originalUrl: '/api/integrations/providers',
      ip: '127.0.0.1',
      headers: { 'user-agent': 'jest' },
      apiAuth: { apiKeyId: 'key-1' },
    });

    interceptor
      .intercept(context, {
        handle: () => of({ ok: true }),
      } as CallHandler)
      .subscribe({
        next: () => {
          expect(apiPlatformService.logUsage).toHaveBeenCalledWith(
            expect.objectContaining({
              apiKeyId: 'key-1',
              method: 'GET',
              path: '/api/integrations/providers',
              statusCode: 200,
            })
          );
          done();
        },
      });
  });

  it('logs usage when handler errors', done => {
    const context = buildContext({
      method: 'POST',
      originalUrl: '/api/webhooks/events/trigger',
      apiAuth: { apiKeyId: 'key-2' },
      headers: {},
    });

    interceptor
      .intercept(context, {
        handle: () => throwError(() => ({ statusCode: 429 })),
      } as CallHandler)
      .subscribe({
        error: () => {
          expect(apiPlatformService.logUsage).toHaveBeenCalledWith(
            expect.objectContaining({
              apiKeyId: 'key-2',
              method: 'POST',
              path: '/api/webhooks/events/trigger',
              statusCode: 429,
            })
          );
          done();
        },
      });
  });
});
