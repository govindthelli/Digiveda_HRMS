import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../interfaces/authenticated-request.interface';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePermissionCode } from '../utils/access-control.util';
import { resolveTenantScopeCompanyId } from '../utils/tenant-scope.util';
import {
  AccessScopeName,
  parseAccessScope,
  permissionAliases,
} from './permission-compat';

export type PermissionGrant = {
  code: string;
  scope: AccessScopeName;
};

export type ScopeTarget = {
  employeeId?: string | null;
  companyId?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
};

export type ScopeWhere = {
  companyId?: string;
  employeeIds?: string[];
};

type ActorContext = {
  userId?: string;
  companyId?: string | null;
  employeeId?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  isSuperAdmin?: boolean;
  permissions?: string[];
  grants?: PermissionGrant[];
};

@Injectable()
export class AuthorizationService {
  constructor(private readonly prisma: PrismaService) {}

  toActor(user?: AuthenticatedUser | null): ActorContext {
    const employee = user?.employee as
      | { id?: string; departmentId?: string | null; locationId?: string | null }
      | undefined;
    return {
      userId: user?.id,
      companyId: resolveTenantScopeCompanyId(user ?? undefined) || user?.companyId || null,
      employeeId: employee?.id || null,
      departmentId: employee?.departmentId ?? null,
      locationId: employee?.locationId ?? null,
      isSuperAdmin: user?.isSuperAdmin === true,
      permissions: Array.isArray(user?.permissions)
        ? (user?.permissions as string[])
        : [],
      grants: Array.isArray((user as { permissionGrants?: PermissionGrant[] } | undefined)
        ?.permissionGrants)
        ? ((user as { permissionGrants?: PermissionGrant[] }).permissionGrants as PermissionGrant[])
        : undefined,
    };
  }

  hasPermission(actor: ActorContext, permission: string): boolean {
    if (actor.isSuperAdmin) {
      return true;
    }
    const required = permissionAliases(permission);
    const held = new Set(
      (actor.permissions || []).map(code => normalizePermissionCode(code))
    );
    return required.some(code => held.has(normalizePermissionCode(code)));
  }

  resolveScope(actor: ActorContext, permission: string): AccessScopeName {
    if (actor.isSuperAdmin) {
      return 'COMPANY';
    }
    const aliases = new Set(permissionAliases(permission).map(normalizePermissionCode));
    const matching = (actor.grants || []).filter(grant =>
      aliases.has(normalizePermissionCode(grant.code))
    );
    if (matching.length === 0) {
      return this.hasPermission(actor, permission) ? 'COMPANY' : 'OWN';
    }
    const rank: Record<AccessScopeName, number> = {
      COMPANY: 5,
      LOCATION: 4,
      DEPARTMENT: 3,
      TEAM: 2,
      OWN: 1,
    };
    return matching.reduce(
      (widest, grant) =>
        rank[grant.scope] > rank[widest] ? grant.scope : widest,
      matching[0].scope
    );
  }

  async assertPermission(
    user: AuthenticatedUser | null | undefined,
    permission: string,
    target?: ScopeTarget,
    options?: { hideNotFound?: boolean }
  ) {
    const actor = this.toActor(user);
    if (!this.hasPermission(actor, permission)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    if (!target?.employeeId && !target?.companyId) {
      return;
    }
    await this.assertTargetInScope(actor, permission, target, options?.hideNotFound !== false);
  }

  async assertTargetInScope(
    actor: ActorContext,
    permission: string,
    target: ScopeTarget,
    hideNotFound = true
  ) {
    if (actor.isSuperAdmin) {
      return;
    }

    const deny = (): never => {
      if (hideNotFound) {
        throw new NotFoundException('Record not found');
      }
      throw new ForbiddenException('Target is outside your access scope');
    };

    const actorCompanyId = actor.companyId || null;
    if (target.companyId && actorCompanyId && target.companyId !== actorCompanyId) {
      deny();
    }

    if (!target.employeeId) {
      return;
    }

    const employee = await this.prisma.employee.findFirst({
      where: {
        id: target.employeeId,
        ...(actorCompanyId ? { companyId: actorCompanyId } : {}),
      },
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        locationId: true,
      },
    });

    if (!employee) {
      return deny();
    }

    const scope = this.resolveScope(actor, permission);
    const allowed = await this.employeeMatchesScope(actor, scope, employee);
    if (!allowed) {
      return deny();
    }
  }

