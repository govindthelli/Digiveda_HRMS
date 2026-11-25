import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { AssignPermissionsDto } from './dto/assign-permissions.dto';
import { getEffectiveRoleCode } from '../../common/utils/access-control.util';

type RoleActor = {
  id?: string;
  companyId?: string;
  roleCode?: string;
  isSuperAdmin?: boolean;
};

@Injectable()
export class RolesService {
  constructor(private prisma: PrismaService) {}

  async create(createRoleDto: CreateRoleDto, actor: RoleActor = {}) {
    const { name, code, description, permissionIds, permissionScopes } = createRoleDto;
    const companyId = this.requireWritableCompanyId(actor);

    // Check if role code already exists
    const existingRole = await this.prisma.role.findFirst({
      where: {
        companyId,
        OR: [{ name }, { code }],
      },
    });

    if (existingRole) {
      throw new ConflictException('Role with this name or code already exists');
    }

    try {
      const role = await this.prisma.$transaction(async tx => {
        const createdRole = await tx.role.create({
          data: {
            name,
            code,
            description,
            isSystem: false,
            companyId,
          },
          select: {
            id: true,
          },
        });

        if (permissionIds !== undefined) {
          await this.replaceRolePermissions(tx, createdRole.id, permissionIds, actor, {
            permissionScopes,
          });
        }

        return createdRole;
      });

      return this.findOne(role.id, actor);
    } catch (error) {
      this.handleRoleConstraintError(error);
      throw error;
    }
  }

  async findAll(actor: RoleActor = {}) {
    const roles = await this.prisma.role.findMany({
      where: {
        ...this.buildReadableRoleScope(actor),
      },
      orderBy: { name: 'asc' },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        _count: {
          select: { users: true },
        },
        permissions: {
          include: {
            permission: true,
          },
        },
      },
    });

