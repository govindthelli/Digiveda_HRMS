import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CompensationApprovalStatus,
  CompensationCycleStatus,
  CompensationPlanningType,
  CompensationRecommendationStatus,
  CompensationWhatIfStatus,
  MarketDataSyncStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import {
  CreateCompensationApprovalStepDto,
  CreateCompensationBenchmarkDto,
  CreateCompensationBudgetAllocationDto,
  CreateCompensationCalibrationDto,
  CreateCompensationCycleDto,
  CreateCompensationJobMatchDto,
  CreateCompensationMarketDataProviderDto,
  CreateCompensationRecommendationDto,
  CreateCompensationWhatIfScenarioDto,
  RunCompensationMarketDataSyncDto,
  UpdateCompensationApprovalStepDto,
  UpdateCompensationBenchmarkDto,
  UpdateCompensationBudgetAllocationDto,
  UpdateCompensationCycleDto,
  UpdateCompensationJobMatchDto,
  UpdateCompensationMarketDataProviderDto,
  UpdateCompensationRecommendationDto,
  UpdateCompensationWhatIfScenarioDto,
} from './dto';

export type NumericLike = Prisma.Decimal | number | string | null | undefined;

/**
 * Prisma client usable both at the top level (PrismaService) and inside an
 * interactive `$transaction` callback (Prisma.TransactionClient). Budget
 * validation and the dependent denormalized writes accept this so they can be
 * executed atomically inside a single transaction.
 */
export type CompensationPrismaClient = PrismaService | Prisma.TransactionClient;

interface RecommendationValueProjection {
  currentAnnualCtc?: number;
  recommendedAnnualCtc?: number;
  recommendedIncreasePercent?: number;
  recommendedIncreaseAmount?: number;
  recommendedBonusAmount?: number;
  recommendedEquityValue?: number;
  planAmount: number;
}

export interface CompensationActorContext {
  companyId?: string;
  employeeId?: string;
  roleCode?: string;
  isSuperAdmin?: boolean;
}

@Injectable()
export abstract class CompensationPlanningCoreService {
  protected readonly defaultPlanningTypes: CompensationPlanningType[] = [
    CompensationPlanningType.ANNUAL_MERIT_INCREASE,
    CompensationPlanningType.PROMOTION_BUDGET,
    CompensationPlanningType.BONUS_PLANNING,
    CompensationPlanningType.EQUITY_PLANNING,
  ];

  constructor(protected readonly prisma: PrismaService) {}

  protected normalizeRoleCode(roleCode?: string | null) {
    return roleCode?.trim().toUpperCase();
  }

  protected isSuperAdminActor(actor?: CompensationActorContext) {
    return (
      actor?.isSuperAdmin === true || this.normalizeRoleCode(actor?.roleCode) === 'SUPER_ADMIN'
    );
  }

  protected isAdministrativeActor(actor?: CompensationActorContext) {
    const roleCode = this.normalizeRoleCode(actor?.roleCode);
    return (
      this.isSuperAdminActor(actor) ||
      roleCode === 'HR_ADMIN' ||
      roleCode === 'FINANCE_ADMIN' ||
      roleCode === 'ADMIN'
    );
  }

  protected isManagerActor(actor?: CompensationActorContext) {
    const roleCode = this.normalizeRoleCode(actor?.roleCode);
    return roleCode === 'MANAGER';
  }

  protected assertCompanyAccess(resourceCompanyId: string, actor?: CompensationActorContext) {
    if (this.isSuperAdminActor(actor)) {
      return;
    }
    if (!actor?.companyId) {
      throw new ForbiddenException('Company context is required for compensation planning access');
    }
    if (actor.companyId !== resourceCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }
  }

  protected requireActorEmployeeId(actor?: CompensationActorContext) {
    if (!actor?.employeeId) {
      throw new ForbiddenException('Employee profile is required for this operation');
    }
    return actor.employeeId;
  }

  protected asJson(value: unknown): Prisma.InputJsonValue | undefined {
    if (value === undefined) {
      return undefined;
    }
    return value as Prisma.InputJsonValue;
  }

  protected toNumber(value: NumericLike): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  protected toOptionalNumber(value: NumericLike): number | undefined {
    if (value === null || value === undefined) {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return undefined;
    }
    return parsed;
  }

