import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdvanceStatus, AdvanceType, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  normalizeOptionalCurrencyCode,
  resolveCompanyDefaultCurrency,
} from '../../common/utils/locale.util';
import {
  ApproveAdvanceDto,
  CreateAdvanceDto,
  DisburseAdvanceDto,
  RecoverAdvanceDto,
  SettleAdvanceDto,
} from './dto';

type Module12ActorContext = {
  employeeId?: string | null;
  roleCode?: string | null;
  companyId?: string | null;
};

// Hard upper bound on a single page size to prevent resource-exhaustion via huge `take`.
const MAX_PAGE_SIZE = 100;

const normalizePageSize = (value: number | undefined, fallback: number) => {
  const parsed = Number(value);
  const normalized = Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
  return Math.min(normalized, MAX_PAGE_SIZE);
};

const normalizeSkip = (value: number | undefined) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0;
};

@Injectable()
export class AdvancesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateAdvanceDto, employeeId: string) {
    const employee = await this.resolveEmployeeContext(employeeId);
    await this.assertValidDefaultApprover(employee.reportingManagerId);
    const currency =
      normalizeOptionalCurrencyCode(dto.currency) ??
      (await resolveCompanyDefaultCurrency(this.prisma, employee.companyId));
    if (!currency) {
      throw new BadRequestException('Company default currency is not configured for advances');
    }
    if (dto.travelRequestId) {
      const travelRequest = await this.prisma.travelRequest.findUnique({
        where: { id: dto.travelRequestId },
        select: { id: true, employeeId: true },
      });
      if (!travelRequest) {
        throw new NotFoundException('Linked travel request not found');
      }
      if (travelRequest.employeeId !== employeeId) {
        throw new BadRequestException(
          'Travel advance can only be linked to employee-owned travel request'
        );
      }
    }

