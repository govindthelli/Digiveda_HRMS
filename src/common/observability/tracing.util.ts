import { Span, SpanStatusCode, Tracer } from '@opentelemetry/api';

type SpanAttributeValue = string | number | boolean;

type ActiveSpanOptions = {
  attributes?: Record<string, SpanAttributeValue | undefined>;
};

export function recordSpanError(span: Span, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  span.recordException(error instanceof Error ? error : new Error(message));
  span.setStatus({
    code: SpanStatusCode.ERROR,
    message,
  });
}

export async function withActiveSpan<T>(
  tracer: Tracer,
  name: string,
  operation: (span: Span) => Promise<T>,
  options?: ActiveSpanOptions
): Promise<T> {
  return tracer.startActiveSpan(name, span => {
    const attributes = options?.attributes || {};
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        span.setAttribute(key, value);
      }
    }

    return Promise.resolve()
      .then(() => operation(span))
      .then(result => {
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      })
      .catch(error => {
        recordSpanError(span, error);
        throw error;
      })
      .finally(() => {
        span.end();
      });
  });
}
