import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateLoanDto, UpdateLoanDto, ApproveLoanDto, RecordRepaymentDto } from './dto';
import { LoanStatus, Prisma } from '@prisma/client';

// Hard upper bound on the raw loan rows embedded in a report response. Aggregates are still
// computed across the full data set; only the embedded list is windowed.
const MAX_REPORT_ROWS = 500;

@Injectable()
export class LoansService {
  constructor(private prisma: PrismaService) {}

  private validateLoanTerms(payload: { amount?: number; tenure?: number; interestRate?: number }) {
    if (payload.amount !== undefined && (!Number.isFinite(payload.amount) || payload.amount <= 0)) {
      throw new BadRequestException('Loan amount must be greater than 0');
    }
    if (
      payload.tenure !== undefined &&
      (!Number.isInteger(payload.tenure) || payload.tenure <= 0)
    ) {
      throw new BadRequestException('Loan tenure must be greater than 0 months');
    }
    if (
      payload.interestRate !== undefined &&
      (!Number.isFinite(payload.interestRate) || payload.interestRate < 0)
    ) {
      throw new BadRequestException('Interest rate cannot be negative');
    }
  }

  async create(dto: CreateLoanDto) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // Validate EMI inputs
    const principal = dto.amount;
    const interestRate = dto.interestRate ?? 0;
    const tenure = dto.tenure;
    this.validateLoanTerms({ amount: principal, interestRate, tenure });

    const eligibility = await this.checkEligibility(dto.employeeId, dto.amount);
    if (!eligibility.eligible) {
      throw new BadRequestException(
        `Loan is not eligible: ${eligibility.reasons.join(', ') || 'eligibility criteria failed'}`
      );
    }

    // Calculate EMI
    let emiAmount: number;
    if (interestRate > 0) {
      const monthlyRate = interestRate / 12 / 100;
      const factor = Math.pow(1 + monthlyRate, tenure);
      emiAmount = (principal * monthlyRate * factor) / (factor - 1);
    } else {
      emiAmount = principal / tenure;
    }

    return this.prisma.loan.create({
      data: {
        employeeId: dto.employeeId,
        loanType: dto.loanType,
        amount: dto.amount,
        interestRate: dto.interestRate ?? 0,
        tenure: dto.tenure,
        emiAmount: Math.round(emiAmount * 100) / 100,
        remainingAmount: dto.amount,
        reason: dto.reason,
        status: LoanStatus.PENDING,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
    });
  }