  protected toDate(value: string | Date): Date {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid date value provided');
    }
    return parsed;
  }

  protected normalizeCurrencyCode(value?: string | null) {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    return normalized || undefined;
  }

  protected async resolveCompanyDefaultCurrency(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { currency: true },
    });
    const currency = this.normalizeCurrencyCode(company?.currency);
    if (!currency) {
      throw new BadRequestException(
        'Company default currency is not configured for compensation planning'
      );
    }
    return currency;
  }

  protected async resolveBenchmarkCurrency(companyId: string, currency?: string | null) {
    return this.normalizeCurrencyCode(currency) ?? this.resolveCompanyDefaultCurrency(companyId);
  }

  protected normalizePlanningTypes(types?: CompensationPlanningType[]): CompensationPlanningType[] {
    if (!types || types.length === 0) {
      return [...this.defaultPlanningTypes];
    }
    return Array.from(new Set(types));
  }

  protected getPlanBudget(
    cycle: {
      budget: NumericLike;
      meritBudget: NumericLike;
      promotionBudget: NumericLike;
      bonusBudget: NumericLike;
      equityBudget: NumericLike;
    },
    planType: CompensationPlanningType
  ) {
    switch (planType) {
      case CompensationPlanningType.ANNUAL_MERIT_INCREASE:
        return this.toNumber(cycle.meritBudget);
      case CompensationPlanningType.PROMOTION_BUDGET:
        return this.toNumber(cycle.promotionBudget);
      case CompensationPlanningType.BONUS_PLANNING:
        return this.toNumber(cycle.bonusBudget);
      case CompensationPlanningType.EQUITY_PLANNING:
        return this.toNumber(cycle.equityBudget);
      default:
        return 0;
    }
  }

  protected computeBudgetSplitTotal(dto: {
    meritBudget?: number;
    promotionBudget?: number;
    bonusBudget?: number;
    equityBudget?: number;
  }) {
    return (
      this.toNumber(dto.meritBudget) +
      this.toNumber(dto.promotionBudget) +
      this.toNumber(dto.bonusBudget) +
      this.toNumber(dto.equityBudget)
    );
  }

  protected validateCycleBudgetSplit(
    totalBudget: number,
    splitBudgetTotal: number,
    planningTypes: CompensationPlanningType[]
  ) {
    if (totalBudget < 0) {
      throw new BadRequestException('Cycle budget must be zero or greater');
    }

    if (splitBudgetTotal > totalBudget) {
      throw new BadRequestException('Plan-wise budgets exceed cycle budget');
    }

    if (planningTypes.length === 0) {
      throw new BadRequestException('At least one planning type is required');
    }
  }

  protected deriveRecommendationValues(
    planType: CompensationPlanningType,
    payload: {
      currentAnnualCtc?: number;
      recommendedAnnualCtc?: number;
      recommendedIncreasePercent?: number;
      recommendedIncreaseAmount?: number;
      recommendedBonusAmount?: number;
      recommendedEquityValue?: number;
    }
  ): RecommendationValueProjection {
    const currentAnnualCtc = payload.currentAnnualCtc;
    let recommendedAnnualCtc = payload.recommendedAnnualCtc;
    let recommendedIncreasePercent = payload.recommendedIncreasePercent;
    let recommendedIncreaseAmount = payload.recommendedIncreaseAmount;

    if (recommendedIncreaseAmount === undefined && currentAnnualCtc && recommendedIncreasePercent) {
      recommendedIncreaseAmount = (currentAnnualCtc * recommendedIncreasePercent) / 100;
    }

    if (
      recommendedIncreasePercent === undefined &&
      currentAnnualCtc &&
      recommendedIncreaseAmount !== undefined
    ) {
      recommendedIncreasePercent =
        currentAnnualCtc === 0 ? 0 : (recommendedIncreaseAmount / currentAnnualCtc) * 100;
    }

    if (
      recommendedAnnualCtc === undefined &&
      currentAnnualCtc !== undefined &&
      recommendedIncreaseAmount !== undefined
    ) {
      recommendedAnnualCtc = currentAnnualCtc + recommendedIncreaseAmount;
    }

    if (
      recommendedAnnualCtc !== undefined &&
      currentAnnualCtc !== undefined &&
      recommendedIncreaseAmount === undefined
    ) {
      recommendedIncreaseAmount = recommendedAnnualCtc - currentAnnualCtc;
    }

    const normalizedBonus = payload.recommendedBonusAmount ?? 0;
    const normalizedEquity = payload.recommendedEquityValue ?? 0;
    const normalizedIncrease = recommendedIncreaseAmount ?? 0;

    if (normalizedIncrease < 0 || normalizedBonus < 0 || normalizedEquity < 0) {
      throw new BadRequestException('Recommended values cannot be negative');
    }

    if (recommendedAnnualCtc !== undefined && recommendedAnnualCtc < 0) {
      throw new BadRequestException('recommendedAnnualCtc cannot be negative');
    }

    let planAmount = 0;
    if (
      planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
      planType === CompensationPlanningType.PROMOTION_BUDGET
    ) {
      planAmount = normalizedIncrease;
    } else if (planType === CompensationPlanningType.BONUS_PLANNING) {
      planAmount = normalizedBonus;
    } else if (planType === CompensationPlanningType.EQUITY_PLANNING) {
      planAmount = normalizedEquity;
    }

    return {
      currentAnnualCtc,
      recommendedAnnualCtc,
      recommendedIncreasePercent,
      recommendedIncreaseAmount,
      recommendedBonusAmount: normalizedBonus,
      recommendedEquityValue: normalizedEquity,
      planAmount,
    };
  }

  protected async ensureCycle(id: string, client: CompensationPrismaClient = this.prisma) {
    const cycle = await client.compensationCycle.findUnique({ where: { id } });
    if (!cycle) {
      throw new NotFoundException('Compensation cycle not found');
    }
    return cycle;
  }

  protected async ensureBenchmark(id: string) {
    const benchmark = await this.prisma.compensationBenchmark.findUnique({ where: { id } });
    if (!benchmark) {
      throw new NotFoundException('Compensation benchmark not found');
    }
    return benchmark;
  }

  protected async ensureRecommendation(id: string) {
    const recommendation = await this.prisma.compensationRecommendation.findUnique({
      where: { id },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    return recommendation;
  }

  protected async ensureProvider(id: string) {
    const provider = await this.prisma.compensationMarketDataProvider.findUnique({
      where: { id },
    });
    if (!provider) {
      throw new NotFoundException('Compensation market data provider not found');
    }
    return provider;
  }

  protected async ensureCycleAccessible(id: string, actor?: CompensationActorContext) {
    const cycle = await this.ensureCycle(id);
    this.assertCompanyAccess(cycle.companyId, actor);
    return cycle;
  }

  protected async ensureBenchmarkAccessible(id: string, actor?: CompensationActorContext) {
    const benchmark = await this.ensureBenchmark(id);
    this.assertCompanyAccess(benchmark.companyId, actor);
    return benchmark;
  }

  protected async ensureProviderAccessible(id: string, actor?: CompensationActorContext) {
    const provider = await this.ensureProvider(id);
    this.assertCompanyAccess(provider.companyId, actor);
    return provider;
  }

  protected async ensureRecommendationAccessible(id: string, actor?: CompensationActorContext) {
    const recommendation = await this.ensureRecommendation(id);
    this.assertCompanyAccess(recommendation.companyId, actor);
    return recommendation;
  }

  protected async getEmployeeSummary(companyId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: {
        id: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        skipLevelManagerId: true,
      },
    });
    if (!employee) {
      throw new BadRequestException('Invalid employeeId for company');
    }
    return employee;
  }

  protected async getManagedEmployeeIds(companyId: string, managerEmployeeId: string) {
    const managedIds = new Set<string>();
    let frontier = [managerEmployeeId];

    while (frontier.length > 0) {
      const reportees = await this.prisma.employee.findMany({
        where: {
          companyId,
          reportingManagerId: { in: frontier },
        },
        select: { id: true },
      });
      const nextFrontier: string[] = [];
      reportees.forEach(row => {
        if (!managedIds.has(row.id)) {
          managedIds.add(row.id);
          nextFrontier.push(row.id);
        }
      });
      frontier = nextFrontier;
    }

    const alternateReportees = await this.prisma.employee.findMany({
      where: {
        companyId,
        OR: [{ secondaryManagerId: managerEmployeeId }, { skipLevelManagerId: managerEmployeeId }],
      },
      select: { id: true },
    });
    alternateReportees.forEach(row => managedIds.add(row.id));

    return Array.from(managedIds);
  }

  protected async assertCanManageEmployee(
    companyId: string,
    employeeId: string,
    actor: CompensationActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    if (this.isAdministrativeActor(actor)) {
      return;
    }

    const actorEmployeeId = this.requireActorEmployeeId(actor);
    if (actorEmployeeId === employeeId) {
      throw new ForbiddenException('Self-service compensation recommendations are not allowed');
    }

    const managedIds = await this.getManagedEmployeeIds(companyId, actorEmployeeId);
    if (!managedIds.includes(employeeId)) {
      throw new ForbiddenException(
        'Managers can only access compensation plans for their reportees'
      );
    }
  }

  protected async assertCanAccessRecommendation(
    recommendation: { companyId: string; employeeId: string; managerEmployeeId?: string | null },
    actor?: CompensationActorContext
  ) {
    this.assertCompanyAccess(recommendation.companyId, actor);
    if (!actor) {
      return;
    }
    if (this.isAdministrativeActor(actor) || this.isSuperAdminActor(actor)) {
      return;
    }
    const actorEmployeeId = this.requireActorEmployeeId(actor);
    if (
      actorEmployeeId === recommendation.employeeId ||
      actorEmployeeId === recommendation.managerEmployeeId
    ) {
      return;
    }
    const managedIds = await this.getManagedEmployeeIds(recommendation.companyId, actorEmployeeId);
    if (!managedIds.includes(recommendation.employeeId)) {
      throw new ForbiddenException('You do not have access to this compensation recommendation');
    }
  }

  protected assertEditableRecommendationStatus(status?: CompensationRecommendationStatus) {
    if (
      status &&
      status !== CompensationRecommendationStatus.DRAFT &&
      status !== CompensationRecommendationStatus.SUBMITTED
    ) {
      throw new BadRequestException(
        'Use calibration and approval workflow endpoints to move recommendations beyond SUBMITTED'
      );
    }
  }

  protected async resolveRecommendationManagerEmployeeId(
    companyId: string,
    employeeId: string,
    requestedManagerEmployeeId: string | undefined,
    actor: CompensationActorContext
  ) {
    if (this.isAdministrativeActor(actor)) {
      const employee = await this.getEmployeeSummary(companyId, employeeId);
      const managerEmployeeId =
        requestedManagerEmployeeId ??
        employee.reportingManagerId ??
        employee.secondaryManagerId ??
        employee.skipLevelManagerId ??
        undefined;
      await this.ensureEmployeeInCompany(companyId, managerEmployeeId);
      return managerEmployeeId;
    }

    await this.assertCanManageEmployee(companyId, employeeId, actor);
    return this.requireActorEmployeeId(actor);
  }

  protected async ensureProviderInCompany(companyId: string, providerId?: string) {
    if (!providerId) {
      return;
    }
    const provider = await this.ensureProvider(providerId);
    if (provider.companyId !== companyId) {
      throw new BadRequestException('Provider does not belong to company');
    }
  }

  /**
   * Serialize concurrent budget writers on a single cycle by acquiring a
   * row-level lock (SELECT ... FOR UPDATE) for the duration of the enclosing
   * interactive transaction. This makes the validate-then-write budget guard
   * atomic: a second writer blocks until the first commits, then re-reads the
   * up-to-date totals. Mirrors the per-company numbering lock in admin-config.
   */
  protected async lockCycleRow(tx: Prisma.TransactionClient, cycleId: string) {
    await tx.$queryRaw`SELECT id FROM "compensation_cycles" WHERE id = ${cycleId} FOR UPDATE`;
  }

  protected async syncCycleBudgetMetrics(
    cycleId: string,
    client: CompensationPrismaClient = this.prisma
  ) {
    const [allocationAggregate, recommendationRows] = await Promise.all([
      client.compensationBudgetAllocation.aggregate({
        where: { cycleId },
        _sum: { allocatedAmount: true },
      }),
      client.compensationRecommendation.findMany({
        where: {
          cycleId,
          status: {
            in: [
              CompensationRecommendationStatus.SUBMITTED,
              CompensationRecommendationStatus.CALIBRATED,
              CompensationRecommendationStatus.APPROVED,
            ],
          },
        },
        select: {
          planType: true,
          recommendedIncreaseAmount: true,
          recommendedBonusAmount: true,
          recommendedEquityValue: true,
        },
      }),
    ]);

    const budgetAllocated = this.toNumber(allocationAggregate._sum.allocatedAmount);
    const budgetUtilized = recommendationRows.reduce((sum, row) => {
      if (
        row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
        row.planType === CompensationPlanningType.PROMOTION_BUDGET
      ) {
        return sum + this.toNumber(row.recommendedIncreaseAmount);
      }
      if (row.planType === CompensationPlanningType.BONUS_PLANNING) {
        return sum + this.toNumber(row.recommendedBonusAmount);
      }
      return sum + this.toNumber(row.recommendedEquityValue);
    }, 0);

    return client.compensationCycle.update({
      where: { id: cycleId },
      data: {
        budgetAllocated,
        budgetUtilized,
      },
    });
  }

  async createCycle(dto: CreateCompensationCycleDto) {
    const planningTypes = this.normalizePlanningTypes(dto.planningTypes);
    const totalBudget = this.toNumber(dto.budget);
    const splitBudgetTotal = this.computeBudgetSplitTotal(dto);
    this.validateCycleBudgetSplit(totalBudget, splitBudgetTotal, planningTypes);

    return this.prisma.compensationCycle.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        cycleYear: dto.cycleYear,
        budget: totalBudget,
        planningTypes,
        meritBudget: dto.meritBudget,
        promotionBudget: dto.promotionBudget,
        bonusBudget: dto.bonusBudget,
        equityBudget: dto.equityBudget,
        status: dto.status ?? CompensationCycleStatus.DRAFT,
        notes: dto.notes,
        configuration: this.asJson(dto.configuration),
      },
    });
  }

  async findCycles(companyId: string, status?: CompensationCycleStatus) {
    return this.prisma.compensationCycle.findMany({
      where: {
        companyId,
        ...(status ? { status } : {}),
      },
      orderBy: [{ cycleYear: 'desc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            allocations: true,
            recommendations: true,
            approvals: true,
            calibrations: true,
            whatIfScenarios: true,
          },
        },
      },
    });
  }

  async findCycleById(id: string, actor?: CompensationActorContext) {
    await this.ensureCycleAccessible(id, actor);
    return this.prisma.compensationCycle.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            allocations: true,
            recommendations: true,
            approvals: true,
            calibrations: true,
            whatIfScenarios: true,
          },
        },
      },
    });
  }

  async updateCycle(id: string, dto: UpdateCompensationCycleDto, actor?: CompensationActorContext) {
    const existing = await this.ensureCycleAccessible(id, actor);
    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for compensation cycle');
    }

    const planningTypes = dto.planningTypes
      ? this.normalizePlanningTypes(dto.planningTypes)
      : existing.planningTypes;

    const totalBudget = this.toNumber(dto.budget ?? existing.budget);
    const splitBudgetTotal = this.computeBudgetSplitTotal({
      meritBudget: dto.meritBudget ?? this.toNumber(existing.meritBudget),
      promotionBudget: dto.promotionBudget ?? this.toNumber(existing.promotionBudget),
      bonusBudget: dto.bonusBudget ?? this.toNumber(existing.bonusBudget),
      equityBudget: dto.equityBudget ?? this.toNumber(existing.equityBudget),
    });
    this.validateCycleBudgetSplit(totalBudget, splitBudgetTotal, planningTypes);

    const updated = await this.prisma.compensationCycle.update({
      where: { id },
      data: {
        name: dto.name,
        cycleYear: dto.cycleYear,
        budget: dto.budget,
        planningTypes: dto.planningTypes ? planningTypes : undefined,
        meritBudget: dto.meritBudget,
        promotionBudget: dto.promotionBudget,
        bonusBudget: dto.bonusBudget,
        equityBudget: dto.equityBudget,
        status: dto.status,
        notes: dto.notes,
        configuration: this.asJson(dto.configuration),
        approvalCompletedAt:
          dto.status === CompensationCycleStatus.APPROVED ? new Date() : undefined,
      },
    });

    await this.syncCycleBudgetMetrics(id);
    return updated;
  }

  async createBenchmark(dto: CreateCompensationBenchmarkDto, actor?: CompensationActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    await this.ensureProviderInCompany(dto.companyId, dto.providerId);
    const currency = await this.resolveBenchmarkCurrency(dto.companyId, dto.currency);
    return this.prisma.compensationBenchmark.create({
      data: {
        companyId: dto.companyId,
        role: dto.role,
        location: dto.location,
        level: dto.level,
        currency,
        marketMedian: dto.marketMedian,
        marketP25: dto.marketP25,
        marketP75: dto.marketP75,
        marketP90: dto.marketP90,
        externalJobCode: dto.externalJobCode,
        externalJobTitle: dto.externalJobTitle,
        providerId: dto.providerId,
        sourceType: dto.sourceType,
        source: dto.source,
        metadata: this.asJson(dto.metadata),
        effectiveDate: this.toDate(dto.effectiveDate),
      },
      include: {
        provider: true,
        jobMatches: true,
      },
    });
  }

  async findBenchmarks(companyId: string, role?: string, location?: string) {
    return this.prisma.compensationBenchmark.findMany({
      where: {
        companyId,
        ...(role ? { role: { contains: role, mode: 'insensitive' } } : {}),
        ...(location ? { location: { contains: location, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ effectiveDate: 'desc' }, { role: 'asc' }],
      include: {
        provider: true,
        jobMatches: {
          where: { isActive: true },
          orderBy: [{ matchScore: 'desc' }, { updatedAt: 'desc' }],
        },
      },
    });
  }

  async updateBenchmark(
    id: string,
    dto: UpdateCompensationBenchmarkDto,
    actor?: CompensationActorContext
  ) {
    const existing = await this.ensureBenchmarkAccessible(id, actor);
    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for compensation benchmark');
    }
    await this.ensureProviderInCompany(
      existing.companyId,
      dto.providerId ?? existing.providerId ?? undefined
    );
    const currency =
      dto.currency !== undefined
        ? await this.resolveBenchmarkCurrency(existing.companyId, dto.currency)
        : undefined;

    return this.prisma.compensationBenchmark.update({
      where: { id },
      data: {
        role: dto.role,
        location: dto.location,
        level: dto.level,
        currency,
        marketMedian: dto.marketMedian,
        marketP25: dto.marketP25,
        marketP75: dto.marketP75,
        marketP90: dto.marketP90,
        externalJobCode: dto.externalJobCode,
        externalJobTitle: dto.externalJobTitle,
        providerId: dto.providerId,
        sourceType: dto.sourceType,
        source: dto.source,
        metadata: this.asJson(dto.metadata),
        effectiveDate: dto.effectiveDate ? this.toDate(dto.effectiveDate) : undefined,
      },
      include: {
        provider: true,
        jobMatches: {
          where: { isActive: true },
          orderBy: [{ matchScore: 'desc' }, { updatedAt: 'desc' }],
        },
      },
    });
  }

  protected async ensureDepartmentInCompany(companyId: string, departmentId?: string) {
    if (!departmentId) {
      return;
    }
    const exists = await this.prisma.department.findFirst({
      where: { id: departmentId, companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid departmentId for company');
    }
  }

  protected async ensureLocationInCompany(companyId: string, locationId?: string) {
    if (!locationId) {
      return;
    }
    const exists = await this.prisma.location.findFirst({
      where: { id: locationId, companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid locationId for company');
    }
  }

  protected async ensureEmployeeInCompany(companyId: string, employeeId?: string) {
    if (!employeeId) {
      return;
    }
    const exists = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid employeeId for company');
    }
  }

  protected async validateAllocationBudget(
    cycleId: string,
    planType: CompensationPlanningType,
    allocatedAmount: number,
    excludeAllocationId?: string,
    client: CompensationPrismaClient = this.prisma
  ) {
    const cycle = await this.ensureCycle(cycleId, client);
    if (!cycle.planningTypes.includes(planType)) {
      throw new BadRequestException(`Plan type ${planType} is not enabled for this cycle`);
    }

    const allocations = await client.compensationBudgetAllocation.findMany({
      where: {
        cycleId,
        ...(excludeAllocationId ? { id: { not: excludeAllocationId } } : {}),
      },
      select: {
        planType: true,
        allocatedAmount: true,
      },
    });

    const totalAllocatedExcludingCurrent = allocations.reduce(
      (sum, row) => sum + this.toNumber(row.allocatedAmount),
      0
    );
    const planAllocatedExcludingCurrent = allocations
      .filter(row => row.planType === planType)
      .reduce((sum, row) => sum + this.toNumber(row.allocatedAmount), 0);

    const cycleBudget = this.toNumber(cycle.budget);
    if (totalAllocatedExcludingCurrent + allocatedAmount > cycleBudget + 0.0001) {
      throw new BadRequestException('Allocated budget exceeds total cycle budget');
    }

    const planBudget = this.getPlanBudget(cycle, planType);
    if (planBudget > 0 && planAllocatedExcludingCurrent + allocatedAmount > planBudget + 0.0001) {
      throw new BadRequestException(`Allocated budget exceeds ${planType} budget`);
    }
  }

  async createAllocation(
    cycleId: string,
    dto: CreateCompensationBudgetAllocationDto,
    actor?: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    if (dto.companyId !== cycle.companyId) {
      throw new BadRequestException('Company mismatch for budget allocation');
    }

    await Promise.all([
      this.ensureDepartmentInCompany(cycle.companyId, dto.departmentId),
      this.ensureLocationInCompany(cycle.companyId, dto.locationId),
      this.ensureEmployeeInCompany(cycle.companyId, dto.createdByEmployeeId),
    ]);
    if (this.toNumber(dto.utilizedAmount) > this.toNumber(dto.allocatedAmount) + 0.0001) {
      throw new BadRequestException('utilizedAmount cannot exceed allocatedAmount');
    }

    // Budget validation + create + metric sync must be atomic and serialized on
    // the cycle row; otherwise two concurrent writers can both pass the budget
    // check and overspend the cycle/plan budget (TOCTOU).
    return this.prisma.$transaction(async tx => {
      await this.lockCycleRow(tx, cycleId);
      await this.validateAllocationBudget(
        cycleId,
        dto.planType,
        this.toNumber(dto.allocatedAmount),
        undefined,
        tx
      );

      const allocation = await tx.compensationBudgetAllocation.create({
        data: {
          companyId: dto.companyId,
          cycleId,
          planType: dto.planType,
          departmentId: dto.departmentId,
          locationId: dto.locationId,
          allocatedAmount: dto.allocatedAmount,
          utilizedAmount: dto.utilizedAmount ?? 0,
          allocationNotes: dto.allocationNotes,
          createdByEmployeeId: dto.createdByEmployeeId,
        },
      });

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return allocation;
    });
  }

  async findAllocations(
    cycleId: string,
    planType?: CompensationPlanningType,
    actor?: CompensationActorContext
  ) {
    await this.ensureCycleAccessible(cycleId, actor);
    return this.prisma.compensationBudgetAllocation.findMany({
      where: {
        cycleId,
        ...(planType ? { planType } : {}),
      },
      orderBy: [{ planType: 'asc' }, { updatedAt: 'desc' }],
    });
  }

  async updateAllocation(
    cycleId: string,
    allocationId: string,
    dto: UpdateCompensationBudgetAllocationDto,
    actor?: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const existing = await this.prisma.compensationBudgetAllocation.findFirst({
      where: { id: allocationId, cycleId },
    });
    if (!existing) {
      throw new NotFoundException('Compensation allocation not found');
    }

    if (dto.companyId && dto.companyId !== cycle.companyId) {
      throw new BadRequestException('companyId cannot be changed for budget allocation');
    }

    const planType = dto.planType ?? existing.planType;
    const allocatedAmount = this.toNumber(dto.allocatedAmount ?? existing.allocatedAmount);
    const utilizedAmount = this.toNumber(dto.utilizedAmount ?? existing.utilizedAmount);
    if (utilizedAmount > allocatedAmount + 0.0001) {
      throw new BadRequestException('utilizedAmount cannot exceed allocatedAmount');
    }

    await Promise.all([
      this.ensureDepartmentInCompany(
        cycle.companyId,
        dto.departmentId ?? existing.departmentId ?? undefined
      ),
      this.ensureLocationInCompany(
        cycle.companyId,
        dto.locationId ?? existing.locationId ?? undefined
      ),
      this.ensureEmployeeInCompany(
        cycle.companyId,
        dto.createdByEmployeeId ?? existing.createdByEmployeeId ?? undefined
      ),
    ]);

    // Serialize on the cycle row and re-validate the budget inside the
    // transaction so concurrent updates cannot both pass the guard (TOCTOU).
    return this.prisma.$transaction(async tx => {
      await this.lockCycleRow(tx, cycleId);
      await this.validateAllocationBudget(cycleId, planType, allocatedAmount, allocationId, tx);

      const allocation = await tx.compensationBudgetAllocation.update({
        where: { id: allocationId },
        data: {
          planType: dto.planType,
          departmentId: dto.departmentId,
          locationId: dto.locationId,
          allocatedAmount: dto.allocatedAmount,
          utilizedAmount: dto.utilizedAmount,
          allocationNotes: dto.allocationNotes,
          createdByEmployeeId: dto.createdByEmployeeId,
        },
      });

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return allocation;
    });
  }

  protected async getCurrentAnnualCtc(employeeId: string) {
    const salary = await this.prisma.employeeSalary.findFirst({
      where: { employeeId, isCurrent: true },
      orderBy: { effectiveFrom: 'desc' },
      select: { annualCTC: true },
    });
    if (!salary) {
      return undefined;
    }
    return this.toNumber(salary.annualCTC);
  }

  protected async validateRecommendationBudget(
    cycleId: string,
    planType: CompensationPlanningType,
    planAmount: number,
    excludeRecommendationId?: string,
    client: CompensationPrismaClient = this.prisma
  ) {
    if (planAmount < 0) {
      throw new BadRequestException('Recommendation amount cannot be negative');
    }

    const cycle = await this.ensureCycle(cycleId, client);
    if (!cycle.planningTypes.includes(planType)) {
      throw new BadRequestException(`Plan type ${planType} is not enabled for this cycle`);
    }

    const recommendations = await client.compensationRecommendation.findMany({
      where: {
        cycleId,
        status: { not: CompensationRecommendationStatus.REJECTED },
        ...(excludeRecommendationId ? { id: { not: excludeRecommendationId } } : {}),
      },
      select: {
        planType: true,
        recommendedIncreaseAmount: true,
        recommendedBonusAmount: true,
        recommendedEquityValue: true,
      },
    });

    const utilizedByPlan = recommendations
      .filter(row => row.planType === planType)
      .reduce((sum, row) => {
        if (
          row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
          row.planType === CompensationPlanningType.PROMOTION_BUDGET
        ) {
          return sum + this.toNumber(row.recommendedIncreaseAmount);
        }
        if (row.planType === CompensationPlanningType.BONUS_PLANNING) {
          return sum + this.toNumber(row.recommendedBonusAmount);
        }
        return sum + this.toNumber(row.recommendedEquityValue);
      }, 0);

    const totalUtilized = recommendations.reduce((sum, row) => {
      if (
        row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
        row.planType === CompensationPlanningType.PROMOTION_BUDGET
      ) {
        return sum + this.toNumber(row.recommendedIncreaseAmount);
      }
      if (row.planType === CompensationPlanningType.BONUS_PLANNING) {
        return sum + this.toNumber(row.recommendedBonusAmount);
      }
      return sum + this.toNumber(row.recommendedEquityValue);
    }, 0);

    const planBudget = this.getPlanBudget(cycle, planType);
    let budgetLimitForPlan = planBudget > 0 ? planBudget : undefined;

    if (!budgetLimitForPlan) {
      const allocationAggregate = await client.compensationBudgetAllocation.aggregate({
        where: { cycleId, planType },
        _sum: { allocatedAmount: true },
      });
      const allocatedPlanBudget = this.toNumber(allocationAggregate._sum.allocatedAmount);
      if (allocatedPlanBudget > 0) {
        budgetLimitForPlan = allocatedPlanBudget;
      }
    }

    if (budgetLimitForPlan && utilizedByPlan + planAmount > budgetLimitForPlan + 0.0001) {
      throw new BadRequestException(`Recommendation exceeds available ${planType} budget`);
    }

    const cycleBudget = this.toNumber(cycle.budget);
    if (totalUtilized + planAmount > cycleBudget + 0.0001) {
      throw new BadRequestException('Recommendation exceeds available cycle budget');
    }
  }

  async createRecommendation(
    cycleId: string,
    dto: CreateCompensationRecommendationDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    if (dto.companyId !== cycle.companyId) {
      throw new BadRequestException('Company mismatch for compensation recommendation');
    }
    this.assertEditableRecommendationStatus(dto.status);

    await this.ensureEmployeeInCompany(cycle.companyId, dto.employeeId);
    const managerEmployeeId = await this.resolveRecommendationManagerEmployeeId(
      cycle.companyId,
      dto.employeeId,
      dto.managerEmployeeId,
      actor
    );

    const existing = await this.prisma.compensationRecommendation.findUnique({
      where: {
        cycleId_employeeId_planType: {
          cycleId,
          employeeId: dto.employeeId,
          planType: dto.planType,
        },
      },
    });
    if (existing) {
      throw new BadRequestException(
        'Compensation recommendation already exists for employee and plan type in this cycle'
      );
    }

    const currentAnnualCtc =
      dto.currentAnnualCtc ?? (await this.getCurrentAnnualCtc(dto.employeeId));
    const projection = this.deriveRecommendationValues(dto.planType, {
      currentAnnualCtc,
      recommendedAnnualCtc: dto.recommendedAnnualCtc,
      recommendedIncreasePercent: dto.recommendedIncreasePercent,
      recommendedIncreaseAmount: dto.recommendedIncreaseAmount,
      recommendedBonusAmount: dto.recommendedBonusAmount,
      recommendedEquityValue: dto.recommendedEquityValue,
    });

    const status = dto.status ?? CompensationRecommendationStatus.DRAFT;

    // Budget validation + create + metric sync must be atomic and serialized on
    // the cycle row; otherwise two concurrent writers can both pass the budget
    // check and overspend the cycle/plan budget (TOCTOU).
    return this.prisma.$transaction(async tx => {
      await this.lockCycleRow(tx, cycleId);
      await this.validateRecommendationBudget(
        cycleId,
        dto.planType,
        projection.planAmount,
        undefined,
        tx
      );

      const recommendation = await tx.compensationRecommendation.create({
        data: {
          companyId: dto.companyId,
          cycleId,
          employeeId: dto.employeeId,
          managerEmployeeId,
          planType: dto.planType,
          currentAnnualCtc: projection.currentAnnualCtc,
          recommendedAnnualCtc: projection.recommendedAnnualCtc,
          recommendedIncreasePercent: projection.recommendedIncreasePercent,
          recommendedIncreaseAmount: projection.recommendedIncreaseAmount,
          recommendedBonusAmount: projection.recommendedBonusAmount,
          recommendedEquityValue: projection.recommendedEquityValue,
          rationale: dto.rationale,
          status,
          submittedAt:
            status === CompensationRecommendationStatus.SUBMITTED ||
            status === CompensationRecommendationStatus.CALIBRATED ||
            status === CompensationRecommendationStatus.APPROVED
              ? new Date()
              : undefined,
          approvedAt: status === CompensationRecommendationStatus.APPROVED ? new Date() : undefined,
          rejectedAt: status === CompensationRecommendationStatus.REJECTED ? new Date() : undefined,
          metadata: this.asJson(dto.metadata),
        },
        include: {
          approvals: true,
          calibrations: true,
        },
      });

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return recommendation;
    });
  }

  async findRecommendations(
    cycleId: string,
    filters?: {
      status?: CompensationRecommendationStatus;
      planType?: CompensationPlanningType;
      managerEmployeeId?: string;
      employeeId?: string;
    },
    actor?: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    let accessScope: Prisma.CompensationRecommendationWhereInput = {};

    if (actor && !this.isAdministrativeActor(actor)) {
      const actorEmployeeId = this.requireActorEmployeeId(actor);
      const managedEmployeeIds = await this.getManagedEmployeeIds(cycle.companyId, actorEmployeeId);
      const allowedEmployeeIds = Array.from(new Set([...managedEmployeeIds, actorEmployeeId]));

      if (filters?.managerEmployeeId && filters.managerEmployeeId !== actorEmployeeId) {
        throw new ForbiddenException(
          'Managers can only query their own compensation recommendations'
        );
      }
      if (filters?.employeeId && !allowedEmployeeIds.includes(filters.employeeId)) {
        throw new ForbiddenException('Managers can only query recommendations for their reportees');
      }

      accessScope = {
        OR: [{ managerEmployeeId: actorEmployeeId }, { employeeId: { in: allowedEmployeeIds } }],
      };
    }

    return this.prisma.compensationRecommendation.findMany({
      where: {
        cycleId,
        ...accessScope,
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.planType ? { planType: filters.planType } : {}),
        ...(filters?.managerEmployeeId
          ? { managerEmployeeId: filters.managerEmployeeId }
          : this.isManagerActor(actor) && actor?.employeeId
            ? { managerEmployeeId: actor.employeeId }
            : {}),
        ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
      },
      include: {
        approvals: {
          orderBy: [{ approvalLevel: 'asc' }],
        },
        calibrations: {
          orderBy: [{ createdAt: 'desc' }],
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async updateRecommendation(
    cycleId: string,
    recommendationId: string,
    dto: UpdateCompensationRecommendationDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const existing = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!existing) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    if (dto.companyId && dto.companyId !== cycle.companyId) {
      throw new BadRequestException('companyId cannot be changed for compensation recommendation');
    }
    await this.assertCanAccessRecommendation(existing, actor);
    this.assertEditableRecommendationStatus(dto.status);

    const employeeId = dto.employeeId ?? existing.employeeId;
    await this.ensureEmployeeInCompany(cycle.companyId, employeeId);
    const managerEmployeeId = await this.resolveRecommendationManagerEmployeeId(
      cycle.companyId,
      employeeId,
      dto.managerEmployeeId ?? existing.managerEmployeeId ?? undefined,
      actor
    );

    const planType = dto.planType ?? existing.planType;
    const employeeIdForUniqueness = dto.employeeId ?? existing.employeeId;
    const duplicate = await this.prisma.compensationRecommendation.findUnique({
      where: {
        cycleId_employeeId_planType: {
          cycleId,
          employeeId: employeeIdForUniqueness,
          planType,
        },
      },
      select: { id: true },
    });
    if (duplicate && duplicate.id !== recommendationId) {
      throw new BadRequestException(
        'Compensation recommendation already exists for employee and plan type in this cycle'
      );
    }

    const currentAnnualCtc =
      dto.currentAnnualCtc ??
      this.toOptionalNumber(existing.currentAnnualCtc) ??
      (await this.getCurrentAnnualCtc(employeeId));

    const projection = this.deriveRecommendationValues(planType, {
      currentAnnualCtc,
      recommendedAnnualCtc:
        dto.recommendedAnnualCtc ?? this.toOptionalNumber(existing.recommendedAnnualCtc),
      recommendedIncreasePercent:
        dto.recommendedIncreasePercent ??
        this.toOptionalNumber(existing.recommendedIncreasePercent),
      recommendedIncreaseAmount:
        dto.recommendedIncreaseAmount ?? this.toOptionalNumber(existing.recommendedIncreaseAmount),
      recommendedBonusAmount:
        dto.recommendedBonusAmount ?? this.toOptionalNumber(existing.recommendedBonusAmount),
      recommendedEquityValue:
        dto.recommendedEquityValue ?? this.toOptionalNumber(existing.recommendedEquityValue),
    });

    const status = dto.status ?? existing.status;

    // Serialize on the cycle row and re-validate the budget inside the
    // transaction so concurrent updates cannot both pass the guard (TOCTOU).
    return this.prisma.$transaction(async tx => {
      await this.lockCycleRow(tx, cycleId);
      await this.validateRecommendationBudget(
        cycleId,
        planType,
        projection.planAmount,
        recommendationId,
        tx
      );

      const recommendation = await tx.compensationRecommendation.update({
        where: { id: recommendationId },
        data: {
          employeeId: dto.employeeId,
          managerEmployeeId,
          planType: dto.planType,
          currentAnnualCtc: projection.currentAnnualCtc,
          recommendedAnnualCtc: projection.recommendedAnnualCtc,
          recommendedIncreasePercent: projection.recommendedIncreasePercent,
          recommendedIncreaseAmount: projection.recommendedIncreaseAmount,
          recommendedBonusAmount: projection.recommendedBonusAmount,
          recommendedEquityValue: projection.recommendedEquityValue,
          rationale: dto.rationale,
          status,
          submittedAt:
            status === CompensationRecommendationStatus.SUBMITTED &&
            existing.status !== CompensationRecommendationStatus.SUBMITTED
              ? new Date()
              : undefined,
          approvedAt: status === CompensationRecommendationStatus.APPROVED ? new Date() : undefined,
          rejectedAt: status === CompensationRecommendationStatus.REJECTED ? new Date() : undefined,
          metadata: this.asJson(dto.metadata),
        },
        include: {
          approvals: {
            orderBy: [{ approvalLevel: 'asc' }],
          },
          calibrations: {
            orderBy: [{ createdAt: 'desc' }],
          },
        },
      });

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return recommendation;
    });
  }

  async createCalibration(
    cycleId: string,
    recommendationId: string,
    dto: CreateCompensationCalibrationDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const recommendation = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    if (dto.companyId !== cycle.companyId) {
      throw new BadRequestException('Company mismatch for compensation calibration');
    }
    if (!this.isAdministrativeActor(actor)) {
      throw new ForbiddenException(
        'Only compensation administrators can calibrate recommendations'
      );
    }

    await this.ensureEmployeeInCompany(cycle.companyId, dto.calibratedByEmployeeId);

    const currentAnnualCtc = this.toOptionalNumber(recommendation.currentAnnualCtc);
    const projection = this.deriveRecommendationValues(recommendation.planType, {
      currentAnnualCtc,
      recommendedAnnualCtc:
        dto.calibratedAmount ?? this.toOptionalNumber(recommendation.recommendedAnnualCtc),
      recommendedIncreasePercent: this.toOptionalNumber(recommendation.recommendedIncreasePercent),
      recommendedIncreaseAmount: this.toOptionalNumber(recommendation.recommendedIncreaseAmount),
      recommendedBonusAmount:
        dto.calibratedBonusAmount ?? this.toOptionalNumber(recommendation.recommendedBonusAmount),
      recommendedEquityValue:
        dto.calibratedEquityValue ?? this.toOptionalNumber(recommendation.recommendedEquityValue),
    });
    // Serialize on the cycle row and re-validate the budget inside the
    // transaction so a calibration cannot overspend the budget under
    // concurrency (TOCTOU), and so the dependent writes commit atomically.
    return this.prisma.$transaction(async tx => {
      await this.lockCycleRow(tx, cycleId);
      await this.validateRecommendationBudget(
        cycleId,
        recommendation.planType,
        projection.planAmount,
        recommendationId,
        tx
      );

      const created = await tx.compensationCalibration.create({
        data: {
          companyId: dto.companyId,
          cycleId,
          recommendationId,
          calibratedByEmployeeId: dto.calibratedByEmployeeId,
          previousRecommendedAmount: recommendation.recommendedAnnualCtc,
          calibratedAmount: dto.calibratedAmount,
          previousBonusAmount: recommendation.recommendedBonusAmount,
          calibratedBonusAmount: dto.calibratedBonusAmount,
          previousEquityValue: recommendation.recommendedEquityValue,
          calibratedEquityValue: dto.calibratedEquityValue,
          notes: dto.notes,
        },
      });

      await tx.compensationRecommendation.update({
        where: { id: recommendationId },
        data: {
          recommendedAnnualCtc: projection.recommendedAnnualCtc,
          recommendedIncreaseAmount: projection.recommendedIncreaseAmount,
          recommendedIncreasePercent: projection.recommendedIncreasePercent,
          recommendedBonusAmount: projection.recommendedBonusAmount,
          recommendedEquityValue: projection.recommendedEquityValue,
          status: CompensationRecommendationStatus.CALIBRATED,
          calibrationNotes: dto.notes,
          submittedAt: recommendation.submittedAt ?? new Date(),
        },
      });

      const pendingCalibrations = await tx.compensationRecommendation.count({
        where: {
          cycleId,
          status: CompensationRecommendationStatus.SUBMITTED,
        },
      });
      if (pendingCalibrations === 0) {
        await tx.compensationCycle.update({
          where: { id: cycleId },
          data: { calibrationCompletedAt: new Date() },
        });
      }

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return created;
    });
  }

  async findCalibrations(
    cycleId: string,
    recommendationId: string,
    actor?: CompensationActorContext
  ) {
    const recommendation = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    await this.assertCanAccessRecommendation(recommendation, actor);

    return this.prisma.compensationCalibration.findMany({
      where: {
        cycleId,
        recommendationId,
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async createApprovalStep(
    cycleId: string,
    recommendationId: string,
    dto: CreateCompensationApprovalStepDto,
    actor?: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const recommendation = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    if (dto.companyId !== cycle.companyId) {
      throw new BadRequestException('Company mismatch for compensation approval step');
    }
    if (dto.status && dto.status !== CompensationApprovalStatus.PENDING) {
      throw new BadRequestException('Approval steps must start in PENDING status');
    }

    await Promise.all([
      this.ensureEmployeeInCompany(cycle.companyId, dto.approverEmployeeId),
      this.ensureEmployeeInCompany(cycle.companyId, dto.delegatedFromEmployeeId),
    ]);

    if (
      recommendation.status === CompensationRecommendationStatus.APPROVED ||
      recommendation.status === CompensationRecommendationStatus.REJECTED
    ) {
      throw new BadRequestException('Finalized recommendation cannot accept approval steps');
    }

    const step = await this.prisma.compensationApprovalStep.create({
      data: {
        companyId: dto.companyId,
        cycleId,
        recommendationId,
        approvalLevel: dto.approvalLevel,
        approverEmployeeId: dto.approverEmployeeId,
        delegatedFromEmployeeId: dto.delegatedFromEmployeeId,
        isMandatory: dto.isMandatory ?? true,
        status: CompensationApprovalStatus.PENDING,
        comments: dto.comments,
      },
    });

    if (recommendation.status === CompensationRecommendationStatus.DRAFT) {
      await this.prisma.compensationRecommendation.update({
        where: { id: recommendationId },
        data: {
          status: CompensationRecommendationStatus.SUBMITTED,
          submittedAt: recommendation.submittedAt ?? new Date(),
        },
      });
    }

    return step;
  }

  async findApprovalSteps(
    cycleId: string,
    recommendationId: string,
    actor?: CompensationActorContext
  ) {
    const recommendation = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    await this.assertCanAccessRecommendation(recommendation, actor);

    return this.prisma.compensationApprovalStep.findMany({
      where: { cycleId, recommendationId },
      orderBy: [{ approvalLevel: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async updateApprovalStep(
    cycleId: string,
    recommendationId: string,
    approvalStepId: string,
    dto: UpdateCompensationApprovalStepDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const recommendation = await this.prisma.compensationRecommendation.findFirst({
      where: { id: recommendationId, cycleId },
    });
    if (!recommendation) {
      throw new NotFoundException('Compensation recommendation not found');
    }
    if (dto.companyId && dto.companyId !== cycle.companyId) {
      throw new BadRequestException('companyId cannot be changed for approval step');
    }
    await this.assertCanAccessRecommendation(recommendation, actor);

    const existingStep = await this.prisma.compensationApprovalStep.findFirst({
      where: {
        id: approvalStepId,
        cycleId,
        recommendationId,
      },
    });
    if (!existingStep) {
      throw new NotFoundException('Compensation approval step not found');
    }

    const isStatusMutation = dto.status !== undefined;
    const isStructureMutation =
      dto.approvalLevel !== undefined ||
      dto.approverEmployeeId !== undefined ||
      dto.delegatedFromEmployeeId !== undefined ||
      dto.isMandatory !== undefined;

    if (isStatusMutation) {
      const actorEmployeeId = this.requireActorEmployeeId(actor);
      const isAllowedApprover =
        this.isSuperAdminActor(actor) ||
        actorEmployeeId === existingStep.approverEmployeeId ||
        actorEmployeeId === existingStep.delegatedFromEmployeeId;
      if (!isAllowedApprover) {
        throw new ForbiddenException('Only the assigned approver can act on this approval step');
      }
      if (isStructureMutation) {
        throw new BadRequestException(
          'Approval configuration cannot be changed while acting on a step'
        );
      }
    } else if (isStructureMutation && !this.isAdministrativeActor(actor)) {
      throw new ForbiddenException(
        'Only compensation administrators can reconfigure approval steps'
      );
    }

    await Promise.all([
      this.ensureEmployeeInCompany(
        cycle.companyId,
        dto.approverEmployeeId ?? existingStep.approverEmployeeId
      ),
      this.ensureEmployeeInCompany(
        cycle.companyId,
        dto.delegatedFromEmployeeId ?? existingStep.delegatedFromEmployeeId ?? undefined
      ),
    ]);

    const nextStatus = dto.status ?? existingStep.status;
    const allSteps = await this.prisma.compensationApprovalStep.findMany({
      where: { cycleId, recommendationId },
      orderBy: [{ approvalLevel: 'asc' }],
    });

    if (nextStatus === CompensationApprovalStatus.APPROVED) {
      const pendingPriorMandatory = allSteps.some(row => {
        if (row.approvalLevel >= existingStep.approvalLevel || !row.isMandatory) {
          return false;
        }
        return (
          row.status !== CompensationApprovalStatus.APPROVED &&
          row.status !== CompensationApprovalStatus.SKIPPED
        );
      });
      if (pendingPriorMandatory) {
        throw new BadRequestException(
          'Mandatory lower-level approval steps must be completed first'
        );
      }
    }

    // The step status change cascades into the recommendation status, the
    // cycle's approvalCompletedAt, and the denormalized cycle budget metrics.
    // Run the whole cascade in one transaction so the recommendation/cycle
    // denormalized state cannot drift from the underlying step rows on a
    // partial failure.
    return this.prisma.$transaction(async tx => {
      const updatedStep = await tx.compensationApprovalStep.update({
        where: { id: approvalStepId },
        data: {
          approvalLevel: dto.approvalLevel,
          approverEmployeeId: dto.approverEmployeeId,
          delegatedFromEmployeeId: dto.delegatedFromEmployeeId,
          isMandatory: dto.isMandatory,
          status: dto.status,
          comments: dto.comments,
          actedAt:
            dto.status && dto.status !== CompensationApprovalStatus.PENDING
              ? new Date()
              : undefined,
        },
      });

      const refreshedSteps = await tx.compensationApprovalStep.findMany({
        where: { cycleId, recommendationId },
        orderBy: [{ approvalLevel: 'asc' }],
      });
      const mandatorySteps = refreshedSteps.filter(row => row.isMandatory);
      const hasRejectedMandatory = mandatorySteps.some(
        row => row.status === CompensationApprovalStatus.REJECTED
      );
      const allMandatoryApproved = mandatorySteps.length
        ? mandatorySteps.every(
            row =>
              row.status === CompensationApprovalStatus.APPROVED ||
              row.status === CompensationApprovalStatus.SKIPPED
          )
        : false;

      if (hasRejectedMandatory) {
        await tx.compensationRecommendation.update({
          where: { id: recommendationId },
          data: {
            status: CompensationRecommendationStatus.REJECTED,
            rejectedAt: new Date(),
          },
        });
      } else if (allMandatoryApproved) {
        await tx.compensationRecommendation.update({
          where: { id: recommendationId },
          data: {
            status: CompensationRecommendationStatus.APPROVED,
            approvedAt: new Date(),
            submittedAt: recommendation.submittedAt ?? new Date(),
          },
        });
      } else if (recommendation.status === CompensationRecommendationStatus.DRAFT) {
        await tx.compensationRecommendation.update({
          where: { id: recommendationId },
          data: {
            status: CompensationRecommendationStatus.SUBMITTED,
            submittedAt: recommendation.submittedAt ?? new Date(),
          },
        });
      }

      const pendingFinalization = await tx.compensationRecommendation.count({
        where: {
          cycleId,
          status: {
            notIn: [
              CompensationRecommendationStatus.APPROVED,
              CompensationRecommendationStatus.REJECTED,
            ],
          },
        },
      });

      if (pendingFinalization === 0) {
        await tx.compensationCycle.update({
          where: { id: cycleId },
          data: { approvalCompletedAt: new Date() },
        });
      }

      await this.syncCycleBudgetMetrics(cycleId, tx);
      return updatedStep;
    });
  }
}
