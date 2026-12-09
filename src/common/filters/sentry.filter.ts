import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { Request } from 'express';
import * as Sentry from '@sentry/node';
import { SENSITIVE_PII_SCALAR_FIELDS_BY_MODEL } from '../utils/sensitive-pii.constants';
import { AllExceptionsFilter } from './all-exceptions.filter';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Distinctive field-name fragments whose values must never reach the external Sentry SaaS in
 * cleartext. Combines the centralized encrypted-PII field catalogue (so it tracks the schema)
 * with auth material and the additional PII/financial fields that travel in request bodies and
 * free-text search query params. Matched case-insensitively as a SUBSTRING of the key. Only
 * long, distinctive tokens go here (short/ambiguous tokens like `pan`/`code` use exact match
 * below to avoid false positives such as `company` matching `pan`).
 */
const SENSITIVE_FIELD_FRAGMENTS: readonly string[] = Array.from(
  new Set(
    [
      // Centralized encrypted-PII catalogue (workEmail, accountNumber, iban, pan, ...)
      ...Object.values(SENSITIVE_PII_SCALAR_FIELDS_BY_MODEL).flatMap(fields => [...fields]),
      // Credentials / auth material
      'password',
      'newPassword',
      'oldPassword',
      'confirmPassword',
      'token',
      'accessToken',
      'refreshToken',
      'apiKey',
      'secret',
      'encryptedData',
      'mfaCode',
      // Government / financial identifiers
      'ssn',
      'taxId',
      'bankAccount',
      'accountNumber',
      'iban',
      'ifsc',
      'creditCard',
      'aadhaar',
      'aadhar',
      'passport',
      // Compensation
      'salary',
      // Personal data
      'dateOfBirth',
      'email',
      'phone',
      'mobile',
      // Free-text people-search params often containing names/emails
      'search',
    ].map(field => field.toLowerCase())
  )
);

/**
 * Short / ambiguous field names matched by EXACT (whole-key, case-insensitive) comparison so
 * they redact the real sensitive field without poisoning unrelated keys (e.g. `pan` must not
 * redact `companyId`, `code` must not redact `postalCode` / `countryCode`).
 */
const SENSITIVE_EXACT_FIELDS: ReadonlySet<string> = new Set(
  ['pan', 'ctc', 'dob', 'code', 'otp', 'state', 'code_verifier'].map(field => field.toLowerCase())
);

type SentryRequestUser = {
  sub?: string;
  id?: string;
  email?: string;
  username?: string;
  companyId?: string;
};

/**
 * Sentry Exception Filter
 * Captures exceptions and sends them to Sentry for error tracking
 * Only active in production/staging environments
 */
@Catch()
export class SentryFilter implements ExceptionFilter {
  // Compose (rather than chain via re-throw) the formatting filter so this single global filter
  // owns the HTTP response. Re-throwing from inside a filter is not reliably re-dispatched through
  // the remaining global filter chain across Nest/Express versions, which could leak an unformatted
  // default 500. Delegating explicitly guarantees the formatted ErrorResponse is always produced.
  private readonly responseFilter = new AllExceptionsFilter();

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();

