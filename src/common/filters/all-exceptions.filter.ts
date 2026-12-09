import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { isTransientPrismaUnavailable } from '../prisma/prisma-transient.util';
import { redactFeedToken as redactLinkedInFeedToken } from '../utils/redact-feed-token';

interface ErrorResponse {
  statusCode: number;
  message: string | string[];
  error: string;
  timestamp: string;
  path: string;
  requestId?: string;
}

type RequestWithContext = Request & {
  id?: string;
  route?: {
    path?: string;
  };
  user?: {
    id?: string;
    role?: { code?: string };
    companyId?: string | null;
    employee?: { companyId?: string | null };
  };
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithContext>();
    const isProduction = process.env.NODE_ENV === 'production';
    // EXPOSE_ERROR_DETAILS surfaces raw Error.message/Error.name to the client. Gate it to
    // non-production regardless of the flag so a stray EXPOSE_ERROR_DETAILS=true can never leak
    // internal exception text (Prisma/SQL strings, internal paths) to API consumers in prod.
    const exposeErrorDetails = process.env.EXPOSE_ERROR_DETAILS === 'true' && !isProduction;
    const requestPath = this.resolveRequestPath(request);
    // Strip control characters (CR/LF/ANSI etc.) before the path is interpolated into a
    // single-line log message. The non-production Winston console transport uses an unescaped
    // printf format, so raw CR/LF surviving in a user-controlled URL could otherwise forge or
    // corrupt log lines (CWE-117 log injection).
    const safeRequestPath = this.redactFeedToken(this.stripControlCharacters(requestPath));
    const requestId = String(request.id || '').trim() || undefined;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let error = 'Internal Server Error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object') {
        const responseObj = exceptionResponse as Record<string, unknown>;
        message = (responseObj.message as string | string[]) || message;
        error = (responseObj.error as string) || exception.name;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      // Map well-known Prisma runtime constraint errors to proper 4xx responses instead
      // of a blanket 500. This is additive (these would otherwise be 500) and uses generic
      // messages so internal schema details (table/column names) are never leaked. NOTE:
      // PrismaClientValidationError is intentionally NOT mapped here — it signals a code
      // defect (e.g. an unknown argument) and must keep surfacing as 500, not be masked.
      const mapped = this.mapPrismaKnownError(exception.code);
      if (mapped) {
        status = mapped.status;
        message = mapped.message;
        error = mapped.error;
      }
    } else if (isTransientPrismaUnavailable(exception)) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      message = 'The service is temporarily unavailable. Please try again.';
      error = 'Service Unavailable';
    } else if (exception instanceof Error) {
      if (exposeErrorDetails) {
        message = exception.message;
        error = exception.name;
      }
    }

    const errorResponse: ErrorResponse = {
      statusCode: status,
      message,
      error,
      timestamp: new Date().toISOString(),
      path: safeRequestPath,
      ...(requestId ? { requestId } : {}),
    };

    // Log all exceptions
    if (status >= 500) {
      // Always log the stack server-side, including in production: server logs are not
      // client-visible (the HTTP response payload is built separately above and never carries
      // the stack), and without this a 500 with SENTRY_DSN unset/unreachable is undiagnosable
      // from logs. Winston redaction/file controls still apply to these log lines.
      const actor = this.describeActor(request);
      this.logger.error(
        `${requestId ? `[${requestId}] ` : ''}${request.method} ${safeRequestPath} - ${status} ${error}: ${this.stringifyMessage(message)}${actor}`,
        exception instanceof Error ? exception.stack : undefined
      );
    } else {
      this.logger.warn(
        `${requestId ? `[${requestId}] ` : ''}${request.method} ${safeRequestPath} - ${status} ${error}: ${this.stringifyMessage(message)}`
      );
    }

    response.status(status).json(errorResponse);
  }

  /**
   * Translate a known Prisma error code to a safe HTTP status + generic message.
   * Returns null for unmapped codes so they keep their default 500 (and get logged with
   * a stack), rather than guessing a status for an unexpected database error.
   */
  private mapPrismaKnownError(
    code: string
  ): { status: number; message: string; error: string } | null {
    switch (code) {
      case 'P2002': // unique constraint violation
        return {
          status: HttpStatus.CONFLICT,
          message: 'A record with these details already exists',
          error: 'Conflict',
        };
      case 'P2025': // required record not found
        return {
          status: HttpStatus.NOT_FOUND,
          message: 'The requested record was not found',
          error: 'Not Found',
        };
      case 'P2003': // foreign key constraint failed
        return {
          status: HttpStatus.CONFLICT,
          message: 'The operation references a record that does not exist or is still in use',
          error: 'Conflict',
        };
      case 'P2000': // value too long for column
      case 'P2006': // invalid value for field
        return {
          status: HttpStatus.BAD_REQUEST,
          message: 'One or more provided values are invalid',
          error: 'Bad Request',
        };
      case 'P1001':
      case 'P1002':
      case 'P1008':
      case 'P1017':
      case 'P2024':
      case 'P2028':
        return {
          status: HttpStatus.SERVICE_UNAVAILABLE,
          message: 'The service is temporarily unavailable. Please try again.',
          error: 'Service Unavailable',
        };
      default:
        return null;
    }
  }

  private describeActor(request: RequestWithContext): string {
    const user = request.user;
    if (!user) {
      return '';
    }
    const userId = String(user.id || '').trim();
    const role = String(user.role?.code || '').trim();
    const companyId = String(user.employee?.companyId || user.companyId || '').trim();
    const parts = [
      userId ? `userId=${userId}` : '',
      role ? `role=${role}` : '',
      companyId ? `companyId=${companyId}` : '',
    ].filter(Boolean);
    return parts.length ? ` ${parts.join(' ')}` : '';
  }

  private resolveRequestPath(request: RequestWithContext) {
    const baseUrl = String(request.baseUrl || '').trim();
    const routePath = String(request.route?.path || '').trim();
    const fallbackPath = String(request.path || request.originalUrl || request.url || '/')
      .split('?')[0]
      .trim();

    if (routePath) {
      return `${baseUrl}${routePath}` || fallbackPath || '/';
    }

    return fallbackPath || '/';
  }

  private stringifyMessage(message: string | string[]) {
    return Array.isArray(message) ? message.join(', ') : message;
  }

  /**
   * Remove ASCII control characters (including CR/LF and ANSI escape introducers) from a
   * user-derived value before it is interpolated into a single-line log message, preventing
   * log-forging / log-injection on the unescaped non-production console transport (CWE-117).
   */
  private redactFeedToken(value: string) {
    return redactLinkedInFeedToken(value);
  }

  private stripControlCharacters(value: string) {
    // eslint-disable-next-line no-control-regex
    return value.replace(/[\x00-\x1f\x7f]/g, '');
  }
}
