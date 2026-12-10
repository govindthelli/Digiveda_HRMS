export type PortalAdapterErrorClass =
  | 'VALIDATION'
  | 'AUTHENTICATION'
  | 'AUTHORIZATION'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'PROVIDER_5XX'
  | 'PROVIDER_4XX'
  | 'CONFLICT'
  | 'UNKNOWN';

const RETRYABLE = new Set<PortalAdapterErrorClass>([
  'RATE_LIMIT',
  'TIMEOUT',
  'NETWORK',
  'PROVIDER_5XX',
  'CONFLICT',
  'UNKNOWN',
]);

/** Strip credential-shaped fragments. Adapter messages must stay safe to log. */
export function redactPortalMessage(message: string): string {
  return message
    .replace(/bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/(api[_-]?key|password|secret|token)\s*[:=]\s*\S+/gi, '$1=[redacted]');
}

export class PortalAdapterError extends Error {
  readonly errorClass: PortalAdapterErrorClass;

  constructor(errorClass: PortalAdapterErrorClass, message: string) {
    super(redactPortalMessage(message));
    this.name = 'PortalAdapterError';
    this.errorClass = errorClass;
  }

  /**
   * RATE_LIMIT, TIMEOUT, NETWORK, PROVIDER_5XX, and CONFLICT are retryable.
   * VALIDATION, AUTHENTICATION, AUTHORIZATION, and PROVIDER_4XX are permanent.
   * UNKNOWN is retryable, but the caller still counts it toward maxAttempts.
   */
  get retryable(): boolean {
    return RETRYABLE.has(this.errorClass);
  }
}