    return roles.map(role => this.decorateRoleResponse(role));
  }

  async findOne(id: string, actor: RoleActor = {}) {
    const role = await this.prisma.role.findFirst({
      where: {
        id,
        ...this.buildReadableRoleScope(actor),
      },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        permissions: {
          include: {
            permission: true,
          },
        },
        _count: {
          select: { users: true },
        },
      },
    });

    if (!role) {
      throw new NotFoundException('Role not found');
    }

    return this.decorateRoleResponse(role);
  }

  async update(id: string, updateRoleDto: UpdateRoleDto, actor: RoleActor = {}) {
    const role = await this.requireMutableRole(id, actor);

    if (updateRoleDto.isActive === false && this.isEffectiveSuperAdminRole(role)) {
      await this.assertSuperAdminAccessRemains(id);
    }

    // Check uniqueness if name or code is being updated
    if (updateRoleDto.name || updateRoleDto.code) {
      const uniquenessChecks = [
        updateRoleDto.name ? { name: updateRoleDto.name } : undefined,
        updateRoleDto.code ? { code: updateRoleDto.code } : undefined,
      ].filter(Boolean) as Array<{ name: string } | { code: string }>;

      const existingRole = await this.prisma.role.findFirst({
        where: {
          companyId: role.companyId,
          OR: uniquenessChecks,
          NOT: { id },
        },
      });

      if (existingRole) {
        throw new ConflictException('Role with this name or code already exists');
      }
    }

    const { permissionIds, permissionScopes, ...roleData } = updateRoleDto;

    try {
      await this.prisma.$transaction(async tx => {
        const updatePayload = Object.fromEntries(
          Object.entries(roleData).filter(([, value]) => value !== undefined)
        );

        if (Object.keys(updatePayload).length > 0) {
          await tx.role.update({
            where: { id },
            data: updatePayload,
          });
        }

        if (permissionIds !== undefined) {
          await this.replaceRolePermissions(tx, id, permissionIds, actor, { permissionScopes });
        }
      });
    } catch (error) {
      this.handleRoleConstraintError(error);
      throw error;
    }

    return this.findOne(id, actor);
  }

  async remove(id: string, actor: RoleActor = {}) {
    const role = await this.requireMutableRole(id, actor, {
      _count: { select: { users: true } },
    });

    if (role.isSystem) {
      throw new BadRequestException('Cannot delete system roles');
    }

    if (role._count.users > 0) {
      throw new BadRequestException('Cannot delete role with assigned users');
    }

    await this.prisma.role.delete({ where: { id } });

    return { message: 'Role deleted successfully' };
  }

  async getAllPermissions() {
    return this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });
  }

  async getPermissionsByModule() {
    const permissions = await this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });

    // Group by module
    const grouped = permissions.reduce(
      (acc, permission) => {
        if (!acc[permission.module]) {
          acc[permission.module] = [];
        }
        acc[permission.module].push(permission);
        return acc;
      },
      {} as Record<string, typeof permissions>
    );

    return grouped;
  }

  async assignPermissions(
    id: string,
    assignPermissionsDto: AssignPermissionsDto,
    actor: RoleActor = {}
  ) {
    await this.prisma.$transaction(async tx => {
      await this.requireMutableRole(id, actor, undefined, tx);
      await this.replaceRolePermissions(
        tx,
        id,
        assignPermissionsDto.permissionIds,
        actor,
        assignPermissionsDto
      );
    });

    return this.findOne(id, actor);
  }

  private async replaceRolePermissions(
    tx: Prisma.TransactionClient | PrismaService,
    roleId: string,
    permissionIds: string[],
    actor: RoleActor,
    scopeSource?: {
      grants?: Array<{ permissionId: string; scope?: string }>;
      permissionScopes?: Record<string, string>;
    }
  ) {
    const uniquePermissionIds = Array.from(new Set(permissionIds));
    if (uniquePermissionIds.length > 0) {
      const permissions = await tx.permission.findMany({
        where: { id: { in: uniquePermissionIds } },
        select: { id: true },
      });

      if (permissions.length !== uniquePermissionIds.length) {
        throw new BadRequestException('One or more permissions not found');
      }

      // Privilege ceiling: a non-super-admin actor may only grant permissions
      // that are a subset of their own effective permissions — they cannot mint
      // a role more privileged than themselves (no amplification).
      await this.assertActorMayGrantPermissions(tx, actor, uniquePermissionIds);
    }

    await tx.rolePermission.deleteMany({
      where: { roleId },
    });

    if (uniquePermissionIds.length === 0) {
      return;
    }

    const scopeByPermission = new Map<string, string>();
    for (const grant of scopeSource?.grants || []) {
      if (grant.permissionId && grant.scope) {
        scopeByPermission.set(grant.permissionId, grant.scope);
      }
    }
    for (const [permissionId, scope] of Object.entries(scopeSource?.permissionScopes || {})) {
      scopeByPermission.set(permissionId, scope);
    }

    await tx.rolePermission.createMany({
      data: uniquePermissionIds.map(permissionId => ({
        roleId,
        permissionId,
        scope: (scopeByPermission.get(permissionId) || 'COMPANY') as
          | 'OWN'
          | 'TEAM'
          | 'DEPARTMENT'
          | 'LOCATION'
          | 'COMPANY',
      })),
    });
  }

  private async assertActorMayGrantPermissions(
    tx: Prisma.TransactionClient | PrismaService,
    actor: RoleActor,
    permissionIds: string[]
  ) {
    // Super-admins (cross-tenant) hold every permission implicitly.
    if (actor.isSuperAdmin) {
      return;
    }

    const actorPermissionIds = await this.getActorEffectivePermissionIds(tx, actor.id);
    const escalating = permissionIds.filter(id => !actorPermissionIds.has(id));
    if (escalating.length > 0) {
      throw new ForbiddenException(
        'You cannot grant permissions beyond your own effective permissions'
      );
    }
  }

  private async getActorEffectivePermissionIds(
    tx: Prisma.TransactionClient | PrismaService,
    actorId?: string
  ): Promise<Set<string>> {
    if (!actorId) {
      return new Set<string>();
    }

    const actorUser = await tx.user.findUnique({
      where: { id: actorId },
      select: {
        role: {
          select: {
            permissions: { select: { permissionId: true } },
          },
        },
      },
    });

    return new Set((actorUser?.role?.permissions ?? []).map(rp => rp.permissionId));
  }

  private handleRoleConstraintError(error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Role with this name or code already exists');
    }
  }

  private decorateRoleResponse<T extends { code?: string | null; systemKey?: string | null }>(
    role: T
  ) {
    return {
      ...role,
      effectiveCode: getEffectiveRoleCode(role),
    };
  }

  private isEffectiveSuperAdminRole(role: { code?: string | null; systemKey?: string | null }) {
    return getEffectiveRoleCode(role) === 'SUPER_ADMIN';
  }

  private async assertSuperAdminAccessRemains(roleIdBeingDisabled: string) {
    const activeUsersOnRole = await this.prisma.user.count({
      where: {
        isActive: true,
        roleId: roleIdBeingDisabled,
      },
    });

    if (activeUsersOnRole === 0) {
      return;
    }

    const remainingActiveSuperAdmins = await this.prisma.user.count({
      where: {
        isActive: true,
        roleId: { not: roleIdBeingDisabled },
        role: {
          is: {
            isActive: true,
            OR: [{ systemKey: 'SUPER_ADMIN' }, { systemKey: null, code: 'SUPER_ADMIN' }],
          },
        },
      },
    });

    if (remainingActiveSuperAdmins === 0) {
      throw new BadRequestException('Cannot deactivate the last active SUPER_ADMIN role');
    }
  }

  private buildReadableRoleScope(actor: RoleActor) {
    if (actor.isSuperAdmin && !actor.companyId) {
      return {};
    }

    const companyId = this.resolveReadableCompanyId(actor);
    if (!companyId) {
      return {
        companyId: null,
        isSystem: true,
      };
    }

    return {
      OR: [{ companyId }, { companyId: null, isSystem: true }],
    };
  }

  private resolveReadableCompanyId(actor: RoleActor) {
    const companyId = String(actor.companyId || '').trim();
    if (companyId) {
      return companyId;
    }
    return undefined;
  }

  private requireWritableCompanyId(actor: RoleActor) {
    const companyId = this.resolveReadableCompanyId(actor);
    if (companyId) {
      return companyId;
    }

    if (actor.isSuperAdmin) {
      throw new BadRequestException('Company context is required to create tenant roles');
    }

    throw new BadRequestException('Company context is required');
  }

  private async requireMutableRole(
    id: string,
    actor: RoleActor,
    include?: Prisma.RoleInclude,
    tx: Prisma.TransactionClient | PrismaService = this.prisma
  ): Promise<any> {
    const role = await tx.role.findFirst({
      where: {
        id,
        ...this.buildMutableRoleScope(actor),
      },
      include,
    });

    if (!role) {
      throw new NotFoundException('Role not found');
    }

    return role;
  }

  private buildMutableRoleScope(actor: RoleActor) {
    if (actor.isSuperAdmin) {
      return {};
    }

    const companyId = this.resolveReadableCompanyId(actor);
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }

    return {
      OR: [{ companyId }, { companyId: null, isSystem: true }],
    };
  }

  async listRoleAssignments(actor: RoleActor = {}) {
    const companyId = this.requireWritableCompanyId(actor);
    return this.prisma.userRoleAssignment.findMany({
      where: { companyId },
      include: {
        user: { select: { id: true, email: true } },
        role: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async assignExtraRole(
    dto: {
      userId: string;
      roleId: string;
      startsAt?: string;
      endsAt?: string;
      reason?: string;
    },
    actor: RoleActor = {}
  ) {
    const companyId = this.requireWritableCompanyId(actor);
    await this.requireMutableRole(dto.roleId, actor);
    const user = await this.prisma.user.findFirst({
      where: { id: dto.userId, ...(companyId ? { companyId } : {}) },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return this.prisma.userRoleAssignment.create({
      data: {
        userId: dto.userId,
        roleId: dto.roleId,
        companyId,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : new Date(),
        endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
        assignedById: actor.id,
        reason: dto.reason,
      },
    });
  }

  async revokeExtraRole(assignmentId: string, actor: RoleActor = {}) {
    const companyId = this.requireWritableCompanyId(actor);
    const assignment = await this.prisma.userRoleAssignment.findFirst({
      where: { id: assignmentId, companyId },
    });
    if (!assignment) {
      throw new NotFoundException('Role assignment not found');
    }
    return this.prisma.userRoleAssignment.update({
      where: { id: assignmentId },
      data: { isActive: false, endsAt: new Date() },
    });
  }

  async listDelegations(actor: RoleActor = {}) {
    const companyId = this.requireWritableCompanyId(actor);
    return this.prisma.roleDelegation.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async createDelegation(
    dto: {
      granteeUserId: string;
      roleId?: string;
      permissionId?: string;
      startsAt: string;
      endsAt: string;
      reason?: string;
    },
    actor: RoleActor = {}
  ) {
    const companyId = this.requireWritableCompanyId(actor);
    if (!dto.roleId && !dto.permissionId) {
      throw new BadRequestException('roleId or permissionId is required');
    }
    if (!actor.id) {
      throw new BadRequestException('Actor is required');
    }
    return this.prisma.roleDelegation.create({
      data: {
        grantorUserId: actor.id,
        granteeUserId: dto.granteeUserId,
        roleId: dto.roleId,
        permissionId: dto.permissionId,
        companyId,
        startsAt: new Date(dto.startsAt),
        endsAt: new Date(dto.endsAt),
        reason: dto.reason,
      },
    });
  }

  async revokeDelegation(delegationId: string, actor: RoleActor = {}) {
    const companyId = this.requireWritableCompanyId(actor);
    const delegation = await this.prisma.roleDelegation.findFirst({
      where: { id: delegationId, companyId },
    });
    if (!delegation) {
      throw new NotFoundException('Delegation not found');
    }
    return this.prisma.roleDelegation.update({
      where: { id: delegationId },
      data: { isActive: false },
    });
  }
}
