import { requestIdMiddleware } from './request-id.middleware';

describe('requestIdMiddleware', () => {
  it('reuses an inbound request id and propagates it to the response', () => {
    const next = jest.fn();
    const request = {
      headers: {
        'x-request-id': 'req-123',
      },
    } as any;
    const response = {
      getHeader: jest.fn(),
      setHeader: jest.fn(),
    } as any;

    requestIdMiddleware(request, response, next);

    expect(request.id).toBe('req-123');
    expect(response.setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-123');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('generates a request id when the client does not provide one', () => {
    const next = jest.fn();
    const request = {
      headers: {},
    } as any;
    const response = {
      getHeader: jest.fn(),
      setHeader: jest.fn(),
    } as any;

    requestIdMiddleware(request, response, next);

    expect(typeof request.id).toBe('string');
    expect(request.id).toHaveLength(36);
    expect(response.setHeader).toHaveBeenCalledWith('X-Request-Id', request.id);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
