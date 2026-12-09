import { ArgumentsHost, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let json: jest.Mock;
  let status: jest.Mock;
  let host: ArgumentsHost;
  let request: any;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    json = jest.fn();
    status = jest.fn(() => ({ json }));
    request = { method: 'GET', url: '/api/test', baseUrl: '/api', route: { path: '/test' } };
    errorSpy = jest.spyOn((filter as any).logger, 'error').mockImplementation(() => undefined);
    warnSpy = jest.spyOn((filter as any).logger, 'warn').mockImplementation(() => undefined);

    host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;

    process.env.EXPOSE_ERROR_DETAILS = 'false';
  });

  afterEach(() => {
    jest.clearAllMocks();
    delete process.env.EXPOSE_ERROR_DETAILS;
    delete process.env.NODE_ENV;
  });

  it('should handle HttpException with string response', () => {
    const ex = new HttpException('Validation failed', HttpStatus.BAD_REQUEST);
    filter.catch(ex, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Validation failed',
        error: 'Internal Server Error',
        path: '/api/test',
      })
    );
  });

  it('should handle HttpException with object response', () => {
    const ex = new BadRequestException({
      message: ['name is required'],
      error: 'Bad Request',
    });
    filter.catch(ex, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        message: ['name is required'],
        error: 'Bad Request',
      })
    );
  });

  it('should hide internal error details by default', () => {
    const ex = new Error('db down');
    filter.catch(ex, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Internal server error',
        error: 'Internal Server Error',
      })
    );
  });

  it('should expose internal error details when configured', () => {
    process.env.EXPOSE_ERROR_DETAILS = 'true';
    const ex = new Error('db down');
    filter.catch(ex, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'db down',
        error: 'Error',
      })
    );
  });

  it('sanitizes error paths and includes the request id in the response payload', () => {
    request = {
      method: 'POST',
      url: '/api/users/123?token=secret',
      originalUrl: '/api/users/123?token=secret',
      baseUrl: '/api/users',
      route: { path: '/:id' },
      id: 'req-123',
    };
    host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new Error('boom'), host);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/users/:id',
        requestId: 'req-123',
      })
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[req-123] POST /api/users/:id - 500'),
      expect.any(String)
    );
  });

  it('logs stack traces server-side in production while hiding them from the response', () => {
    process.env.NODE_ENV = 'production';
    request = {
      method: 'GET',
      url: '/api/people/42?search=john',
      originalUrl: '/api/people/42?search=john',
      baseUrl: '/api/people',
      route: { path: '/:id' },
    };
    host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new Error('db down'), host);

    // Server-side log carries the stack so production 500s remain diagnosable even without Sentry.
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('GET /api/people/:id - 500'),
      expect.any(String)
    );
    // The client response must still hide internal error details in production.
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Internal server error',
        error: 'Internal Server Error',
      })
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('maps Prisma P2002 (unique constraint) to 409 with a generic message', () => {
    const ex = new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`code`)', {
      code: 'P2002',
      clientVersion: 'test',
    });
    filter.catch(ex, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.CONFLICT,
        message: 'A record with these details already exists',
        error: 'Conflict',
      })
    );
  });

  it('maps Prisma P2025 (record not found) to 404', () => {
    const ex = new Prisma.PrismaClientKnownRequestError('Record to update not found', {
      code: 'P2025',
      clientVersion: 'test',
    });
    filter.catch(ex, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
  });

  it('maps Prisma P1017 (closed connection) to 503', () => {
    const ex = new Prisma.PrismaClientKnownRequestError('Server has closed the connection.', {
      code: 'P1017',
      clientVersion: 'test',
    });
    filter.catch(ex, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'The service is temporarily unavailable. Please try again.',
      })
    );
  });

  it('maps the idle Prisma engine panic to 503', () => {
    filter.catch(
      new Error('Failed to convert JavaScript value `Undefined` into rust type `String`'),
      host
    );
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });

  it('includes actor fields in the 500 log line', () => {
    request.user = {
      id: 'user-9',
      role: { code: 'EMPLOYEE' },
      employee: { companyId: 'company-9' },
    };
    filter.catch(new Error('boom'), host);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('userId=user-9 role=EMPLOYEE companyId=company-9'),
      expect.any(String)
    );
  });

  it('keeps unmapped/validation-style Prisma errors as 500 (never masks a code defect)', () => {
    // An unknown Prisma code must not be guessed into a 4xx.
    const ex = new Prisma.PrismaClientKnownRequestError('Some unexpected db error', {
      code: 'P9999',
      clientVersion: 'test',
    });
    filter.catch(ex, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
  });
});
