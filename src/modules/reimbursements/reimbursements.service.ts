import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateReimbursementDto, UpdateReimbursementDto, ApproveReimbursementDto } from './dto';
import {
  ReimbursementStatus,
  ReimbursementTaxTreatment,
  ReimbursementType,
  ReimbursementPayoutMode,
} from '@prisma/client';

@Injectable()
export class ReimbursementsService {
  constructor(private prisma: PrismaService) {}

  private assertPositiveClaimAmount(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Claim amount must be greater than 0');
    }
  }

  private assertApprovedAmountBounds(claimAmount: number, approvedAmount?: number) {
    if (approvedAmount === undefined) {
      return;
    }
    if (!Number.isFinite(approvedAmount) || approvedAmount < 0) {
      throw new BadRequestException('Approved amount cannot be negative');
    }
    if (approvedAmount > claimAmount) {
      throw new BadRequestException('Approved amount cannot exceed claimed amount');
    }
  }

  async create(dto: CreateReimbursementDto) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    this.assertPositiveClaimAmount(dto.amount);

    return this.prisma.reimbursement.create({
      data: {
        employeeId: dto.employeeId,
        type: dto.type,
        claimDate: new Date(),
        expenseDate: new Date(dto.expenseDate),
        amount: dto.amount,
        description: dto.description,
        taxTreatment: dto.taxTreatment ?? this.defaultTaxTreatment(dto.type),
        payoutMode: dto.payoutMode ?? ReimbursementPayoutMode.PAYROLL,
        receiptUrls: dto.receiptUrls,
        status: dto.saveAsDraft ? ReimbursementStatus.DRAFT : ReimbursementStatus.SUBMITTED,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
    });
  }

  async findByEmployee(employeeId: string, status?: ReimbursementStatus) {
    return this.prisma.reimbursement.findMany({
      where: {
        employeeId,
        ...(status && { status }),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string) {
    const reimbursement = await this.prisma.reimbursement.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            reportingManagerId: true,
            companyId: true,
          },
        },
        approver: {
          select: { firstName: true, lastName: true },
        },
      },
    });

    if (!reimbursement) {
      throw new NotFoundException('Reimbursement not found');
    }

    return reimbursement;
  }

  async findPendingApprovals(managerId: string) {
    const reportees = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerId },
      select: { id: true },
    });

    const reporteeIds = reportees.map(r => r.id);

    return this.prisma.reimbursement.findMany({
      where: {
        employeeId: { in: reporteeIds },
        status: { in: [ReimbursementStatus.SUBMITTED, ReimbursementStatus.PENDING_APPROVAL] },
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findByCompany(companyId: string, status?: ReimbursementStatus, page = 1, limit = 20) {
    const skip = (page - 1) * limit;

    const where = {
      employee: { companyId },
      ...(status && { status }),
    };

    const [data, total] = await Promise.all([
      this.prisma.reimbursement.findMany({
        where,
        include: {
          employee: {
            select: { firstName: true, lastName: true, employeeCode: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.reimbursement.count({ where }),
    ]);

    return {
      data,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async update(id: string, dto: UpdateReimbursementDto) {
    const reimbursement = await this.findById(id);

    if (reimbursement.status !== ReimbursementStatus.DRAFT) {
      throw new BadRequestException('Only draft claims can be modified');
    }

    if (dto.amount !== undefined) {
      this.assertPositiveClaimAmount(dto.amount);
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: {
        ...(dto.expenseDate && { expenseDate: new Date(dto.expenseDate) }),
        ...(dto.amount !== undefined && { amount: dto.amount }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.taxTreatment !== undefined && { taxTreatment: dto.taxTreatment }),
        ...(dto.payoutMode !== undefined && { payoutMode: dto.payoutMode }),
        ...(dto.receiptUrls !== undefined && { receiptUrls: dto.receiptUrls }),
      },
    });
  }

  async submit(id: string) {
    const reimbursement = await this.findById(id);

    if (reimbursement.status !== ReimbursementStatus.DRAFT) {
      throw new BadRequestException('Only draft claims can be submitted');
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: {
        status: ReimbursementStatus.SUBMITTED,
      },
    });
  }

  async sendForApproval(id: string) {
    const reimbursement = await this.findById(id);

    if (reimbursement.status !== ReimbursementStatus.SUBMITTED) {
      throw new BadRequestException('Only submitted claims can be sent for approval');
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: {
        status: ReimbursementStatus.PENDING_APPROVAL,
      },
    });
  }

  async approve(id: string, approverId: string, dto: ApproveReimbursementDto) {
    const reimbursement = await this.findById(id);

    // SUBMITTED -> APPROVED is an intended shortcut: sendForApproval() (SUBMITTED ->
    // PENDING_APPROVAL) is an optional staging step, and findPendingApprovals() already
    // surfaces SUBMITTED claims in the approver queue, so the pending-approval gate fires
    // for SUBMITTED too. This mirrors the sibling expenses module (approveExpense).
    if (
      reimbursement.status !== ReimbursementStatus.PENDING_APPROVAL &&
      reimbursement.status !== ReimbursementStatus.SUBMITTED
    ) {
      throw new BadRequestException('Only pending/submitted claims can be approved');
    }

    const approver = await this.prisma.employee.findFirst({
      where: { userId: approverId },
    });

    if (!approver) {
      throw new ForbiddenException('Approver not found');
    }

    const status = dto.approved ? ReimbursementStatus.APPROVED : ReimbursementStatus.REJECTED;
    const claimAmount = Number(reimbursement.amount);

    if (dto.approved) {
      this.assertApprovedAmountBounds(claimAmount, dto.approvedAmount);
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: {
        approvedAmount: dto.approved ? (dto.approvedAmount ?? claimAmount) : 0,
        ...(dto.taxTreatment !== undefined && { taxTreatment: dto.taxTreatment }),
        approverId: approver.id,
        approvedAt: new Date(),
        status,
        approverComments: dto.approverComments,
      },
    });
  }

  async markAsPaid(id: string, payload?: { payrollId?: string; directPaymentReference?: string }) {
    const reimbursement = await this.findById(id);

    if (reimbursement.status !== ReimbursementStatus.APPROVED) {
      throw new BadRequestException('Only approved claims can be marked as paid');
    }

    if (reimbursement.payoutMode === ReimbursementPayoutMode.PAYROLL && !payload?.payrollId) {
      throw new BadRequestException('payrollId is required for payroll payout mode');
    }

    // Bind the claim to a payroll run only when that run belongs to the SAME company as the
    // claim's employee. Without this check a caller could attach a foreign-tenant (or arbitrary)
    // payrollRunId to corrupt payout state. The Prisma tenant middleware does not cover
    // Reimbursement (no companyId column), so the cross-relation check is done explicitly here.
    if (reimbursement.payoutMode === ReimbursementPayoutMode.PAYROLL && payload?.payrollId) {
      const claimCompanyId = reimbursement.employee?.companyId ?? null;
      const payrollRun = await this.prisma.payrollRun.findUnique({
        where: { id: payload.payrollId },
        select: { companyId: true },
      });
      if (!payrollRun || (claimCompanyId && payrollRun.companyId !== claimCompanyId)) {
        throw new BadRequestException('payrollRunId does not belong to the claim company');
      }
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: {
        status: ReimbursementStatus.PAID,
        paidAt: new Date(),
        paidInPayrollId:
          reimbursement.payoutMode === ReimbursementPayoutMode.PAYROLL ? payload?.payrollId : null,
        directPaymentReference:
          reimbursement.payoutMode === ReimbursementPayoutMode.DIRECT
            ? payload?.directPaymentReference
            : null,
      },
    });
  }

  async cancel(id: string, employeeId: string) {
    const reimbursement = await this.findById(id);

    if (reimbursement.employeeId !== employeeId) {
      throw new ForbiddenException('Can only cancel your own claims');
    }

    if (
      reimbursement.status !== ReimbursementStatus.DRAFT &&
      reimbursement.status !== ReimbursementStatus.SUBMITTED
    ) {
      throw new BadRequestException('Only draft/submitted claims can be cancelled');
    }

    return this.prisma.reimbursement.update({
      where: { id },
      data: { status: ReimbursementStatus.CANCELLED },
    });
  }

  async getEmployeeStats(employeeId: string, year?: number) {
    const currentYear = year ?? new Date().getFullYear();
    const startOfYear = new Date(currentYear, 0, 1);
    const endOfYear = new Date(currentYear, 11, 31);

    const claims = await this.prisma.reimbursement.findMany({
      where: {
        employeeId,
        expenseDate: { gte: startOfYear, lte: endOfYear },
      },
    });

    const totalClaimed = claims.reduce((sum, c) => sum + Number(c.amount), 0);
    const totalApproved = claims
      .filter(
        c => c.status === ReimbursementStatus.APPROVED || c.status === ReimbursementStatus.PAID
      )
      .reduce((sum, c) => sum + Number(c.approvedAmount ?? 0), 0);
    const totalPaid = claims
      .filter(c => c.status === ReimbursementStatus.PAID)
      .reduce((sum, c) => sum + Number(c.approvedAmount ?? 0), 0);

    return {
      year: currentYear,
      totalClaims: claims.length,
      pendingClaims: claims.filter(
        c =>
          c.status === ReimbursementStatus.DRAFT ||
          c.status === ReimbursementStatus.SUBMITTED ||
          c.status === ReimbursementStatus.PENDING_APPROVAL
      ).length,
      totalClaimed,
      totalApproved,
      totalPaid,
      pendingPayout: totalApproved - totalPaid,
      taxableClaimed: claims
        .filter(c => c.taxTreatment === ReimbursementTaxTreatment.TAXABLE)
        .reduce((sum, c) => sum + Number(c.amount), 0),
      taxExemptClaimed: claims
        .filter(c => c.taxTreatment === ReimbursementTaxTreatment.TAX_EXEMPT)
        .reduce((sum, c) => sum + Number(c.amount), 0),
    };
  }

  private defaultTaxTreatment(type: ReimbursementType): ReimbursementTaxTreatment {
    const rulesRaw = process.env.REIMBURSEMENT_TAX_RULES_JSON;
    if (rulesRaw) {
      try {
        const rules = JSON.parse(rulesRaw) as Record<string, string>;
        const configured = rules[type];
        if (configured === ReimbursementTaxTreatment.TAX_EXEMPT) {
          return ReimbursementTaxTreatment.TAX_EXEMPT;
        }
        if (configured === ReimbursementTaxTreatment.TAXABLE) {
          return ReimbursementTaxTreatment.TAXABLE;
        }
      } catch {
        // Ignore malformed JSON and fallback to defaults.
      }
    }

    if (
      type === ReimbursementType.MEDICAL ||
      type === ReimbursementType.INTERNET ||
      type === ReimbursementType.MOBILE ||
      type === ReimbursementType.BOOKS
    ) {
      return ReimbursementTaxTreatment.TAX_EXEMPT;
    }

    return ReimbursementTaxTreatment.TAXABLE;
  }
}
