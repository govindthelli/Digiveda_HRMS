import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { IdempotencyInterceptor } from './idempotency.interceptor';

describe('IdempotencyInterceptor', () => {
  const idempotencyService = {
    prepareRequest: jest.fn(),
    completeRequest: jest.fn(),
    abandonRequest: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function createContext() {
    const request = {
      method: 'POST',
      headers: {
        'x-idempotency-key': 'idem-123',
      },
    };
    const response = {
      statusCode: 201,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;

    return { context, request, response };
  }

  it('replays completed requests without executing the handler again', async () => {
    idempotencyService.prepareRequest.mockResolvedValue({
      kind: 'replay',
      statusCode: 200,
      responseBody: { ok: true, source: 'cache' },
    });
    const next: CallHandler = {
      handle: jest.fn(() => of({ ok: false })),
    };
    const interceptor = new IdempotencyInterceptor(idempotencyService as any);
    const { context, response } = createContext();

    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toEqual({
      ok: true,
      source: 'cache',
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.setHeader).toHaveBeenCalledWith('X-Idempotency-Status', 'replayed');
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('persists a completed response for a newly created idempotency record', async () => {
    idempotencyService.prepareRequest.mockResolvedValue({
      kind: 'write',
      actorKey: 'user:1',
      method: 'POST',
      routeKey: '/expenses',
      idempotencyKey: 'idem-123',
      requestHash: 'hash-123',
    });
    idempotencyService.completeRequest.mockResolvedValue(undefined);
    const next: CallHandler = {
      handle: () => of({ id: 'expense-1' }),
    };
    const interceptor = new IdempotencyInterceptor(idempotencyService as any);
    const { context, response } = createContext();

    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toEqual({
      id: 'expense-1',
    });
    expect(response.setHeader).toHaveBeenCalledWith('X-Idempotency-Status', 'created');
    expect(idempotencyService.completeRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'idem-123',
      }),
      201,
      { id: 'expense-1' }
    );
    expect(idempotencyService.abandonRequest).not.toHaveBeenCalled();
  });

  it('abandons in-progress records when the handler fails', async () => {
    const preparedWrite = {
      kind: 'write',
      actorKey: 'user:1',
      method: 'POST',
      routeKey: '/expenses',
      idempotencyKey: 'idem-123',
      requestHash: 'hash-123',
    };
    idempotencyService.prepareRequest.mockResolvedValue(preparedWrite);
    idempotencyService.abandonRequest.mockResolvedValue(undefined);
    const next: CallHandler = {
      handle: () => throwError(() => new Error('boom')),
    };
    const interceptor = new IdempotencyInterceptor(idempotencyService as any);
    const { context } = createContext();

    await expect(lastValueFrom(interceptor.intercept(context, next))).rejects.toThrow('boom');
    expect(idempotencyService.abandonRequest).toHaveBeenCalledWith(preparedWrite);
    expect(idempotencyService.completeRequest).not.toHaveBeenCalled();
  });
});