  async checkEligibility(employeeId: string, requestedAmount?: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        salaries: {
          where: { isCurrent: true },
          select: { annualCTC: true, monthlyGross: true },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const fallbackSalary = await this.prisma.employeeSalary.findFirst({
      where: { employeeId, isCurrent: true },
      select: { annualCTC: true, monthlyGross: true },
    });
    const salary = employee.salaries[0] ?? fallbackSalary;

    const activeLoans = await this.prisma.loan.findMany({
      where: {
        employeeId,
        status: { in: [LoanStatus.DISBURSED, LoanStatus.REPAYING, LoanStatus.APPROVED] },
      },
      select: {
        remainingAmount: true,
        emiAmount: true,
      },
    });

    const annualCTC = Number(salary?.annualCTC ?? 0);
    const monthlyGross = Number(salary?.monthlyGross ?? 0);
    const maxOutstandingPct = Number(process.env.LOAN_MAX_OUTSTANDING_PCT ?? 50);
    const maxEmiPct = Number(process.env.LOAN_MAX_EMI_PCT ?? 40);

    const currentOutstanding = activeLoans.reduce(
      (sum, loan) => sum + Number(loan.remainingAmount),
      0
    );
    const currentMonthlyEmi = activeLoans.reduce((sum, loan) => sum + Number(loan.emiAmount), 0);

    const maxOutstandingAllowed = (annualCTC * maxOutstandingPct) / 100;
    const maxMonthlyEmiAllowed = (monthlyGross * maxEmiPct) / 100;

    const reasons: string[] = [];
    // Having no current salary record is an ordinary state (new joiner, comp not
    // yet set) and this endpoint already models "cannot borrow, and here is why"
    // as eligible/reasons. Reporting it as a 400 instead broke the loans page for
    // every such employee; createLoan still rejects on !eligible below.
    if (!salary) {
      reasons.push('no current salary record on file');
    }
    if (requestedAmount && currentOutstanding + requestedAmount > maxOutstandingAllowed) {
      reasons.push('requested amount exceeds outstanding limit');
    }
    if (currentMonthlyEmi > maxMonthlyEmiAllowed) {
      reasons.push('current EMI burden exceeds allowed threshold');
    }

    return {
      employeeId,
      annualCTC,
      monthlyGross,
      currentOutstanding: Math.round(currentOutstanding * 100) / 100,
      currentMonthlyEmi: Math.round(currentMonthlyEmi * 100) / 100,
      maxOutstandingAllowed: Math.round(maxOutstandingAllowed * 100) / 100,
      maxMonthlyEmiAllowed: Math.round(maxMonthlyEmiAllowed * 100) / 100,
      eligible: reasons.length === 0,
      reasons,
    };
  }

  async findByEmployee(employeeId: string, status?: LoanStatus) {
    return this.prisma.loan.findMany({
      where: {
        employeeId,
        ...(status && { status }),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string) {
    const loan = await this.prisma.loan.findUnique({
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

    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    return loan;
  }

  async findPendingApprovals(managerId: string) {
    const reportees = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerId },
      select: { id: true },
    });

    const reporteeIds = reportees.map(r => r.id);

    return this.prisma.loan.findMany({
      where: {
        employeeId: { in: reporteeIds },
        status: LoanStatus.PENDING,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findByCompany(companyId: string, status?: LoanStatus, page = 1, limit = 20) {
    const skip = (page - 1) * limit;

    const where = {
      employee: { companyId },
      ...(status && { status }),
    };

    const [data, total] = await Promise.all([
      this.prisma.loan.findMany({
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
      this.prisma.loan.count({ where }),
    ]);

    return {
      data,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async update(id: string, dto: UpdateLoanDto) {
    const loan = await this.findById(id);

    if (loan.status !== LoanStatus.PENDING) {
      throw new BadRequestException('Only pending loans can be modified');
    }

    this.validateLoanTerms({
      amount: dto.amount,
      tenure: dto.tenure,
    });

    // Recalculate EMI if amount or tenure changed
    const amount = dto.amount ?? Number(loan.amount);
    const tenure = dto.tenure ?? loan.tenure;
    const interestRate = Number(loan.interestRate);

    let emiAmount: number;
    if (interestRate > 0) {
      const monthlyRate = interestRate / 12 / 100;
      emiAmount =
        (amount * monthlyRate * Math.pow(1 + monthlyRate, tenure)) /
        (Math.pow(1 + monthlyRate, tenure) - 1);
    } else {
      emiAmount = amount / tenure;
    }

    return this.prisma.loan.update({
      where: { id },
      data: {
        ...(dto.amount !== undefined && { amount: dto.amount, remainingAmount: dto.amount }),
        ...(dto.tenure !== undefined && { tenure: dto.tenure }),
        ...(dto.reason !== undefined && { reason: dto.reason }),
        emiAmount: Math.round(emiAmount * 100) / 100,
      },
    });
  }

  async approve(id: string, approverId: string, dto: ApproveLoanDto) {
    const loan = await this.findById(id);

    if (loan.status !== LoanStatus.PENDING) {
      throw new BadRequestException('Only pending loans can be approved');
    }

    const approver = await this.prisma.employee.findFirst({
      where: { userId: approverId },
    });

    if (!approver) {
      throw new ForbiddenException('Approver not found');
    }

    // Segregation of duties: an actor may never approve/reject their OWN loan
    // request, regardless of role (CWE-863 / OWASP A01).
    if (loan.employeeId === approver.id) {
      throw new ForbiddenException('You cannot approve your own loan request');
    }

    this.validateLoanTerms({
      tenure: dto.tenure,
      interestRate: dto.interestRate,
    });

    if (!dto.approved) {
      return this.prisma.loan.update({
        where: { id },
        data: {
          status: LoanStatus.REJECTED,
          approverId: approver.id,
          approvedAt: new Date(),
          approverComments: dto.approverComments,
        },
      });
    }

    // Calculate EMI with possibly updated values
    const tenure = dto.tenure ?? loan.tenure;
    const interestRate = dto.interestRate ?? Number(loan.interestRate);
    const amount = Number(loan.amount);

    let emiAmount: number;
    if (interestRate > 0) {
      const monthlyRate = interestRate / 12 / 100;
      emiAmount =
        (amount * monthlyRate * Math.pow(1 + monthlyRate, tenure)) /
        (Math.pow(1 + monthlyRate, tenure) - 1);
    } else {
      emiAmount = amount / tenure;
    }

    return this.prisma.loan.update({
      where: { id },
      data: {
        ...(dto.interestRate !== undefined && { interestRate: dto.interestRate }),
        ...(dto.tenure !== undefined && { tenure: dto.tenure }),
        emiAmount: Math.round(emiAmount * 100) / 100,
        disbursementDate: dto.disbursementDate ? new Date(dto.disbursementDate) : undefined,
        repaymentStartDate: dto.repaymentStartDate ? new Date(dto.repaymentStartDate) : undefined,
        approverId: approver.id,
        approvedAt: new Date(),
        status: LoanStatus.APPROVED,
        approverComments: dto.approverComments,
      },
    });
  }

  async disburse(id: string) {
    const loan = await this.findById(id);

    if (loan.status !== LoanStatus.APPROVED) {
      throw new BadRequestException('Only approved loans can be disbursed');
    }

    return this.prisma.loan.update({
      where: { id },
      data: {
        status: LoanStatus.DISBURSED,
        disbursementDate: new Date(),
      },
    });
  }

  async startRepayment(id: string) {
    const loan = await this.findById(id);

    if (loan.status !== LoanStatus.DISBURSED) {
      throw new BadRequestException('Only disbursed loans can start repayment');
    }

    return this.prisma.loan.update({
      where: { id },
      data: {
        status: LoanStatus.REPAYING,
        repaymentStartDate: new Date(),
      },
    });
  }

  /**
   * Apply a repayment/prepayment atomically. The remaining balance is read INSIDE the
   * transaction under a row lock (SELECT ... FOR UPDATE) so two concurrent payments cannot both
   * read the same balance and blind-write (lost update / over-repayment). All validation runs
   * against the locked row, not the value read before the transaction. Mirrors the row-lock
   * pattern used by payroll loan recovery (applyLoanRepaymentInTransaction).
   */
  private async applyPaymentWithRowLock(
    loanId: string,
    amount: number,
    activeStatusError: string,
    overflowError: string
  ) {
    return this.prisma.$transaction(async tx => {
      const [locked] = await tx.$queryRaw<
        Array<{
          status: LoanStatus;
          totalRepaid: Prisma.Decimal | number | string;
          remainingAmount: Prisma.Decimal | number | string;
        }>
      >(Prisma.sql`
        SELECT "status", "totalRepaid", "remainingAmount"
        FROM "loans"
        WHERE "id" = ${loanId}
        FOR UPDATE
      `);

      if (!locked) {
        throw new NotFoundException('Loan not found');
      }

      if (locked.status !== LoanStatus.REPAYING && locked.status !== LoanStatus.DISBURSED) {
        throw new BadRequestException(activeStatusError);
      }

      const remainingBefore = Number(locked.remainingAmount);
      if (amount > remainingBefore) {
        throw new BadRequestException(overflowError);
      }

      const newTotalRepaid = Math.round((Number(locked.totalRepaid) + amount) * 100) / 100;
      const newRemaining = Math.round((remainingBefore - amount) * 100) / 100;
      const nextStatus = newRemaining <= 0 ? LoanStatus.CLOSED : LoanStatus.REPAYING;

      await tx.loan.update({
        where: { id: loanId },
        data: {
          totalRepaid: newTotalRepaid,
          remainingAmount: newRemaining,
          status: nextStatus,
        },
      });

      return {
        loanId,
        repaymentAmount: amount,
        totalRepaid: newTotalRepaid,
        remainingAmount: newRemaining,
        status: nextStatus,
      };
    });
  }

  async recordRepayment(loanId: string, dto: RecordRepaymentDto) {
    if (dto.amount <= 0) {
      throw new BadRequestException('Repayment amount must be greater than zero');
    }

    return this.applyPaymentWithRowLock(
      loanId,
      dto.amount,
      'Can only record repayments for active loans',
      'Repayment amount cannot exceed the remaining balance'
    );
  }

  async prepay(loanId: string, amount: number) {
    if (amount <= 0) {
      throw new BadRequestException('Prepayment amount must be greater than zero');
    }

    return this.applyPaymentWithRowLock(
      loanId,
      amount,
      'Only active loans can be prepaid',
      'Prepayment amount cannot exceed the remaining balance'
    );
  }

  async cancel(id: string, employeeId: string) {
    const loan = await this.findById(id);

    if (loan.employeeId !== employeeId) {
      throw new ForbiddenException('Can only cancel your own loan requests');
    }

    if (loan.status !== LoanStatus.PENDING) {
      throw new BadRequestException('Only pending loans can be cancelled');
    }

    return this.prisma.loan.update({
      where: { id },
      data: { status: LoanStatus.CANCELLED },
    });
  }

  async getEmployeeStats(employeeId: string) {
    const loans = await this.prisma.loan.findMany({
      where: { employeeId },
    });

    const activeLoans = loans.filter(
      l => l.status === LoanStatus.DISBURSED || l.status === LoanStatus.REPAYING
    );
    const totalRemaining = activeLoans.reduce((sum, l) => sum + Number(l.remainingAmount), 0);
    const monthlyEMI = activeLoans.reduce((sum, l) => sum + Number(l.emiAmount), 0);

    return {
      totalLoans: loans.length,
      activeLoans: activeLoans.length,
      totalRemaining,
      monthlyEMI,
      closedLoans: loans.filter(l => l.status === LoanStatus.CLOSED).length,
    };
  }

  async getCompanyLoanReport(companyId: string) {
    const where: Prisma.LoanWhereInput = { employee: { companyId } };

    // Aggregates are computed across the full data set via groupBy/aggregate so that the
    // embedded raw `loans` list can be windowed without skewing the totals. This keeps the
    // response bounded for large tenants instead of loading every matching loan into memory.
    const [byTypeGroups, byStatusGroups, totalsAgg, loans] = await Promise.all([
      this.prisma.loan.groupBy({
        by: ['loanType'],
        where,
        _count: { _all: true },
        _sum: { amount: true, remainingAmount: true },
      }),
      this.prisma.loan.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.loan.aggregate({
        where,
        _count: { _all: true },
        _sum: { amount: true, remainingAmount: true },
      }),
      this.prisma.loan.findMany({
        where,
        include: {
          employee: {
            select: { employeeCode: true, firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: MAX_REPORT_ROWS,
      }),
    ]);

    const byType = byTypeGroups.reduce(
      (acc, group) => {
        acc[group.loanType] = {
          count: group._count._all,
          totalAmount: Number(group._sum.amount ?? 0),
          totalOutstanding: Number(group._sum.remainingAmount ?? 0),
        };
        return acc;
      },
      {} as Record<string, { count: number; totalAmount: number; totalOutstanding: number }>
    );

    const byStatus = byStatusGroups.reduce(
      (acc, group) => {
        acc[group.status] = group._count._all;
        return acc;
      },
      {} as Record<string, number>
    );

    return {
      companyId,
      generatedAt: new Date().toISOString(),
      totals: {
        loans: totalsAgg._count._all,
        amountDisbursed: Number(totalsAgg._sum.amount ?? 0),
        outstanding: Number(totalsAgg._sum.remainingAmount ?? 0),
      },
      byType,
      byStatus,
      loans,
    };
  }
}
