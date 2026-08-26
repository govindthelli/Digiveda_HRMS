import { createRequire } from 'node:module';

/**
 * The role/route access this suite EXPECTS the web app to enforce.
 *
 * The web app carries its own copy of this policy in
 * `frontend/web/src/lib/route-access.ts`, and the certification suite used to import
 * that file directly. Once the two ship as separate repositories that import is not
 * available — and importing it was the wrong shape anyway: a suite that reads the
 * implementation's own rules can only ever confirm the implementation agrees with
 * itself.
 *
 * So this is a specification, deliberately independent. If the web app's gating
 * drifts from it, the certification run fails, and that divergence IS the finding.
 * Regenerate `expected-access.json` only when the policy itself is meant to change —
 * never to make a failing run go green.
 */
const require = createRequire(import.meta.url);

type ExpectedAccess = {
  roles: string[];
  routes: string[];
  allowedRolesByRoute: Record<string, string[]>;
};

const expected = require('./expected-access.json') as ExpectedAccess;

/** Every concrete authenticated route the certification sweep covers. */
export function protectedRoutes(): string[] {
  return [...expected.routes];
}

export const certifiedRoles = [...expected.roles];

function normalize(pathname: string): string {
  return pathname.split('?')[0].split('#')[0];
}

function roleCodeOf(
  user?: { role?: { code?: string | null; systemKey?: string | null; effectiveCode?: string | null } } | null
): string {
  return String(user?.role?.effectiveCode || user?.role?.systemKey || user?.role?.code || '')
    .trim()
    .toUpperCase();
}

/**
 * Whether `user` should reach `path`. Mirrors the signature the specs already used,
 * so the moved suite reads unchanged at the call sites.
 */
export function canAccessPath(
  user:
    | { role?: { code?: string | null; systemKey?: string | null; effectiveCode?: string | null } }
    | null
    | undefined,
  path: string
): boolean {
  const allowed = expected.allowedRolesByRoute[normalize(path)];
  // A route absent from the specification is not implicitly open: the sweep only
  // visits routes it lists, so an unknown one means the app grew a route the
  // specification has not been updated for.
  if (!allowed) return false;
  return allowed.includes(roleCodeOf(user));
}
