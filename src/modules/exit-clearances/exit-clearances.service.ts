import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { UpdateClearanceDto, AddClearanceItemDto, UpdateClearanceItemDto } from './dto';
import {
  Prisma,
  ClearanceStatus,
  ClearanceDepartment,
  ExitClearanceItemStatus,
} from '@prisma/client';

// Server-side page-size cap so a client-supplied `take` cannot request an
// unbounded result set.
const MAX_PAGE_SIZE = 100;

// HR/super-admin roles administer offboarding and may clear any department.
const ALL_DEPARTMENT_CLEARANCE_ROLES = new Set(['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER']);

// Roles that are only authorized for a specific clearance department. A plain
// line MANAGER may sign off the MANAGER (reporting-manager) clearance only — not
// IT/FINANCE/HR/ADMIN clearances they have no responsibility for. FINANCE_ADMIN
// may sign off the FINANCE clearance only (offboarding-security-fixes Q2); it
// reaches this check through `PUT /payroll/fnf/clearances/:id`. The
// `/exit-clearances` controller @Roles still exclude FINANCE_ADMIN.
const ROLE_CLEARANCE_DEPARTMENTS: Record<string, ClearanceDepartment> = {
  MANAGER: ClearanceDepartment.MANAGER,
  FINANCE_ADMIN: ClearanceDepartment.FINANCE,
};

// Allowed clearance status transitions. CLEARED / NOT_APPLICABLE are terminal so
// a cleared item cannot be silently reverted to PENDING/IN_PROGRESS.
const CLEARANCE_STATUS_TRANSITIONS: Record<ClearanceStatus, ClearanceStatus[]> = {
  [ClearanceStatus.PENDING]: [
    ClearanceStatus.IN_PROGRESS,
    ClearanceStatus.CLEARED,
    ClearanceStatus.NOT_APPLICABLE,
  ],
  [ClearanceStatus.IN_PROGRESS]: [ClearanceStatus.CLEARED, ClearanceStatus.NOT_APPLICABLE],
  [ClearanceStatus.CLEARED]: [],
  [ClearanceStatus.NOT_APPLICABLE]: [],
};

@Injectable()
export class ExitClearancesService {
  constructor(private prisma: PrismaService) {}

  // Clamp a client-supplied page size to [1, MAX_PAGE_SIZE]; default to the cap
  // when unspecified or invalid.
  private clampTake(take?: number): number {
    if (take === undefined || Number.isNaN(take) || take <= 0) {
      return MAX_PAGE_SIZE;
    }
    return Math.min(Math.floor(take), MAX_PAGE_SIZE);
  }

  /**
   * Authorize the actor to act on a clearance for `department`. HR/super-admin
   * may act on any department; a department-scoped role (e.g. MANAGER) may only
   * act on its own department's clearance. Prevents any manager from clearing an
   * arbitrary department (IT/FINANCE/HR/ADMIN) they are not responsible for.
   */
  private assertDepartmentAuthorized(department: ClearanceDepartment, roleCode?: string) {
    const normalizedRole = String(roleCode || '')
      .trim()
      .toUpperCase();

    if (ALL_DEPARTMENT_CLEARANCE_ROLES.has(normalizedRole)) {
      return;
    }

    if (ROLE_CLEARANCE_DEPARTMENTS[normalizedRole] === department) {
      return;
    }

    throw new ForbiddenException(
      `You are not authorized to action ${department} clearances`
    );
  }

  /** Validate a clearance status transition against the allowed state machine. */
  private assertValidStatusTransition(from: ClearanceStatus, to: ClearanceStatus) {
    if (from === to) {
      return;
    }
    if (!CLEARANCE_STATUS_TRANSITIONS[from]?.includes(to)) {
      throw new BadRequestException(
        `Cannot change clearance status from ${from} to ${to}`
      );
    }
  }

  // ExitClearance/ExitClearanceItem have no own companyId column and are NOT
  // covered by the tenant-isolation middleware. We therefore scope every query
  // through the resignation -> employee relation. A non-null companyId restricts
  // results to that tenant; null (super-admin / internal callers) means no scope
  // filter.

