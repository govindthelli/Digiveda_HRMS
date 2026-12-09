import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma';
import { getEffectiveRoleCode } from '../../common/utils/access-control.util';
import {
  buildEmployeeContactContainsClauses,
  matchesAnyEmployeeContactSearch,
} from '../../common/utils/employee-contact-search.util';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';

type UserActor = {
  id?: string;
  companyId?: string;
  roleCode?: string;
  isSuperAdmin?: boolean;
};

/**
 * Role codes that may NEVER be assigned by a non-super-admin actor, regardless
 * of company scoping — these grant cross-tenant or full administrative power.
 */
const PRIVILEGED_ROLE_CODES = new Set(['SUPER_ADMIN', 'ADMIN']);

type SecurityPolicy = {
  minPasswordLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  passwordExpiryDays: number;
  passwordHistoryCount: number;
};

type ScopedUserContext = {
  id: string;
  email: string;
  isActive?: boolean;
  isVerified?: boolean;
  password?: string;
  passwordHistory?: unknown;
  employee?: {
    id: string;
    companyId: string;
    workEmail?: string | null;
  } | null;
};

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private adminConfigService: AdminConfigService
  ) {}

  async create(createUserDto: CreateUserDto, actor: UserActor = {}) {
    const { email, password, roleId, employeeId } = createUserDto;
    const normalizedEmail = this.normalizeEmail(email);

    const employee = await this.requireAssignableEmployee(
      employeeId,
      actor,
      createUserDto.companyId
    );
    const existingUser = await this.prisma.user.findFirst({
      where: { email: normalizedEmail, companyId: employee.companyId },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictException('Email already exists in this company');
    }

    await this.assertRoleExists(roleId, employee.companyId, actor);
    await this.assertPasswordMeetsPolicy(password, employee.companyId);

    const hashedPassword = await bcrypt.hash(password, 12);
    const passwordChangedAt = new Date();

    try {
      const created = await this.prisma.$transaction(async tx => {
        const user = await tx.user.create({
          data: {
            email: normalizedEmail,
            password: hashedPassword,
            passwordChangedAt,
            passwordHistory: [],
            roleId,
            companyId: employee.companyId,
          },
          select: {
            id: true,
          },
        });

        await tx.employee.update({
          where: { id: employee.id },
          data: {
            userId: user.id,
            ...(employee.workEmail ? {} : { workEmail: normalizedEmail }),
          },
        });

        return user;
      });

      return this.findOne(created.id, actor);
    } catch (error) {
      this.handleUserIdentityConstraintError(error);
      throw error;
    }
  }

  async findAll(paginationDto: PaginationDto, actor: UserActor = {}) {
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = paginationDto;
    const skip = (page - 1) * limit;
    const scopeWhere = this.buildCompanyScopedWhere(actor);
    const normalizedSortBy = this.resolveAllowedSortField(sortBy);
    const normalizedSortOrder = this.resolveAllowedSortOrder(sortOrder);

    const searchWhere = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' as const } },
            { employee: { firstName: { contains: search, mode: 'insensitive' as const } } },
            { employee: { lastName: { contains: search, mode: 'insensitive' as const } } },
            { employee: { employeeCode: { contains: search, mode: 'insensitive' as const } } },
          ],
        }
      : {};

    const where = {
      ...scopeWhere,
      ...searchWhere,
    };

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [normalizedSortBy]: normalizedSortOrder },
        select: {
          id: true,
          email: true,
          isActive: true,
          isVerified: true,
          lastLoginAt: true,
          createdAt: true,
          role: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
              companyId: true,
              company: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return new PaginatedResponseDto(users, total, page, limit);
  }

  async findAssignableEmployees(actor: UserActor = {}, search?: string) {
    const companyWhere = this.buildEmployeeCompanyScope(actor);
    const searchTerm = String(search || '').trim();

    if (searchTerm) {
      const matchedIds = new Set<string>();
      const nonContactMatches = await this.prisma.employee.findMany({
        where: {
          ...companyWhere,
          userId: null,
          isActive: true,
          OR: [
            { firstName: { contains: searchTerm, mode: 'insensitive' as const } },
            { lastName: { contains: searchTerm, mode: 'insensitive' as const } },
            { employeeCode: { contains: searchTerm, mode: 'insensitive' as const } },
          ],
        },
        select: { id: true },
      });
      for (const row of nonContactMatches) {
        matchedIds.add(row.id);
      }

      const contactClauses = buildEmployeeContactContainsClauses(searchTerm, [
        'workEmail',
        'personalEmail',
      ]);
      if (contactClauses.length > 0) {
        const contactMatches = await this.prisma.employee.findMany({
          where: {
            ...companyWhere,
            userId: null,
            isActive: true,
            OR: contactClauses as Prisma.EmployeeWhereInput[],
          },
          select: {
            id: true,
            workEmail: true,
            personalEmail: true,
            mobileWork: true,
            mobilePersonal: true,
          },
        });
        for (const row of contactMatches) {
          if (matchesAnyEmployeeContactSearch(row, searchTerm, ['workEmail', 'personalEmail'])) {
            matchedIds.add(row.id);
          }
        }
      }

      if (matchedIds.size === 0) {
        return [];
      }

      return this.prisma.employee.findMany({
        where: {
          ...companyWhere,
          userId: null,
          isActive: true,
          id: { in: [...matchedIds] },
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          companyId: true,
          workEmail: true,
          personalEmail: true,
          company: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: 500,
      });
    }

    return this.prisma.employee.findMany({
      where: {
        ...companyWhere,
        userId: null,
        isActive: true,
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        companyId: true,
        workEmail: true,
        personalEmail: true,
        company: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 500,
    });
  }

  async findOne(id: string, actor: UserActor = {}) {
    const user = await this.prisma.user.findFirst({
      where: {
        id,
        ...this.buildCompanyScopedWhere(actor),
      },
      select: {
        id: true,
        email: true,
        isActive: true,
        isVerified: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        role: {
          select: {
            id: true,
            name: true,
            code: true,
            permissions: {
              select: {
                permission: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    module: true,
                    action: true,
                  },
                },
              },
            },
          },
        },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
            profilePhoto: true,
            company: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto, actor: UserActor = {}) {
    const user = await this.requireScopedUser(id, actor, {
      id: true,
      email: true,
      companyId: true,
      roleId: true,
      isActive: true,
      employee: {
        select: {
          id: true,
          companyId: true,
          workEmail: true,
        },
      },
    });

    await this.assertSuperAdminTargetManagedBySelf(actor, user.id);

    if (updateUserDto.isActive !== undefined && updateUserDto.isActive !== user.isActive) {
      // Mirror the dedicated status/delete routes: a non-super-admin must not be
      // able to change their own active status via the generic update path.
      this.assertNotSelf(actor, user.id);
    }

    if (updateUserDto.email && updateUserDto.email !== user.email) {
      const normalizedEmail = this.normalizeEmail(updateUserDto.email);
      const scopedCompanyId = user.companyId ?? user.employee?.companyId ?? null;
      const existingUser = await this.prisma.user.findFirst({
        where: { email: normalizedEmail, companyId: scopedCompanyId },
        select: { id: true },
      });
      if (existingUser) {
        throw new ConflictException('Email already exists in this company');
      }
    }

    if (updateUserDto.roleId && updateUserDto.roleId !== user.roleId) {
      // Prevent an actor from elevating (or otherwise mutating) their own role.
      this.assertNotSelf(actor, user.id);
      await this.assertRoleExists(
        updateUserDto.roleId,
        user.companyId ?? user.employee?.companyId,
        actor
      );
    }

    try {
      await this.prisma.$transaction(async tx => {
        const userUpdateData = Object.fromEntries(
          Object.entries(updateUserDto).filter(([, value]) => value !== undefined)
        );
        if (typeof userUpdateData.email === 'string') {
          userUpdateData.email = this.normalizeEmail(userUpdateData.email);
        }

        await tx.user.update({
          where: { id },
          data: userUpdateData,
        });

        if (
          updateUserDto.email &&
          user.employee &&
          (!user.employee.workEmail ||
            user.employee.workEmail.toLowerCase() === user.email.toLowerCase())
        ) {
          await tx.employee.update({
            where: { id: user.employee.id },
            data: {
              workEmail: updateUserDto.email,
            },
          });
        }
      });
    } catch (error) {
      this.handleUserIdentityConstraintError(error);
      throw error;
    }

    return this.findOne(id, actor);
  }

  private resolveAllowedSortField(sortBy: string) {
    const allowedSortFields = new Set([
      'createdAt',
      'updatedAt',
      'email',
      'lastLoginAt',
      'isActive',
    ]);
    if (allowedSortFields.has(sortBy)) {
      return sortBy;
    }

    throw new BadRequestException(
      `Unsupported sortBy value. Allowed values: ${Array.from(allowedSortFields).join(', ')}`
    );
  }

  private resolveAllowedSortOrder(sortOrder: string) {
    const normalizedSortOrder = String(sortOrder || '').toLowerCase();
    if (normalizedSortOrder === 'asc' || normalizedSortOrder === 'desc') {
      return normalizedSortOrder as 'asc' | 'desc';
    }

    throw new BadRequestException('Unsupported sortOrder value. Allowed values: asc, desc');
  }

  private handleUserIdentityConstraintError(error: unknown): void {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return;
    }

    if (error.code === 'P2002') {
      throw new ConflictException('Email already exists in this company');
    }
  }

  async remove(id: string, actor: UserActor = {}) {
    const user = await this.requireScopedUser(id, actor, {
      id: true,
    });

    this.assertNotSelf(actor, user.id);
    await this.assertSuperAdminTargetManagedBySelf(actor, user.id);

    await this.prisma.user.update({
      where: { id },
      data: { isActive: false },
    });

    return { message: 'User deactivated successfully' };
  }

  async changePassword(id: string, changePasswordDto: ChangePasswordDto, actor: UserActor = {}) {
    if (actor.id && actor.id !== id && !actor.isSuperAdmin) {
      throw new ForbiddenException('You can only change your own password');
    }

    const { currentPassword, newPassword } = changePasswordDto;
    const user = await this.requireScopedUser(id, actor, {
      id: true,
      companyId: true,
      password: true,
      passwordHistory: true,
      employee: {
        select: {
          companyId: true,
        },
      },
    });

    const isPasswordValid = await bcrypt.compare(currentPassword, user.password as string);
    if (!isPasswordValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    const scopedCompanyId = user.companyId ?? user.employee?.companyId;
    const policy = await this.getResolvedSecurityPolicy(scopedCompanyId);
    await this.assertPasswordMeetsPolicy(newPassword, scopedCompanyId, [
      user.password as string,
      ...this.normalizePasswordHistory(user.passwordHistory),
    ]);

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await this.prisma.user.update({
      where: { id },
      data: {
        password: hashedPassword,
        passwordChangedAt: new Date(),
        passwordHistory: this.buildNextPasswordHistory(
          user.password as string,
          user.passwordHistory,
          policy.passwordHistoryCount
        ),
      },
    });

    await this.prisma.refreshToken.updateMany({
      where: { userId: id },
      data: { isRevoked: true },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: scopedCompanyId,
        userId: actor.id ?? id,
        action: 'PASSWORD_CHANGED',
        module: 'USERS',
        entityId: id,
        entityType: 'USER',
        newValue: {
          passwordChangedAt: new Date().toISOString(),
          tokensRevoked: true,
        },
      },
    });

    return { message: 'Password changed successfully' };
  }

  async toggleStatus(id: string, actor: UserActor = {}) {
    const user = await this.requireScopedUser(id, actor, {
      id: true,
      email: true,
      isActive: true,
    });

    this.assertNotSelf(actor, user.id);
    await this.assertSuperAdminTargetManagedBySelf(actor, user.id);

    return this.prisma.user.update({
      where: { id },
      data: { isActive: !user.isActive },
      select: {
        id: true,
        email: true,
        isActive: true,
      },
    });
  }

  private async requireAssignableEmployee(
    employeeId: string,
    actor: UserActor,
    explicitCompanyId?: string
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        ...this.buildEmployeeCompanyScope(actor, explicitCompanyId),
      },
      select: {
        id: true,
        companyId: true,
        userId: true,
        workEmail: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found in company context');
    }

    if (employee.userId) {
      throw new ConflictException('Selected employee already has a user account');
    }

    return employee;
  }

  private async requireScopedUser<TSelect extends Record<string, unknown>>(
    id: string,
    actor: UserActor,
    select: TSelect
  ): Promise<TSelect extends never ? never : ScopedUserContext & any> {
    const user = await this.prisma.user.findFirst({
      where: {
        id,
        ...this.buildCompanyScopedWhere(actor),
      },
      select,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user as ScopedUserContext & any;
  }

  private buildCompanyScopedWhere(actor: UserActor) {
    const companyId = this.resolveScopedCompanyId(actor);
    if (!companyId) {
      return {};
    }

    return {
      OR: [
        { companyId },
        {
          employee: {
            companyId,
          },
        },
      ],
    };
  }

  private buildEmployeeCompanyScope(actor: UserActor, explicitCompanyId?: string) {
    if (actor.isSuperAdmin && explicitCompanyId && explicitCompanyId.trim()) {
      return { companyId: explicitCompanyId.trim() };
    }

    const companyId = this.resolveScopedCompanyId(actor);
    if (!companyId) {
      return {};
    }

    return { companyId };
  }

  private resolveScopedCompanyId(actor: UserActor) {
    const companyId = String(actor.companyId || '').trim();
    if (companyId) {
      return companyId;
    }

    if (actor.isSuperAdmin) {
      return undefined;
    }

    throw new BadRequestException('Company context is required');
  }

  private async assertRoleExists(
    roleId: string,
    companyId: string | null | undefined,
    actor: UserActor
  ) {
    // Super-admins may read any role record (system or tenant). A tenant actor
    // may only resolve a system role or a role inside their own company.
    const allowedRoleScopes = actor.isSuperAdmin
      ? undefined
      : [
          {
            companyId: null,
            isSystem: true,
          },
          ...(companyId
            ? [
                {
                  companyId,
                },
              ]
            : []),
        ];
    const role = await this.prisma.role.findFirst({
      where: {
        id: roleId,
        ...(allowedRoleScopes ? { OR: allowedRoleScopes } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        systemKey: true,
        isSystem: true,
        companyId: true,
        permissions: { select: { permission: { select: { code: true } } } },
      },
    });

    if (!role) {
      throw new NotFoundException('Role not found');
    }

    // Only the PLATFORM-GLOBAL super admin bypasses the guards below. Deliberately
    // NOT widened to `actor.roleCode === 'SUPER_ADMIN'`: deriving super-admin powers
    // from the role code instead of the vetted isSuperAdmin flag is the service-layer
    // short-circuit that produced a cross-tenant breach here before. A tenant-bound
    // SUPER_ADMIN does not need it — it holds a superset of the other roles'
    // permissions, so it clears the (b) ceiling on its own for every role it may grant.
    if (actor.isSuperAdmin) {
      return;
    }

    // (a) A non-super-admin must never be able to grant a privileged role code.
    // NOTE: every seeded role is a system record (isSystem true, companyId null), so a
    // blanket veto on system roles left NO assignable role at all and made user creation
    // impossible for every tenant actor. The privileged-code list plus the (b) permission
    // ceiling below is what bounds a tenant actor; a role belonging to another company is
    // already excluded by the `allowedRoleScopes` lookup above.
    // Match on the EFFECTIVE code (systemKey wins over code), because that is what
    // RolesGuard/PermissionsGuard will treat the assignee as. A seeded role whose code was
    // remapped -- code 'HELPER', systemKey 'SUPER_ADMIN' -- is still a super-admin role, and
    // checking the raw `code` here would hand it out.
    const targetCode = getEffectiveRoleCode(role);
    if (PRIVILEGED_ROLE_CODES.has(targetCode)) {
      throw new ForbiddenException('You are not allowed to assign this role');
    }

    // (b) Privilege ceiling — the target role may not grant any permission the
    // actor does not already hold (no amplification beyond the actor's own
    // effective permission set).
    const actorPermissions = await this.getActorEffectivePermissionCodes(actor.id);
    const targetPermissions = role.permissions.map(rp => rp.permission.code);
    const escalating = targetPermissions.filter(code => !actorPermissions.has(code));
    if (escalating.length > 0) {
      throw new ForbiddenException('You cannot assign a role with permissions beyond your own');
    }
  }

  private async getActorEffectivePermissionCodes(actorId?: string): Promise<Set<string>> {
    if (!actorId) {
      return new Set<string>();
    }

    const actorUser = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });

    return new Set((actorUser?.role?.permissions ?? []).map(rp => rp.permission.code));
  }

  private async assertSuperAdminTargetManagedBySelf(actor: UserActor, targetUserId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { role: { select: { code: true, systemKey: true } } },
    });
    const targetCode = target?.role ? getEffectiveRoleCode(target.role) : '';
    if (targetCode === 'SUPER_ADMIN' && !actor.isSuperAdmin && actor.roleCode !== 'SUPER_ADMIN') {
      throw new ForbiddenException('A Super Admin account can only be managed by itself');
    }
  }

  private assertNotSelf(actor: UserActor, targetUserId: string) {
    if (actor.id && actor.id === targetUserId && !actor.isSuperAdmin) {
      throw new BadRequestException(
        'You cannot modify your own active status from user administration'
      );
    }
  }

  private async getResolvedSecurityPolicy(companyId?: string | null): Promise<SecurityPolicy> {
    const defaults = await Promise.resolve(this.adminConfigService.getDefaultSecurityPolicy());
    const scopedPolicy = companyId
      ? await this.adminConfigService.getSecurityPolicy(companyId)
      : defaults;
    const policy = {
      ...defaults,
      ...scopedPolicy,
    };

    return {
      minPasswordLength: Number(policy.minPasswordLength),
      requireUppercase: Boolean(policy.requireUppercase),
      requireLowercase: Boolean(policy.requireLowercase),
      requireNumber: Boolean(policy.requireNumber),
      requireSpecial: Boolean(policy.requireSpecial),
      passwordExpiryDays: Number(policy.passwordExpiryDays),
      passwordHistoryCount: Number(policy.passwordHistoryCount),
    };
  }

  private async assertPasswordMeetsPolicy(
    password: string,
    companyId?: string | null,
    previousHashes: string[] = []
  ) {
    const policy = await this.getResolvedSecurityPolicy(companyId);

    const checks = [
      {
        valid: password.length >= policy.minPasswordLength,
        message: `Password must be at least ${policy.minPasswordLength} characters long`,
      },
      {
        valid: !policy.requireUppercase || /[A-Z]/.test(password),
        message: 'Password must contain at least one uppercase character',
      },
      {
        valid: !policy.requireLowercase || /[a-z]/.test(password),
        message: 'Password must contain at least one lowercase character',
      },
      {
        valid: !policy.requireNumber || /\d/.test(password),
        message: 'Password must contain at least one number',
      },
      {
        valid: !policy.requireSpecial || /[^A-Za-z0-9]/.test(password),
        message: 'Password must contain at least one special character',
      },
    ];

    const failure = checks.find(entry => !entry.valid);
    if (failure) {
      throw new BadRequestException(failure.message);
    }

    if (policy.passwordHistoryCount <= 0 || previousHashes.length === 0) {
      return;
    }

    for (const hash of previousHashes.slice(0, policy.passwordHistoryCount + 1)) {
      if (await bcrypt.compare(password, hash)) {
        throw new BadRequestException(
          `Password cannot match any of the last ${policy.passwordHistoryCount} passwords`
        );
      }
    }
  }

  private normalizePasswordHistory(raw: unknown): string[] {
    if (!Array.isArray(raw)) {
      return [];
    }

    return raw
      .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(entry => entry.length > 0);
  }

  private buildNextPasswordHistory(currentHash: string, rawHistory: unknown, maxHistory: number) {
    if (maxHistory <= 0) {
      return [];
    }

    return [currentHash, ...this.normalizePasswordHistory(rawHistory)].slice(0, maxHistory);
  }

  private normalizeEmail(email: string) {
    return String(email || '')
      .trim()
      .toLowerCase();
  }
}