    // Extract error details
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      message =
        typeof exceptionResponse === 'string'
          ? exceptionResponse
          : isRecord(exceptionResponse) && typeof exceptionResponse.message === 'string'
            ? exceptionResponse.message
            : message;
    } else if (exception instanceof Error) {
      message = exception.message;
    }

    // Only capture errors (4xx are client errors, not server errors)
    // Skip 404, 401, 403 as they're expected in normal operation
    const shouldCapture = status >= 500 || (status >= 400 && ![401, 403, 404].includes(status));

    if (shouldCapture && process.env.NODE_ENV !== 'development') {
      // Strip the query string and redact PII/high-entropy path segments before the URL
      // reaches the external Sentry SaaS (query params are sanitized separately above).
      const safeUrl = this.sanitizeUrl(request.url);

      // Set context for better debugging
      Sentry.setContext('http', {
        method: request.method,
        url: safeUrl,
        query: this.sanitizeData(request.query),
        headers: this.sanitizeHeaders(request.headers),
        statusCode: status,
      });

      // Add user context (if authenticated)
      if (request.user) {
        const user = request.user as SentryRequestUser;
        Sentry.setUser({
          id: user.sub || user.id,
          email: user.email,
          username: user.username,
          companyId: user.companyId,
        });
      }

      // Add request body (sanitized)
      if (request.body && Object.keys(request.body).length > 0) {
        Sentry.setContext('body', this.sanitizeBody(request.body));
      }

      // Add breadcrumb
      Sentry.addBreadcrumb({
        category: 'http',
        message: `${request.method} ${safeUrl}`,
        level: status >= 500 ? 'error' : 'warning',
        data: {
          statusCode: status,
          userAgent: request.get('user-agent'),
        },
      });

      // Capture exception
      if (exception instanceof Error) {
        Sentry.captureException(exception);
      } else {
        Sentry.captureMessage(String(message), 'error');
      }
    }

    // Format and send the HTTP response via the composed AllExceptionsFilter instead of
    // re-throwing, so this filter deterministically owns the response (see constructor note).
    this.responseFilter.catch(exception, host);
  }

  /**
   * Produce a Sentry-safe version of the raw request URL. The query string is dropped entirely
   * (it is reported separately via the sanitized `query` context), and any path segment that
   * looks like PII or a high-entropy identifier (emails, long numeric ids, UUIDs, opaque
   * tokens) is replaced with `:redacted` so it never reaches the external Sentry SaaS. Defensive:
   * never throws — on any failure it falls back to a constant placeholder.
   */
  private sanitizeUrl(rawUrl: unknown): string {
    try {
      if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
        return '/';
      }

      // Drop query string and fragment; keep only the path portion.
      const path = rawUrl.split('?')[0].split('#')[0];

      return path
        .split('/')
        .map(segment => (this.isSensitivePathSegment(segment) ? ':redacted' : segment))
        .join('/');
    } catch {
      return '[unparseable-url]';
    }
  }

  /**
   * Heuristic: does a single URL path segment look like PII or a high-entropy identifier that
   * must not be sent to Sentry in cleartext? Catches emails, UUIDs, long numeric ids and long
   * opaque alphanumeric tokens while leaving short, human-readable route names intact.
   */
  private isSensitivePathSegment(segment: string): boolean {
    if (!segment) {
      return false;
    }

    const value = (() => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })();

    // Email address embedded in the path.
    if (/@/.test(value) && /\.[a-z]{2,}/i.test(value)) {
      return true;
    }

    // UUID (v1-v5).
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ) {
      return true;
    }

    // Long numeric identifier (e.g. phone numbers, account numbers, large DB ids).
    if (/^\d{7,}$/.test(value)) {
      return true;
    }

    // Long, high-entropy alphanumeric token (mixes letters & digits, e.g. opaque ids / tokens).
    if (value.length >= 16 && /[a-z]/i.test(value) && /\d/.test(value)) {
      return true;
    }

    return false;
  }

  /**
   * Remove sensitive information from headers
   */
  private sanitizeHeaders(headers: any): Record<string, any> {
    const sanitized = { ...headers };
    const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key', 'x-csrf-token'];

    sensitiveHeaders.forEach(header => {
      if (sanitized[header]) {
        sanitized[header] = '[REDACTED]';
      }
    });

    return sanitized;
  }

  /**
   * Remove sensitive information from request body
   */
  private sanitizeBody(body: any): Record<string, any> {
    if (typeof body !== 'object' || body === null) {
      return {};
    }

    return this.sanitizeData(body) as Record<string, any>;
  }

  /**
   * Recursively redact sensitive fields (PII, credentials, auth codes, financial identifiers)
   * from an arbitrary request payload (body or query). Keys are matched case-insensitively as
   * a substring against the centralized SENSITIVE_FIELD_FRAGMENTS catalogue.
   */
  private sanitizeData(input: unknown): unknown {
    if (Array.isArray(input)) {
      return input.map(item => this.sanitizeData(item));
    }

    if (typeof input === 'object' && input !== null) {
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(input as Record<string, unknown>)) {
        const lowerKey = key.toLowerCase();
        const isSensitive =
          SENSITIVE_EXACT_FIELDS.has(lowerKey) ||
          SENSITIVE_FIELD_FRAGMENTS.some(fragment => lowerKey.includes(fragment));
        if (isSensitive) {
          result[key] = '[REDACTED]';
        } else {
          result[key] = this.sanitizeData((input as Record<string, unknown>)[key]);
        }
      }
      return result;
    }

    return input;
  }
}