    return this.prisma.expenseAdvance.create({
      data: {
        advanceNumber: this.generateAdvanceNumber(),
        employeeId,
        type: dto.type,
        purpose: dto.purpose,
        requestedAmount: dto.requestedAmount,
        currency,
        travelRequestId: dto.travelRequestId,
        balanceAmount: dto.requestedAmount,
        approverId: employee.reportingManagerId,
        status: employee.reportingManagerId ? 'PENDING_APPROVAL' : 'SUBMITTED',
      },
      include: {
        employee: true,
        approver: true,
        disbursedBy: true,
        travelRequest: true,
      },
    });
  }

  async findAll(
    params: {
      status?: AdvanceStatus | string;
      type?: AdvanceType | string;
      employeeId?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { status, type, employeeId, skip = 0, take = 20 } = params;
    const where: Prisma.ExpenseAdvanceWhereInput = {};

    if (status) where.status = status as AdvanceStatus;
    if (type) where.type = type as AdvanceType;
    if (employeeId) where.employeeId = employeeId;

    const scopedWhere = this.scopeAdvanceWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.expenseAdvance.findMany({
        where: scopedWhere,
        skip: normalizeSkip(skip),
        take: normalizePageSize(take, 20),
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          approver: { select: { id: true, firstName: true, lastName: true } },
          disbursedBy: { select: { id: true, firstName: true, lastName: true } },
          travelRequest: true,
        },
      }),
      this.countAdvances(scopedWhere),
    ]);

    return { data, total };
  }

  async findMyAdvances(employeeId: string) {
    return this.prisma.expenseAdvance.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
      include: {
        approver: true,
        disbursedBy: true,
        travelRequest: true,
      },
    });
  }

  async findOne(id: string, actor?: Module12ActorContext) {
    const advance = await this.prisma.expenseAdvance.findUnique({
      where: { id },
      include: {
        employee: true,
        approver: true,
        disbursedBy: true,
        travelRequest: true,
      },
    });

    if (!advance) {
      throw new NotFoundException('Advance request not found');
    }

    this.assertAdvanceAccess(advance, actor, 'view');
    return advance;
  }

  async approve(
    id: string,
    dto: ApproveAdvanceDto,
    approverId: string,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    const advance = await this.findOne(id, {
      employeeId: approverId,
      roleCode: actorRoleCode,
      companyId: actorCompanyId,
    });
    this.assertAdvanceApprovalAccess(advance, approverId, actorRoleCode);

    // Segregation of duties: an actor may never approve/reject their OWN advance,
    // regardless of role (admin roles previously short-circuited the access check
    // with no owner comparison). CWE-863 / OWASP A01.
    if (advance.employeeId === approverId) {
      throw new ForbiddenException('You cannot approve your own advance request');
    }

    if (!['SUBMITTED', 'PENDING_APPROVAL'].includes(advance.status)) {
      throw new BadRequestException('Only submitted advances can be approved or rejected');
    }

    if (!['APPROVED', 'REJECTED'].includes(dto.status)) {
      throw new BadRequestException('Advance status must be APPROVED or REJECTED');
    }

    const requestedAmount = Number(advance.requestedAmount);
    let approvedAmount: number | undefined;
    if (dto.status === 'APPROVED') {
      approvedAmount = dto.approvedAmount ?? requestedAmount;
      if (approvedAmount <= 0) {
        throw new BadRequestException('Approved amount must be greater than zero');
      }
      if (approvedAmount > requestedAmount) {
        throw new BadRequestException('Approved amount cannot exceed requested amount');
      }
    }

    return this.prisma.expenseAdvance.update({
      where: { id },
      data: {
        status: dto.status,
        approverId,
        approverComments: dto.approverComments,
        approvedAmount: approvedAmount ?? null,
        balanceAmount: dto.status === 'APPROVED' ? approvedAmount : 0,
        approvedAt: new Date(),
      },
      include: {
        employee: true,
        approver: true,
      },
    });
  }

  async disburse(
    id: string,
    dto: DisburseAdvanceDto,
    disbursedById: string,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    const advance = await this.findOne(id, {
      employeeId: disbursedById,
      roleCode: actorRoleCode,
      companyId: actorCompanyId,
    });
    this.assertFinanceAccess(actorRoleCode, 'disburse expense advances');
    if (advance.status !== 'APPROVED') {
      throw new BadRequestException('Only approved advances can be disbursed');
    }

    const approvedOrRequested = Number(advance.approvedAmount ?? advance.requestedAmount);
    if (dto.disbursedAmount > approvedOrRequested) {
      throw new BadRequestException('Disbursed amount cannot exceed approved amount');
    }

    return this.prisma.expenseAdvance.update({
      where: { id },
      data: {
        status: 'DISBURSED',
        disbursedById,
        disbursedAmount: dto.disbursedAmount,
        disbursementReference: dto.disbursementReference,
        disbursedAt: new Date(),
        balanceAmount:
          dto.disbursedAmount - Number(advance.settledAmount) - Number(advance.recoveredAmount),
      },
      include: {
        employee: true,
        approver: true,
        disbursedBy: true,
      },
    });
  }

  async settle(id: string, dto: SettleAdvanceDto, actor?: Module12ActorContext) {
    // Enforce tenant isolation + ownership before the locked read.
    const loaded = await this.findOne(id, actor);
    this.assertAdvanceAccess(loaded, actor, 'settle');

    // Read balances inside the transaction under a row lock so two concurrent
    // settlements cannot both validate against the same stale outstanding balance
    // and over-settle the advance (TOCTOU).
    return this.prisma.$transaction(async tx => {
      const [advance] = await tx.$queryRaw<
        Array<{
          status: AdvanceStatus;
          disbursedAmount: Prisma.Decimal | null;
          settledAmount: Prisma.Decimal | null;
          recoveredAmount: Prisma.Decimal | null;
          settledAt: Date | null;
          recoveredAt: Date | null;
        }>
      >(Prisma.sql`
        SELECT "status", "disbursedAmount", "settledAmount", "recoveredAmount",
               "settledAt", "recoveredAt"
        FROM "expense_advances"
        WHERE "id" = ${id}
        FOR UPDATE
      `);

      if (!advance) {
        throw new NotFoundException('Advance request not found');
      }
      if (!['DISBURSED', 'PARTIALLY_SETTLED'].includes(advance.status)) {
        throw new BadRequestException('Only disbursed advances can be settled');
      }

      const disbursedAmount = Number(advance.disbursedAmount ?? 0);
      if (disbursedAmount <= 0) {
        throw new BadRequestException('Advance has no disbursed amount to settle');
      }
      const outstandingBefore =
        disbursedAmount - Number(advance.settledAmount) - Number(advance.recoveredAmount);
      if (dto.settledAmount + Number(dto.recoveredAmount ?? 0) > outstandingBefore) {
        throw new BadRequestException('Settlement and recovery cannot exceed outstanding balance');
      }

      const nextSettledAmount = Number(advance.settledAmount) + dto.settledAmount;
      const nextRecoveredAmount =
        Number(advance.recoveredAmount) + Number(dto.recoveredAmount ?? 0);
      const nextBalance = disbursedAmount - nextSettledAmount - nextRecoveredAmount;
      if (nextBalance < 0) {
        throw new BadRequestException('Settlement exceeds the disbursed advance balance');
      }

      let status: AdvanceStatus = 'PARTIALLY_SETTLED';
      if (nextBalance === 0) {
        status = nextRecoveredAmount > 0 ? 'RECOVERED' : 'SETTLED';
      }

      return tx.expenseAdvance.update({
        where: { id },
        data: {
          settledAmount: nextSettledAmount,
          recoveredAmount: nextRecoveredAmount,
          balanceAmount: nextBalance,
          settlementNotes: dto.settlementNotes,
          settledAt: nextBalance === 0 ? new Date() : advance.settledAt,
          recoveredAt: nextRecoveredAmount > 0 ? new Date() : advance.recoveredAt,
          status,
        },
        include: {
          employee: true,
          approver: true,
          disbursedBy: true,
        },
      });
    });
  }

  async recoverBalance(
    id: string,
    dto: RecoverAdvanceDto,
    actorRoleCode?: string | null,
    actorEmployeeId?: string | null,
    actorCompanyId?: string | null
  ) {
    // Enforce cross-tenant isolation up-front (404 on a foreign-tenant id) and the
    // finance-role gate before touching the row.
    await this.findOne(id, {
      employeeId: actorEmployeeId,
      roleCode: actorRoleCode,
      companyId: actorCompanyId,
    });
    this.assertFinanceAccess(actorRoleCode, 'recover expense advance balances');

    // Read balances inside the transaction under a row lock so concurrent
    // settle/recover calls cannot race on stale balances (TOCTOU).
    return this.prisma.$transaction(async tx => {
      const [advance] = await tx.$queryRaw<
        Array<{
          status: AdvanceStatus;
          disbursedAmount: Prisma.Decimal | null;
          settledAmount: Prisma.Decimal | null;
          recoveredAmount: Prisma.Decimal | null;
          settlementNotes: string | null;
          settledAt: Date | null;
        }>
      >(Prisma.sql`
        SELECT "status", "disbursedAmount", "settledAmount", "recoveredAmount",
               "settlementNotes", "settledAt"
        FROM "expense_advances"
        WHERE "id" = ${id}
        FOR UPDATE
      `);

      if (!advance) {
        throw new NotFoundException('Advance request not found');
      }
      if (!['DISBURSED', 'PARTIALLY_SETTLED'].includes(advance.status)) {
        throw new BadRequestException('Only disbursed/partially settled advances can be recovered');
      }

      const currentRecovered = Number(advance.recoveredAmount ?? 0);
      const currentSettled = Number(advance.settledAmount ?? 0);
      const disbursed = Number(advance.disbursedAmount ?? 0);
      const outstandingBefore = disbursed - currentSettled - currentRecovered;
      if (dto.recoveredAmount > outstandingBefore) {
        throw new BadRequestException('Recovered amount cannot exceed outstanding balance');
      }

      const nextRecovered = currentRecovered + dto.recoveredAmount;
      const nextBalance = disbursed - currentSettled - nextRecovered;
      if (nextBalance < 0) {
        throw new BadRequestException('Recovered amount cannot exceed outstanding balance');
      }

      let status: AdvanceStatus = 'PARTIALLY_SETTLED';
      if (nextBalance === 0) {
        status = 'RECOVERED';
      }

      const noteParts = [advance.settlementNotes, dto.recoveryNotes].filter(Boolean);

      return tx.expenseAdvance.update({
        where: { id },
        data: {
          recoveredAmount: nextRecovered,
          balanceAmount: nextBalance,
          status,
          recoveredAt: new Date(),
          balanceRecoveryReference: dto.balanceRecoveryReference,
          settledAt: nextBalance === 0 ? new Date() : advance.settledAt,
          settlementNotes: noteParts.length ? noteParts.join(' | ') : advance.settlementNotes,
        },
        include: {
          employee: true,
          approver: true,
          disbursedBy: true,
        },
      });
    });
  }

  async getDashboardStats(actor?: Module12ActorContext) {
    const allWhere = this.scopeAdvanceWhere({}, actor);
    const pendingWhere = this.scopeAdvanceWhere(
      { status: { in: ['SUBMITTED', 'PENDING_APPROVAL'] } },
      actor
    );
    const approvedWhere = this.scopeAdvanceWhere({ status: 'APPROVED' }, actor);
    const disbursedWhere = this.scopeAdvanceWhere({ status: 'DISBURSED' }, actor);
    const settledWhere = this.scopeAdvanceWhere(
      { status: { in: ['SETTLED', 'RECOVERED'] } },
      actor
    );
    const outstandingWhere = this.scopeAdvanceWhere(
      { status: { in: ['DISBURSED', 'PARTIALLY_SETTLED'] } },
      actor
    );

    const [total, pending, approved, disbursed, settled, outstandingAmount] = await Promise.all([
      this.countAdvances(allWhere),
      this.countAdvances(pendingWhere),
      this.countAdvances(approvedWhere),
      this.countAdvances(disbursedWhere),
      this.countAdvances(settledWhere),
      this.prisma.expenseAdvance.aggregate({
        where: outstandingWhere,
        _sum: { balanceAmount: true },
      }),
    ]);

    return {
      total,
      pending,
      approved,
      disbursed,
      settled,
      outstandingAmount: outstandingAmount._sum.balanceAmount ?? 0,
    };
  }

  private scopeAdvanceWhere(where: Prisma.ExpenseAdvanceWhereInput, actor?: Module12ActorContext) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isAdvanceAdminRole(actor.roleCode)) {
      // Admin/finance roles are still confined to their own tenant. The advance
      // has no companyId column, so scope via the owning employee relation. A
      // super-admin (no bound company) is unscoped.
      const companyId = String(actor.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { employee: { companyId } }],
      } satisfies Prisma.ExpenseAdvanceWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.ExpenseAdvanceWhereInput;
    }

    return {
      AND: [
        where,
        {
          OR: [{ employeeId }, { approverId: employeeId }],
        },
      ],
    } satisfies Prisma.ExpenseAdvanceWhereInput;
  }

  private async countAdvances(where: Prisma.ExpenseAdvanceWhereInput): Promise<number> {
    return this.prisma.expenseAdvance.count({ where });
  }

  private assertAdvanceAccess(
    advance: {
      employeeId?: string | null;
      approverId?: string | null;
      employee?: { companyId?: string | null } | null;
    },
    actor: Module12ActorContext | undefined,
    action: 'settle' | 'view'
  ) {
    if (!actor) {
      return;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isAdvanceAdminRole(actor.roleCode)) {
      // Admin/finance roles are confined to their own tenant. The advance's owning
      // company is resolved via the employee relation. A super-admin (no bound
      // company) passes. A cross-tenant id is surfaced as Not Found to avoid leakage.
      const actorCompanyId = String(actor.companyId || '').trim();
      const recordCompanyId = advance.employee?.companyId ?? null;
      if (actorCompanyId && recordCompanyId && recordCompanyId !== actorCompanyId) {
        throw new NotFoundException('Advance request not found');
      }
      return;
    }
    if (!employeeId) {
      throw new ForbiddenException(`You do not have permission to ${action} this advance request`);
    }

    if (advance.employeeId === employeeId) {
      return;
    }

    if (action === 'view' && advance.approverId === employeeId) {
      return;
    }

    throw new ForbiddenException(`You do not have permission to ${action} this advance request`);
  }

  private assertAdvanceApprovalAccess(
    advance: { approverId?: string | null },
    approverId: string,
    actorRoleCode?: string | null
  ) {
    if (this.isApprovalAdminRole(actorRoleCode)) {
      return;
    }

    const roleCode = this.normalizeRoleCode(actorRoleCode);
    if (roleCode === 'MANAGER' && advance.approverId === approverId) {
      return;
    }

    throw new ForbiddenException('You do not have permission to approve this advance request');
  }

  private assertFinanceAccess(actorRoleCode?: string | null, action = 'perform this action') {
    if (this.isFinanceRole(actorRoleCode)) {
      return;
    }
    throw new ForbiddenException(`You do not have permission to ${action}`);
  }

  private normalizeRoleCode(roleCode?: string | null) {
    return String(roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isAdvanceAdminRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN'].includes(
      this.normalizeRoleCode(roleCode)
    );
  }

  private isApprovalAdminRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(this.normalizeRoleCode(roleCode));
  }

  private isFinanceRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN'].includes(this.normalizeRoleCode(roleCode));
  }

  private async resolveEmployeeContext(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, reportingManagerId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee profile not found');
    }
    return employee;
  }

  private async assertValidDefaultApprover(reportingManagerId?: string | null) {
    if (!reportingManagerId) {
      return;
    }

    const manager = await this.prisma.employee.findUnique({
      where: { id: reportingManagerId },
      select: {
        id: true,
        user: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    const roleCode = String(manager?.user?.role?.code || '')
      .trim()
      .toUpperCase();
    if (!manager || !['MANAGER', 'HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'].includes(roleCode)) {
      throw new BadRequestException(
        'Reporting manager is missing or does not have advance approval authority'
      );
    }
  }

  private generateAdvanceNumber() {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomPart = randomUUID().slice(0, 8).toUpperCase();
    return `ADV-${datePart}-${randomPart}`;
  }
}
