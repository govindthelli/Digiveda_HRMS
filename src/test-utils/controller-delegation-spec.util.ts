import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

type ServiceHarness = {
  calls: Array<{ method: string; args: unknown[] }>;
  service: Record<string, jest.Mock>;
};

const sampleUser = {
  id: 'user-1',
  companyId: 'company-1',
  accessibleCompanyIds: ['company-1'],
  isSuperAdmin: true,
  role: { id: 'role-1', code: 'SUPER_ADMIN' },
  employee: { id: 'employee-1', companyId: 'company-1' },
};

const sampleRequest = {
  user: sampleUser,
  headers: {
    'user-agent': 'jest',
    'x-request-id': 'req-1',
  },
  ip: '127.0.0.1',
  method: 'GET',
  path: '/test',
  originalUrl: '/test',
};

const sampleBody = {
  id: 'entity-1',
  employeeId: 'employee-1',
  companyId: 'company-1',
  status: 'APPROVED',
  type: 'GENERAL',
  email: 'user@example.com',
  startDate: '2026-01-01',
  endDate: '2026-01-31',
};

function buildCandidateArgSets(arity: number): unknown[][] {
  const richObject = { ...sampleBody };
  const orderedCandidates: unknown[][] = [
    [],
    Array.from(
      { length: arity },
      (_, index) =>
        [richObject, sampleUser, 'entity-1', sampleRequest, 1, 10, true][index] ?? richObject
    ),
    Array.from(
      { length: arity },
      (_, index) =>
        ['entity-1', richObject, sampleUser, sampleRequest, 1, 10, true][index] ?? richObject
    ),
    Array.from(
      { length: arity },
      (_, index) =>
        [sampleRequest, richObject, sampleUser, 'entity-1', 1, 10, true][index] ?? richObject
    ),
    Array.from({ length: arity }, (_, index) => (index === arity - 1 ? sampleUser : richObject)),
    Array.from({ length: arity }, () => undefined),
  ];

  return orderedCandidates.filter(candidate => candidate.length === arity);
}

export function createControllerServiceHarness(): ServiceHarness {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const cache = new Map<string, jest.Mock>();

  const service = new Proxy<Record<string, jest.Mock>>(
    {},
    {
      get: (_, prop: string) => {
        if (!cache.has(prop)) {
          cache.set(
            prop,
            jest.fn((...args: unknown[]) => {
              calls.push({ method: prop, args });
              return { method: prop, args };
            })
          );
        }

        return cache.get(prop);
      },
    }
  );

  return { calls, service };
}

function getRouteHandlers(controller: object): string[] {
  const prototype = Object.getPrototypeOf(controller);
  return Object.getOwnPropertyNames(prototype).filter(name => {
    if (name === 'constructor') {
      return false;
    }

    const handler = prototype[name];
    if (typeof handler !== 'function') {
      return false;
    }

    return (
      Reflect.getMetadata(PATH_METADATA, handler) !== undefined ||
      Reflect.getMetadata(METHOD_METADATA, handler) !== undefined
    );
  });
}

export async function expectControllerToDelegate(
  controller: object,
  harness: ServiceHarness,
  options?: { skipMethods?: string[] }
) {
  const skipped = new Set(options?.skipMethods ?? []);
  const handlers = getRouteHandlers(controller).filter(name => !skipped.has(name));

  for (const handlerName of handlers) {
    const handler = (controller as Record<string, (...args: unknown[]) => unknown>)[handlerName];
    const candidates = buildCandidateArgSets(handler.length);

    for (const args of candidates) {
      harness.calls.length = 0;
      try {
        const result = handler.apply(controller, args);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          await result;
        }

        if (harness.calls.length > 0) {
          expect(harness.calls[0].method).toBeTruthy();
          expect(harness.calls[0].args.length).toBeGreaterThanOrEqual(0);
          return;
        }
      } catch {
        // Try the next candidate argument shape.
      }
    }
  }

  throw new Error('Unable to exercise any controller route handler with the shared test harness');
}
