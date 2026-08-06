import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getRequestContext, runWithRequestContext } from '../observability/request-context.storage';

type RequestWithId = Request & {
  id?: string;
};

function normalizeHeaderValue(value: string | string[] | undefined) {
  if (typeof value === 'string') {
    return value.trim();
  }

  if (Array.isArray(value) && value.length > 0) {
    return String(value[0] || '').trim();
  }

  return '';
}

export function requestIdMiddleware(
  request: RequestWithId,
  response: Response,
  next: NextFunction
) {
  const existingRequestId =
    normalizeHeaderValue(request.headers['x-request-id']) ||
    normalizeHeaderValue(response.getHeader('x-request-id') as string | string[] | undefined);
  const requestId = existingRequestId || randomUUID();

  request.id = requestId;
  response.setHeader('X-Request-Id', requestId);

  const activeContext = getRequestContext();
  if (activeContext?.requestId === requestId) {
    next();
    return;
  }

  runWithRequestContext({ requestId }, () => next());
}
