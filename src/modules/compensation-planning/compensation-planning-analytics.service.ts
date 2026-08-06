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
import {
  CompensationPlanningCoreService,
  type CompensationActorContext,
  type NumericLike,
} from './compensation-planning-core.service';

@Injectable()
export abstract class CompensationPlanningAnalyticsService extends CompensationPlanningCoreService {
  private getAssumptionNumber(
    assumptions: Record<string, unknown>,
    key: string,
    defaultValue: number
  ) {
    if (!(key in assumptions)) {
      return defaultValue;
    }
    const parsed = Number(assumptions[key]);
    if (!Number.isFinite(parsed)) {
      return defaultValue;
    }
    return parsed;
  }

  private async buildWhatIfProjection(cycleId: string, assumptions: Record<string, unknown>) {
    const cycle = await this.ensureCycle(cycleId);
    const recommendations = await this.prisma.compensationRecommendation.findMany({
      where: {
        cycleId,
        status: { not: CompensationRecommendationStatus.REJECTED },
      },
      select: {
        employeeId: true,
        planType: true,
        currentAnnualCtc: true,
        recommendedIncreaseAmount: true,
        recommendedBonusAmount: true,
        recommendedEquityValue: true,
      },
    });

    const meritDeltaPct = this.getAssumptionNumber(assumptions, 'meritPercentDelta', 0);
    const promotionDeltaPct = this.getAssumptionNumber(assumptions, 'promotionPercentDelta', 0);
    const bonusMultiplier = this.getAssumptionNumber(assumptions, 'bonusMultiplier', 1);
    const equityMultiplier = this.getAssumptionNumber(assumptions, 'equityMultiplier', 1);
    const budgetOverride = this.getAssumptionNumber(assumptions, 'budgetOverride', NaN);

    const projectedByPlan: Record<CompensationPlanningType, number> = {
      ANNUAL_MERIT_INCREASE: 0,
      PROMOTION_BUDGET: 0,
      BONUS_PLANNING: 0,
      EQUITY_PLANNING: 0,
    };

    const employeeIds = Array.from(new Set(recommendations.map(row => row.employeeId)));
    const employeeRows = await this.prisma.employee.findMany({
      where: {
        id: { in: employeeIds },
      },
      select: {
        id: true,
        gender: true,
      },
    });
    const employeeGender = new Map(employeeRows.map(row => [row.id, row.gender ?? 'UNSPECIFIED']));
    const genderProjectedValues: Record<string, number[]> = {};

    let baselineBudget = 0;
    let totalCurrentAnnual = 0;
    let totalProjectedAnnual = 0;

    recommendations.forEach(row => {
      const baseIncrease = this.toNumber(row.recommendedIncreaseAmount);
      const baseBonus = this.toNumber(row.recommendedBonusAmount);
      const baseEquity = this.toNumber(row.recommendedEquityValue);
      const currentAnnualCtc = this.toNumber(row.currentAnnualCtc);
      const employeeGroup = employeeGender.get(row.employeeId) ?? 'UNSPECIFIED';

      let projectedComponent = 0;
      if (row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE) {
        projectedComponent = baseIncrease * (1 + meritDeltaPct / 100);
      } else if (row.planType === CompensationPlanningType.PROMOTION_BUDGET) {
        projectedComponent = baseIncrease * (1 + promotionDeltaPct / 100);
      } else if (row.planType === CompensationPlanningType.BONUS_PLANNING) {
        projectedComponent = baseBonus * bonusMultiplier;
      } else if (row.planType === CompensationPlanningType.EQUITY_PLANNING) {
        projectedComponent = baseEquity * equityMultiplier;
      }

      projectedByPlan[row.planType] += projectedComponent;
      baselineBudget +=
        row.planType === CompensationPlanningType.BONUS_PLANNING
          ? baseBonus
          : row.planType === CompensationPlanningType.EQUITY_PLANNING
            ? baseEquity
            : baseIncrease;

      if (
        row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
        row.planType === CompensationPlanningType.PROMOTION_BUDGET
      ) {
        totalCurrentAnnual += currentAnnualCtc;
        totalProjectedAnnual += currentAnnualCtc + projectedComponent;
        genderProjectedValues[employeeGroup] = genderProjectedValues[employeeGroup] ?? [];
        genderProjectedValues[employeeGroup].push(currentAnnualCtc + projectedComponent);
      }
    });

    const projectedBudgetRaw = Object.values(projectedByPlan).reduce(
      (sum, value) => sum + value,
      0
    );
    const projectedBudget =
      Number.isFinite(budgetOverride) && budgetOverride > 0 ? budgetOverride : projectedBudgetRaw;
    const projectedBudgetDelta = projectedBudget - this.toNumber(cycle.budget);
    const projectedAverageIncreasePct =
      totalCurrentAnnual > 0
        ? ((totalProjectedAnnual - totalCurrentAnnual) / totalCurrentAnnual) * 100
        : 0;

    const averageProjectedByGender = Object.entries(genderProjectedValues).map(
      ([group, values]) => ({
        group,
        averageProjectedAnnualCtc:
          values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length,
        headcount: values.length,
      })
    );
    const nonZeroGenderAverages = averageProjectedByGender
      .map(row => row.averageProjectedAnnualCtc)
      .filter(value => value > 0);
    const projectedPayEquityGapPct =
      nonZeroGenderAverages.length > 1
        ? ((Math.max(...nonZeroGenderAverages) - Math.min(...nonZeroGenderAverages)) /
            Math.max(...nonZeroGenderAverages)) *
          100
        : 0;

    return {
      projectedBudget,
      projectedBudgetDelta,
      projectedAverageIncreasePct,
      projectedPayEquityGapPct,
      results: {
        baselineBudget,
        projectedByPlan,
        averageProjectedByGender,
        assumptionsApplied: {
          meritDeltaPct,
          promotionDeltaPct,
          bonusMultiplier,
          equityMultiplier,
          budgetOverride: Number.isFinite(budgetOverride) ? budgetOverride : null,
        },
      },
    };
  }

