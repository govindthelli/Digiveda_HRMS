import type { NextFunction, Request, Response } from 'express';

const QUERY_BOUND_RULES = {
  // Cap OFFSET-style pagination so a very large `skip` cannot trigger expensive deep-offset
  // scans on large tables. Endpoints needing to page beyond this should use cursor pagination.
  skip: { min: 0, max: 100_000 },
  // Page-size parameters and common aliases are clamped to a hard maximum so any list endpoint
  // that forwards a differently-named size param to Prisma `take` is bounded by this middleware.
  // NOTE: SCIM's `count`/`startIndex` params are intentionally NOT bounded here — they are
  // self-bounded to 200 in scim.service.ts and capping them globally would regress SCIM.
  take: { min: 1, max: 100 },
  limit: { min: 1, max: 100 },
  pageSize: { min: 1, max: 100 },
  perPage: { min: 1, max: 100 },
  first: { min: 1, max: 100 },
} as const;

type QueryParamName = keyof typeof QUERY_BOUND_RULES;
type QueryBoundRule = {
  min: number;
  max?: number;
};

function getQueryValue(
  query: Request['query'],
  name: QueryParamName
): string | number | undefined | null {
  const value = query[name];

  if (Array.isArray(value)) {
    const firstValue = value.length > 0 ? value[0] : undefined;
    return typeof firstValue === 'string' ? firstValue : undefined;
  }

  return typeof value === 'string' || typeof value === 'number' || value == null
    ? value
    : undefined;
}

export function queryBoundsMiddleware(req: Request, res: Response, next: NextFunction) {
  // Express 5 exposes req.query as a re-parsing getter, so in-place property
  // mutation is NOT observed by downstream handlers (@Query()). Work on a copy and
  // re-bind req.query below so the normalized values actually survive.
  const query: Record<string, unknown> = { ...(req.query as Record<string, unknown>) };

  for (const [name, rule] of Object.entries(QUERY_BOUND_RULES) as Array<
    [QueryParamName, QueryBoundRule]
  >) {
    const rawValue = getQueryValue(query as Request['query'], name);

    if (rawValue === undefined || rawValue === null || rawValue === '') {
      continue;
    }

    const parsedValue =
      typeof rawValue === 'number' ? rawValue : Number.parseInt(String(rawValue), 10);

    if (!Number.isInteger(parsedValue)) {
      res.status(400).json({
        statusCode: 400,
        message: `${name} must be an integer`,
      });
      return;
    }

    if (parsedValue < rule.min) {
      res.status(400).json({
        statusCode: 400,
        message: `${name} must be at least ${rule.min}`,
      });
      return;
    }

    if (rule.max !== undefined && parsedValue > rule.max) {
      res.status(400).json({
        statusCode: 400,
        message: `${name} must be at most ${rule.max}`,
      });
      return;
    }

    query[name] = String(parsedValue);
  }

  // Re-bind req.query so the normalized values persist under both Express 4
  // (writable property) and Express 5 (read-only re-parsing getter).
  try {
    Object.defineProperty(req, 'query', {
      value: query,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } catch {
    (req as unknown as { query: unknown }).query = query;
  }

  next();
}
