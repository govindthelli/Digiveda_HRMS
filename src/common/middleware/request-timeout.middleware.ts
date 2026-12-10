import { Logger } from '@nestjs/common';
import { redactFeedToken } from '../utils/redact-feed-token';
import type { NextFunction, Request, Response } from 'express';

type RequestWithId = Request & { id?: string };

const logger = new Logger('RequestTimeoutMiddleware');

export function createRequestTimeoutMiddleware(timeoutMs: number) {
  const normalizedTimeoutMs = Math.max(1000, Math.trunc(timeoutMs || 0));

  return (request: RequestWithId, response: Response, next: NextFunction) => {
    let timedOut = false;

    const handleTimeout = () => {
      if (timedOut || response.headersSent) {
        return;
      }

      timedOut = true;
      const requestId = request.id;
      if (requestId) {
        response.setHeader('X-Request-Id', requestId);
      }

      logger.warn(
        `Request timed out after ${normalizedTimeoutMs}ms for ${request.method} ${redactFeedToken(request.originalUrl || request.url || '/')}`
      );

      response.status(503).json({
        statusCode: 503,
        message: 'Request timed out before the server could complete processing',
        requestId,
      });
    };

    request.setTimeout(normalizedTimeoutMs);
    response.setTimeout(normalizedTimeoutMs, handleTimeout);
    next();
  };
}
