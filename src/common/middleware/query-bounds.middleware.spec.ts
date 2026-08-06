import { queryBoundsMiddleware } from './query-bounds.middleware';

describe('queryBoundsMiddleware', () => {
  it('normalizes bounded pagination params and delegates to next', () => {
    const next = jest.fn();
    const request = {
      query: {
        skip: '5',
        take: '25',
        limit: '100',
      },
    } as any;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    queryBoundsMiddleware(request, response, next);

    expect(request.query).toEqual({
      skip: '5',
      take: '25',
      limit: '100',
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).not.toHaveBeenCalled();
  });

  it('rejects out-of-range take values', () => {
    const next = jest.fn();
    const request = {
      query: {
        take: '101',
      },
    } as any;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    queryBoundsMiddleware(request, response, next);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      message: 'take must be at most 100',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects negative skip values', () => {
    const next = jest.fn();
    const request = {
      query: {
        skip: '-1',
      },
    } as any;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    queryBoundsMiddleware(request, response, next);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      message: 'skip must be at least 0',
    });
    expect(next).not.toHaveBeenCalled();
  });
});
