import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { PrismaService } from '../../common/prisma';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import {
  getCrudActions,
  getEffectiveRoleCode,
  getHandlerHttpMethod,
  getHandlerRoutePath,
  normalizePermissionCode,
  normalizeRoleCode,
  resolvePermissionAction,
  resolvePermissionModuleKey,
} from '../../common/utils/access-control.util';

/** The role every employee gets; the floor a user-administering role must cover. */
const BASELINE_ROLE_CODE = 'EMPLOYEE';

/** Roles UsersController lets administer users — see its @Roles decorators. */
const USER_ADMIN_ROLE_CODES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'] as const;

@Injectable()
export class AccessControlBootstrapService implements OnModuleInit {
  private readonly logger = new Logger(AccessControlBootstrapService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly modulesContainer: ModulesContainer
  ) {}

  async onModuleInit() {
    // Startup seeding runs with no HTTP/tenant context and touches system +
    // audit-logged tables, so it must run in a SYSTEM (RLS-bypass) scope —
    // otherwise the audit-trail middleware's writes are RLS-denied under the
    // non-superuser application role.
    await this.prisma.runAsSystem(async () => {
      const accessMatrix = this.buildAccessMatrix();
      await this.ensureModulePermissions(accessMatrix.modules);
      await this.assignBootstrapPermissions(accessMatrix.rolePermissionCodes);
    });
  }

  private async ensureModulePermissions(modules: Set<string>) {
    const desired = [];
    for (const module of modules) {
      for (const action of getCrudActions()) {
        desired.push({
          code: `${module}:${action}`,
          name: this.buildPermissionName(module, action),
          module,
          action,
          description: `Can ${action} ${module}`,
        });
      }
    }

    // Only create permissions that are missing. The previous unconditional upsert
    // of every permission on every startup produced hundreds of redundant audit
    // rows per boot (audit-log bloat + slow startup); permission rows are
    // deterministic from module/action, so existing rows never need updating.
    const existing = await this.prisma.permission.findMany({
      where: { code: { in: desired.map(entry => entry.code) } },
      select: { code: true },
    });
    const existingCodes = new Set(existing.map(entry => entry.code));
    const toCreate = desired.filter(entry => !existingCodes.has(entry.code));

    if (toCreate.length > 0) {
      await this.prisma.permission.createMany({ data: toCreate, skipDuplicates: true });
    }
  }

  private async assignBootstrapPermissions(rolePermissionCodes: Map<string, Set<string>>) {
    const normalizedCodes = Array.from(
      new Set(
        Array.from(rolePermissionCodes.values()).flatMap(permissionCodes =>
          Array.from(permissionCodes).map(permissionCode => normalizePermissionCode(permissionCode))
        )
      )
    );
    if (normalizedCodes.length === 0) {
      this.logger.warn('No controller access matrix was discovered for permission bootstrap');
      return;
    }

    const [roles, permissions] = await Promise.all([
      this.prisma.role.findMany({
        where: { companyId: null },
        select: {
          id: true,
          code: true,
          name: true,
          systemKey: true,
        },
      }),
      this.prisma.permission.findMany({
        where: { code: { in: normalizedCodes } },
        select: { id: true, code: true },
      }),
    ]);

    const roleIdByCode = new Map<string, string>();
    const customizedRoleIds = new Set<string>();
    for (const role of roles) {
      // "Customized" means an operator REMAPPED the role: its code no longer matches the
      // systemKey it was seeded under, so re-asserting the controller baseline would fight
      // that intent. It does NOT mean "carries a systemKey" or "already has permissions" —
      // prisma/seed.ts stamps a systemKey AND a permission set on every system role it
      // creates, so the previous `role.systemKey || _count.permissions > 0` test matched
      // every seeded role and this bootstrap silently granted nothing, ever. Modules absent
      // from seed.ts's hardcoded list (communication-hub, scim, positions, succession, ...)
      // therefore 403'd for every role, including SUPER_ADMIN.
      // ponytail: a baseline permission an operator deliberately revoked is re-added on the
      // next boot; distinguishing that from "never granted" needs a revocation marker on
      // RolePermission.
      if (role.systemKey && normalizeRoleCode(role.code) !== normalizeRoleCode(role.systemKey)) {
        customizedRoleIds.add(role.id);
      }
      roleIdByCode.set(getEffectiveRoleCode(role), role.id);
      roleIdByCode.set(normalizeRoleCode(role.code), role.id);
      roleIdByCode.set(normalizeRoleCode(role.name), role.id);
    }

    const permissionIdByCode = new Map(
      permissions.map(permission => [normalizePermissionCode(permission.code), permission.id])
    );

    // Collect every (roleId, permissionId) pair and insert in ONE createMany with
    // skipDuplicates. A per-row upsert loop here issues hundreds of sequential
    // statements inside the surrounding runAsSystem transaction; once the inferred
    // permissions are actually resolved (see getHandlerHttpMethod fix), that volume
    // overruns Prisma's interactive-transaction timeout (P2028) and crashes startup.
    const rolePermissionRows: Array<{ roleId: string; permissionId: string }> = [];
    for (const [roleCode, permissionCodes] of rolePermissionCodes.entries()) {
      const roleId = roleIdByCode.get(roleCode);
      if (!roleId) {
        continue;
      }
      if (customizedRoleIds.has(roleId)) {
        continue;
      }

      for (const permissionCode of permissionCodes) {
        const permissionId = permissionIdByCode.get(normalizePermissionCode(permissionCode));
        if (!permissionId) {
          continue;
        }
        rolePermissionRows.push({ roleId, permissionId });
      }
    }

    if (rolePermissionRows.length > 0) {
      await this.prisma.rolePermission.createMany({
        data: rolePermissionRows,
        skipDuplicates: true,
      });
    }

    await this.ensureUserAdminsCoverBaseline(roleIdByCode, customizedRoleIds);

    this.logger.log('Controller-derived access-control permissions verified');
  }

