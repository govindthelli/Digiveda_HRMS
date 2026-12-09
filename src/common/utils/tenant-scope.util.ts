import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../interfaces/authenticated-request.interface';
import { getEffectiveRoleCode } from './access-control.util';

/**
 * Resolve the company id that a request must be scoped to for models that are
 * NOT covered by the Prisma tenant-isolation middleware (e.g. offboarding
 * entities such as Resignation/ExitInterview/ExitDocument/AlumniProfile, which
 * have no own `companyId` column and are scoped only via relations).
 *
 * Returns:
 *  - `null` for super-admins / API clients with no bound company → caller may
 *    operate across tenants (callers should treat `null` as "no scope filter").
 *  - the caller's active company id otherwise, so queries can be filtered with
 *    `where: { ...relationToEmployee: { companyId } }`.
 */
export function resolveTenantScopeCompanyId(user?: AuthenticatedUser): string | null {
  if (!user) {
    return null;
  }

  const isSuperAdmin =
    user.isSuperAdmin === true || getEffectiveRoleCode(user.role) === 'SUPER_ADMIN';

  const companyId =
    (typeof user.activeCompanyId === 'string' && user.activeCompanyId.trim()) ||
    (typeof user.employee?.activeCompanyId === 'string' && user.employee.activeCompanyId.trim()) ||
    (typeof user.companyId === 'string' && user.companyId.trim()) ||
    (typeof user.employee?.companyId === 'string' && user.employee.companyId.trim()) ||
    '';

  if (isSuperAdmin && !companyId) {
    return null;
  }

  return companyId || null;
}

/**
 * Fail-closed variant of `resolveTenantScopeCompanyId`.
 *
 *  - Returns the caller's company when one resolves.
 *  - Returns `null` (no scope filter) ONLY for platform super-admins
 *    (`user.isSuperAdmin === true`, tenant-unbound), the single break-glass.
 *  - Throws `ForbiddenException(message)` for every other caller with no
 *    resolved company, including a tenant SUPER_ADMIN role holder and a
 *    missing user, so a missing scope never means "unscoped".
 */
export function requireTenantScopeCompanyId(
  user: AuthenticatedUser | undefined,
  message: string
): string | null {
  const companyId = resolveTenantScopeCompanyId(user);
  if (companyId !== null) {
    return companyId;
  }
  if (user?.isSuperAdmin === true) {
    return null;
  }
  throw new ForbiddenException(message);
}

/**
 * Reconcile a caller-supplied companyId against the actor's own tenant — the
 * canonical fix for "caller-supplied companyId" IDOR and the "omitted param
 * broadens scope to all tenants" bug class.
 *
 *  - Super-admin / unbound actor (scope === null): honour the explicit request,
 *    or return `null` (global, no scope filter) when none supplied.
 *  - Tenant-bound actor: ALWAYS returns the actor's own company. A mismatching
 *    explicit companyId is rejected with 403; an omitted companyId can therefore
 *    NEVER widen the query to other tenants.
 *
 * Use the returned value to build `where: { <relationToEmployee>: { companyId } }`
 * (apply the filter only when non-null).
 */
export function resolveScopedCompanyId(
  user: AuthenticatedUser | undefined,
  requestedCompanyId?: string | null
): string | null {
  const scope = resolveTenantScopeCompanyId(user);
  const requested = (typeof requestedCompanyId === 'string' && requestedCompanyId.trim()) || '';

  if (scope === null) {
    return requested || null;
  }
  if (requested && requested !== scope) {
    throw new ForbiddenException('Cross-company access is not allowed');
  }
  return scope;
}

/**
 * Assert that a caller-supplied companyId matches the actor's tenant. Super-admins
 * (scope === null) pass. A tenant-bound actor with a missing OR mismatching
 * companyId is rejected with 403 — so report/export endpoints cannot be widened
 * by omitting the param.
 */
export function assertCompanyScope(
  user: AuthenticatedUser | undefined,
  companyId?: string | null
): void {
  const scope = resolveTenantScopeCompanyId(user);
  if (scope !== null && (typeof companyId === 'string' ? companyId.trim() : '') !== scope) {
    throw new ForbiddenException('Cross-company access is not allowed');
  }
}

/**
 * Assert that a FETCHED record's company matches the actor's tenant. Throws
 * NotFound (to avoid existence leakage) on a cross-tenant record; super-admins
 * (scope === null) pass. For by-id reads/writes on relation-scoped models, call
 * this after loading the record (resolve the record's owning companyId via its
 * Employee/policy/conversation relation).
 */
export function assertRecordInTenant(
  scopeCompanyId: string | null,
  recordCompanyId: string | null | undefined
): void {
  if (scopeCompanyId !== null && recordCompanyId !== scopeCompanyId) {
    throw new NotFoundException('Resource not found');
  }
}
