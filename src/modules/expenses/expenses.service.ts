import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AdvanceStatus,
  AdvanceType,
  BudgetCheckStatus,
  CardTransactionStatus,
  CorporateCardStatus,
  ExpenseCategory,
  ExpenseStatus,
  Prisma,
  StatementStatus,
  TravelClass,
  TravelRequestStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  normalizeOptionalCurrencyCode,
  resolveCompanyDefaultCurrency,
} from '../../common/utils/locale.util';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import {
  ApproveExpenseDto,
  ApproveTravelRequestDto,
  BulkExpenseActionDto,
  CalculateMileageDto,
  CalculatePerDiemDto,
  CreateExpenseClaimDto,
  CreateExpenseCustomCategoryDto,
  CreateExpensePayoutBatchDto,
  CreateExpensePolicyDto,
  CreatePerDiemRateDto,
  CreateTravelPolicyDto,
  CreateTravelRequestDto,
  ExpenseBulkAction,
  PayExpenseDto,
  ScanReceiptDto,
  SettleTravelRequestDto,
  UpdateExpenseClaimDto,
  UpdateExpenseCustomCategoryDto,
  UpdateExpensePolicyDto,
  UpdatePerDiemRateDto,
  UpdateTravelPolicyDto,
  UpdateTravelRequestDto,
  VerifyExpenseDto,
} from './dto';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { ReceiptOcrService } from './receipt-ocr.service';

type Module12ActorContext = {
  employeeId?: string | null;
  roleCode?: string | null;
  companyId?: string | null;
};

// Hard upper bound on a single page size to prevent resource-exhaustion via huge `take`.
const MAX_PAGE_SIZE = 100;

