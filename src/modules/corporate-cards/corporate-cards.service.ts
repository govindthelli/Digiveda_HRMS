import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CardTransactionStatus,
  CorporateCardStatus,
  ExpenseCategory,
  Prisma,
  StatementStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  normalizeOptionalCurrencyCode,
  resolveCompanyDefaultCurrency,
} from '../../common/utils/locale.util';
import {
  CategorizeCardTransactionDto,
  CreateCardStatementDto,
  CreateCorporateCardDto,
  ImportCardTransactionsDto,
  ManageCardLimitDto,
  ReconcileStatementDto,
  UpdateCorporateCardDto,
} from './dto';

type Module12ActorContext = {
  employeeId?: string | null;
  roleCode?: string | null;
  companyId?: string | null;
};

// Hard upper bound on a single page size to prevent resource-exhaustion via huge `take`.
const MAX_PAGE_SIZE = 100;

@Injectable()
export class CorporateCardsService {
  constructor(private readonly prisma: PrismaService) {}

  async createCard(dto: CreateCorporateCardDto, createdById: string, actor?: Module12ActorContext) {
    this.assertCardAdminAccess(actor?.roleCode, 'create corporate cards');
    await this.ensureEmployeeExists(dto.cardholderId, actor);
    return this.prisma.corporateCard.create({
      data: {
        cardholderId: dto.cardholderId,
        cardNumberMasked: dto.cardNumberMasked,
        issuer: dto.issuer,
        cardType: dto.cardType,
        creditLimit: dto.creditLimit,
        availableLimit: dto.availableLimit ?? dto.creditLimit,
        billingCycleDay: dto.billingCycleDay,
        issuedDate: dto.issuedDate ? new Date(dto.issuedDate) : undefined,
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : undefined,
        status: dto.status ?? 'ACTIVE',
        isVirtual: dto.isVirtual ?? false,
        notes: dto.notes,
        createdById,
      },
      include: {
        cardholder: true,
        createdBy: true,
      },
    });
  }

  async updateCard(id: string, dto: UpdateCorporateCardDto, actor?: Module12ActorContext) {
    this.assertCardAdminAccess(actor?.roleCode, 'update corporate cards');
    await this.ensureCardExists(id, actor);
    return this.prisma.corporateCard.update({
      where: { id },
      data: {
        cardNumberMasked: dto.cardNumberMasked,
        issuer: dto.issuer,
        cardType: dto.cardType,
        creditLimit: dto.creditLimit,
        availableLimit: dto.availableLimit,
        billingCycleDay: dto.billingCycleDay,
        issuedDate: dto.issuedDate ? new Date(dto.issuedDate) : undefined,
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : undefined,
        status: dto.status,
        isVirtual: dto.isVirtual,
        notes: dto.notes,
      },
      include: {
        cardholder: true,
        createdBy: true,
      },
    });
  }

  async manageLimit(id: string, dto: ManageCardLimitDto, actor?: Module12ActorContext) {
    this.assertCardAdminAccess(actor?.roleCode, 'manage corporate card limits');
    const card = await this.ensureCardExists(id, actor);
    const nextCreditLimit = dto.creditLimit ?? Number(card.creditLimit);
    const nextAvailableLimit =
      dto.availableLimit ?? Number(card.availableLimit ?? card.creditLimit);
    if (nextAvailableLimit > nextCreditLimit) {
      throw new BadRequestException('Available limit cannot exceed credit limit');
    }

    const notes = [card.notes, dto.notes].filter(Boolean).join(' | ') || null;

    return this.prisma.corporateCard.update({
      where: { id },
      data: {
        creditLimit: nextCreditLimit,
        availableLimit: nextAvailableLimit,
        status: dto.status,
        notes,
      },
      include: {
        cardholder: true,
        createdBy: true,
      },
    });
  }

