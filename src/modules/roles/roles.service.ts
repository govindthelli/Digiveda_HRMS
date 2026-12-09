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
    const { name, code, description, permissionIds } = createRoleDto;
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
          await this.replaceRolePermissions(tx, createdRole.id, permissionIds, actor);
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

    const { permissionIds, ...roleData } = updateRoleDto;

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
          await this.replaceRolePermissions(tx, id, permissionIds, actor);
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
      await this.replaceRolePermissions(tx, id, assignPermissionsDto.permissionIds, actor);
    });

    return this.findOne(id, actor);
  }

  private async replaceRolePermissions(
    tx: Prisma.TransactionClient | PrismaService,
    roleId: string,
    permissionIds: string[],
    actor: RoleActor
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

    await tx.rolePermission.createMany({
      data: uniquePermissionIds.map(permissionId => ({
        roleId,
        permissionId,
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
}