  async createWhatIfScenario(
    cycleId: string,
    dto: CreateCompensationWhatIfScenarioDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    if (dto.companyId !== cycle.companyId) {
      throw new BadRequestException('Company mismatch for what-if scenario');
    }
    if (!this.isAdministrativeActor(actor) && !this.isManagerActor(actor)) {
      throw new ForbiddenException(
        'Only managers and compensation administrators can create scenarios'
      );
    }
    await this.ensureEmployeeInCompany(cycle.companyId, dto.createdByEmployeeId);

    const projection = await this.buildWhatIfProjection(cycleId, dto.assumptions);
    return this.prisma.compensationWhatIfScenario.create({
      data: {
        companyId: dto.companyId,
        cycleId,
        name: dto.name,
        description: dto.description,
        status: dto.status ?? CompensationWhatIfStatus.DRAFT,
        assumptions: this.asJson(dto.assumptions) as Prisma.InputJsonValue,
        results: this.asJson(projection.results),
        projectedBudget: projection.projectedBudget,
        projectedBudgetDelta: projection.projectedBudgetDelta,
        projectedAverageIncreasePct: projection.projectedAverageIncreasePct,
        projectedPayEquityGapPct: projection.projectedPayEquityGapPct,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
  }

  async findWhatIfScenarios(
    cycleId: string,
    status?: CompensationWhatIfStatus,
    actor?: CompensationActorContext
  ) {
    await this.ensureCycleAccessible(cycleId, actor);
    return this.prisma.compensationWhatIfScenario.findMany({
      where: {
        cycleId,
        ...(status ? { status } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async updateWhatIfScenario(
    cycleId: string,
    scenarioId: string,
    dto: UpdateCompensationWhatIfScenarioDto,
    actor: CompensationActorContext
  ) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const existing = await this.prisma.compensationWhatIfScenario.findFirst({
      where: {
        id: scenarioId,
        cycleId,
      },
    });
    if (!existing) {
      throw new NotFoundException('Compensation what-if scenario not found');
    }
    if (dto.companyId && dto.companyId !== cycle.companyId) {
      throw new BadRequestException('companyId cannot be changed for what-if scenario');
    }
    const actorEmployeeId = this.requireActorEmployeeId(actor);
    if (
      !this.isAdministrativeActor(actor) &&
      existing.createdByEmployeeId &&
      existing.createdByEmployeeId !== actorEmployeeId
    ) {
      throw new ForbiddenException('Only the scenario owner can update this what-if scenario');
    }
    await this.ensureEmployeeInCompany(
      cycle.companyId,
      dto.createdByEmployeeId ?? existing.createdByEmployeeId ?? undefined
    );

    const assumptions = dto.assumptions ?? (existing.assumptions as Record<string, unknown>) ?? {};
    const projection = await this.buildWhatIfProjection(cycleId, assumptions);

    return this.prisma.compensationWhatIfScenario.update({
      where: { id: scenarioId },
      data: {
        name: dto.name,
        description: dto.description,
        status: dto.status,
        assumptions: this.asJson(assumptions) as Prisma.InputJsonValue,
        results: this.asJson(projection.results),
        projectedBudget: projection.projectedBudget,
        projectedBudgetDelta: projection.projectedBudgetDelta,
        projectedAverageIncreasePct: projection.projectedAverageIncreasePct,
        projectedPayEquityGapPct: projection.projectedPayEquityGapPct,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
  }

  async createMarketDataProvider(
    dto: CreateCompensationMarketDataProviderDto,
    actor?: CompensationActorContext
  ) {
    this.assertCompanyAccess(dto.companyId, actor);
    await this.ensureEmployeeInCompany(dto.companyId, dto.createdByEmployeeId);
    return this.prisma.compensationMarketDataProvider.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        providerType: dto.providerType,
        apiEndpoint: dto.apiEndpoint,
        authConfig: this.asJson(dto.authConfig),
        mappingConfig: this.asJson(dto.mappingConfig),
        isActive: dto.isActive ?? true,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
      include: {
        _count: {
          select: {
            syncLogs: true,
            benchmarks: true,
          },
        },
      },
    });
  }

  async findMarketDataProviders(companyId: string, isActive?: boolean) {
    return this.prisma.compensationMarketDataProvider.findMany({
      where: {
        companyId,
        ...(isActive === undefined ? {} : { isActive }),
      },
      include: {
        _count: {
          select: {
            syncLogs: true,
            benchmarks: true,
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async updateMarketDataProvider(
    providerId: string,
    dto: UpdateCompensationMarketDataProviderDto,
    actor?: CompensationActorContext
  ) {
    const existing = await this.ensureProviderAccessible(providerId, actor);
    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for market data provider');
    }
    await this.ensureEmployeeInCompany(
      existing.companyId,
      dto.createdByEmployeeId ?? existing.createdByEmployeeId ?? undefined
    );

    return this.prisma.compensationMarketDataProvider.update({
      where: { id: providerId },
      data: {
        name: dto.name,
        providerType: dto.providerType,
        apiEndpoint: dto.apiEndpoint,
        authConfig: this.asJson(dto.authConfig),
        mappingConfig: this.asJson(dto.mappingConfig),
        isActive: dto.isActive,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
      include: {
        _count: {
          select: {
            syncLogs: true,
            benchmarks: true,
          },
        },
      },
    });
  }

  private getJsonPathValue(payload: unknown, path?: string) {
    if (!path) {
      return payload;
    }
    return path.split('.').reduce<unknown>((current, key) => {
      if (current === null || current === undefined) {
        return undefined;
      }
      if (Array.isArray(current)) {
        const index = Number(key);
        return Number.isInteger(index) ? current[index] : undefined;
      }
      if (typeof current === 'object') {
        return (current as Record<string, unknown>)[key];
      }
      return undefined;
    }, payload);
  }

  private buildProviderRequestHeaders(authConfig?: Record<string, unknown> | null) {
    if (!authConfig || typeof authConfig !== 'object') {
      return {} as Record<string, string>;
    }

    const headers: Record<string, string> = {};
    const authType = String(authConfig.type || '')
      .trim()
      .toLowerCase();
    if (authType === 'bearer' && authConfig.token) {
      headers.Authorization = `Bearer ${String(authConfig.token)}`;
    } else if (authType === 'basic' && authConfig.username && authConfig.password) {
      headers.Authorization = `Basic ${Buffer.from(
        `${String(authConfig.username)}:${String(authConfig.password)}`
      ).toString('base64')}`;
    } else if (authType === 'header' && authConfig.headerName && authConfig.headerValue) {
      headers[String(authConfig.headerName)] = String(authConfig.headerValue);
    }

    if (authConfig.headers && typeof authConfig.headers === 'object') {
      Object.entries(authConfig.headers as Record<string, unknown>).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          headers[key] = String(value);
        }
      });
    }

    return headers;
  }

  private mapProviderBenchmarkRows(
    payload: unknown,
    mappingConfig?: Record<string, unknown> | null
  ): NonNullable<RunCompensationMarketDataSyncDto['benchmarks']> {
    const config = mappingConfig && typeof mappingConfig === 'object' ? mappingConfig : {};
    const fields =
      config.fields && typeof config.fields === 'object'
        ? (config.fields as Record<string, unknown>)
        : config;
    const rows = this.getJsonPathValue(
      payload,
      typeof config.dataPath === 'string' ? config.dataPath : undefined
    );
    if (!Array.isArray(rows)) {
      throw new BadRequestException('Provider response did not resolve to a benchmark array');
    }

    const readField = (row: unknown, ...keys: string[]) => {
      const configuredPath = keys
        .map(key => fields[key])
        .find(value => typeof value === 'string' && value.trim().length > 0) as string | undefined;
      return this.getJsonPathValue(row, configuredPath);
    };

    return rows
      .map(row => ({
        role: String(readField(row, 'role', 'roleKey') ?? '').trim(),
        location: String(readField(row, 'location', 'locationKey') ?? '').trim(),
        level: String(readField(row, 'level', 'levelKey') ?? '').trim() || undefined,
        currency: String(readField(row, 'currency', 'currencyKey') ?? '').trim() || undefined,
        marketMedian: this.toOptionalNumber(
          readField(row, 'marketMedian', 'marketMedianKey') as NumericLike
        ),
        marketP25: this.toOptionalNumber(
          readField(row, 'marketP25', 'marketP25Key') as NumericLike
        ),
        marketP75: this.toOptionalNumber(
          readField(row, 'marketP75', 'marketP75Key') as NumericLike
        ),
        marketP90: this.toOptionalNumber(
          readField(row, 'marketP90', 'marketP90Key') as NumericLike
        ),
        externalJobCode:
          String(readField(row, 'externalJobCode', 'externalJobCodeKey') ?? '').trim() || undefined,
        externalJobTitle:
          String(readField(row, 'externalJobTitle', 'externalJobTitleKey') ?? '').trim() ||
          undefined,
        metadata:
          readField(row, 'metadata', 'metadataKey') &&
          typeof readField(row, 'metadata', 'metadataKey') === 'object'
            ? (readField(row, 'metadata', 'metadataKey') as Record<string, unknown>)
            : undefined,
      }))
      .filter(row => row.role && row.location);
  }

  private async resolveMarketDataSyncRows(
    provider: Awaited<ReturnType<CompensationPlanningCoreService['ensureProvider']>>,
    dto: RunCompensationMarketDataSyncDto
  ): Promise<NonNullable<RunCompensationMarketDataSyncDto['benchmarks']>> {
    const providedRows = Array.isArray(dto.benchmarks) ? dto.benchmarks : [];
    if (providedRows.length > 0) {
      return providedRows;
    }

    if (!provider.apiEndpoint?.trim()) {
      throw new BadRequestException('No sync payload or provider API endpoint configured');
    }

    const authConfig =
      provider.authConfig && typeof provider.authConfig === 'object'
        ? (provider.authConfig as Record<string, unknown>)
        : null;
    const queryParams =
      authConfig?.queryParams && typeof authConfig.queryParams === 'object'
        ? new URLSearchParams(
            Object.entries(authConfig.queryParams as Record<string, unknown>).reduce<
              Record<string, string>
            >((acc, [key, value]) => {
              if (value !== undefined && value !== null && value !== '') {
                acc[key] = String(value);
              }
              return acc;
            }, {})
          ).toString()
        : '';
    const endpoint = queryParams
      ? `${provider.apiEndpoint}${provider.apiEndpoint.includes('?') ? '&' : '?'}${queryParams}`
      : provider.apiEndpoint;
    const safeEndpoint = await assertSafeOutboundUrl(endpoint);

    const response = await fetch(safeEndpoint, {
      headers: {
        Accept: 'application/json',
        ...this.buildProviderRequestHeaders(authConfig),
      },
    });

    if (!response.ok) {
      throw new BadRequestException(
        `Market data provider sync failed with HTTP ${response.status}`
      );
    }

    const payload = await response.json();
    return this.mapProviderBenchmarkRows(
      payload,
      provider.mappingConfig && typeof provider.mappingConfig === 'object'
        ? (provider.mappingConfig as Record<string, unknown>)
        : null
    );
  }

  async runMarketDataSync(
    providerId: string,
    dto: RunCompensationMarketDataSyncDto,
    actor?: CompensationActorContext
  ) {
    const provider = await this.ensureProviderAccessible(providerId, actor);
    if (provider.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for market data sync');
    }
    if (!provider.isActive) {
      throw new BadRequestException('Market data provider is inactive');
    }

    const rows = await this.resolveMarketDataSyncRows(provider, dto);
    if (!rows.length) {
      throw new BadRequestException('Provider sync did not return any benchmark rows');
    }
    const companyDefaultCurrency = await this.resolveCompanyDefaultCurrency(dto.companyId);

    const effectiveDate = dto.effectiveDate ? this.toDate(dto.effectiveDate) : new Date();
    const syncLog = await this.prisma.compensationMarketDataSyncLog.create({
      data: {
        companyId: dto.companyId,
        providerId,
        status: MarketDataSyncStatus.STARTED,
        recordsProcessed: rows.length,
        recordsImported: 0,
        recordsFailed: 0,
        details: this.asJson({
          source: dto.source ?? null,
        }),
      },
    });

    let recordsImported = 0;
    let recordsFailed = 0;
    const failures: Array<{ role: string; location: string; reason: string }> = [];

    try {
      for (const row of rows) {
        try {
          if (!row.role?.trim() || !row.location?.trim()) {
            throw new Error('role and location are required');
          }
          const marketMedian = row.marketMedian ?? null;
          const marketP25 = row.marketP25 ?? null;
          const marketP75 = row.marketP75 ?? null;
          const marketP90 = row.marketP90 ?? null;

          const existing = await this.prisma.compensationBenchmark.findFirst({
            where: {
              companyId: dto.companyId,
              providerId,
              role: row.role.trim(),
              location: row.location.trim(),
              level: row.level ?? null,
              effectiveDate,
            },
            orderBy: { updatedAt: 'desc' },
          });
          const currency =
            this.normalizeCurrencyCode(row.currency) ??
            (existing?.currency ? this.normalizeCurrencyCode(existing.currency) : undefined) ??
            companyDefaultCurrency;

          if (existing) {
            await this.prisma.compensationBenchmark.update({
              where: { id: existing.id },
              data: {
                currency,
                marketMedian,
                marketP25,
                marketP75,
                marketP90,
                externalJobCode: row.externalJobCode,
                externalJobTitle: row.externalJobTitle,
                source: dto.source ?? existing.source,
                sourceType: provider.providerType,
                metadata: this.asJson(row.metadata),
              },
            });
          } else {
            await this.prisma.compensationBenchmark.create({
              data: {
                companyId: dto.companyId,
                role: row.role.trim(),
                location: row.location.trim(),
                level: row.level,
                currency,
                marketMedian,
                marketP25,
                marketP75,
                marketP90,
                externalJobCode: row.externalJobCode,
                externalJobTitle: row.externalJobTitle,
                providerId,
                sourceType: provider.providerType,
                source: dto.source,
                metadata: this.asJson(row.metadata),
                effectiveDate,
              },
            });
          }
          recordsImported += 1;
        } catch (error) {
          recordsFailed += 1;
          failures.push({
            role: row.role,
            location: row.location,
            reason: error instanceof Error ? error.message : 'Unknown row failure',
          });
        }
      }

      const finalStatus =
        recordsImported > 0 ? MarketDataSyncStatus.COMPLETED : MarketDataSyncStatus.FAILED;

      const updatedLog = await this.prisma.compensationMarketDataSyncLog.update({
        where: { id: syncLog.id },
        data: {
          status: finalStatus,
          recordsImported,
          recordsFailed,
          completedAt: new Date(),
          details: this.asJson({
            source: dto.source ?? null,
            failures,
          }),
          ...(finalStatus === MarketDataSyncStatus.FAILED
            ? { errorMessage: failures[0]?.reason ?? 'All benchmark rows failed to import' }
            : {}),
        },
      });

      await this.prisma.compensationMarketDataProvider.update({
        where: { id: providerId },
        data: { lastSyncAt: new Date() },
      });

      return updatedLog;
    } catch (error) {
      await this.prisma.compensationMarketDataSyncLog.update({
        where: { id: syncLog.id },
        data: {
          status: MarketDataSyncStatus.FAILED,
          recordsImported,
          recordsFailed: Math.max(recordsFailed, rows.length),
          completedAt: new Date(),
          errorMessage: error instanceof Error ? error.message : 'Market data sync failed',
          details: this.asJson({
            source: dto.source ?? null,
            failures,
          }),
        },
      });
      throw error;
    }
  }

  async findMarketDataSyncLogs(providerId: string, actor?: CompensationActorContext, limit = 20) {
    await this.ensureProviderAccessible(providerId, actor);
    return this.prisma.compensationMarketDataSyncLog.findMany({
      where: { providerId },
      orderBy: [{ startedAt: 'desc' }],
      take: Math.max(1, Math.min(limit, 100)),
    });
  }

  private async ensureDesignationInCompany(companyId: string, designationId?: string) {
    if (!designationId) {
      return;
    }
    const exists = await this.prisma.designation.findFirst({
      where: {
        id: designationId,
        companyId,
      },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid designationId for company');
    }
  }

  private async ensureGradeInCompany(companyId: string, gradeId?: string) {
    if (!gradeId) {
      return;
    }
    const exists = await this.prisma.grade.findFirst({
      where: {
        id: gradeId,
        companyId,
      },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid gradeId for company');
    }
  }

  async createJobMatch(
    benchmarkId: string,
    dto: CreateCompensationJobMatchDto,
    actor?: CompensationActorContext
  ) {
    const benchmark = await this.ensureBenchmarkAccessible(benchmarkId, actor);
    if (benchmark.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for job match');
    }

    await Promise.all([
      this.ensureDesignationInCompany(benchmark.companyId, dto.designationId),
      this.ensureGradeInCompany(benchmark.companyId, dto.gradeId),
      this.ensureDepartmentInCompany(benchmark.companyId, dto.departmentId),
      this.ensureLocationInCompany(benchmark.companyId, dto.locationId),
      this.ensureEmployeeInCompany(benchmark.companyId, dto.createdByEmployeeId),
    ]);

    return this.prisma.compensationJobMatch.create({
      data: {
        companyId: dto.companyId,
        benchmarkId,
        designationId: dto.designationId,
        gradeId: dto.gradeId,
        departmentId: dto.departmentId,
        locationId: dto.locationId,
        internalRole: dto.internalRole,
        externalRole: dto.externalRole,
        matchScore: dto.matchScore ?? 0,
        notes: dto.notes,
        isActive: dto.isActive ?? true,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
  }

  async findJobMatches(benchmarkId: string, isActive?: boolean, actor?: CompensationActorContext) {
    await this.ensureBenchmarkAccessible(benchmarkId, actor);
    return this.prisma.compensationJobMatch.findMany({
      where: {
        benchmarkId,
        ...(isActive === undefined ? {} : { isActive }),
      },
      orderBy: [{ matchScore: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async updateJobMatch(
    benchmarkId: string,
    jobMatchId: string,
    dto: UpdateCompensationJobMatchDto,
    actor?: CompensationActorContext
  ) {
    const benchmark = await this.ensureBenchmarkAccessible(benchmarkId, actor);
    const existing = await this.prisma.compensationJobMatch.findFirst({
      where: { id: jobMatchId, benchmarkId },
    });
    if (!existing) {
      throw new NotFoundException('Compensation job match not found');
    }
    if (dto.companyId && dto.companyId !== benchmark.companyId) {
      throw new BadRequestException('companyId cannot be changed for job match');
    }

    await Promise.all([
      this.ensureDesignationInCompany(
        benchmark.companyId,
        dto.designationId ?? existing.designationId ?? undefined
      ),
      this.ensureGradeInCompany(benchmark.companyId, dto.gradeId ?? existing.gradeId ?? undefined),
      this.ensureDepartmentInCompany(
        benchmark.companyId,
        dto.departmentId ?? existing.departmentId ?? undefined
      ),
      this.ensureLocationInCompany(
        benchmark.companyId,
        dto.locationId ?? existing.locationId ?? undefined
      ),
      this.ensureEmployeeInCompany(
        benchmark.companyId,
        dto.createdByEmployeeId ?? existing.createdByEmployeeId ?? undefined
      ),
    ]);

    return this.prisma.compensationJobMatch.update({
      where: { id: jobMatchId },
      data: {
        designationId: dto.designationId,
        gradeId: dto.gradeId,
        departmentId: dto.departmentId,
        locationId: dto.locationId,
        internalRole: dto.internalRole,
        externalRole: dto.externalRole,
        matchScore: dto.matchScore,
        notes: dto.notes,
        isActive: dto.isActive,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
  }

  private median(values: number[]) {
    if (values.length === 0) {
      return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
      return (sorted[mid - 1] + sorted[mid]) / 2;
    }
    return sorted[mid];
  }

  private percentile(values: number[], percentile: number) {
    if (values.length === 0) {
      return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const rank = (percentile / 100) * (sorted.length - 1);
    const low = Math.floor(rank);
    const high = Math.ceil(rank);
    if (low === high) {
      return sorted[low];
    }
    const weight = rank - low;
    return sorted[low] * (1 - weight) + sorted[high] * weight;
  }

  private async buildCompensationDataset(
    companyId: string,
    cycleId?: string,
    actor?: CompensationActorContext
  ) {
    // Administrative actors see the whole company; a manager is scoped to the
    // employees reporting up through them so company-wide salary is not exposed.
    let managedEmployeeFilter: { id: { in: string[] } } | undefined;
    if (actor && !this.isAdministrativeActor(actor)) {
      const actorEmployeeId = this.requireActorEmployeeId(actor);
      const managedEmployeeIds = await this.getManagedEmployeeIds(companyId, actorEmployeeId);
      managedEmployeeFilter = { id: { in: managedEmployeeIds } };
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        ...(managedEmployeeFilter ?? {}),
      },
      select: {
        id: true,
        gender: true,
        designationId: true,
        gradeId: true,
        departmentId: true,
        locationId: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
        location: { select: { name: true } },
      },
    });

    const employeeIds = employees.map(row => row.id);
    const salaryRows = await this.prisma.employeeSalary.findMany({
      where: {
        employeeId: { in: employeeIds },
        isCurrent: true,
      },
      select: {
        employeeId: true,
        annualCTC: true,
      },
    });
    const currentSalaryByEmployee = new Map(
      salaryRows.map(row => [row.employeeId, this.toNumber(row.annualCTC)])
    );

    const recommendations = cycleId
      ? await this.prisma.compensationRecommendation.findMany({
          where: {
            cycleId,
            status: { not: CompensationRecommendationStatus.REJECTED },
          },
          select: {
            employeeId: true,
            planType: true,
            recommendedAnnualCtc: true,
            recommendedIncreaseAmount: true,
            recommendedBonusAmount: true,
            recommendedEquityValue: true,
          },
        })
      : [];

    const recommendationMap = new Map<
      string,
      {
        salaryIncrements: number;
        bonusAndEquity: number;
      }
    >();

    recommendations.forEach(row => {
      const existing = recommendationMap.get(row.employeeId) ?? {
        salaryIncrements: 0,
        bonusAndEquity: 0,
      };
      if (
        row.planType === CompensationPlanningType.ANNUAL_MERIT_INCREASE ||
        row.planType === CompensationPlanningType.PROMOTION_BUDGET
      ) {
        const currentAnnualComp = currentSalaryByEmployee.get(row.employeeId) ?? 0;
        const increment =
          this.toOptionalNumber(row.recommendedIncreaseAmount) ??
          Math.max(0, this.toNumber(row.recommendedAnnualCtc) - currentAnnualComp);
        existing.salaryIncrements += increment;
      }
      if (row.planType === CompensationPlanningType.BONUS_PLANNING) {
        existing.bonusAndEquity += this.toNumber(row.recommendedBonusAmount);
      }
      if (row.planType === CompensationPlanningType.EQUITY_PLANNING) {
        existing.bonusAndEquity += this.toNumber(row.recommendedEquityValue);
      }

      recommendationMap.set(row.employeeId, existing);
    });

    return employees
      .map(employee => {
        const current = currentSalaryByEmployee.get(employee.id) ?? 0;
        const projection = recommendationMap.get(employee.id);
        const annualComp =
          cycleId && projection
            ? current + projection.salaryIncrements + projection.bonusAndEquity
            : current;

        return {
          employeeId: employee.id,
          gender: employee.gender ?? 'UNSPECIFIED',
          designationId: employee.designationId,
          gradeId: employee.gradeId,
          departmentId: employee.departmentId,
          locationId: employee.locationId,
          departmentName: employee.department?.name ?? 'Unassigned',
          role: employee.designation?.name ?? 'Unassigned',
          location: employee.location?.name ?? 'Unassigned',
          annualComp,
          currentAnnualComp: current,
        };
      })
      .filter(row => row.annualComp > 0);
  }

  private classifyPercentileBand(
    value: number,
    benchmark: {
      marketP25?: NumericLike;
      marketMedian: NumericLike;
      marketP75?: NumericLike;
      marketP90?: NumericLike;
    }
  ) {
    const p25 = this.toNumber(benchmark.marketP25);
    const median = this.toNumber(benchmark.marketMedian);
    const p75 = this.toNumber(benchmark.marketP75);
    const p90 = this.toNumber(benchmark.marketP90);

    if (p25 > 0 && value < p25) {
      return 'BELOW_P25';
    }
    if (median > 0 && value < median) {
      return 'P25_TO_P50';
    }
    if (p75 > 0 && value < p75) {
      return 'P50_TO_P75';
    }
    if (p90 > 0 && value < p90) {
      return 'P75_TO_P90';
    }
    return 'ABOVE_P90';
  }

  private normalizeText(value?: string | null) {
    return value?.trim().toLowerCase() ?? '';
  }

  private findBenchmarkForPoint(
    benchmarks: Array<{
      id: string;
      role: string;
      location: string;
      marketMedian: NumericLike;
      marketP25?: NumericLike;
      marketP75?: NumericLike;
      marketP90?: NumericLike;
      effectiveDate: Date;
      jobMatches?: Array<{
        designationId?: string | null;
        gradeId?: string | null;
        departmentId?: string | null;
        locationId?: string | null;
        internalRole?: string | null;
        matchScore?: NumericLike;
        isActive?: boolean;
      }>;
    }>,
    point: {
      role: string;
      location: string;
      designationId?: string | null;
      gradeId?: string | null;
      departmentId?: string | null;
      locationId?: string | null;
    }
  ) {
    const roleKey = this.normalizeText(point.role);
    const locationKey = this.normalizeText(point.location);

    const jobMatchCandidate = benchmarks
      .flatMap(benchmark =>
        (benchmark.jobMatches ?? []).map(jobMatch => {
          if (jobMatch.isActive === false) {
            return null;
          }

          let score = 0;
          if (
            jobMatch.designationId &&
            point.designationId &&
            jobMatch.designationId === point.designationId
          ) {
            score += 60;
          }
          if (jobMatch.gradeId && point.gradeId && jobMatch.gradeId === point.gradeId) {
            score += 30;
          }
          if (
            jobMatch.departmentId &&
            point.departmentId &&
            jobMatch.departmentId === point.departmentId
          ) {
            score += 15;
          }
          if (jobMatch.locationId && point.locationId && jobMatch.locationId === point.locationId) {
            score += 10;
          }
          if (jobMatch.internalRole && this.normalizeText(jobMatch.internalRole) === roleKey) {
            score += 10;
          }
          if (score === 0) {
            return null;
          }

          return {
            benchmark,
            matchSource: 'JOB_MATCH' as const,
            matchScore: score + this.toNumber(jobMatch.matchScore) / 100,
          };
        })
      )
      .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate))
      .sort(
        (a, b) =>
          b.matchScore - a.matchScore ||
          b.benchmark.effectiveDate.getTime() - a.benchmark.effectiveDate.getTime()
      )[0];

    if (jobMatchCandidate) {
      return jobMatchCandidate;
    }

    const exact = benchmarks
      .filter(
        row =>
          this.normalizeText(row.role) === roleKey &&
          this.normalizeText(row.location) === locationKey
      )
      .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0];
    if (exact) {
      return {
        benchmark: exact,
        matchSource: 'ROLE_LOCATION' as const,
        matchScore: 1,
      };
    }

    const roleOnly = benchmarks
      .filter(row => this.normalizeText(row.role) === roleKey)
      .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0];
    if (!roleOnly) {
      return undefined;
    }

    return {
      benchmark: roleOnly,
      matchSource: 'ROLE_ONLY' as const,
      matchScore: 0.5,
    };
  }

  async getCyclePayEquityAnalysis(cycleId: string, actor?: CompensationActorContext) {
    const cycle = await this.ensureCycleAccessible(cycleId, actor);
    const dataset = await this.buildCompensationDataset(cycle.companyId, cycleId);
    const byGender = new Map<string, number[]>();
    const byDepartment = new Map<string, number[]>();

    dataset.forEach(row => {
      byGender.set(row.gender, [...(byGender.get(row.gender) ?? []), row.annualComp]);
      byDepartment.set(row.departmentName, [
        ...(byDepartment.get(row.departmentName) ?? []),
        row.annualComp,
      ]);
    });

    const genderBreakdown = Array.from(byGender.entries()).map(([gender, values]) => ({
      gender,
      headcount: values.length,
      averageCompensation: values.reduce((sum, value) => sum + value, 0) / values.length,
      medianCompensation: this.median(values),
    }));

    const departmentBreakdown = Array.from(byDepartment.entries()).map(([department, values]) => ({
      department,
      headcount: values.length,
      averageCompensation: values.reduce((sum, value) => sum + value, 0) / values.length,
    }));

    const averages = genderBreakdown.map(row => row.averageCompensation).filter(value => value > 0);
    const gapPct =
      averages.length > 1
        ? ((Math.max(...averages) - Math.min(...averages)) / Math.max(...averages)) * 100
        : 0;

    return {
      cycleId,
      evaluatedEmployees: dataset.length,
      gapPct,
      genderBreakdown,
      departmentBreakdown,
    };
  }

  async getPercentilePositioning(
    companyId: string,
    cycleId?: string,
    actor?: CompensationActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    if (cycleId) {
      const cycle = await this.ensureCycleAccessible(cycleId, actor);
      if (cycle.companyId !== companyId) {
        throw new BadRequestException('Cycle does not belong to company');
      }
    }

    const [dataset, benchmarks] = await Promise.all([
      this.buildCompensationDataset(companyId, cycleId, actor),
      this.prisma.compensationBenchmark.findMany({
        where: { companyId },
        select: {
          id: true,
          role: true,
          location: true,
          marketMedian: true,
          marketP25: true,
          marketP75: true,
          marketP90: true,
          effectiveDate: true,
          jobMatches: {
            where: { isActive: true },
            select: {
              designationId: true,
              gradeId: true,
              departmentId: true,
              locationId: true,
              internalRole: true,
              matchScore: true,
              isActive: true,
            },
          },
        },
      }),
    ]);

    const distribution = {
      BELOW_P25: 0,
      P25_TO_P50: 0,
      P50_TO_P75: 0,
      P75_TO_P90: 0,
      ABOVE_P90: 0,
    };

    const records = dataset
      .map(row => {
        const matched = this.findBenchmarkForPoint(benchmarks, row);
        if (!matched || this.toNumber(matched.benchmark.marketMedian) <= 0) {
          return null;
        }
        const band = this.classifyPercentileBand(row.annualComp, matched.benchmark);
        distribution[band] += 1;
        return {
          employeeId: row.employeeId,
          role: row.role,
          location: row.location,
          annualCompensation: row.annualComp,
          benchmarkId: matched.benchmark.id,
          marketMedian: this.toNumber(matched.benchmark.marketMedian),
          matchSource: matched.matchSource,
          band,
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    // Per-employee rows (employeeId + annualCompensation) are only returned to
    // administrative actors. A manager receives the aggregate distribution for
    // their reportees but not the underlying individual salary records.
    const includePerEmployeeRecords = this.isAdministrativeActor(actor);

    return {
      totalEmployeesEvaluated: dataset.length,
      matchedEmployees: records.length,
      distribution,
      records: includePerEmployeeRecords ? records : [],
    };
  }

  async getCompetitiveAnalysis(
    companyId: string,
    cycleId?: string,
    actor?: CompensationActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    if (cycleId) {
      const cycle = await this.ensureCycleAccessible(cycleId, actor);
      if (cycle.companyId !== companyId) {
        throw new BadRequestException('Cycle does not belong to company');
      }
    }

    const [dataset, benchmarks] = await Promise.all([
      this.buildCompensationDataset(companyId, cycleId, actor),
      this.prisma.compensationBenchmark.findMany({
        where: { companyId },
        select: {
          id: true,
          role: true,
          location: true,
          marketMedian: true,
          marketP75: true,
          effectiveDate: true,
          jobMatches: {
            where: { isActive: true },
            select: {
              designationId: true,
              gradeId: true,
              departmentId: true,
              locationId: true,
              internalRole: true,
              matchScore: true,
              isActive: true,
            },
          },
        },
      }),
    ]);

    const grouped = new Map<
      string,
      {
        benchmark: {
          id: string;
          role: string;
          location: string;
          marketMedian: NumericLike;
          marketP75?: NumericLike;
          effectiveDate: Date;
        };
        values: number[];
        matchSources: Set<string>;
      }
    >();
    dataset.forEach(row => {
      const matched = this.findBenchmarkForPoint(benchmarks, row);
      if (!matched || this.toNumber(matched.benchmark.marketMedian) <= 0) {
        return;
      }
      const current = grouped.get(matched.benchmark.id) ?? {
        benchmark: matched.benchmark,
        values: [],
        matchSources: new Set<string>(),
      };
      current.values.push(row.annualComp);
      current.matchSources.add(matched.matchSource);
      grouped.set(matched.benchmark.id, current);
    });

    const analyses = Array.from(grouped.values())
      .map(({ benchmark, values, matchSources }) => {
        if (!values.length || this.toNumber(benchmark.marketMedian) <= 0) {
          return null;
        }

        const internalMedian = this.median(values);
        const internalP75 = this.percentile(values, 75);
        const marketMedian = this.toNumber(benchmark.marketMedian);
        const marketP75 = this.toNumber(benchmark.marketP75);
        const variancePct = ((internalMedian - marketMedian) / marketMedian) * 100;
        const competitiveness =
          variancePct < -5 ? 'UNDER_MARKET' : variancePct > 5 ? 'OVER_MARKET' : 'AT_MARKET';

        return {
          benchmarkId: benchmark.id,
          role: benchmark.role,
          location: benchmark.location,
          headcount: values.length,
          internalMedian,
          internalP75,
          marketMedian,
          marketP75,
          variancePct,
          competitiveness,
          matchSources: Array.from(matchSources),
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    return {
      totalBenchmarks: benchmarks.length,
      analyzedBenchmarks: analyses.length,
      underMarketCount: analyses.filter(row => row.competitiveness === 'UNDER_MARKET').length,
      overMarketCount: analyses.filter(row => row.competitiveness === 'OVER_MARKET').length,
      analyses,
    };
  }

  async getPayRatioAnalysis(companyId: string, cycleId?: string, actor?: CompensationActorContext) {
    this.assertCompanyAccess(companyId, actor);
    if (cycleId) {
      const cycle = await this.ensureCycleAccessible(cycleId, actor);
      if (cycle.companyId !== companyId) {
        throw new BadRequestException('Cycle does not belong to company');
      }
    }

    const dataset = await this.buildCompensationDataset(companyId, cycleId, actor);
    const values = dataset.map(row => row.annualComp).sort((a, b) => a - b);

    if (!values.length) {
      return {
        employeeCount: 0,
        minCompensation: 0,
        medianCompensation: 0,
        maxCompensation: 0,
        averageCompensation: 0,
        p90ToP10Ratio: 0,
        topToMedianRatio: 0,
      };
    }

    const minCompensation = values[0];
    const maxCompensation = values[values.length - 1];
    const medianCompensation = this.median(values);
    const averageCompensation = values.reduce((sum, value) => sum + value, 0) / values.length;
    const p90 = this.percentile(values, 90);
    const p10 = this.percentile(values, 10);

    return {
      employeeCount: values.length,
      minCompensation,
      medianCompensation,
      maxCompensation,
      averageCompensation,
      p90ToP10Ratio: p10 > 0 ? p90 / p10 : 0,
      topToMedianRatio: medianCompensation > 0 ? maxCompensation / medianCompensation : 0,
    };
  }

  async getBenchmarkEquityAnalysis(
    companyId: string,
    cycleId?: string,
    actor?: CompensationActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    if (cycleId) {
      const cycle = await this.ensureCycleAccessible(cycleId, actor);
      if (cycle.companyId !== companyId) {
        throw new BadRequestException('Cycle does not belong to company');
      }
    }

    const [dataset, benchmarks] = await Promise.all([
      this.buildCompensationDataset(companyId, cycleId, actor),
      this.prisma.compensationBenchmark.findMany({
        where: { companyId },
        select: {
          id: true,
          role: true,
          location: true,
          marketMedian: true,
          effectiveDate: true,
          jobMatches: {
            where: { isActive: true },
            select: {
              designationId: true,
              gradeId: true,
              departmentId: true,
              locationId: true,
              internalRole: true,
              matchScore: true,
              isActive: true,
            },
          },
        },
      }),
    ]);

    const byGender = new Map<string, { internal: number[]; market: number[] }>();
    dataset.forEach(row => {
      const matched = this.findBenchmarkForPoint(benchmarks, row);
      if (!matched) {
        return;
      }
      const current = byGender.get(row.gender) ?? { internal: [], market: [] };
      current.internal.push(row.annualComp);
      current.market.push(this.toNumber(matched.benchmark.marketMedian));
      byGender.set(row.gender, current);
    });

    const genderAnalysis = Array.from(byGender.entries()).map(([gender, value]) => ({
      gender,
      headcount: value.internal.length,
      internalAverage:
        value.internal.length > 0
          ? value.internal.reduce((sum, row) => sum + row, 0) / value.internal.length
          : 0,
      marketAverage:
        value.market.length > 0
          ? value.market.reduce((sum, row) => sum + row, 0) / value.market.length
          : 0,
    }));

    const internalAverages = genderAnalysis
      .map(row => row.internalAverage)
      .filter(value => value > 0);
    const internalGapPct =
      internalAverages.length > 1
        ? ((Math.max(...internalAverages) - Math.min(...internalAverages)) /
            Math.max(...internalAverages)) *
          100
        : 0;

    const matchedEmployees = Array.from(byGender.values()).reduce(
      (sum, current) => sum + current.internal.length,
      0
    );

    return {
      matchedEmployees,
      groups: genderAnalysis.length,
      internalGapPct,
      genderAnalysis,
    };
  }

  async getDashboard(companyId: string) {
    const [cycles, activeCycle, totalBudget, benchmarkCount] = await Promise.all([
      this.prisma.compensationCycle.count({ where: { companyId } }),
      this.prisma.compensationCycle.count({
        where: {
          companyId,
          status: {
            in: [CompensationCycleStatus.OPEN, CompensationCycleStatus.LOCKED],
          },
        },
      }),
      this.prisma.compensationCycle.aggregate({
        where: { companyId },
        _sum: { budget: true },
      }),
      this.prisma.compensationBenchmark.count({ where: { companyId } }),
    ]);

    return {
      totalCycles: cycles,
      activeCycles: activeCycle,
      totalBudget: this.toNumber(totalBudget._sum.budget),
      benchmarkCount,
    };
  }
}