  private buildAccessMatrix() {
    const modules = new Set<string>();
    const rolePermissionCodes = new Map<string, Set<string>>();

    for (const moduleRef of this.modulesContainer.values()) {
      for (const controllerRef of moduleRef.controllers.values()) {
        const controller = controllerRef.metatype;
        if (!controller) {
          continue;
        }

        const moduleKey = resolvePermissionModuleKey(controller);
        if (!moduleKey) {
          continue;
        }
        modules.add(moduleKey);

        const controllerRoles = this.readMetadataArray<string>(ROLES_KEY, controller);
        const controllerPermissions = this.readMetadataArray<string>(PERMISSIONS_KEY, controller);

        for (const handlerName of Object.getOwnPropertyNames(controller.prototype || {})) {
          if (handlerName === 'constructor') {
            continue;
          }

          const handler = controller.prototype?.[handlerName];
          if (typeof handler !== 'function') {
            continue;
          }

          const httpMethod = getHandlerHttpMethod(handler);
          if (!httpMethod) {
            continue;
          }

          const routeRoles =
            this.readMetadataArray<string>(ROLES_KEY, handler) || controllerRoles || [];
          const explicitPermissions =
            this.readMetadataArray<string>(PERMISSIONS_KEY, handler) || controllerPermissions || [];
          const inferredAction = resolvePermissionAction(httpMethod, getHandlerRoutePath(handler));
          const permissionCodes =
            explicitPermissions.length > 0
              ? explicitPermissions.map(permission => normalizePermissionCode(permission))
              : routeRoles.length > 0 && inferredAction
                ? [`${moduleKey}:${inferredAction}`]
                : [];

          for (const permissionCode of permissionCodes) {
            const [permissionModule] = normalizePermissionCode(permissionCode).split(':');
            if (permissionModule) {
              modules.add(permissionModule);
            }
          }

          for (const role of routeRoles) {
            const normalizedRole = normalizeRoleCode(role);
            if (!normalizedRole) {
              continue;
            }

            const existing = rolePermissionCodes.get(normalizedRole) || new Set<string>();
            permissionCodes.forEach(permissionCode =>
              existing.add(normalizePermissionCode(permissionCode))
            );
            rolePermissionCodes.set(normalizedRole, existing);
          }
        }
      }
    }

    return {
      modules,
      rolePermissionCodes,
    };
  }

  private readMetadataArray<T>(key: string, target: object): T[] | undefined {
    const value = Reflect.getMetadata(key, target);
    return Array.isArray(value) ? (value as T[]) : undefined;
  }

  /**
   * Roles that may create users must hold at least the baseline role's permissions.
   *
   * UsersService applies a privilege ceiling: you may not grant a role carrying any
   * permission you do not hold yourself. The controller-derived matrix gave EMPLOYEE
   * read permissions on modules the admin roles never route to (documents, health,
   * sso, webhooks, ...), so HR_ADMIN and ADMIN each ended up NOT being supersets of
   * EMPLOYEE — and were therefore unable to create even a plain employee user. User
   * administration was effectively dead for every role except a platform-global
   * super admin.
   *
   * This grants the permission ROWS only. Route access is unaffected: RolesGuard
   * still gates every endpoint independently, so an admin does not gain reach into
   * a module merely by being able to hand out the baseline role.
   */
  /**
   * Roles that may create users must hold at least the baseline role's permissions.
   *
   * UsersService applies a privilege ceiling: you may not grant a role carrying any
   * permission you do not hold yourself. EMPLOYEE holds read permissions on modules
   * the admin roles never route to (documents, health, sso, webhooks, ...), so
   * HR_ADMIN and ADMIN were not supersets of EMPLOYEE and could not create even a
   * plain employee user — user administration was dead for every role except a
   * platform-global super admin.
   *
   * Reconciled against what the baseline role ACTUALLY HOLDS rather than against the
   * controller-derived matrix: a permission can predate the current decorators (or
   * come from the seed), and those are exactly the ones that tripped the ceiling.
   *
   * This inserts permission ROWS only. Route access is unaffected — RolesGuard still
   * gates every endpoint independently, so an admin gains no reach into a module
   * merely by being able to hand out the baseline role.
   */
  private async ensureUserAdminsCoverBaseline(
    roleIdByCode: Map<string, string>,
    customizedRoleIds: Set<string>
  ) {
    const baselineRoleId = roleIdByCode.get(BASELINE_ROLE_CODE);
    if (!baselineRoleId) {
      return;
    }

    const baselinePermissions = await this.prisma.rolePermission.findMany({
      where: { roleId: baselineRoleId },
      select: { permissionId: true },
    });
    if (baselinePermissions.length === 0) {
      return;
    }

    const targetRoleIds = USER_ADMIN_ROLE_CODES.map(code => roleIdByCode.get(code)).filter(
      (roleId): roleId is string => Boolean(roleId) && !customizedRoleIds.has(roleId as string)
    );
    if (targetRoleIds.length === 0) {
      return;
    }

    const rows = targetRoleIds.flatMap(roleId =>
      baselinePermissions.map(permission => ({ roleId, permissionId: permission.permissionId }))
    );

    await this.prisma.rolePermission.createMany({ data: rows, skipDuplicates: true });
  }

  private buildPermissionName(module: string, action: string) {
    return `${action.charAt(0).toUpperCase()}${action.slice(1)} ${module}`;
  }
}