  async scopeWhere(user: AuthenticatedUser | null | undefined, permission: string): Promise<ScopeWhere> {
    const actor = this.toActor(user);
    if (actor.isSuperAdmin) {
      return {};
    }
    if (!this.hasPermission(actor, permission)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    const companyId = actor.companyId || undefined;
    const scope = this.resolveScope(actor, permission);
    if (scope === 'COMPANY') {
      return { companyId };
    }
    const employeeIds = await this.employeeIdsForScope(actor, scope);
    return { companyId, employeeIds };
  }

  async loadGrantsForUser(userId: string, companyId?: string | null): Promise<PermissionGrant[]> {
    const now = new Date();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        role: {
          select: {
            permissions: {
              select: { scope: true, permission: { select: { code: true, canonicalKey: true } } },
            },
          },
        },
        roleAssignments: {
          where: {
            isActive: true,
            startsAt: { lte: now },
            AND: [{ OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
            ...(companyId ? { companyId } : {}),
          },
          select: {
            role: {
              select: {
                isActive: true,
                permissions: {
                  select: { scope: true, permission: { select: { code: true, canonicalKey: true } } },
                },
              },
            },
          },
        },
        receivedDelegations: {
          where: {
            isActive: true,
            startsAt: { lte: now },
            endsAt: { gte: now },
            ...(companyId ? { companyId } : {}),
          },
          select: {
            permission: { select: { code: true, canonicalKey: true, defaultScope: true } },
            role: {
              select: {
                isActive: true,
                permissions: {
                  select: { scope: true, permission: { select: { code: true, canonicalKey: true } } },
                },
              },
            },
          },
        },
      },
    });

    const grants: PermissionGrant[] = [];
    const pushRolePerms = (
      rows: Array<{
        scope?: AccessScopeName | string | null;
        permission?: { code?: string | null; canonicalKey?: string | null } | null;
      }>
    ) => {
      for (const row of rows) {
        const code = row.permission?.canonicalKey || row.permission?.code;
        if (!code) continue;
        grants.push({ code, scope: parseAccessScope(row.scope) });
      }
    };

    pushRolePerms(user?.role?.permissions || []);
    for (const assignment of user?.roleAssignments || []) {
      if (!assignment.role?.isActive) continue;
      pushRolePerms(assignment.role.permissions || []);
    }
    for (const delegation of user?.receivedDelegations || []) {
      if (delegation.permission) {
        grants.push({
          code: delegation.permission.canonicalKey || delegation.permission.code,
          scope: parseAccessScope(delegation.permission.defaultScope),
        });
      }
      if (delegation.role?.isActive) {
        pushRolePerms(delegation.role.permissions || []);
      }
    }
    return grants;
  }

  permissionCodesFromGrants(grants: PermissionGrant[]): string[] {
    return [...new Set(grants.flatMap(grant => permissionAliases(grant.code)))];
  }

  private async employeeMatchesScope(
    actor: ActorContext,
    scope: AccessScopeName,
    employee: { id: string; companyId: string; departmentId: string | null; locationId: string | null }
  ): Promise<boolean> {
    if (scope === 'COMPANY') {
      return !actor.companyId || employee.companyId === actor.companyId;
    }
    const ids = await this.employeeIdsForScope(actor, scope);
    return ids.includes(employee.id);
  }

  private async employeeIdsForScope(
    actor: ActorContext,
    scope: AccessScopeName
  ): Promise<string[]> {
    if (!actor.employeeId) {
      return [];
    }
    if (scope === 'OWN') {
      return [actor.employeeId];
    }
    if (scope === 'TEAM') {
      return this.collectTeamIds(actor.employeeId);
    }
    if (scope === 'DEPARTMENT') {
      if (!actor.departmentId) {
        return [actor.employeeId];
      }
      const rows = await this.prisma.employee.findMany({
        where: {
          departmentId: actor.departmentId,
          ...(actor.companyId ? { companyId: actor.companyId } : {}),
        },
        select: { id: true },
      });
      return rows.map(row => row.id);
    }
    if (scope === 'LOCATION') {
      if (!actor.locationId) {
        return [actor.employeeId];
      }
      const rows = await this.prisma.employee.findMany({
        where: {
          locationId: actor.locationId,
          ...(actor.companyId ? { companyId: actor.companyId } : {}),
        },
        select: { id: true },
      });
      return rows.map(row => row.id);
    }
    return [];
  }

  private async collectTeamIds(managerEmployeeId: string): Promise<string[]> {
    const ids = new Set<string>([managerEmployeeId]);
    let frontier = [managerEmployeeId];
    for (let depth = 0; depth < 8 && frontier.length > 0; depth += 1) {
      const reports = await this.prisma.employee.findMany({
        where: { reportingManagerId: { in: frontier } },
        select: { id: true },
      });
      const next: string[] = [];
      for (const report of reports) {
        if (!ids.has(report.id)) {
          ids.add(report.id);
          next.push(report.id);
        }
      }
      frontier = next;
    }
    return [...ids];
  }
}

export type AuthorizationActor = ActorContext;
export const authorizationEmployeeFilter = (
  scope: ScopeWhere
): Prisma.EmployeeWhereInput => {
  const where: Prisma.EmployeeWhereInput = {};
  if (scope.companyId) {
    where.companyId = scope.companyId;
  }
  if (scope.employeeIds) {
    where.id = { in: scope.employeeIds };
  }
  return where;
};

/** Intersect an optional requested employeeId with a scope list for list endpoints. */
export function applyEmployeeIdScope(
  requestedEmployeeId: string | undefined,
  scope: ScopeWhere
): string | { in: string[] } | undefined {
  if (!scope.employeeIds) {
    return requestedEmployeeId;
  }
  if (requestedEmployeeId) {
    return scope.employeeIds.includes(requestedEmployeeId) ? requestedEmployeeId : { in: [] };
  }
  return { in: scope.employeeIds };
}
