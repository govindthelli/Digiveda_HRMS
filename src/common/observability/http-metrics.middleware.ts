import type { NextFunction, Request, Response } from 'express';
import { observabilityMetrics } from './metrics.registry';

const shouldTrackRequest = (pathname: string) => {
  return !/^\/(?:api\/v\d+\/)?(?:metrics|health(?:\/|$)|api\/docs(?:\/|$))/i.test(pathname);
};

const normalizeExpressRoutePath = (routePath: unknown): string | null => {
  if (typeof routePath === 'string') {
    return routePath;
  }

  if (Array.isArray(routePath)) {
    return routePath
      .map(entry => normalizeExpressRoutePath(entry))
      .filter((entry): entry is string => Boolean(entry))
      .join('|');
  }

  return null;
};

const getTrackedRouteLabel = (request: Request) => {
  const matchedRoutePath = normalizeExpressRoutePath(request.route?.path);
  if (matchedRoutePath) {
    const baseUrl = String(request.baseUrl || '').trim();
    const normalizedPath = `${baseUrl}${matchedRoutePath}`.replace(/\/{2,}/g, '/');
    return normalizedPath || matchedRoutePath;
  }

  return 'unmatched';
};

export const createHttpMetricsMiddleware = () => {
  return (request: Request, response: Response, next: NextFunction) => {
    const pathname = (() => {
      try {
        return new URL(request.originalUrl || request.url, 'http://localhost').pathname;
      } catch {
        return request.path || request.url || '/';
      }
    })();

    if (!shouldTrackRequest(pathname)) {
      next();
      return;
    }

    const startedAt = process.hrtime.bigint();
    observabilityMetrics.incrementInFlightRequests();

    response.on('finish', () => {
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      observabilityMetrics.decrementInFlightRequests();
      observabilityMetrics.observeHttpRequest({
        method: request.method,
        route: getTrackedRouteLabel(request),
        statusCode: response.statusCode,
        durationSeconds,
      });
    });

    response.on('close', () => {
      if (!response.writableEnded) {
        observabilityMetrics.decrementInFlightRequests();
      }
    });

    next();
  };
};
