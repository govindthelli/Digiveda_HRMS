import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { Prisma, DepreciationMethod } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { RunDepreciationDto, DepreciationReportQueryDto } from './dto';
import type { AssetActorContext } from './assets.service';

interface DepreciationCalcResult {
  depreciationAmount: Prisma.Decimal;
  closingBookValue: Prisma.Decimal;
}

const ASSET_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN'];

@Injectable()
export class AssetDepreciationService {
  private readonly logger = new Logger(AssetDepreciationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Build a tenant filter for the company-less Asset model: an asset belongs to a
   * company when allocated to one of its employees or located at one of its
   * locations. Returns `null` for an unbound (super-admin) actor so the query stays
   * global. Non-admin actors are restricted to assets currently allocated to them.
   */
  private async resolveAssetScope(
    actor?: AssetActorContext
  ): Promise<Prisma.AssetWhereInput | null> {
    const roleCode = String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
    const isAdmin = ASSET_ADMIN_ROLES.includes(roleCode);

    if (!isAdmin) {
      // A non-admin may only see depreciation for assets currently allocated to them.
      const employeeId = String(actor?.employeeId || '').trim();
      if (!employeeId) {
        return { id: '__forbidden__' };
      }
      return { allocations: { some: { employeeId, isActive: true } } };
    }

    const companyId = String(actor?.companyId || '').trim();
    if (!companyId) {
      return null;
    }

    const locations = await this.prisma.location.findMany({
      where: { companyId },
      select: { id: true },
    });
    const locationIds = locations.map(location => location.id);

    return {
      OR: [
        { allocations: { some: { employee: { companyId } } } },
        ...(locationIds.length ? [{ locationId: { in: locationIds } }] : []),
      ],
    };
  }

  /**
   * Confirm an asset is within the actor's tenant scope; throws NotFound otherwise.
   * A super-admin (null scope) passes.
   */
  private async assertAssetInScope(assetId: string, actor?: AssetActorContext) {
    const scope = await this.resolveAssetScope(actor);
    if (!scope) {
      return;
    }
    const match = await this.prisma.asset.count({
      where: { AND: [{ id: assetId }, scope] },
    });
    if (match === 0) {
      throw new NotFoundException('Asset not found');
    }
  }

  // ============================================
  // CALCULATION ENGINE
  // ============================================

  /**
   * Straight Line Method (SLM):
   *   Monthly depreciation = (purchasePrice - salvageValue) / usefulLifeMonths
   */
  private calculateSLM(
    purchasePrice: Prisma.Decimal,
    salvageValue: Prisma.Decimal,
    usefulLifeMonths: number
  ): Prisma.Decimal {
    const depreciableAmount = purchasePrice.minus(salvageValue);
    if (depreciableAmount.lte(0) || usefulLifeMonths <= 0) {
      return new Prisma.Decimal(0);
    }
    return depreciableAmount.div(usefulLifeMonths).toDecimalPlaces(2);
  }

  /**
   * Written Down Value (WDV / Declining Balance):
   *   Monthly depreciation = openingBookValue × (annualRate / 100 / 12)
   */
  private calculateWDV(
    openingBookValue: Prisma.Decimal,
    annualRate: Prisma.Decimal,
    salvageValue: Prisma.Decimal
  ): Prisma.Decimal {
    if (openingBookValue.lte(salvageValue)) {
      return new Prisma.Decimal(0);
    }
    const monthlyRate = annualRate.div(100).div(12);
    let amount = openingBookValue.mul(monthlyRate).toDecimalPlaces(2);

    // Don't depreciate below salvage value
    if (openingBookValue.minus(amount).lt(salvageValue)) {
      amount = openingBookValue.minus(salvageValue);
    }
    return amount.lt(0) ? new Prisma.Decimal(0) : amount;
  }

  private computeMonthly(
    method: DepreciationMethod,
    openingBookValue: Prisma.Decimal,
    purchasePrice: Prisma.Decimal,
    salvageValue: Prisma.Decimal,
    annualRate: Prisma.Decimal,
    usefulLifeMonths: number
  ): DepreciationCalcResult {
    let depreciationAmount: Prisma.Decimal;

    if (method === DepreciationMethod.SLM) {
      depreciationAmount = this.calculateSLM(purchasePrice, salvageValue, usefulLifeMonths);
    } else {
      depreciationAmount = this.calculateWDV(openingBookValue, annualRate, salvageValue);
    }

    // Ensure book value doesn't go below salvage
    let closingBookValue = openingBookValue.minus(depreciationAmount);
    if (closingBookValue.lt(salvageValue)) {
      depreciationAmount = openingBookValue.minus(salvageValue);
      closingBookValue = salvageValue;
    }

    if (depreciationAmount.lt(0)) {
      depreciationAmount = new Prisma.Decimal(0);
    }

    return {
      depreciationAmount: depreciationAmount.toDecimalPlaces(2),
      closingBookValue: closingBookValue.toDecimalPlaces(2),
    };
  }

  // ============================================
  // RUN DEPRECIATION
  // ============================================

  async runDepreciation(
    dto: RunDepreciationDto,
    actorEmployeeId: string,
    actor?: AssetActorContext
  ) {
    const now = new Date();
    const upToDate = dto.upToDate ? new Date(dto.upToDate) : now;

    if (Number.isNaN(upToDate.getTime())) {
      throw new BadRequestException('upToDate is not a valid date');
    }

    // Depreciation must never be computed past "today". Reject a far-future upToDate
    // (e.g. 9999-12-31) which, combined with a large/zero-salvage asset, would hold a
    // very large number of monthly upserts open inside a single per-asset transaction.
    // A small tolerance (1 day) absorbs clock skew / end-of-day timestamps.
    const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
    if (upToDate.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
      throw new BadRequestException('upToDate cannot be in the future');
    }

    // Confine the bulk run to the caller's tenant so an admin cannot recompute (and
    // mutate book values of) another company's assets. A super-admin (null scope)
    // may run globally.
    const tenantScope = await this.resolveAssetScope(actor);

    // Find eligible assets
    const where: Prisma.AssetWhereInput = {
      depreciationMethod: { not: null },
      purchasePrice: { not: null },
      status: { notIn: ['DISPOSED', 'RETIRED'] },
      ...(dto.assetId ? { id: dto.assetId } : {}),
      ...(tenantScope ? { AND: [tenantScope] } : {}),
    };

    const assets = await this.prisma.asset.findMany({
      where,
      include: {
        depreciationEntries: {
          orderBy: { periodEnd: 'desc' },
          take: 1,
        },
      },
    });

    if (assets.length === 0) {
      throw new BadRequestException(
        dto.assetId
          ? 'Asset not found or not configured for depreciation'
          : 'No assets configured for depreciation'
      );
    }

    const results: Array<{
      assetId: string;
      assetCode: string;
      periodsProcessed: number;
      newBookValue: string;
    }> = [];

    for (const asset of assets) {
      if (!asset.depreciationMethod || !asset.purchasePrice) continue;

      const method = asset.depreciationMethod;
      const purchasePrice = asset.purchasePrice;
      const salvageValue = asset.salvageValue ?? new Prisma.Decimal(0);
      const annualRate = asset.depreciationRate ?? new Prisma.Decimal(0);
      const usefulLifeMonths = asset.usefulLifeMonths ?? 60; // Default 5 years

      // Determine where to start: last entry end date or depreciation start date
      const lastEntry = asset.depreciationEntries[0];
      const depStartDate = asset.depreciationStartDate ?? asset.purchaseDate;
      if (!depStartDate) continue;

      let currentDate: Date;
      let openingBookValue: Prisma.Decimal;
      let accumulatedDepreciation: Prisma.Decimal;

      if (lastEntry) {
        // Continue from after the last processed period
        currentDate = new Date(lastEntry.periodEnd);
        currentDate.setDate(currentDate.getDate() + 1);
        openingBookValue = lastEntry.closingBookValue;
        accumulatedDepreciation = lastEntry.accumulatedDepreciation;
      } else {
        // Start from depreciation start date (1st of that month)
        currentDate = new Date(depStartDate);
        currentDate.setDate(1);
        openingBookValue = asset.currentValue ?? purchasePrice;
        accumulatedDepreciation = purchasePrice.minus(openingBookValue);
        if (accumulatedDepreciation.lt(0)) accumulatedDepreciation = new Prisma.Decimal(0);
      }

      let periodsProcessed = 0;

      // Hard upper bound on monthly upserts per asset per run. The loop normally breaks
      // when the book value reaches salvage or the depreciation amount is non-positive,
      // but this cap guarantees a single transaction can never iterate unbounded periods
      // even for an oddly-configured asset (e.g. large/zero salvage).
      const maxPeriods = usefulLifeMonths + 12;

      // Process all periods + the asset book-value update atomically per asset, so a mid-run
      // failure never leaves a partially-written schedule with a stale asset currentValue.
      await this.prisma.$transaction(async tx => {
        // Process month by month until upToDate
        while (currentDate <= upToDate) {
          if (periodsProcessed >= maxPeriods) break;
          const year = currentDate.getFullYear();
          const month = currentDate.getMonth();
          const periodStart = new Date(year, month, 1);
          const periodEnd = new Date(year, month + 1, 0); // Last day of month

          if (periodEnd > upToDate) break;
          if (openingBookValue.lte(salvageValue)) break;

          const periodLabel = `${year}-${String(month + 1).padStart(2, '0')}`;

          const calc = this.computeMonthly(
            method,
            openingBookValue,
            purchasePrice,
            salvageValue,
            annualRate,
            usefulLifeMonths
          );

          if (calc.depreciationAmount.lte(0)) break;

          accumulatedDepreciation = accumulatedDepreciation.plus(calc.depreciationAmount);

          // Upsert the entry (idempotent — safe to re-run)
          await tx.assetDepreciationEntry.upsert({
            where: {
              assetId_periodLabel: { assetId: asset.id, periodLabel },
            },
            create: {
              assetId: asset.id,
              periodLabel,
              periodStart,
              periodEnd,
              method,
              openingBookValue,
              depreciationAmount: calc.depreciationAmount,
              closingBookValue: calc.closingBookValue,
              accumulatedDepreciation,
              rateApplied: annualRate,
            },
            update: {
              openingBookValue,
              depreciationAmount: calc.depreciationAmount,
              closingBookValue: calc.closingBookValue,
              accumulatedDepreciation,
              rateApplied: annualRate,
            },
          });

          openingBookValue = calc.closingBookValue;
          periodsProcessed++;

          // Move to next month
          currentDate = new Date(year, month + 1, 1);
        }

        // Update asset's current book value and last depreciation date
        if (periodsProcessed > 0) {
          await tx.asset.update({
            where: { id: asset.id },
            data: {
              currentValue: openingBookValue,
              lastDepreciationDate: upToDate,
            },
          });

          // Log lifecycle event
          await tx.assetLifecycleEvent.create({
            data: {
              assetId: asset.id,
              eventType: 'DEPRECIATION_CALCULATED',
              actorEmployeeId,
              notes: `Depreciation calculated: ${periodsProcessed} month(s) via ${method}. New book value: ${openingBookValue}`,
              metadata: {
                periodsProcessed,
                method,
                newBookValue: openingBookValue.toString(),
                upToDate: upToDate.toISOString(),
              },
            },
          });

          results.push({
            assetId: asset.id,
            assetCode: asset.assetCode,
            periodsProcessed,
            newBookValue: openingBookValue.toString(),
          });
        }
      });
    }

    return {
      success: true,
      message: `Depreciation processed for ${results.length} asset(s)`,
      upToDate: upToDate.toISOString().split('T')[0],
      results,
    };
  }

  // ============================================
  // DEPRECIATION SCHEDULE (per asset)
  // ============================================

  async getDepreciationSchedule(assetId: string, actor?: AssetActorContext) {
    await this.assertAssetInScope(assetId, actor);
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        assetCode: true,
        name: true,
        purchasePrice: true,
        purchaseDate: true,
        depreciationMethod: true,
        depreciationRate: true,
        salvageValue: true,
        usefulLifeMonths: true,
        currentValue: true,
        lastDepreciationDate: true,
        depreciationStartDate: true,
      },
    });

    if (!asset) throw new NotFoundException('Asset not found');

    const entries = await this.prisma.assetDepreciationEntry.findMany({
      where: { assetId },
      orderBy: { periodStart: 'asc' },
    });

    const totalDepreciation = entries.reduce(
      (sum, e) => sum.plus(e.depreciationAmount),
      new Prisma.Decimal(0)
    );

    return {
      asset: {
        id: asset.id,
        assetCode: asset.assetCode,
        name: asset.name,
        purchasePrice: asset.purchasePrice,
        purchaseDate: asset.purchaseDate,
        depreciationMethod: asset.depreciationMethod,
        depreciationRate: asset.depreciationRate,
        salvageValue: asset.salvageValue,
        usefulLifeMonths: asset.usefulLifeMonths,
        currentBookValue: asset.currentValue,
        lastDepreciationDate: asset.lastDepreciationDate,
      },
      summary: {
        totalEntries: entries.length,
        totalDepreciation: totalDepreciation.toString(),
        accumulatedDepreciation:
          entries.length > 0 ? entries[entries.length - 1].accumulatedDepreciation.toString() : '0',
      },
      schedule: entries.map(e => ({
        periodLabel: e.periodLabel,
        periodStart: e.periodStart,
        periodEnd: e.periodEnd,
        method: e.method,
        openingBookValue: e.openingBookValue.toString(),
        depreciationAmount: e.depreciationAmount.toString(),
        closingBookValue: e.closingBookValue.toString(),
        accumulatedDepreciation: e.accumulatedDepreciation.toString(),
        rateApplied: e.rateApplied.toString(),
      })),
    };
  }

  // ============================================
  // DEPRECIATION REPORTS
  // ============================================

  async getDepreciationReport(query: DepreciationReportQueryDto, actor?: AssetActorContext) {
    const now = new Date();
    const startDate = query.startDate
      ? new Date(query.startDate)
      : new Date(now.getFullYear(), 0, 1);
    const endDate = query.endDate ? new Date(query.endDate) : new Date(now.getFullYear(), 11, 31);
    const limit = query.limit ?? 100;

    // Confine the report to the caller's tenant; a super-admin (null scope) sees all.
    const tenantScope = await this.resolveAssetScope(actor);

    // Get all assets with depreciation configured
    const assetsWhere: Prisma.AssetWhereInput = {
      depreciationMethod: query.method ? { equals: query.method } : { not: null },
      ...(query.assetType ? { assetType: query.assetType } : {}),
      ...(tenantScope ? { AND: [tenantScope] } : {}),
    };

    const assets = await this.prisma.asset.findMany({
      where: assetsWhere,
      select: {
        id: true,
        assetCode: true,
        name: true,
        assetType: true,
        purchasePrice: true,
        purchaseDate: true,
        depreciationMethod: true,
        depreciationRate: true,
        salvageValue: true,
        usefulLifeMonths: true,
        currentValue: true,
        status: true,
      },
      take: limit,
      orderBy: { assetCode: 'asc' },
    });

    // Get depreciation entries in the date range for these assets
    const assetIds = assets.map(a => a.id);
    const entries = await this.prisma.assetDepreciationEntry.findMany({
      where: {
        assetId: { in: assetIds },
        periodStart: { gte: startDate },
        periodEnd: { lte: endDate },
      },
      orderBy: [{ assetId: 'asc' }, { periodStart: 'asc' }],
    });

    // Group entries by asset
    const entriesByAsset = new Map<string, typeof entries>();
    for (const entry of entries) {
      const list = entriesByAsset.get(entry.assetId) ?? [];
      list.push(entry);
      entriesByAsset.set(entry.assetId, list);
    }

    let totalDepreciationInPeriod = new Prisma.Decimal(0);
    let totalOriginalCost = new Prisma.Decimal(0);
    let totalCurrentBookValue = new Prisma.Decimal(0);

    const assetRows = assets.map(asset => {
      const assetEntries = entriesByAsset.get(asset.id) ?? [];
      const periodDepreciation = assetEntries.reduce(
        (sum, e) => sum.plus(e.depreciationAmount),
        new Prisma.Decimal(0)
      );

      const accumulatedTotal =
        asset.purchasePrice && asset.currentValue
          ? asset.purchasePrice.minus(asset.currentValue)
          : new Prisma.Decimal(0);

      totalDepreciationInPeriod = totalDepreciationInPeriod.plus(periodDepreciation);
      if (asset.purchasePrice) totalOriginalCost = totalOriginalCost.plus(asset.purchasePrice);
      if (asset.currentValue)
        totalCurrentBookValue = totalCurrentBookValue.plus(asset.currentValue);

      return {
        assetId: asset.id,
        assetCode: asset.assetCode,
        name: asset.name,
        assetType: asset.assetType,
        status: asset.status,
        purchasePrice: asset.purchasePrice?.toString() ?? null,
        purchaseDate: asset.purchaseDate,
        depreciationMethod: asset.depreciationMethod,
        depreciationRate: asset.depreciationRate?.toString() ?? null,
        salvageValue: asset.salvageValue?.toString() ?? null,
        usefulLifeMonths: asset.usefulLifeMonths,
        currentBookValue: asset.currentValue?.toString() ?? null,
        accumulatedDepreciation: accumulatedTotal.toString(),
        depreciationInPeriod: periodDepreciation.toString(),
        entriesInPeriod: assetEntries.length,
      };
    });

    return {
      reportPeriod: {
        startDate: startDate.toISOString().split('T')[0],
        endDate: endDate.toISOString().split('T')[0],
      },
      summary: {
        totalAssets: assets.length,
        totalOriginalCost: totalOriginalCost.toString(),
        totalCurrentBookValue: totalCurrentBookValue.toString(),
        totalDepreciationInPeriod: totalDepreciationInPeriod.toString(),
        totalAccumulatedDepreciation: totalOriginalCost.minus(totalCurrentBookValue).toString(),
      },
      assets: assetRows,
    };
  }

  // ============================================
  // BOOK VALUE HISTORY (per asset over time)
  // ============================================

  async getBookValueHistory(assetId: string, actor?: AssetActorContext) {
    await this.assertAssetInScope(assetId, actor);
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        assetCode: true,
        name: true,
        purchasePrice: true,
        currentValue: true,
        salvageValue: true,
        depreciationMethod: true,
      },
    });

    if (!asset) throw new NotFoundException('Asset not found');

    const entries = await this.prisma.assetDepreciationEntry.findMany({
      where: { assetId },
      orderBy: { periodStart: 'asc' },
      select: {
        periodLabel: true,
        periodEnd: true,
        openingBookValue: true,
        depreciationAmount: true,
        closingBookValue: true,
        accumulatedDepreciation: true,
      },
    });

    return {
      asset: {
        id: asset.id,
        assetCode: asset.assetCode,
        name: asset.name,
        purchasePrice: asset.purchasePrice?.toString() ?? null,
        currentBookValue: asset.currentValue?.toString() ?? null,
        salvageValue: asset.salvageValue?.toString() ?? null,
        depreciationMethod: asset.depreciationMethod,
      },
      history: entries.map(e => ({
        period: e.periodLabel,
        date: e.periodEnd,
        bookValue: e.closingBookValue.toString(),
        depreciation: e.depreciationAmount.toString(),
        accumulatedDepreciation: e.accumulatedDepreciation.toString(),
      })),
    };
  }

  // ============================================
  // FORECAST / PROJECTION
  // ============================================

  async getDepreciationForecast(assetId: string, months: number = 24, actor?: AssetActorContext) {
    await this.assertAssetInScope(assetId, actor);
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
    });

    if (!asset) throw new NotFoundException('Asset not found');
    if (!asset.depreciationMethod || !asset.purchasePrice) {
      throw new BadRequestException('Asset is not configured for depreciation');
    }

    const method = asset.depreciationMethod;
    const purchasePrice = asset.purchasePrice;
    const salvageValue = asset.salvageValue ?? new Prisma.Decimal(0);
    const annualRate = asset.depreciationRate ?? new Prisma.Decimal(0);
    const usefulLifeMonths = asset.usefulLifeMonths ?? 60;
    let bookValue = asset.currentValue ?? purchasePrice;

    const now = new Date();
    const forecast: Array<{
      period: string;
      bookValue: string;
      depreciationAmount: string;
    }> = [];

    for (let i = 0; i < months; i++) {
      if (bookValue.lte(salvageValue)) break;

      const date = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const periodLabel = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

      const calc = this.computeMonthly(
        method,
        bookValue,
        purchasePrice,
        salvageValue,
        annualRate,
        usefulLifeMonths
      );

      forecast.push({
        period: periodLabel,
        bookValue: calc.closingBookValue.toString(),
        depreciationAmount: calc.depreciationAmount.toString(),
      });

      bookValue = calc.closingBookValue;
    }

    return {
      asset: {
        id: asset.id,
        assetCode: asset.assetCode,
        name: asset.name,
        currentBookValue: asset.currentValue?.toString() ?? purchasePrice.toString(),
        depreciationMethod: method,
        salvageValue: salvageValue.toString(),
      },
      forecastMonths: months,
      projectedFinalValue: bookValue.toString(),
      monthsUntilFullyDepreciated: forecast.length,
      forecast,
    };
  }
}
