import { Logger } from '@nestjs/common';
import { createRequestTimeoutMiddleware } from './request-timeout.middleware';

describe('createRequestTimeoutMiddleware', () => {
  it('applies the configured timeout and delegates to next', () => {
    const next = jest.fn();
    const middleware = createRequestTimeoutMiddleware(15000);
    const request = {
      id: 'req-123',
      method: 'GET',
      originalUrl: '/api/v1/health',
      setTimeout: jest.fn(),
    } as any;
    const response = {
      headersSent: false,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setTimeout: jest.fn(),
    } as any;

    middleware(request, response, next);

    expect(request.setTimeout).toHaveBeenCalledWith(15000);
    expect(response.setTimeout).toHaveBeenCalledWith(15000, expect.any(Function));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('returns a structured 503 response when the timeout callback fires', () => {
    const next = jest.fn();
    const middleware = createRequestTimeoutMiddleware(2500);
    const request = {
      id: 'req-456',
      method: 'POST',
      originalUrl: '/api/v1/employees',
      setTimeout: jest.fn(),
    } as any;
    const response = {
      headersSent: false,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setTimeout: jest.fn(),
    } as any;

    middleware(request, response, next);
    const timeoutHandler = response.setTimeout.mock.calls[0][1];
    timeoutHandler();

    expect(response.setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-456');
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 503,
      message: 'Request timed out before the server could complete processing',
      requestId: 'req-456',
    });
  });

  it('redacts a feed token in the timeout log and leaves another path', () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const middleware = createRequestTimeoutMiddleware(2500);
    const response = {
      headersSent: false,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setTimeout: jest.fn(),
    } as any;
    const fire = (originalUrl: string) => {
      const request = { id: 'req-1', method: 'GET', originalUrl, setTimeout: jest.fn() } as any;
      middleware(request, response, jest.fn());
      response.setTimeout.mock.calls.at(-1)[1]();
    };

    fire('/api/v1/job-portals/linkedin/feed/abcDEF1234567890xyz.xml');
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('/job-portals/linkedin/feed/[redacted]');
    expect(warnSpy.mock.calls.flat().join(' ')).not.toContain('abcDEF1234567890xyz');

    warnSpy.mockClear();
    fire('/api/v1/employees/123');
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('/api/v1/employees/123');
    warnSpy.mockRestore();
  });
});