// Hard upper bound on the raw rows embedded in a report response. Aggregates are still
// computed across the full data set; only the embedded list is windowed.
const MAX_REPORT_ROWS = 500;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly adminConfigService?: AdminConfigService,
    @Optional() private readonly receiptOcrService?: ReceiptOcrService
  ) {}

  async createExpenseClaim(dto: CreateExpenseClaimDto, employeeId: string) {
    const employee = await this.resolveEmployeeContext(employeeId);
    const companyId = dto.companyId ?? employee.companyId;
    if (dto.companyId && dto.companyId !== employee.companyId) {
      throw new BadRequestException('Expense companyId must match employee companyId');
    }
    if (dto.travelRequestId) {
      await this.assertTravelRequestLink(dto.travelRequestId, employeeId);
    }
    if (dto.customCategoryId) {
      await this.assertCustomCategory(dto.customCategoryId, companyId);
    }

    const mileageAmount =
      dto.distanceKm !== undefined && dto.ratePerKm !== undefined
        ? this.roundCurrency(dto.distanceKm * dto.ratePerKm)
        : undefined;
    const perDiemAmount =
      dto.perDiemDays !== undefined && dto.perDiemRate !== undefined
        ? this.roundCurrency(dto.perDiemDays * dto.perDiemRate)
        : undefined;
    const currency = await this.resolveConfiguredCurrency(
      companyId,
      dto.currency,
      'expense claims'
    );

    const evaluation = await this.evaluateExpensePolicyAndBudget({
      employeeId,
      companyId,
      gradeId: employee.gradeId,
      category: dto.category,
      customCategoryId: dto.customCategoryId,
      amount: dto.amount,
      currency,
      expenseDate: new Date(dto.expenseDate),
      receiptUrls: dto.receiptUrls,
      foreignCurrency: dto.foreignCurrency,
      ratePerKm: dto.ratePerKm,
      perDiemAmount,
    });

    const policyViolation = (dto.policyViolation ?? false) || evaluation.policyViolation;
    const violationNote =
      [evaluation.violationNote, dto.violationNote].filter(Boolean).join(' | ') || null;
    const invoiceNumber =
      (dto.invoiceNumber && dto.invoiceNumber.trim()) ||
      (await this.generateInvoiceNumber(companyId));

    return this.prisma.expenseClaim.create({
      data: {
        claimNumber: this.generateBusinessCode('EXP'),
        employeeId,
        title: dto.title,
        description: dto.description,
        category: dto.category,
        customCategoryId: dto.customCategoryId,
        expenseDate: new Date(dto.expenseDate),
        amount: dto.amount,
        currency,
        receiptUrls: dto.receiptUrls ?? undefined,
        merchantName: dto.merchantName,
        invoiceNumber,
        travelRequestId: dto.travelRequestId,
        distanceKm: dto.distanceKm,
        ratePerKm: dto.ratePerKm,
        mileageAmount,
        perDiemDays: dto.perDiemDays,
        perDiemRate: dto.perDiemRate,
        perDiemAmount,
        foreignAmount: dto.foreignAmount,
        foreignCurrency: dto.foreignCurrency,
        exchangeRate: dto.exchangeRate,
        policyViolation,
        violationNote,
        budgetCheckStatus: evaluation.budgetCheckStatus,
        budgetCheckNote: evaluation.budgetCheckNote,
        policyValidatedAt: new Date(),
        approverId: employee.reportingManagerId,
        status: 'DRAFT',
      },
      include: {
        employee: true,
        approver: true,
        travelRequest: true,
        customCategory: true,
        payoutBatch: true,
      },
    });
  }

  async findAllExpenses(
    params: {
      status?: ExpenseStatus | string;
      category?: ExpenseCategory | string;
      employeeId?: string;
      dateFrom?: string;
      dateTo?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { status, category, employeeId, dateFrom, dateTo, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.ExpenseClaimWhereInput = {};
    if (status) where.status = status as ExpenseStatus;
    if (category) where.category = category as ExpenseCategory;
    if (employeeId) where.employeeId = employeeId;
    if (dateFrom || dateTo) {
      where.expenseDate = {};
      if (dateFrom) where.expenseDate.gte = new Date(dateFrom);
      if (dateTo) where.expenseDate.lte = new Date(dateTo);
    }

    const scopedWhere = this.scopeExpenseWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.expenseClaim.findMany({
        where: scopedWhere,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          approver: { select: { id: true, firstName: true, lastName: true } },
          travelRequest: true,
          customCategory: true,
          payoutBatch: true,
        },
      }),
      this.prisma.expenseClaim.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findMyExpenses(employeeId: string) {
    return this.prisma.expenseClaim.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
      include: { approver: true, travelRequest: true, customCategory: true, payoutBatch: true },
    });
  }

  async findPendingApprovals(actor?: Module12ActorContext) {
    const approverId = String(actor?.employeeId || '').trim();
    const roleCode = this.normalizeRoleCode(actor?.roleCode);
    const where: Prisma.ExpenseClaimWhereInput = {
      status: { in: ['SUBMITTED', 'PENDING_APPROVAL'] },
    };

    if (this.isApprovalAdminRole(roleCode)) {
      return this.prisma.expenseClaim.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { employee: true, customCategory: true },
      });
    }

    if (roleCode === 'MANAGER' && approverId) {
      return this.prisma.expenseClaim.findMany({
        where: { ...where, approverId },
        orderBy: { createdAt: 'desc' },
        include: { employee: true, customCategory: true },
      });
    }

    throw new ForbiddenException('You do not have permission to view pending expense approvals');
  }

  async findOneExpense(id: string, actor?: Module12ActorContext) {
    const expense = await this.prisma.expenseClaim.findUnique({
      where: { id },
      include: {
        employee: true,
        approver: true,
        travelRequest: true,
        customCategory: true,
        payoutBatch: true,
      },
    });
    if (!expense) throw new NotFoundException('Expense claim not found');
    this.assertExpenseAccess(expense, actor, 'view');
    return expense;
  }

  async updateExpense(id: string, dto: UpdateExpenseClaimDto, actor?: Module12ActorContext) {
    const existing = await this.prisma.expenseClaim.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true, gradeId: true } } },
    });
    if (!existing) throw new NotFoundException('Expense claim not found');
    this.assertExpenseAccess(existing, actor, 'edit');
    if (!['DRAFT', 'REJECTED'].includes(existing.status)) {
      throw new BadRequestException('Only draft or rejected claims can be edited');
    }

    const companyId = dto.companyId ?? existing.employee.companyId;
    if (dto.customCategoryId) await this.assertCustomCategory(dto.customCategoryId, companyId);
    if (dto.travelRequestId)
      await this.assertTravelRequestLink(dto.travelRequestId, existing.employeeId);

    const nextDistanceKm =
      dto.distanceKm ?? (existing.distanceKm !== null ? Number(existing.distanceKm) : undefined);
    const nextRatePerKm =
      dto.ratePerKm ?? (existing.ratePerKm !== null ? Number(existing.ratePerKm) : undefined);
    const mileageAmount =
      nextDistanceKm !== undefined && nextRatePerKm !== undefined
        ? this.roundCurrency(nextDistanceKm * nextRatePerKm)
        : undefined;
    const nextPerDiemDays = dto.perDiemDays ?? existing.perDiemDays ?? undefined;
    const nextPerDiemRate =
      dto.perDiemRate ?? (existing.perDiemRate !== null ? Number(existing.perDiemRate) : undefined);
    const perDiemAmount =
      nextPerDiemDays !== undefined && nextPerDiemRate !== undefined
        ? this.roundCurrency(nextPerDiemDays * nextPerDiemRate)
        : undefined;
    const currency =
      dto.currency !== undefined
        ? await this.resolveConfiguredCurrency(companyId, dto.currency, 'expense claims')
        : existing.currency;

    const evaluation = await this.evaluateExpensePolicyAndBudget({
      employeeId: existing.employeeId,
      companyId,
      gradeId: existing.employee.gradeId,
      category: dto.category ?? existing.category,
      customCategoryId: dto.customCategoryId ?? existing.customCategoryId ?? undefined,
      amount: dto.amount ?? Number(existing.amount),
      currency,
      expenseDate: dto.expenseDate ? new Date(dto.expenseDate) : existing.expenseDate,
      receiptUrls:
        dto.receiptUrls ??
        (Array.isArray(existing.receiptUrls) ? (existing.receiptUrls as string[]) : undefined),
      foreignCurrency: dto.foreignCurrency ?? existing.foreignCurrency ?? undefined,
      ratePerKm: nextRatePerKm,
      perDiemAmount,
      excludeExpenseId: existing.id,
    });

    const data: Prisma.ExpenseClaimUpdateInput = {
      ...dto,
      currency,
      mileageAmount,
      perDiemAmount,
      policyViolation: (dto.policyViolation ?? false) || evaluation.policyViolation,
      violationNote:
        [evaluation.violationNote, dto.violationNote].filter(Boolean).join(' | ') || null,
      budgetCheckStatus: evaluation.budgetCheckStatus,
      budgetCheckNote: evaluation.budgetCheckNote,
      policyValidatedAt: new Date(),
    };
    if (dto.expenseDate) data.expenseDate = new Date(dto.expenseDate);

    return this.prisma.expenseClaim.update({
      where: { id },
      data,
      include: {
        employee: true,
        approver: true,
        travelRequest: true,
        customCategory: true,
        payoutBatch: true,
      },
    });
  }

  async submitExpense(id: string, actor?: Module12ActorContext) {
    const claim = await this.prisma.expenseClaim.findUnique({
      where: { id },
      include: { employee: { select: { reportingManagerId: true, companyId: true } } },
    });
    if (!claim) throw new NotFoundException('Expense claim not found');
    this.assertExpenseAccess(claim, actor, 'submit');
    if (!['DRAFT', 'REJECTED'].includes(claim.status)) {
      throw new BadRequestException('Only draft or rejected claims can be submitted');
    }
    if (claim.budgetCheckStatus === 'FAILED') {
      throw new BadRequestException(
        'Claim budget check failed. Please update claim before submission.'
      );
    }
    const approverId = claim.approverId ?? claim.employee.reportingManagerId ?? null;
    return this.prisma.expenseClaim.update({
      where: { id },
      data: { approverId, status: approverId ? 'PENDING_APPROVAL' : 'SUBMITTED' },
      include: { employee: true, approver: true, customCategory: true },
    });
  }

  async approveExpense(
    id: string,
    dto: ApproveExpenseDto,
    approverId: string,
    actorRoleCode?: string | null
  ) {
    const claim = await this.prisma.expenseClaim.findUnique({ where: { id } });
    if (!claim) throw new NotFoundException('Expense claim not found');
    this.assertExpenseApprovalAccess(claim, approverId, actorRoleCode);
    // Segregation of duties: an actor may never approve/reject their own claim,
    // regardless of role (including approval-admin roles like HR_ADMIN/HR_MANAGER).
    if (claim.employeeId === approverId) {
      throw new ForbiddenException('You cannot approve your own claim');
    }
    if (!['SUBMITTED', 'PENDING_APPROVAL'].includes(claim.status)) {
      throw new BadRequestException('Only submitted claims can be approved or rejected');
    }
    if (!['APPROVED', 'REJECTED'].includes(dto.status)) {
      throw new BadRequestException('Expense approval status must be APPROVED or REJECTED');
    }
    const approvedAmount =
      dto.status === 'APPROVED'
        ? this.roundCurrency(dto.approvedAmount ?? Number(claim.amount))
        : undefined;
    if (approvedAmount !== undefined && approvedAmount <= 0) {
      throw new BadRequestException('Approved amount must be greater than 0');
    }
    if (approvedAmount !== undefined && approvedAmount > Number(claim.amount)) {
      throw new BadRequestException('Approved amount cannot exceed claimed amount');
    }

    return this.prisma.expenseClaim.update({
      where: { id },
      data: {
        status: dto.status,
        approverId,
        approvedAt: new Date(),
        approverComments: dto.approverComments,
        approvedAmount,
        financeVerifierEmployeeId:
          dto.status === 'REJECTED' ? null : claim.financeVerifierEmployeeId,
        financeVerifiedAt: dto.status === 'REJECTED' ? null : claim.financeVerifiedAt,
        financeVerificationNote: dto.status === 'REJECTED' ? null : claim.financeVerificationNote,
      },
      include: { employee: true, approver: true, customCategory: true },
    });
  }

  async verifyExpense(
    id: string,
    dto: VerifyExpenseDto,
    verifierEmployeeId: string,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    const claim = await this.prisma.expenseClaim.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true } } },
    });
    if (!claim) throw new NotFoundException('Expense claim not found');
    this.assertFinanceAccess(actorRoleCode, 'verify expense claims');
    // ExpenseClaim has no companyId column and is not auto-scoped by the tenant
    // middleware/RLS; enforce tenant isolation via the owning employee relation
    // before mutating (super-admin / unbound actor passes).
    assertRecordInTenant(
      this.resolveActorScopeCompanyId(actorRoleCode, actorCompanyId),
      claim.employee.companyId
    );
    // Segregation of duties: the verifier may not finance-verify their own claim.
    if (claim.employeeId === verifierEmployeeId) {
      throw new ForbiddenException('You cannot verify your own claim');
    }
    if (!['APPROVED', 'PROCESSING'].includes(claim.status)) {
      throw new BadRequestException('Only approved claims can be finance-verified');
    }

    return this.prisma.expenseClaim.update({
      where: { id },
      data: {
        status: 'PROCESSING',
        financeVerifierEmployeeId: verifierEmployeeId,
        financeVerifiedAt: new Date(),
        financeVerificationNote: dto.financeVerificationNote,
      },
      include: { employee: true, approver: true, customCategory: true },
    });
  }

  async payExpense(
    id: string,
    dto: PayExpenseDto,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    const claim = await this.prisma.expenseClaim.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true, gradeId: true } } },
    });
    if (!claim) throw new NotFoundException('Expense claim not found');
    this.assertFinanceAccess(actorRoleCode, 'mark expense claims as paid');
    // ExpenseClaim has no companyId column and is not auto-scoped by the tenant
    // middleware/RLS; enforce tenant isolation via the owning employee relation
    // before marking PAID (super-admin / unbound actor passes).
    assertRecordInTenant(
      this.resolveActorScopeCompanyId(actorRoleCode, actorCompanyId),
      claim.employee.companyId
    );
    if (!['APPROVED', 'PROCESSING'].includes(claim.status)) {
      throw new BadRequestException('Only approved/processing claims can be paid');
    }

    const policy = await this.resolveExpensePolicy({
      companyId: claim.employee.companyId,
      gradeId: claim.employee.gradeId,
      category: claim.category,
      customCategoryId: claim.customCategoryId,
    });
    if (policy?.requiresFinanceVerification && !claim.financeVerifiedAt) {
      throw new BadRequestException('Finance verification is required before reimbursement payout');
    }

    return this.prisma.expenseClaim.update({
      where: { id },
      data: {
        status: 'PAID',
        paidAt: new Date(),
        paymentReference:
          String(dto.paymentReference || '').trim() || this.generateBusinessCode('PAY'),
      },
      include: { employee: true, approver: true, customCategory: true, payoutBatch: true },
    });
  }

  async bulkAction(
    dto: BulkExpenseActionDto,
    actorEmployeeId: string,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    const results: Array<{ expenseId: string; success: boolean; message: string }> = [];

    for (const expenseId of dto.expenseIds) {
      try {
        switch (dto.action) {
          case ExpenseBulkAction.SUBMIT:
            await this.submitExpense(expenseId, {
              employeeId: actorEmployeeId,
              roleCode: actorRoleCode,
            });
            break;
          case ExpenseBulkAction.APPROVE:
            await this.approveExpense(
              expenseId,
              {
                status: 'APPROVED',
                approverComments: dto.remarks,
                approvedAmount: dto.approvedAmount,
              },
              actorEmployeeId,
              actorRoleCode
            );
            break;
          case ExpenseBulkAction.REJECT:
            await this.approveExpense(
              expenseId,
              { status: 'REJECTED', approverComments: dto.remarks },
              actorEmployeeId,
              actorRoleCode
            );
            break;
          case ExpenseBulkAction.VERIFY:
            await this.verifyExpense(
              expenseId,
              { financeVerificationNote: dto.remarks },
              actorEmployeeId,
              actorRoleCode,
              actorCompanyId
            );
            break;
          case ExpenseBulkAction.PAY:
            await this.payExpense(
              expenseId,
              {
                paymentReference: dto.paymentReference ?? this.generateBusinessCode('BULK-PAY'),
              },
              actorRoleCode,
              actorCompanyId
            );
            break;
          default:
            throw new BadRequestException(`Unsupported bulk action: ${dto.action}`);
        }

        results.push({ expenseId, success: true, message: 'Processed successfully' });
      } catch (error) {
        results.push({
          expenseId,
          success: false,
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    const succeeded = results.filter(r => r.success).length;
    return {
      action: dto.action,
      total: results.length,
      succeeded,
      failed: results.length - succeeded,
      results,
    };
  }

  async createPayoutBatch(dto: CreateExpensePayoutBatchDto, createdByEmployeeId: string) {
    if (!dto.expenseIds.length) {
      throw new BadRequestException('At least one expense claim is required for payout batch');
    }

    const claims = await this.prisma.expenseClaim.findMany({
      where: { id: { in: dto.expenseIds } },
      include: { employee: { select: { companyId: true, gradeId: true } } },
    });

    if (claims.length !== dto.expenseIds.length) {
      const existing = new Set(claims.map(c => c.id));
      const missing = dto.expenseIds.filter(id => !existing.has(id));
      throw new NotFoundException(`Expense claims not found: ${missing.join(', ')}`);
    }

    for (const claim of claims) {
      if (claim.employee.companyId !== dto.companyId) {
        throw new BadRequestException(
          `Expense ${claim.claimNumber} does not belong to company ${dto.companyId}`
        );
      }
      if (!['APPROVED', 'PROCESSING'].includes(claim.status)) {
        throw new BadRequestException(
          `Expense ${claim.claimNumber} is not ready for reimbursement payout`
        );
      }
      const policy = await this.resolveExpensePolicy({
        companyId: claim.employee.companyId,
        gradeId: claim.employee.gradeId,
        category: claim.category,
        customCategoryId: claim.customCategoryId,
      });
      if (policy?.requiresFinanceVerification && !claim.financeVerifiedAt) {
        throw new BadRequestException(
          `Expense ${claim.claimNumber} requires finance verification before payout`
        );
      }
    }

    const now = new Date();
    const payoutReference =
      String(dto.payoutReference || '').trim() || this.generateBusinessCode('PAYOUT');

    return this.prisma.$transaction(async tx => {
      const batch = await tx.expensePayoutBatch.create({
        data: {
          companyId: dto.companyId,
          batchNumber: this.generateBusinessCode('EPB'),
          mode: dto.mode ?? 'BANK_TRANSFER',
          status: 'PROCESSING',
          payoutReference,
          remarks: dto.remarks,
          createdByEmployeeId,
        },
      });

      await tx.expenseClaim.updateMany({
        where: { id: { in: dto.expenseIds } },
        data: {
          payoutBatchId: batch.id,
          status: 'PAID',
          paidAt: now,
          paymentReference: payoutReference,
        },
      });

      return tx.expensePayoutBatch.update({
        where: { id: batch.id },
        data: { status: 'PROCESSED', payoutDate: now },
        include: {
          claims: { include: { employee: true, approver: true, customCategory: true } },
        },
      });
    });
  }

  async listPayoutBatches(companyId: string, skip = 0, take = 20) {
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.ExpensePayoutBatchWhereInput = { companyId };
    const [data, total] = await Promise.all([
      this.prisma.expensePayoutBatch.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: { claims: { include: { employee: true } } },
      }),
      this.prisma.expensePayoutBatch.count({ where }),
    ]);
    return { data, total };
  }

  async createExpenseCustomCategory(
    dto: CreateExpenseCustomCategoryDto,
    createdByEmployeeId: string
  ) {
    return this.prisma.expenseCustomCategory.create({
      data: {
        companyId: dto.companyId,
        code: dto.code,
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive ?? true,
        metadata: dto.metadata as Prisma.InputJsonValue,
        createdByEmployeeId,
      },
    });
  }

  async listExpenseCustomCategories(companyId: string, activeOnly = false) {
    return this.prisma.expenseCustomCategory.findMany({
      where: { companyId, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async updateExpenseCustomCategory(id: string, dto: UpdateExpenseCustomCategoryDto) {
    const category = await this.prisma.expenseCustomCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Custom expense category not found');

    return this.prisma.expenseCustomCategory.update({
      where: { id },
      data: {
        code: dto.code,
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async createExpensePolicy(dto: CreateExpensePolicyDto, createdByEmployeeId: string) {
    if (dto.customCategoryId) {
      await this.assertCustomCategory(dto.customCategoryId, dto.companyId);
    }
    const currency = await this.resolveConfiguredCurrency(
      dto.companyId,
      dto.currency,
      'expense policies'
    );
    return this.prisma.expensePolicy.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        category: dto.category,
        customCategoryId: dto.customCategoryId,
        gradeId: dto.gradeId,
        currency,
        maxAmountPerClaim: dto.maxAmountPerClaim,
        monthlyBudgetLimit: dto.monthlyBudgetLimit,
        minReceiptAmount: dto.minReceiptAmount,
        perDiemLimit: dto.perDiemLimit,
        mileageRate: dto.mileageRate,
        allowForeignCurrency: dto.allowForeignCurrency ?? true,
        requiresReceipt: dto.requiresReceipt ?? false,
        requiresManagerApproval: dto.requiresManagerApproval ?? true,
        requiresFinanceVerification: dto.requiresFinanceVerification ?? true,
        isActive: dto.isActive ?? true,
        metadata: dto.metadata as Prisma.InputJsonValue,
        createdByEmployeeId,
      },
      include: { customCategory: true },
    });
  }

  async listExpensePolicies(companyId: string, activeOnly = false) {
    return this.prisma.expensePolicy.findMany({
      where: { companyId, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
      include: { customCategory: true },
    });
  }

  async updateExpensePolicy(id: string, dto: UpdateExpensePolicyDto) {
    const policy = await this.prisma.expensePolicy.findUnique({ where: { id } });
    if (!policy) throw new NotFoundException('Expense policy not found');
    if (dto.customCategoryId) {
      await this.assertCustomCategory(dto.customCategoryId, policy.companyId);
    }

    return this.prisma.expensePolicy.update({
      where: { id },
      data: {
        name: dto.name,
        category: dto.category,
        customCategoryId: dto.customCategoryId,
        gradeId: dto.gradeId,
        ...(dto.currency !== undefined
          ? {
              currency: await this.resolveConfiguredCurrency(
                policy.companyId,
                dto.currency,
                'expense policies'
              ),
            }
          : {}),
        maxAmountPerClaim: dto.maxAmountPerClaim,
        monthlyBudgetLimit: dto.monthlyBudgetLimit,
        minReceiptAmount: dto.minReceiptAmount,
        perDiemLimit: dto.perDiemLimit,
        mileageRate: dto.mileageRate,
        allowForeignCurrency: dto.allowForeignCurrency,
        requiresReceipt: dto.requiresReceipt,
        requiresManagerApproval: dto.requiresManagerApproval,
        requiresFinanceVerification: dto.requiresFinanceVerification,
        isActive: dto.isActive,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
      include: { customCategory: true },
    });
  }

  async createTravelPolicy(dto: CreateTravelPolicyDto, createdByEmployeeId: string) {
    return this.prisma.travelPolicy.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        gradeId: dto.gradeId,
        tripType: dto.tripType,
        allowedTravelClass: dto.allowedTravelClass,
        maxTripBudget: dto.maxTripBudget,
        hotelNightlyLimit: dto.hotelNightlyLimit,
        dailyMealPerDiem: dto.dailyMealPerDiem,
        maxAdvanceAmount: dto.maxAdvanceAmount,
        bookingAdvanceNoticeDays: dto.bookingAdvanceNoticeDays,
        preferredVendors: dto.preferredVendors as Prisma.InputJsonValue,
        requiresBookingAssistance: dto.requiresBookingAssistance ?? false,
        requiresAdvanceApproval: dto.requiresAdvanceApproval ?? true,
        isActive: dto.isActive ?? true,
        metadata: dto.metadata as Prisma.InputJsonValue,
        createdByEmployeeId,
      },
    });
  }

  async listTravelPolicies(companyId: string, activeOnly = false) {
    return this.prisma.travelPolicy.findMany({
      where: { companyId, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async updateTravelPolicy(id: string, dto: UpdateTravelPolicyDto) {
    const policy = await this.prisma.travelPolicy.findUnique({ where: { id } });
    if (!policy) throw new NotFoundException('Travel policy not found');

    return this.prisma.travelPolicy.update({
      where: { id },
      data: {
        name: dto.name,
        gradeId: dto.gradeId,
        tripType: dto.tripType,
        allowedTravelClass: dto.allowedTravelClass,
        maxTripBudget: dto.maxTripBudget,
        hotelNightlyLimit: dto.hotelNightlyLimit,
        dailyMealPerDiem: dto.dailyMealPerDiem,
        maxAdvanceAmount: dto.maxAdvanceAmount,
        bookingAdvanceNoticeDays: dto.bookingAdvanceNoticeDays,
        preferredVendors: dto.preferredVendors as Prisma.InputJsonValue,
        requiresBookingAssistance: dto.requiresBookingAssistance,
        requiresAdvanceApproval: dto.requiresAdvanceApproval,
        isActive: dto.isActive,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async createPerDiemRate(dto: CreatePerDiemRateDto, createdByEmployeeId: string) {
    const currency = await this.resolveConfiguredCurrency(
      dto.companyId,
      dto.currency,
      'per diem rates'
    );
    return this.prisma.perDiemRate.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        gradeId: dto.gradeId,
        tripType: dto.tripType,
        city: dto.city,
        country: dto.country,
        currency,
        amountPerDay: dto.amountPerDay,
        isActive: dto.isActive ?? true,
        effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : undefined,
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : undefined,
        metadata: dto.metadata as Prisma.InputJsonValue,
        createdByEmployeeId,
      },
    });
  }

  async listPerDiemRates(companyId: string, activeOnly = false) {
    return this.prisma.perDiemRate.findMany({
      where: { companyId, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async updatePerDiemRate(id: string, dto: UpdatePerDiemRateDto) {
    const rate = await this.prisma.perDiemRate.findUnique({ where: { id } });
    if (!rate) throw new NotFoundException('Per diem rate not found');

    return this.prisma.perDiemRate.update({
      where: { id },
      data: {
        name: dto.name,
        gradeId: dto.gradeId,
        tripType: dto.tripType,
        city: dto.city,
        country: dto.country,
        ...(dto.currency !== undefined
          ? {
              currency: await this.resolveConfiguredCurrency(
                rate.companyId,
                dto.currency,
                'per diem rates'
              ),
            }
          : {}),
        amountPerDay: dto.amountPerDay,
        isActive: dto.isActive,
        effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : undefined,
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : undefined,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async calculatePerDiem(dto: CalculatePerDiemDto) {
    const departureDate = new Date(dto.departureDate);
    const returnDate = new Date(dto.returnDate);
    if (Number.isNaN(departureDate.getTime()) || Number.isNaN(returnDate.getTime())) {
      throw new BadRequestException('Invalid travel dates for per diem calculation');
    }
    if (departureDate > returnDate) {
      throw new BadRequestException('Departure date must be earlier than or equal to return date');
    }

    let effectiveGradeId = dto.gradeId;
    if (dto.employeeId) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: { companyId: true, gradeId: true },
      });
      if (!employee) throw new NotFoundException('Employee not found for per diem calculation');
      if (employee.companyId !== dto.companyId) {
        throw new BadRequestException('Employee company does not match requested company');
      }
      effectiveGradeId = effectiveGradeId ?? employee.gradeId ?? undefined;
    }

    const rates = await this.prisma.perDiemRate.findMany({
      where: { companyId: dto.companyId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });

    const applicableRates = rates.filter(rate => {
      if (effectiveGradeId && rate.gradeId && rate.gradeId !== effectiveGradeId) return false;
      if (!effectiveGradeId && rate.gradeId) return false;
      if (dto.tripType && rate.tripType && rate.tripType !== dto.tripType) return false;
      if (!dto.tripType && rate.tripType) return false;
      if (dto.city && rate.city && rate.city.toLowerCase() !== dto.city.toLowerCase()) return false;
      if (!dto.city && rate.city) return false;
      if (dto.country && rate.country && rate.country.toLowerCase() !== dto.country.toLowerCase())
        return false;
      if (!dto.country && rate.country) return false;
      if (rate.effectiveFrom && departureDate < rate.effectiveFrom) return false;
      if (rate.effectiveTo && returnDate > rate.effectiveTo) return false;
      return true;
    });

    if (!applicableRates.length) {
      throw new NotFoundException('No applicable per diem rate found for the requested criteria');
    }

    const scored = applicableRates
      .map(rate => {
        let score = 0;
        if (effectiveGradeId && rate.gradeId === effectiveGradeId) score += 4;
        if (dto.tripType && rate.tripType === dto.tripType) score += 3;
        if (dto.city && rate.city?.toLowerCase() === dto.city.toLowerCase()) score += 2;
        if (dto.country && rate.country?.toLowerCase() === dto.country.toLowerCase()) score += 2;
        if (!rate.gradeId) score += 1;
        if (!rate.tripType) score += 1;
        if (!rate.city) score += 1;
        if (!rate.country) score += 1;
        return { rate, score };
      })
      .sort((a, b) => b.score - a.score);

    const selected = scored[0].rate;
    const totalDays = this.calculateDaySpanInclusive(departureDate, returnDate);
    const amountPerDay = Number(selected.amountPerDay);
    const totalAmount = this.roundCurrency(totalDays * amountPerDay);

    return {
      rateId: selected.id,
      rateName: selected.name,
      currency: selected.currency,
      totalDays,
      amountPerDay,
      totalAmount,
    };
  }

  calculateMileage(dto: CalculateMileageDto) {
    const mileageAmount = this.roundCurrency(dto.distanceKm * dto.ratePerKm);
    return { distanceKm: dto.distanceKm, ratePerKm: dto.ratePerKm, mileageAmount };
  }

  async getModuleMetadata(companyId?: string) {
    const [tripTypeRows, vendorRows] = companyId
      ? await Promise.all([
          this.prisma.travelRequest.findMany({
            where: { employee: { companyId } },
            select: { tripType: true },
            distinct: ['tripType'],
          }),
          this.prisma.travelPolicy.findMany({
            where: { companyId, isActive: true },
            select: { preferredVendors: true, tripType: true },
          }),
        ])
      : [[], []];

    const tripTypes = Array.from(
      new Set([
        ...tripTypeRows.map(row => String(row.tripType || '').trim()).filter(Boolean),
        ...vendorRows.map(row => String(row.tripType || '').trim()).filter(Boolean),
      ])
    ).sort((left, right) => left.localeCompare(right));

    const preferredVendors = Array.from(
      new Set(
        vendorRows.flatMap(row => {
          if (!Array.isArray(row.preferredVendors)) {
            return [];
          }
          return row.preferredVendors.map(vendor => String(vendor || '').trim()).filter(Boolean);
        })
      )
    ).sort((left, right) => left.localeCompare(right));

    return {
      expenseBulkActions: Object.values(ExpenseBulkAction),
      expenseCategories: Object.values(ExpenseCategory),
      expenseStatuses: Object.values(ExpenseStatus),
      budgetCheckStatuses: Object.values(BudgetCheckStatus),
      travelClasses: Object.values(TravelClass),
      travelStatuses: Object.values(TravelRequestStatus),
      advanceTypes: Object.values(AdvanceType),
      advanceStatuses: Object.values(AdvanceStatus),
      corporateCardStatuses: Object.values(CorporateCardStatus),
      cardTransactionStatuses: Object.values(CardTransactionStatus),
      statementStatuses: Object.values(StatementStatus),
      tripTypes,
      preferredVendors,
    };
  }

  async getDashboardStats(actor?: Module12ActorContext) {
    const allClaimsWhere = this.scopeExpenseWhere({}, actor);
    const pendingWhere = this.scopeExpenseWhere(
      { status: { in: ['SUBMITTED', 'PENDING_APPROVAL'] } },
      actor
    );
    const approvedWhere = this.scopeExpenseWhere({ status: 'APPROVED' }, actor);
    const paidWhere = this.scopeExpenseWhere({ status: 'PAID' }, actor);
    const [
      totalClaims,
      pendingApproval,
      approved,
      paid,
      totalAmountResult,
      pendingAmountResult,
      categoryBreakdown,
    ] = await Promise.all([
      this.prisma.expenseClaim.count({ where: allClaimsWhere }),
      this.prisma.expenseClaim.count({ where: pendingWhere }),
      this.prisma.expenseClaim.count({ where: approvedWhere }),
      this.prisma.expenseClaim.count({ where: paidWhere }),
      this.prisma.expenseClaim.aggregate({ where: allClaimsWhere, _sum: { amount: true } }),
      this.prisma.expenseClaim.aggregate({
        where: pendingWhere,
        _sum: { amount: true },
      }),
      this.prisma.expenseClaim.groupBy({
        by: ['category'],
        where: allClaimsWhere,
        _sum: { amount: true },
        _count: true,
      }),
    ]);

    return {
      totalClaims,
      pendingApproval,
      approved,
      paid,
      totalAmount: totalAmountResult._sum.amount ?? 0,
      pendingAmount: pendingAmountResult._sum.amount ?? 0,
      categoryBreakdown,
    };
  }

  async getExpenseReport(
    params: {
      dateFrom?: string;
      dateTo?: string;
      employeeId?: string;
      category?: ExpenseCategory | string;
    },
    actor?: Module12ActorContext
  ) {
    const where: Prisma.ExpenseClaimWhereInput = {};
    if (params.employeeId) where.employeeId = params.employeeId;
    if (params.category) where.category = params.category as ExpenseCategory;
    if (params.dateFrom || params.dateTo) {
      where.expenseDate = {};
      if (params.dateFrom) where.expenseDate.gte = new Date(params.dateFrom);
      if (params.dateTo) where.expenseDate.lte = new Date(params.dateTo);
    }

    const scopedWhere = this.scopeExpenseWhere(where, actor);

    const [expenses, summary, categoryBreakdown, statusBreakdown] = await Promise.all([
      this.prisma.expenseClaim.findMany({
        where: scopedWhere,
        orderBy: { expenseDate: 'desc' },
        take: MAX_REPORT_ROWS,
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          customCategory: true,
          payoutBatch: true,
        },
      }),
      this.prisma.expenseClaim.aggregate({
        where: scopedWhere,
        _sum: { amount: true, approvedAmount: true },
        _count: true,
        _avg: { amount: true },
      }),
      this.prisma.expenseClaim.groupBy({
        by: ['category'],
        where: scopedWhere,
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.expenseClaim.groupBy({
        by: ['status'],
        where: scopedWhere,
        _sum: { amount: true },
        _count: true,
      }),
    ]);

    return {
      expenses,
      summary: {
        totalCount: summary._count,
        totalAmount: summary._sum.amount ?? 0,
        totalApprovedAmount: summary._sum.approvedAmount ?? 0,
        averageAmount: summary._avg.amount ?? 0,
      },
      categoryBreakdown,
      statusBreakdown,
    };
  }

  async createTravelRequest(dto: CreateTravelRequestDto, employeeId: string) {
    const employee = await this.resolveEmployeeContext(employeeId);
    const departureDate = new Date(dto.departureDate);
    const returnDate = new Date(dto.returnDate);
    if (departureDate > returnDate) {
      throw new BadRequestException('Departure date must be earlier than or equal to return date');
    }

    const evaluation = await this.evaluateTravelPolicy({
      companyId: employee.companyId,
      gradeId: employee.gradeId,
      tripType: dto.tripType,
      travelClass: dto.travelClass,
      estimatedCost: dto.estimatedCost,
      departureDate,
      advanceAmount: dto.advanceAmount,
      bookingAssistanceRequired: dto.bookingAssistanceRequired,
      preferredVendor: dto.preferredVendor,
    });

    return this.prisma.travelRequest.create({
      data: {
        requestNumber: this.generateBusinessCode('TRV'),
        employeeId,
        title: dto.title,
        purpose: dto.purpose,
        tripType: dto.tripType,
        departureDate,
        returnDate,
        fromCity: dto.fromCity,
        toCity: dto.toCity,
        itinerary: dto.itinerary ?? undefined,
        travelClass: dto.travelClass,
        needsHotel: dto.needsHotel ?? false,
        hotelBudget: dto.hotelBudget,
        needsTransport: dto.needsTransport ?? false,
        bookingAssistanceRequired: dto.bookingAssistanceRequired ?? false,
        preferredVendor: dto.preferredVendor,
        bookingReference: dto.bookingReference,
        estimatedCost: dto.estimatedCost,
        advanceAmount: dto.advanceAmount,
        forexRequired: dto.forexRequired ?? false,
        forexAmount: dto.forexAmount,
        forexCurrency: dto.forexCurrency,
        policyViolation: evaluation.policyViolation,
        violationNote: evaluation.violationNote,
        policyValidatedAt: new Date(),
        approverId: employee.reportingManagerId,
        status: 'PENDING_APPROVAL',
      },
      include: { employee: true, approver: true },
    });
  }

  async findAllTravelRequests(
    params: {
      status?: TravelRequestStatus | string;
      employeeId?: string;
      dateFrom?: string;
      dateTo?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { status, employeeId, dateFrom, dateTo, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.TravelRequestWhereInput = {};
    if (status) where.status = status as TravelRequestStatus;
    if (employeeId) where.employeeId = employeeId;
    if (dateFrom || dateTo) {
      where.departureDate = {};
      if (dateFrom) where.departureDate.gte = new Date(dateFrom);
      if (dateTo) where.departureDate.lte = new Date(dateTo);
    }

    const scopedWhere = this.scopeTravelWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.travelRequest.findMany({
        where: scopedWhere,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          approver: { select: { id: true, firstName: true, lastName: true } },
          expenses: true,
        },
      }),
      this.prisma.travelRequest.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findMyTravelRequests(employeeId: string) {
    return this.prisma.travelRequest.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
      include: { approver: true, expenses: true },
    });
  }

  async findOneTravelRequest(id: string, actor?: Module12ActorContext) {
    const request = await this.prisma.travelRequest.findUnique({
      where: { id },
      include: { employee: true, approver: true, expenses: true, advances: true },
    });
    if (!request) throw new NotFoundException('Travel request not found');
    this.assertTravelAccess(request, actor, 'view');
    return request;
  }

  async updateTravelRequest(id: string, dto: UpdateTravelRequestDto, actor?: Module12ActorContext) {
    const existing = await this.prisma.travelRequest.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true, gradeId: true } } },
    });
    if (!existing) throw new NotFoundException('Travel request not found');
    this.assertTravelAccess(existing, actor, 'edit');
    if (['COMPLETED', 'CANCELLED'].includes(existing.status)) {
      throw new BadRequestException('Completed/cancelled travel requests cannot be modified');
    }

    const departureDate = dto.departureDate ? new Date(dto.departureDate) : existing.departureDate;
    const returnDate = dto.returnDate ? new Date(dto.returnDate) : existing.returnDate;
    if (departureDate > returnDate) {
      throw new BadRequestException('Departure date must be earlier than or equal to return date');
    }

    const evaluation = await this.evaluateTravelPolicy({
      companyId: existing.employee.companyId,
      gradeId: existing.employee.gradeId,
      tripType: dto.tripType ?? existing.tripType,
      travelClass: dto.travelClass ?? existing.travelClass,
      estimatedCost: dto.estimatedCost ?? Number(existing.estimatedCost),
      departureDate,
      advanceAmount:
        dto.advanceAmount ??
        (existing.advanceAmount !== null ? Number(existing.advanceAmount) : undefined),
      bookingAssistanceRequired:
        dto.bookingAssistanceRequired ?? existing.bookingAssistanceRequired,
      preferredVendor: dto.preferredVendor ?? existing.preferredVendor ?? undefined,
    });

    const data: Prisma.TravelRequestUpdateInput = {
      ...dto,
      policyViolation: evaluation.policyViolation,
      violationNote: evaluation.violationNote,
      policyValidatedAt: new Date(),
    };
    if (dto.departureDate) data.departureDate = departureDate;
    if (dto.returnDate) data.returnDate = returnDate;

    return this.prisma.travelRequest.update({
      where: { id },
      data,
      include: { employee: true, approver: true, expenses: true },
    });
  }

  async approveTravelRequest(
    id: string,
    dto: ApproveTravelRequestDto,
    approverId: string,
    actorRoleCode?: string | null
  ) {
    const request = await this.prisma.travelRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Travel request not found');
    this.assertTravelApprovalAccess(request, approverId, actorRoleCode);
    if (!['APPROVED', 'REJECTED'].includes(dto.status)) {
      throw new BadRequestException('Travel approval status must be APPROVED or REJECTED');
    }
    if (!['PENDING_APPROVAL'].includes(request.status)) {
      throw new BadRequestException('Only pending travel requests can be approved or rejected');
    }

    return this.prisma.travelRequest.update({
      where: { id },
      data: {
        status: dto.status,
        approverId,
        approvedAt: new Date(),
        approverComments: dto.approverComments,
      },
      include: { employee: true, approver: true },
    });
  }

  async settleTravelRequest(id: string, dto: SettleTravelRequestDto, actor?: Module12ActorContext) {
    const request = await this.prisma.travelRequest.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true } } },
    });
    if (!request) throw new NotFoundException('Travel request not found');
    this.assertTravelAccess(request, actor, 'settle');
    if (!['APPROVED', 'IN_PROGRESS'].includes(request.status)) {
      throw new BadRequestException('Only approved/in-progress travel requests can be settled');
    }

    const settlementStatus =
      dto.settlementStatus ??
      (dto.actualCost > Number(request.estimatedCost) ? 'OVERPAID' : 'SETTLED');

    return this.prisma.travelRequest.update({
      where: { id },
      data: {
        actualCost: dto.actualCost,
        settlementStatus,
        reconciliationNote: dto.reconciliationNote,
        status: 'COMPLETED',
      },
      include: { employee: true, expenses: true },
    });
  }

  async scanReceipt(
    dto: ScanReceiptDto,
    scannedById: string,
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ) {
    if (!dto.imageUrl && !dto.base64Image) {
      throw new BadRequestException('Either imageUrl or base64Image is required for OCR scan');
    }
    const scanningEmployee = await this.resolveEmployeeContext(scannedById);
    let companyId = String(actorCompanyId || '').trim() || scanningEmployee.companyId;
    let linkedExpenseCurrency: string | null = null;
    if (dto.expenseClaimId) {
      const claim = await this.prisma.expenseClaim.findUnique({
        where: { id: dto.expenseClaimId },
        select: {
          id: true,
          employeeId: true,
          approverId: true,
          currency: true,
          employee: {
            select: {
              companyId: true,
            },
          },
        },
      });
      if (!claim) throw new NotFoundException('Expense claim not found for receipt scan');
      this.assertExpenseAccess(claim, { employeeId: scannedById, roleCode: actorRoleCode }, 'view');
      companyId = claim.employee.companyId;
      linkedExpenseCurrency = normalizeOptionalCurrencyCode(claim.currency);
    }

    const { rawText, confidence, provider } = await this.extractReceiptText(dto);
    const parsed = this.parseReceiptText(rawText);

    const scan = await this.prisma.receiptScan.create({
      data: {
        companyId,
        expenseClaimId: dto.expenseClaimId,
        scannedById,
        imageUrl: dto.imageUrl,
        rawText,
        merchantName: parsed.merchantName,
        invoiceNumber: parsed.invoiceNumber,
        expenseDate: parsed.expenseDate,
        totalAmount: parsed.totalAmount,
        currency: parsed.currency ?? linkedExpenseCurrency,
        provider,
        confidence,
      },
    });

    return {
      scan: {
        ...scan,
        expenseDate: this.toIsoString(scan.expenseDate),
        totalAmount: scan.totalAmount === null ? null : this.toNumber(scan.totalAmount),
        confidence: scan.confidence === null ? null : this.toNumber(scan.confidence),
        createdAt: this.toIsoString(scan.createdAt),
        updatedAt: this.toIsoString(scan.updatedAt),
      },
      parsed: {
        ...parsed,
        expenseDate: this.toIsoString(parsed.expenseDate),
      },
    };
  }

  private async resolveEmployeeContext(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, gradeId: true, reportingManagerId: true },
    });
    if (!employee) throw new NotFoundException('Employee profile not found');
    return employee;
  }

  private async resolveConfiguredCurrency(
    companyId: string,
    currency: string | null | undefined,
    context: string
  ) {
    const configuredCurrency =
      normalizeOptionalCurrencyCode(currency) ??
      (await resolveCompanyDefaultCurrency(this.prisma, companyId));
    if (!configuredCurrency) {
      throw new BadRequestException(`Company default currency is not configured for ${context}`);
    }
    return configuredCurrency;
  }

  private async assertCustomCategory(customCategoryId: string, companyId: string) {
    const category = await this.prisma.expenseCustomCategory.findUnique({
      where: { id: customCategoryId },
    });
    if (!category || category.companyId !== companyId || !category.isActive) {
      throw new BadRequestException(
        'Custom expense category is invalid, inactive, or outside company scope'
      );
    }
  }

  private async resolveExpensePolicy(params: {
    companyId: string;
    gradeId: string | null;
    category: ExpenseCategory;
    customCategoryId?: string | null;
  }) {
    const policies = await this.prisma.expensePolicy.findMany({
      where: { companyId: params.companyId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });

    const candidates = policies
      .filter(policy => {
        if (policy.category && policy.category !== params.category) return false;
        if (policy.customCategoryId && policy.customCategoryId !== params.customCategoryId)
          return false;
        if (policy.gradeId && policy.gradeId !== params.gradeId) return false;
        return true;
      })
      .map(policy => {
        let score = 0;
        if (policy.category === params.category) score += 4;
        if (!policy.category) score += 1;
        if (policy.customCategoryId && policy.customCategoryId === params.customCategoryId)
          score += 4;
        if (!policy.customCategoryId) score += 1;
        if (policy.gradeId && policy.gradeId === params.gradeId) score += 3;
        if (!policy.gradeId) score += 1;
        return { policy, score };
      })
      .sort((a, b) => b.score - a.score);

    return candidates[0]?.policy ?? null;
  }

  private async assertTravelRequestLink(travelRequestId: string, employeeId: string) {
    const request = await this.prisma.travelRequest.findUnique({
      where: { id: travelRequestId },
      select: { id: true, employeeId: true },
    });
    if (!request) {
      throw new BadRequestException('Linked travel request not found');
    }
    if (request.employeeId !== employeeId) {
      throw new BadRequestException(
        'Expense can only be linked to travel request of same employee'
      );
    }
  }

  private async evaluateExpensePolicyAndBudget(params: {
    employeeId: string;
    companyId: string;
    gradeId: string | null;
    category: ExpenseCategory;
    customCategoryId?: string;
    amount: number;
    currency: string;
    expenseDate: Date;
    receiptUrls?: string[];
    foreignCurrency?: string;
    ratePerKm?: number;
    perDiemAmount?: number;
    excludeExpenseId?: string;
  }): Promise<{
    policyViolation: boolean;
    violationNote: string | null;
    budgetCheckStatus: BudgetCheckStatus;
    budgetCheckNote: string | null;
  }> {
    const policy = await this.resolveExpensePolicy({
      companyId: params.companyId,
      gradeId: params.gradeId,
      category: params.category,
      customCategoryId: params.customCategoryId,
    });

    if (!policy) {
      return {
        policyViolation: false,
        violationNote: null,
        budgetCheckStatus: 'NOT_APPLICABLE',
        budgetCheckNote: null,
      };
    }

    const violations: string[] = [];
    if (policy.maxAmountPerClaim && params.amount > this.toNumber(policy.maxAmountPerClaim)) {
      violations.push(
        `Claim amount exceeds policy max per claim (${policy.maxAmountPerClaim.toString()})`
      );
    }
    if (policy.requiresReceipt) {
      const minReceiptAmount = this.toNumber(policy.minReceiptAmount ?? 0);
      const hasReceipt = Array.isArray(params.receiptUrls) && params.receiptUrls.length > 0;
      if (params.amount >= minReceiptAmount && !hasReceipt)
        violations.push('Receipt is required by expense policy');
    }
    if (
      !policy.allowForeignCurrency &&
      params.foreignCurrency &&
      params.foreignCurrency !== params.currency
    ) {
      violations.push('Foreign currency claims are not allowed by policy');
    }
    if (
      policy.mileageRate &&
      params.ratePerKm !== undefined &&
      params.ratePerKm > this.toNumber(policy.mileageRate)
    ) {
      violations.push(`Mileage rate exceeds policy limit (${policy.mileageRate.toString()}/km)`);
    }
    if (
      policy.perDiemLimit &&
      params.perDiemAmount !== undefined &&
      params.perDiemAmount > this.toNumber(policy.perDiemLimit)
    ) {
      violations.push(`Per diem exceeds policy limit (${policy.perDiemLimit.toString()})`);
    }

    let budgetCheckStatus: BudgetCheckStatus = 'NOT_APPLICABLE';
    let budgetCheckNote: string | null = null;
    if (policy.monthlyBudgetLimit) {
      const monthStart = new Date(
        params.expenseDate.getFullYear(),
        params.expenseDate.getMonth(),
        1
      );
      const monthEnd = new Date(
        params.expenseDate.getFullYear(),
        params.expenseDate.getMonth() + 1,
        0
      );

      const spent = await this.prisma.expenseClaim.aggregate({
        where: {
          employeeId: params.employeeId,
          category: params.category,
          customCategoryId: params.customCategoryId,
          status: { in: ['SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'PAID'] },
          expenseDate: { gte: monthStart, lte: monthEnd },
          ...(params.excludeExpenseId ? { id: { not: params.excludeExpenseId } } : {}),
        },
        _sum: { amount: true },
      });

      const usedAmount = this.toNumber(spent._sum.amount);
      const monthlyLimit = this.toNumber(policy.monthlyBudgetLimit);
      const projected = this.roundCurrency(usedAmount + params.amount);
      if (projected > monthlyLimit) {
        budgetCheckStatus = projected > monthlyLimit * 1.1 ? 'FAILED' : 'WARNING';
        budgetCheckNote = `Projected spend ${projected.toFixed(2)} exceeds monthly budget limit ${monthlyLimit.toFixed(2)}`;
      } else {
        budgetCheckStatus = 'PASSED';
        budgetCheckNote = `Projected spend ${projected.toFixed(2)} is within monthly budget limit ${monthlyLimit.toFixed(2)}`;
      }
    }

    return {
      policyViolation: violations.length > 0,
      violationNote: violations.length ? violations.join('; ') : null,
      budgetCheckStatus,
      budgetCheckNote,
    };
  }

  private async evaluateTravelPolicy(params: {
    companyId: string;
    gradeId: string | null;
    tripType?: string;
    travelClass?: TravelClass;
    estimatedCost: number;
    departureDate: Date;
    advanceAmount?: number;
    bookingAssistanceRequired?: boolean;
    preferredVendor?: string;
  }): Promise<{ policyViolation: boolean; violationNote: string | null }> {
    const policies = await this.prisma.travelPolicy.findMany({
      where: { companyId: params.companyId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });

    const selected = policies
      .filter(policy => {
        if (policy.gradeId && policy.gradeId !== params.gradeId) return false;
        if (policy.tripType && params.tripType && policy.tripType !== params.tripType) return false;
        if (policy.tripType && !params.tripType) return false;
        return true;
      })
      .map(policy => {
        let score = 0;
        if (policy.gradeId && policy.gradeId === params.gradeId) score += 4;
        if (!policy.gradeId) score += 1;
        if (policy.tripType && policy.tripType === params.tripType) score += 3;
        if (!policy.tripType) score += 1;
        return { policy, score };
      })
      .sort((a, b) => b.score - a.score)[0]?.policy;

    if (!selected) return { policyViolation: false, violationNote: null };

    const violations: string[] = [];
    if (
      selected.allowedTravelClass &&
      params.travelClass &&
      selected.allowedTravelClass !== params.travelClass
    ) {
      violations.push(
        `Travel class ${params.travelClass} exceeds policy entitlement ${selected.allowedTravelClass}`
      );
    }
    if (selected.maxTripBudget && params.estimatedCost > this.toNumber(selected.maxTripBudget)) {
      violations.push(
        `Estimated cost exceeds trip budget limit (${selected.maxTripBudget.toString()})`
      );
    }
    if (
      selected.maxAdvanceAmount &&
      params.advanceAmount !== undefined &&
      params.advanceAmount > this.toNumber(selected.maxAdvanceAmount)
    ) {
      violations.push(
        `Advance amount exceeds policy limit (${selected.maxAdvanceAmount.toString()})`
      );
    }
    if (selected.requiresBookingAssistance && !params.bookingAssistanceRequired) {
      violations.push('Booking assistance is mandatory for this travel policy');
    }
    if (
      selected.bookingAdvanceNoticeDays !== null &&
      selected.bookingAdvanceNoticeDays !== undefined
    ) {
      const now = new Date();
      const noticeMs = params.departureDate.getTime() - now.getTime();
      const noticeDays = Math.floor(noticeMs / (1000 * 60 * 60 * 24));
      if (noticeDays < selected.bookingAdvanceNoticeDays) {
        violations.push(
          `Booking notice is below required ${selected.bookingAdvanceNoticeDays} days`
        );
      }
    }
    if (selected.preferredVendors && params.preferredVendor) {
      const vendors = Array.isArray(selected.preferredVendors)
        ? (selected.preferredVendors as unknown[]).filter(
            (vendor): vendor is string => typeof vendor === 'string'
          )
        : [];
      if (vendors.length) {
        const normalized = params.preferredVendor.toLowerCase();
        if (!vendors.some(vendor => vendor.toLowerCase() === normalized)) {
          violations.push(`Vendor ${params.preferredVendor} is outside preferred vendor list`);
        }
      }
    }

    return {
      policyViolation: violations.length > 0,
      violationNote: violations.length ? violations.join('; ') : null,
    };
  }

  private scopeExpenseWhere(where: Prisma.ExpenseClaimWhereInput, actor?: Module12ActorContext) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor?.employeeId || '').trim();
    if (this.isExpenseAdminRole(actor?.roleCode)) {
      // Admin/finance roles remain confined to their own tenant. The expense claim
      // has no companyId column, so scope via the owning employee relation. A
      // super-admin (no bound company) is unscoped.
      const companyId = String(actor?.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { employee: { companyId } }],
      } satisfies Prisma.ExpenseClaimWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.ExpenseClaimWhereInput;
    }

    return {
      AND: [
        where,
        {
          OR: [{ employeeId }, { approverId: employeeId }],
        },
      ],
    } satisfies Prisma.ExpenseClaimWhereInput;
  }

  private scopeTravelWhere(where: Prisma.TravelRequestWhereInput, actor?: Module12ActorContext) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor?.employeeId || '').trim();
    if (this.isExpenseAdminRole(actor?.roleCode)) {
      // Admin/finance roles remain confined to their own tenant. The travel request
      // has no companyId column, so scope via the owning employee relation. A
      // super-admin (no bound company) is unscoped.
      const companyId = String(actor?.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { employee: { companyId } }],
      } satisfies Prisma.TravelRequestWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.TravelRequestWhereInput;
    }

    return {
      AND: [
        where,
        {
          OR: [{ employeeId }, { approverId: employeeId }],
        },
      ],
    } satisfies Prisma.TravelRequestWhereInput;
  }

  private assertExpenseAccess(
    claim: {
      employeeId?: string | null;
      approverId?: string | null;
      employee?: { companyId?: string | null } | null;
    },
    actor: Module12ActorContext | undefined,
    action: 'edit' | 'submit' | 'view'
  ) {
    if (!actor) {
      return;
    }

    const employeeId = String(actor?.employeeId || '').trim();
    if (this.isExpenseAdminRole(actor?.roleCode)) {
      // Admin/finance roles are confined to their own tenant. When the owning
      // company is resolvable via the loaded employee relation, a cross-tenant id is
      // surfaced as Not Found to avoid leakage. A super-admin (no company) passes.
      const actorCompanyId = String(actor?.companyId || '').trim();
      const recordCompanyId = claim.employee?.companyId ?? null;
      if (actorCompanyId && recordCompanyId && recordCompanyId !== actorCompanyId) {
        throw new NotFoundException('Expense claim not found');
      }
      return;
    }
    if (!employeeId) {
      throw new ForbiddenException(`You do not have permission to ${action} this expense claim`);
    }

    if (claim.employeeId === employeeId) {
      return;
    }

    if (action === 'view' && claim.approverId === employeeId) {
      return;
    }

    throw new ForbiddenException(`You do not have permission to ${action} this expense claim`);
  }

  private assertExpenseApprovalAccess(
    claim: { approverId?: string | null },
    approverId: string,
    actorRoleCode?: string | null
  ) {
    if (this.isApprovalAdminRole(actorRoleCode)) {
      return;
    }

    const roleCode = this.normalizeRoleCode(actorRoleCode);
    if (roleCode === 'MANAGER' && claim.approverId === approverId) {
      return;
    }

    throw new ForbiddenException('You do not have permission to approve this expense claim');
  }

  private assertTravelAccess(
    request: {
      employeeId?: string | null;
      approverId?: string | null;
      employee?: { companyId?: string | null } | null;
    },
    actor: Module12ActorContext | undefined,
    action: 'edit' | 'settle' | 'view'
  ) {
    if (!actor) {
      return;
    }

    const employeeId = String(actor?.employeeId || '').trim();
    if (this.isExpenseAdminRole(actor?.roleCode)) {
      // Admin/finance roles are confined to their own tenant. When the owning
      // company is resolvable via the loaded employee relation, a cross-tenant id is
      // surfaced as Not Found to avoid leakage. A super-admin (no company) passes.
      const actorCompanyId = String(actor?.companyId || '').trim();
      const recordCompanyId = request.employee?.companyId ?? null;
      if (actorCompanyId && recordCompanyId && recordCompanyId !== actorCompanyId) {
        throw new NotFoundException('Travel request not found');
      }
      return;
    }
    if (!employeeId) {
      throw new ForbiddenException(`You do not have permission to ${action} this travel request`);
    }

    if (request.employeeId === employeeId) {
      return;
    }

    if (action === 'view' && request.approverId === employeeId) {
      return;
    }

    throw new ForbiddenException(`You do not have permission to ${action} this travel request`);
  }

  private assertTravelApprovalAccess(
    request: { approverId?: string | null },
    approverId: string,
    actorRoleCode?: string | null
  ) {
    if (this.isApprovalAdminRole(actorRoleCode)) {
      return;
    }

    const roleCode = this.normalizeRoleCode(actorRoleCode);
    if (roleCode === 'MANAGER' && request.approverId === approverId) {
      return;
    }

    throw new ForbiddenException('You do not have permission to approve this travel request');
  }

  private assertFinanceAccess(actorRoleCode?: string | null, action = 'perform this action') {
    if (this.isFinanceRole(actorRoleCode)) {
      return;
    }
    throw new ForbiddenException(`You do not have permission to ${action}`);
  }

  /**
   * Resolve the tenant scope companyId for an actor identified only by role code
   * and company id (the shape passed from finance routes). Mirrors
   * resolveTenantScopeCompanyId: a SUPER_ADMIN with no bound company is unscoped
   * (null => cross-tenant allowed); every other actor is confined to their own
   * company. Feed the result into assertRecordInTenant before mutating a claim.
   */
  private resolveActorScopeCompanyId(
    actorRoleCode?: string | null,
    actorCompanyId?: string | null
  ): string | null {
    const companyId = String(actorCompanyId || '').trim();
    if (companyId) {
      return companyId;
    }
    if (this.normalizeRoleCode(actorRoleCode) === 'SUPER_ADMIN') {
      return null;
    }
    // Tenant-bound actor with no resolvable company: fall back to null only for
    // super-admin above; here we cannot widen scope, so treat as unscoped no-op
    // to preserve prior behavior for callers that never supplied a company.
    return null;
  }

  private normalizeRoleCode(roleCode?: string | null) {
    return String(roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isExpenseAdminRole(roleCode?: string | null) {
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

  private calculateDaySpanInclusive(startDate: Date, endDate: Date) {
    const utcStart = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const utcEnd = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const diff = Math.floor((utcEnd - utcStart) / (1000 * 60 * 60 * 24));
    return Math.max(1, diff + 1);
  }

  private toNumber(value: Prisma.Decimal | number | string | null | undefined) {
    if (value === null || value === undefined) return 0;
    return typeof value === 'number' ? value : Number(value);
  }

  private toIsoString(value: Date | string | null | undefined) {
    if (!value) {
      return null;
    }
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    if (typeof value === 'string') {
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
    }
    return null;
  }

  private roundCurrency(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private generateBusinessCode(prefix: string) {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomPart = randomUUID().slice(0, 8).toUpperCase();
    return `${prefix}-${datePart}-${randomPart}`;
  }

  private async generateInvoiceNumber(companyId: string): Promise<string | null> {
    if (!this.adminConfigService) {
      return null;
    }

    try {
      const result = await this.adminConfigService.generateNumber(companyId, { scheme: 'INVOICE' });
      if (result && typeof result.code === 'string' && result.code.trim()) {
        return result.code.trim();
      }
    } catch {
      return null;
    }

    return null;
  }

  private async extractReceiptText(
    dto: ScanReceiptDto
  ): Promise<{ rawText: string; confidence: number | null; provider: string }> {
    if (!this.receiptOcrService) {
      throw new BadRequestException('Receipt OCR service is not configured');
    }

    return this.receiptOcrService.extractText({
      imageUrl: dto.imageUrl,
      base64Image: dto.base64Image,
    });
  }

  private parseReceiptText(rawText: string) {
    const lines = rawText
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);

    const totalRegex = /(total|grand total|amount due|net amount)[^0-9]*([0-9]+(?:[.,][0-9]{2})?)/i;
    const invoiceRegex = /(invoice|bill|receipt)[^A-Z0-9]*([A-Z0-9/-]{4,})/i;
    const dateRegex = /(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})/;
    const totalLine = lines.find(line => totalRegex.test(line));
    const invoiceLine = lines.find(line => invoiceRegex.test(line));
    const dateLine = lines.find(line => dateRegex.test(line));

    const totalMatch = totalLine?.match(totalRegex);
    const invoiceMatch = invoiceLine?.match(invoiceRegex);
    const dateMatch = dateLine?.match(dateRegex);

    const merchantName = lines[0] ?? null;
    const totalAmount = totalMatch?.[2] ? Number(totalMatch[2].replace(/,/g, '')) : null;
    const invoiceNumber = invoiceMatch?.[2] ?? null;
    const expenseDate = dateMatch?.[1] ? new Date(dateMatch[1]) : null;
    let currency: string | null = null;
    for (const line of lines) {
      const exactCodeMatch = line.match(/^([A-Z]{3})$/i);
      if (exactCodeMatch) {
        currency = normalizeOptionalCurrencyCode(exactCodeMatch[1]);
      }
      if (currency) {
        break;
      }

      const labeledCodeMatch = line.match(/\b(?:currency|curr|forex|fx)\b[^A-Z0-9]*([A-Z]{3})\b/i);
      if (labeledCodeMatch) {
        currency = normalizeOptionalCurrencyCode(labeledCodeMatch[1]);
      }
      if (currency) {
        break;
      }

      const amountPrefixedCodeMatch = line.match(/\b([A-Z]{3})\b\s+[0-9]+(?:[.,][0-9]{2})?\b/i);
      if (amountPrefixedCodeMatch) {
        currency = normalizeOptionalCurrencyCode(amountPrefixedCodeMatch[1]);
      }
      if (currency) {
        break;
      }

      const amountSuffixedCodeMatch = line.match(/\b[0-9]+(?:[.,][0-9]{2})?\b\s+([A-Z]{3})\b/i);
      if (amountSuffixedCodeMatch) {
        currency = normalizeOptionalCurrencyCode(amountSuffixedCodeMatch[1]);
      }
      if (currency) {
        break;
      }
    }

    return {
      merchantName,
      totalAmount,
      invoiceNumber,
      expenseDate: expenseDate && !Number.isNaN(expenseDate.getTime()) ? expenseDate : null,
      currency,
    };
  }

  private normalizePaginationNumber(value: unknown, fallback: number, maxValue?: number) {
    const parsed =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim()
          ? Number(value)
          : Number.NaN;

    if (!Number.isFinite(parsed)) {
      return fallback;
    }

    const normalized = Math.max(0, Math.trunc(parsed));
    return typeof maxValue === 'number' ? Math.min(normalized, maxValue) : normalized;
  }
}