  async findAllCards(
    params: {
      cardholderId?: string;
      status?: CorporateCardStatus | string;
      search?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { cardholderId, status, search, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.CorporateCardWhereInput = {};

    if (cardholderId) where.cardholderId = cardholderId;
    if (status) where.status = status as CorporateCardStatus;
    if (search) {
      where.OR = [
        { cardNumberMasked: { contains: search, mode: 'insensitive' } },
        { issuer: { contains: search, mode: 'insensitive' } },
      ];
    }

    const scopedWhere = this.scopeCardWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.corporateCard.findMany({
        where: scopedWhere,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: {
          cardholder: true,
          createdBy: true,
          _count: { select: { transactions: true, statements: true } },
        },
      }),
      this.prisma.corporateCard.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findOneCard(id: string, actor?: Module12ActorContext) {
    const card = await this.prisma.corporateCard.findUnique({
      where: { id },
      include: {
        cardholder: true,
        createdBy: true,
        transactions: {
          orderBy: { transactionDate: 'desc' },
          take: 20,
        },
        statements: {
          orderBy: [{ statementYear: 'desc' }, { statementMonth: 'desc' }],
          take: 12,
        },
      },
    });

    if (!card) {
      throw new NotFoundException('Corporate card not found');
    }

    this.assertCardAccess(card, actor);
    return card;
  }

  async importTransactions(
    cardId: string,
    dto: ImportCardTransactionsDto,
    actor?: Module12ActorContext
  ) {
    this.assertCardAdminAccess(actor?.roleCode, 'import corporate card transactions');
    const card = await this.ensureCardExists(cardId, actor);
    if (!dto.transactions.length) {
      throw new BadRequestException('At least one transaction is required for import');
    }

    const importBatchId = `CARD-IMPORT-${randomUUID().slice(0, 8).toUpperCase()}`;
    const companyCurrency = await resolveCompanyDefaultCurrency(
      this.prisma,
      card.cardholder.companyId
    );
    if (!companyCurrency) {
      throw new BadRequestException(
        'Company default currency is not configured for corporate card transactions'
      );
    }

    // Idempotent import: skip transactions whose (cardId, externalReference) already exists,
    // and dedupe references repeated within the same batch. Transactions without an external
    // reference cannot be deduped and are always imported.
    const providedRefs = dto.transactions
      .map(tx => tx.externalReference)
      .filter((ref): ref is string => Boolean(ref));
    const existing = providedRefs.length
      ? await this.prisma.corporateCardTransaction.findMany({
          where: { cardId, externalReference: { in: providedRefs } },
          select: { externalReference: true },
        })
      : [];
    const existingRefs = new Set(existing.map(item => item.externalReference));
    const seenInBatch = new Set<string>();
    const toImport = dto.transactions.filter(tx => {
      if (!tx.externalReference) return true;
      if (existingRefs.has(tx.externalReference) || seenInBatch.has(tx.externalReference)) {
        return false;
      }
      seenInBatch.add(tx.externalReference);
      return true;
    });
    const skipped = dto.transactions.length - toImport.length;

    const baseAvailable = Number(card.availableLimit ?? card.creditLimit);
    if (toImport.length === 0) {
      return {
        importBatchId,
        imported: 0,
        skipped,
        availableLimit: baseAvailable,
        transactions: [],
      };
    }

    const createInput: Prisma.CorporateCardTransactionCreateManyInput[] = toImport.map(tx => ({
      cardId,
      transactionDate: new Date(tx.transactionDate),
      postedDate: tx.postedDate ? new Date(tx.postedDate) : null,
      amount: tx.amount,
      currency: normalizeOptionalCurrencyCode(tx.currency) ?? companyCurrency,
      merchantName: tx.merchantName,
      merchantCategory: tx.merchantCategory,
      description: tx.description,
      externalReference: tx.externalReference,
      expenseCategory: tx.expenseCategory,
      isPersonal: tx.isPersonal ?? false,
      notes: tx.notes,
      status: 'IMPORTED',
      importBatchId,
    }));

    // Card charges reduce the available credit. Apply the decrement atomically (relative
    // update) so concurrent imports compose additively instead of overwriting an absolute
    // value computed from a stale pre-transaction read (lost-update race). The resulting
    // availableLimit is read back inside the same transaction and clamped to [0, creditLimit].
    const creditLimit = Number(card.creditLimit);
    const importedSpend = toImport.reduce((sum, tx) => sum + Number(tx.amount), 0);

    const [, updatedCard, transactions] = await this.prisma.$transaction([
      this.prisma.corporateCardTransaction.createMany({
        data: createInput,
        skipDuplicates: true,
      }),
      this.prisma.corporateCard.update({
        where: { id: cardId },
        data: { availableLimit: { decrement: importedSpend } },
        select: { availableLimit: true, creditLimit: true },
      }),
      this.prisma.corporateCardTransaction.findMany({
        where: { cardId, importBatchId },
        orderBy: { transactionDate: 'desc' },
      }),
    ]);

    // Clamp the post-decrement value to the valid window in case concurrent imports drove
    // the relative decrement past 0 (or, defensively, above the credit limit).
    const rawAvailable = Number(updatedCard.availableLimit ?? creditLimit);
    const clampedAvailable = Math.min(creditLimit, Math.max(0, rawAvailable));
    let nextAvailable = rawAvailable;
    if (clampedAvailable !== rawAvailable) {
      const reclamped = await this.prisma.corporateCard.update({
        where: { id: cardId },
        data: { availableLimit: clampedAvailable },
        select: { availableLimit: true },
      });
      nextAvailable = Number(reclamped.availableLimit ?? clampedAvailable);
    }

    return {
      importBatchId,
      imported: transactions.length,
      skipped,
      availableLimit: nextAvailable,
      transactions,
    };
  }

  async findTransactions(
    params: {
      cardId?: string;
      status?: CardTransactionStatus | string;
      expenseCategory?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { cardId, status, expenseCategory, skip = 0, take = 50 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 50, MAX_PAGE_SIZE);
    const where: Prisma.CorporateCardTransactionWhereInput = {};

    if (cardId) where.cardId = cardId;
    if (status) where.status = status as CardTransactionStatus;
    if (expenseCategory) where.expenseCategory = expenseCategory as ExpenseCategory;

    const scopedWhere = this.scopeTransactionWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.corporateCardTransaction.findMany({
        where: scopedWhere,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { transactionDate: 'desc' },
        include: {
          card: {
            select: {
              id: true,
              cardNumberMasked: true,
              issuer: true,
              cardholder: {
                select: {
                  id: true,
                  employeeCode: true,
                  firstName: true,
                  lastName: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.corporateCardTransaction.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async categorizeTransaction(
    id: string,
    dto: CategorizeCardTransactionDto,
    actor?: Module12ActorContext
  ) {
    this.assertCardAdminAccess(actor?.roleCode, 'categorize corporate card transactions');
    const transaction = await this.prisma.corporateCardTransaction.findUnique({
      where: { id },
      include: {
        card: { select: { cardholderId: true, cardholder: { select: { companyId: true } } } },
      },
    });
    if (!transaction) {
      throw new NotFoundException('Card transaction not found');
    }
    this.assertCardAccess(transaction.card, actor);

    // Guard the expense link: a card transaction may only be linked to one of the
    // cardholder's own expense claims (prevents linking another employee's/company's claim).
    if (dto.relatedExpenseId) {
      const expense = await this.prisma.expenseClaim.findUnique({
        where: { id: dto.relatedExpenseId },
        select: { employeeId: true },
      });
      if (!expense) {
        throw new BadRequestException('Related expense claim not found');
      }
      if (expense.employeeId !== transaction.card.cardholderId) {
        throw new BadRequestException(
          'Related expense claim must belong to the cardholder of this transaction'
        );
      }
    }

    return this.prisma.corporateCardTransaction.update({
      where: { id },
      data: {
        expenseCategory: dto.expenseCategory,
        relatedExpenseId: dto.relatedExpenseId,
        status: dto.status ?? 'CATEGORIZED',
        notes: dto.notes,
      },
    });
  }

  async createStatement(dto: CreateCardStatementDto, actor?: Module12ActorContext) {
    this.assertCardAdminAccess(actor?.roleCode, 'create corporate card statements');
    await this.ensureCardExists(dto.cardId, actor);
    return this.prisma.corporateCardStatement.create({
      data: {
        cardId: dto.cardId,
        statementMonth: dto.statementMonth,
        statementYear: dto.statementYear,
        periodStart: new Date(dto.periodStart),
        periodEnd: new Date(dto.periodEnd),
        statementDate: new Date(dto.statementDate),
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        openingBalance: dto.openingBalance ?? 0,
        closingBalance: dto.closingBalance,
        totalDebits: dto.totalDebits ?? 0,
        totalCredits: dto.totalCredits ?? 0,
        status: 'OPEN',
      },
      include: { card: true },
    });
  }

  async findStatements(
    params: {
      cardId?: string;
      status?: StatementStatus | string;
      skip?: number;
      take?: number;
    },
    actor?: Module12ActorContext
  ) {
    const { cardId, status, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.CorporateCardStatementWhereInput = {};
    if (cardId) where.cardId = cardId;
    if (status) where.status = status as StatementStatus;

    const scopedWhere = this.scopeStatementWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.corporateCardStatement.findMany({
        where: scopedWhere,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: [{ statementYear: 'desc' }, { statementMonth: 'desc' }],
        include: {
          card: true,
          reconciledBy: true,
        },
      }),
      this.prisma.corporateCardStatement.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async reconcileStatement(
    id: string,
    dto: ReconcileStatementDto,
    reconciledById: string,
    actor?: Module12ActorContext
  ) {
    this.assertCardAdminAccess(actor?.roleCode, 'reconcile corporate card statements');
    const statement = await this.ensureStatementExists(id, actor);
    const status = dto.status ?? 'RECONCILED';

    await this.prisma.$transaction(async tx => {
      await tx.corporateCardStatement.update({
        where: { id },
        data: {
          status,
          reconciledAt: new Date(),
          reconciledById,
        },
      });

      const transactionFilter: Prisma.CorporateCardTransactionWhereInput = dto.transactionIds
        ?.length
        ? { id: { in: dto.transactionIds }, cardId: statement.cardId }
        : {
            cardId: statement.cardId,
            transactionDate: {
              gte: statement.periodStart,
              lte: statement.periodEnd,
            },
          };

      await tx.corporateCardTransaction.updateMany({
        where: transactionFilter,
        data: { status: 'RECONCILED' },
      });
    });

    return this.prisma.corporateCardStatement.findUnique({
      where: { id },
      include: {
        card: true,
        reconciledBy: true,
      },
    });
  }

  async getDashboardStats(actor?: Module12ActorContext) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const cardWhere = this.scopeCardWhere({}, actor);
    const spendWhere = this.scopeTransactionWhere(
      { transactionDate: { gte: monthStart, lte: monthEnd } },
      actor
    );
    const unreconciledWhere = this.scopeTransactionWhere(
      { status: { in: ['IMPORTED', 'CATEGORIZED'] } },
      actor
    );
    const openStatementWhere = this.scopeStatementWhere({ status: 'OPEN' }, actor);

    const [
      totalCards,
      activeCards,
      blockedCards,
      totalMonthlySpend,
      unreconciledTransactions,
      openStatements,
      cardsByStatus,
    ] = await Promise.all([
      this.prisma.corporateCard.count({ where: cardWhere }),
      this.prisma.corporateCard.count({ where: this.scopeCardWhere({ status: 'ACTIVE' }, actor) }),
      this.prisma.corporateCard.count({ where: this.scopeCardWhere({ status: 'BLOCKED' }, actor) }),
      this.prisma.corporateCardTransaction.aggregate({
        where: spendWhere,
        _sum: { amount: true },
      }),
      this.prisma.corporateCardTransaction.count({
        where: unreconciledWhere,
      }),
      this.prisma.corporateCardStatement.count({
        where: openStatementWhere,
      }),
      this.prisma.corporateCard.groupBy({
        by: ['status'],
        where: cardWhere,
        _count: { id: true },
      }),
    ]);

    return {
      totalCards,
      activeCards,
      blockedCards,
      monthlySpend: totalMonthlySpend._sum.amount ?? 0,
      unreconciledTransactions,
      openStatements,
      cardsByStatus: cardsByStatus.map(entry => ({
        status: entry.status,
        count: entry._count.id,
      })),
    };
  }

  private normalizePaginationNumber(
    value: number | string | null | undefined,
    fallback: number,
    maxValue?: number
  ) {
    const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
    const normalized = Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
    return typeof maxValue === 'number' ? Math.min(normalized, maxValue) : normalized;
  }

  private scopeCardWhere(where: Prisma.CorporateCardWhereInput, actor?: Module12ActorContext) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isCardAdminRole(actor.roleCode)) {
      // Admin/finance roles remain confined to their own tenant. The card has no
      // companyId column, so scope via the owning cardholder relation. A super-admin
      // (no bound company) is unscoped.
      const companyId = String(actor.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { cardholder: { companyId } }],
      } satisfies Prisma.CorporateCardWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.CorporateCardWhereInput;
    }

    return {
      AND: [where, { cardholderId: employeeId }],
    } satisfies Prisma.CorporateCardWhereInput;
  }

  private scopeTransactionWhere(
    where: Prisma.CorporateCardTransactionWhereInput,
    actor?: Module12ActorContext
  ) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isCardAdminRole(actor.roleCode)) {
      // Admin/finance roles remain confined to their own tenant via the card's
      // cardholder relation. A super-admin (no bound company) is unscoped.
      const companyId = String(actor.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { card: { cardholder: { companyId } } }],
      } satisfies Prisma.CorporateCardTransactionWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.CorporateCardTransactionWhereInput;
    }

    return {
      AND: [
        where,
        {
          card: {
            cardholderId: employeeId,
          },
        },
      ],
    } satisfies Prisma.CorporateCardTransactionWhereInput;
  }

  private scopeStatementWhere(
    where: Prisma.CorporateCardStatementWhereInput,
    actor?: Module12ActorContext
  ) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isCardAdminRole(actor.roleCode)) {
      // Admin/finance roles remain confined to their own tenant via the card's
      // cardholder relation. A super-admin (no bound company) is unscoped.
      const companyId = String(actor.companyId || '').trim();
      if (!companyId) {
        return where;
      }
      return {
        AND: [where, { card: { cardholder: { companyId } } }],
      } satisfies Prisma.CorporateCardStatementWhereInput;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.CorporateCardStatementWhereInput;
    }

    return {
      AND: [
        where,
        {
          card: {
            cardholderId: employeeId,
          },
        },
      ],
    } satisfies Prisma.CorporateCardStatementWhereInput;
  }

  private assertCardAccess(
    card: { cardholderId?: string | null; cardholder?: { companyId?: string | null } | null },
    actor?: Module12ActorContext
  ) {
    if (!actor) {
      return;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isCardAdminRole(actor.roleCode)) {
      // Admin/finance roles are confined to their own tenant. When the owning company
      // is resolvable via the loaded cardholder relation, a cross-tenant id is
      // surfaced as Not Found to avoid leakage. A super-admin (no company) passes.
      const actorCompanyId = String(actor.companyId || '').trim();
      const recordCompanyId = card.cardholder?.companyId ?? null;
      if (actorCompanyId && recordCompanyId && recordCompanyId !== actorCompanyId) {
        throw new NotFoundException('Corporate card not found');
      }
      return;
    }
    if (!employeeId || card.cardholderId !== employeeId) {
      throw new ForbiddenException('You do not have permission to view this corporate card');
    }
  }

  private assertCardAdminAccess(actorRoleCode?: string | null, action = 'perform this action') {
    if (this.isCardAdminRole(actorRoleCode)) {
      return;
    }
    throw new ForbiddenException(`You do not have permission to ${action}`);
  }

  private normalizeRoleCode(roleCode?: string | null) {
    return String(roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isCardAdminRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN'].includes(
      this.normalizeRoleCode(roleCode)
    );
  }

  private async ensureCardExists(id: string, actor?: Module12ActorContext) {
    const card = await this.prisma.corporateCard.findUnique({
      where: { id },
      select: {
        id: true,
        creditLimit: true,
        availableLimit: true,
        notes: true,
        cardholder: {
          select: {
            companyId: true,
          },
        },
      },
    });
    if (!card) {
      throw new NotFoundException('Corporate card not found');
    }
    this.assertCardAccess({ cardholder: card.cardholder }, actor);
    return card;
  }

  private async ensureEmployeeExists(id: string, actor?: Module12ActorContext) {
    const employee = await this.prisma.employee.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee profile not found');
    }
    const actorCompanyId = String(actor?.companyId || '').trim();
    if (
      this.isCardAdminRole(actor?.roleCode) &&
      actorCompanyId &&
      employee.companyId !== actorCompanyId
    ) {
      throw new NotFoundException('Employee profile not found');
    }
    return employee;
  }

  private async ensureTransactionExists(id: string) {
    const transaction = await this.prisma.corporateCardTransaction.findUnique({ where: { id } });
    if (!transaction) {
      throw new NotFoundException('Card transaction not found');
    }
    return transaction;
  }

  private async ensureStatementExists(id: string, actor?: Module12ActorContext) {
    const statement = await this.prisma.corporateCardStatement.findUnique({
      where: { id },
      include: {
        card: {
          select: {
            cardholderId: true,
            cardholder: { select: { companyId: true } },
          },
        },
      },
    });
    if (!statement) {
      throw new NotFoundException('Card statement not found');
    }
    this.assertCardAccess(statement.card, actor);
    return statement;
  }
}