  async findAll(params: {
    skip?: number;
    take?: number;
    status?: ClearanceStatus;
    department?: ClearanceDepartment;
    resignationId?: string;
    companyId?: string | null;
  }) {
    const { skip, status, department, resignationId, companyId } = params;
    const take = this.clampTake(params.take);

    const where: Prisma.ExitClearanceWhereInput = {};
    if (status) where.status = status;
    if (department) where.department = department;
    if (resignationId) where.resignationId = resignationId;
    if (companyId) where.resignation = { employee: { companyId } };

    const [data, total] = await Promise.all([
      this.prisma.exitClearance.findMany({
        where,
        skip,
        take,
        include: {
          resignation: {
            include: {
              employee: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
            },
          },
          items: {
            orderBy: [{ itemType: 'asc' }, { createdAt: 'asc' }],
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.exitClearance.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  /**
   * Assert the resignation exists and (when tenant-bound) belongs to the caller's
   * company, mirroring resignations.service / alumni.service. Resignation has no
   * companyId column, so scope through the employee relation. Lets the
   * resignation-scoped clearance endpoints 404 on a foreign/nonexistent
   * resignation instead of returning an empty/zero result.
   */
  private async assertResignationInTenant(resignationId: string, companyId?: string | null) {
    const resignation = await this.prisma.resignation.findUnique({
      where: { id: resignationId },
      include: { employee: { select: { companyId: true } } },
    });

    if (!resignation || (companyId && resignation.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Resignation with ID ${resignationId} not found`);
    }
  }

  async findByResignation(resignationId: string, companyId?: string | null) {
    await this.assertResignationInTenant(resignationId, companyId);

    return this.prisma.exitClearance.findMany({
      where: {
        resignationId,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      include: {
        items: {
          orderBy: [{ itemType: 'asc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { department: 'asc' },
    });
  }

  async findOne(id: string, companyId?: string | null) {
    const clearance = await this.prisma.exitClearance.findUnique({
      where: { id },
      include: {
        resignation: {
          include: {
            employee: true,
          },
        },
        items: {
          orderBy: [{ itemType: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!clearance || (companyId && clearance.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Exit clearance with ID ${id} not found`);
    }

    return clearance;
  }

  async updateStatus(
    id: string,
    dto: UpdateClearanceDto,
    clearedById: string,
    companyId?: string | null,
    roleCode?: string
  ) {
    const existing = await this.findOne(id, companyId);

    // Bind approval to the actor's responsibility: a manager cannot clear an
    // IT/FINANCE/HR/ADMIN clearance, and enforce a valid status transition so a
    // CLEARED clearance cannot be silently reverted.
    this.assertDepartmentAuthorized(existing.department, roleCode);
    this.assertValidStatusTransition(existing.status, dto.status);

    return this.prisma.exitClearance.update({
      where: { id },
      data: {
        status: dto.status,
        clearedById: dto.status === ClearanceStatus.CLEARED ? clearedById : null,
        clearedAt: dto.status === ClearanceStatus.CLEARED ? new Date() : null,
        remarks: dto.remarks,
        pendingItems: dto.pendingItems,
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });
  }

  /**
   * Return pending clearances for a department. Despite the legacy name this is
   * not "my items" (there is no per-user clearance assignment) — it is the
   * department queue, so callers must be authorized for that department: a plain
   * MANAGER may only read the MANAGER queue, HR/super-admin may read any.
   */
  async getPendingClearancesForDepartment(
    department: ClearanceDepartment,
    companyId?: string | null,
    roleCode?: string
  ) {
    this.assertDepartmentAuthorized(department, roleCode);

    return this.prisma.exitClearance.findMany({
      where: {
        department,
        status: ClearanceStatus.PENDING,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getClearanceSummary(resignationId: string, companyId?: string | null) {
    await this.assertResignationInTenant(resignationId, companyId);

    const clearances = await this.prisma.exitClearance.findMany({
      where: {
        resignationId,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
    });

    const total = clearances.length;
    const cleared = clearances.filter(c => c.status === ClearanceStatus.CLEARED).length;
    const pending = clearances.filter(c => c.status === ClearanceStatus.PENDING).length;
    const inProgress = clearances.filter(c => c.status === ClearanceStatus.IN_PROGRESS).length;

    return {
      total,
      cleared,
      pending,
      inProgress,
      // A resignation with zero clearance rows is NOT "all clear" — there is nothing to clear yet.
      isComplete: total > 0 && cleared === total,
      percentage: total > 0 ? Math.round((cleared / total) * 100) : 0,
    };
  }

  async getClearanceItems(clearanceId: string, companyId?: string | null) {
    await this.findOne(clearanceId, companyId);

    return this.prisma.exitClearanceItem.findMany({
      where: { clearanceId },
      orderBy: [{ itemType: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async addClearanceItem(clearanceId: string, dto: AddClearanceItemDto, companyId?: string | null) {
    await this.findOne(clearanceId, companyId);

    return this.prisma.exitClearanceItem.create({
      data: {
        clearanceId,
        itemType: dto.itemType,
        description: dto.description,
        referenceId: dto.referenceId,
        notes: dto.notes,
      },
    });
  }

  async updateClearanceItem(
    clearanceId: string,
    itemId: string,
    dto: UpdateClearanceItemDto,
    completedById?: string,
    companyId?: string | null
  ) {
    // Ensure the parent clearance belongs to the caller's company before mutating.
    await this.findOne(clearanceId, companyId);

    const item = await this.prisma.exitClearanceItem.findUnique({
      where: { id: itemId },
    });

    if (!item || item.clearanceId !== clearanceId) {
      throw new NotFoundException(
        `Exit clearance item with ID ${itemId} not found for clearance ${clearanceId}`
      );
    }

    const data: Prisma.ExitClearanceItemUpdateInput = {
      status: dto.status,
      description: dto.description,
      referenceId: dto.referenceId,
      notes: dto.notes,
    };

    if (dto.status === ExitClearanceItemStatus.COMPLETED) {
      data.completedAt = new Date();
      // Record the authenticated actor as the completer (never trust client-supplied ids).
      if (completedById) data.completedById = completedById;
    } else if (dto.status) {
      data.completedAt = null;
      data.completedById = null;
    }

    return this.prisma.exitClearanceItem.update({
      where: { id: itemId },
      data,
    });
  }
}
