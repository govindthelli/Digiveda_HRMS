import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { TenantIsolationMiddleware } from '../../common/middleware/tenant-isolation.middleware';
import { CompanyHierarchyCacheService } from '../../common/services/company-hierarchy-cache.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { UpdateTransferDto } from './dto/update-transfer.dto';
import { ExchangeRateDto } from './dto/exchange-rate.dto';
import { EntitySwitchDto } from './dto/entity-switch.dto';
import { UpdateEntityConfigurationDto } from './dto/entity-configuration.dto';

@Injectable()
export class MultiEntityService {
  constructor(
    private prisma: PrismaService,
    @Optional() private tenantMiddleware?: TenantIsolationMiddleware,
    @Optional() private adminConfigService?: AdminConfigService,
    @Optional() private companyHierarchyCache?: CompanyHierarchyCacheService
  ) {}

  private toNumber(value: unknown): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private toIsoDateOnly(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private getSettingsObject(settings: unknown): Record<string, unknown> {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return {};
    }
    return settings as Record<string, unknown>;
  }

  private getNormalizedString(value: unknown): string | null {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim().length > 0) {
      return value[0].trim();
    }
    return null;
  }

  private normalizeUpper(value?: string | null): string | null {
    const normalized = value?.trim().toUpperCase();
    return normalized ? normalized : null;
  }

  private hasStructuredStatutoryInput(dto: UpdateEntityConfigurationDto) {
    return [
      'pfEnabled',
      'pfRegistrationNumber',
      'pfEstablishmentCode',
      'esiEnabled',
      'esiRegistrationNumber',
      'professionalTaxEnabled',
      'professionalTaxRegistrationNumber',
      'professionalTaxState',
    ].some(key => Object.prototype.hasOwnProperty.call(dto, key));
  }

  private buildStructuredStatutoryCompliance(
    dto: UpdateEntityConfigurationDto,
    existing?: Record<string, unknown>
  ) {
    if (dto.statutoryCompliance === undefined && !this.hasStructuredStatutoryInput(dto)) {
      return undefined;
    }

    const next: Record<string, unknown> = {
      ...(existing || {}),
      ...(dto.statutoryCompliance || {}),
    };

    if (dto.pfEnabled !== undefined) next.pfEnabled = dto.pfEnabled;
    if (dto.pfRegistrationNumber !== undefined) {
      next.pfRegistrationNumber = this.normalizeUpper(dto.pfRegistrationNumber);
    }
    if (dto.pfEstablishmentCode !== undefined) {
      next.pfEstablishmentCode = this.normalizeUpper(dto.pfEstablishmentCode);
    }
    if (dto.esiEnabled !== undefined) next.esiEnabled = dto.esiEnabled;
    if (dto.esiRegistrationNumber !== undefined) {
      next.esiRegistrationNumber = dto.esiRegistrationNumber?.trim() || null;
    }
    if (dto.professionalTaxEnabled !== undefined) {
      next.professionalTaxEnabled = dto.professionalTaxEnabled;
    }
    if (dto.professionalTaxRegistrationNumber !== undefined) {
      next.professionalTaxRegistrationNumber = this.normalizeUpper(
        dto.professionalTaxRegistrationNumber
      );
    }
    if (dto.professionalTaxState !== undefined) {
      next.professionalTaxState = this.normalizeUpper(dto.professionalTaxState);
    }

    return next;
  }

  // ─── Entity (Company) Hierarchy ────────────────────────────────────────

  async getEntities(companyId?: string) {
    const where: Record<string, unknown> = { isActive: true };
    if (companyId) {
      await this.assertCompanyAccess(companyId);
      where.id = companyId;
    } else if (!this.isSuperAdmin()) {
      where.id = { in: await this.getAccessibleCompanyIds() };
    }

    const companies = await this.prisma.company.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        parentCompany: {
          select: { id: true, name: true, code: true },
        },
        childCompanies: {
          where: { isActive: true },
          select: { id: true, name: true, code: true },
        },
        _count: {
          select: {
            employees: true,
            departments: true,
            locations: true,
            divisions: true,
          },
        },
      },
    });

    return companies;
  }

  async getSubsidiaries(parentId: string) {
    await this.assertCompanyAccess(parentId);
    const parent = await this.prisma.company.findUnique({
      where: { id: parentId },
    });

    if (!parent) {
      throw new NotFoundException('Parent company not found');
    }

    const subsidiaries = await this.prisma.company.findMany({
      where: {
        parentCompanyId: parentId,
        isActive: true,
      },
      orderBy: { name: 'asc' },
      include: {
        childCompanies: {
          where: { isActive: true },
          select: { id: true, name: true, code: true },
        },
        _count: {
          select: {
            employees: true,
            departments: true,
            locations: true,
          },
        },
      },
    });

    return subsidiaries;
  }

  async getEntityConfiguration(entityId: string) {
    await this.assertCompanyAccess(entityId);
    const company = await this.prisma.company.findUnique({
      where: { id: entityId },
      select: {
        id: true,
        name: true,
        code: true,
        parentCompanyId: true,
        fiscalYearStart: true,
        timezone: true,
        currency: true,
        dateFormat: true,
        timeFormat: true,
        language: true,
        workingDays: true,
        statutoryCompliance: true,
        pfEnabled: true,
        pfRegistrationNumber: true,
        pfEstablishmentCode: true,
        esiEnabled: true,
        esiRegistrationNumber: true,
        professionalTaxEnabled: true,
        professionalTaxRegistrationNumber: true,
        professionalTaxState: true,
        settings: true,
      },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const settings = this.getSettingsObject(company.settings);
    return {
      ...company,
      sharedDataPolicy: this.getSettingsObject(settings.sharedDataPolicy),
      locationPolicies: this.getSettingsObject(settings.locationPolicies),
      payrollSettings: this.getSettingsObject(settings.payrollSettings),
      taxSettings: this.getSettingsObject(settings.taxSettings),
      countryTaxConfigs: Array.isArray(settings.countryTaxConfigs)
        ? (settings.countryTaxConfigs as Record<string, unknown>[])
        : [],
    };
  }

  async updateEntityConfiguration(entityId: string, dto: UpdateEntityConfigurationDto) {
    await this.assertCompanyAccess(entityId);
    const company = await this.prisma.company.findUnique({
      where: { id: entityId },
      select: { id: true, settings: true, statutoryCompliance: true },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const currentSettings = this.getSettingsObject(company.settings);
    const nextSettings = { ...currentSettings };

    if (dto.sharedDataPolicy !== undefined) {
      nextSettings.sharedDataPolicy = dto.sharedDataPolicy;
    }
    if (dto.locationPolicies !== undefined) {
      nextSettings.locationPolicies = dto.locationPolicies;
    }
    if (dto.payrollSettings !== undefined) {
      nextSettings.payrollSettings = dto.payrollSettings;
    }
    if (dto.taxSettings !== undefined) {
      nextSettings.taxSettings = dto.taxSettings;
    }
    if (dto.countryTaxConfigs !== undefined) {
      nextSettings.countryTaxConfigs = dto.countryTaxConfigs.map(rule => ({
        ...rule,
        countryCode: rule.countryCode.trim().toUpperCase(),
      }));
    }

    const existingStatutory =
      company.statutoryCompliance && typeof company.statutoryCompliance === 'object'
        ? (company.statutoryCompliance as Record<string, unknown>)
        : {};
    const statutoryCompliance = this.buildStructuredStatutoryCompliance(dto, existingStatutory);

    const data: Prisma.CompanyUncheckedUpdateInput = {
      ...(dto.fiscalYearStart !== undefined ? { fiscalYearStart: dto.fiscalYearStart } : {}),
      ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
      ...(dto.currency !== undefined ? { currency: dto.currency.trim().toUpperCase() } : {}),
      ...(dto.dateFormat !== undefined ? { dateFormat: dto.dateFormat } : {}),
      ...(dto.timeFormat !== undefined ? { timeFormat: dto.timeFormat } : {}),
      ...(dto.language !== undefined ? { language: dto.language } : {}),
      ...(dto.workingDays !== undefined
        ? { workingDays: dto.workingDays as Prisma.InputJsonValue }
        : {}),
      ...(statutoryCompliance !== undefined
        ? { statutoryCompliance: statutoryCompliance as Prisma.InputJsonValue }
        : {}),
      ...(dto.pfEnabled !== undefined ? { pfEnabled: dto.pfEnabled } : {}),
      ...(dto.pfRegistrationNumber !== undefined
        ? { pfRegistrationNumber: this.normalizeUpper(dto.pfRegistrationNumber) }
        : {}),
      ...(dto.pfEstablishmentCode !== undefined
        ? { pfEstablishmentCode: this.normalizeUpper(dto.pfEstablishmentCode) }
        : {}),
      ...(dto.esiEnabled !== undefined ? { esiEnabled: dto.esiEnabled } : {}),
      ...(dto.esiRegistrationNumber !== undefined
        ? { esiRegistrationNumber: dto.esiRegistrationNumber?.trim() || null }
        : {}),
      ...(dto.professionalTaxEnabled !== undefined
        ? { professionalTaxEnabled: dto.professionalTaxEnabled }
        : {}),
      ...(dto.professionalTaxRegistrationNumber !== undefined
        ? {
            professionalTaxRegistrationNumber: this.normalizeUpper(
              dto.professionalTaxRegistrationNumber
            ),
          }
        : {}),
      ...(dto.professionalTaxState !== undefined
        ? { professionalTaxState: this.normalizeUpper(dto.professionalTaxState) }
        : {}),
      settings: nextSettings as Prisma.InputJsonValue,
    };

    return this.prisma.company.update({
      where: { id: entityId },
      data,
      select: {
        id: true,
        name: true,
        code: true,
        fiscalYearStart: true,
        timezone: true,
        currency: true,
        dateFormat: true,
        timeFormat: true,
        language: true,
        workingDays: true,
        statutoryCompliance: true,
        pfEnabled: true,
        pfRegistrationNumber: true,
        pfEstablishmentCode: true,
        esiEnabled: true,
        esiRegistrationNumber: true,
        professionalTaxEnabled: true,
        professionalTaxRegistrationNumber: true,
        professionalTaxState: true,
        settings: true,
      },
    });
  }

  async linkEntity(parentId: string, childId: string) {
    if (parentId === childId) {
      throw new BadRequestException('A company cannot be its own parent');
    }

    await Promise.all([this.assertCompanyAccess(parentId), this.assertCompanyAccess(childId)]);

    const [parent, child] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: parentId } }),
      this.prisma.company.findUnique({ where: { id: childId } }),
    ]);

    if (!parent) {
      throw new NotFoundException('Parent company not found');
    }
    if (!child) {
      throw new NotFoundException('Child company not found');
    }
    if (child.parentCompanyId) {
      throw new ConflictException(
        'Child company already has a parent. Unlink it first before assigning a new parent.'
      );
    }

    // Prevent circular hierarchy: ensure parentId is not a descendant of childId
    await this.ensureNoCircularHierarchy(childId, parentId);

    const linked = await this.prisma.company.update({
      where: { id: childId },
      data: { parentCompanyId: parentId },
      include: {
        parentCompany: {
          select: { id: true, name: true, code: true },
        },
      },
    });

    // Re-linking changes root/descendant resolution for both branches. The cache
    // backs the tenant interceptor's accessibleCompanyIds and lives for 5 minutes;
    // clear it fully (no arg) to prevent stale cross-entity access until expiry.
    this.companyHierarchyCache?.invalidate();

    return linked;
  }

  async unlinkEntity(parentId: string, childId: string) {
    await Promise.all([this.assertCompanyAccess(parentId), this.assertCompanyAccess(childId)]);

    const child = await this.prisma.company.findUnique({
      where: { id: childId },
    });

    if (!child) {
      throw new NotFoundException('Child company not found');
    }

    if (child.parentCompanyId !== parentId) {
      throw new BadRequestException('The specified child company is not linked to this parent');
    }

    const unlinked = await this.prisma.company.update({
      where: { id: childId },
      data: { parentCompanyId: null },
    });

    // Unlinking changes root/descendant resolution for both branches. The cache
    // backs the tenant interceptor's accessibleCompanyIds and lives for 5 minutes;
    // clear it fully (no arg) to prevent stale cross-entity access until expiry.
    this.companyHierarchyCache?.invalidate();

    return unlinked;
  }

  // ─── Consolidated Report ───────────────────────────────────────────────

  async getConsolidatedReport(parentCompanyId: string) {
    await this.assertCompanyAccess(parentCompanyId);
    const parent = await this.prisma.company.findUnique({
      where: { id: parentCompanyId },
    });

    if (!parent) {
      throw new NotFoundException('Parent company not found');
    }

    // Gather all entity IDs in the hierarchy (parent + all descendants)
    const entityIds = await this.getScopedHierarchyIds(parentCompanyId);

    // Aggregate metrics across all entities
    const [totalEmployees, totalDepartments, totalLocations, entities, activeTransfers] =
      await Promise.all([
        this.prisma.employee.count({
          where: {
            companyId: { in: entityIds },
            employmentStatus: 'ACTIVE',
            isActive: true,
          },
        }),
        this.prisma.department.count({
          where: { companyId: { in: entityIds }, isActive: true },
        }),
        this.prisma.location.count({
          where: { companyId: { in: entityIds }, isActive: true },
        }),
        this.prisma.company.findMany({
          where: { id: { in: entityIds } },
          select: {
            id: true,
            name: true,
            code: true,
            currency: true,
            _count: {
              select: {
                employees: true,
                departments: true,
                locations: true,
              },
            },
          },
        }),
        this.prisma.entityTransfer.count({
          where: {
            OR: [{ fromCompanyId: { in: entityIds } }, { toCompanyId: { in: entityIds } }],
            status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'IN_PROGRESS'] },
          },
        }),
      ]);

    // Attempt to aggregate payroll costs if payroll data is available
    let payrollSummary: Record<string, unknown>[] = [];
    try {
      const payrollRuns = await this.prisma.payrollRun.findMany({
        where: {
          companyId: { in: entityIds },
          status: { in: ['PROCESSED', 'APPROVED', 'PAID'] },
        },
        select: {
          companyId: true,
          totalGross: true,
          totalNet: true,
          totalDeductions: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });

      // Keep the most-recent run for EACH entity (runs are sorted newest-first, so the
      // first occurrence per companyId is its latest run). Guarantees one row per entity.
      const latestRunByCompany = new Map<string, (typeof payrollRuns)[number]>();
      for (const run of payrollRuns) {
        if (!latestRunByCompany.has(run.companyId)) {
          latestRunByCompany.set(run.companyId, run);
        }
      }

      payrollSummary = Array.from(latestRunByCompany.values()).map(run => ({
        companyId: run.companyId,
        totalGrossPay: run.totalGross,
        totalNetPay: run.totalNet,
        totalDeductions: run.totalDeductions,
      }));
    } catch {
      // payrollRun may not exist or have different fields; gracefully skip
    }

    return {
      parentCompany: {
        id: parent.id,
        name: parent.name,
        code: parent.code,
      },
      totalEntities: entityIds.length,
      consolidatedMetrics: {
        totalHeadcount: totalEmployees,
        totalDepartments,
        totalLocations,
        activeTransfers,
      },
      entities,
      payrollSummary,
    };
  }

  async getGlobalPayrollSummary(
    parentCompanyId: string,
    options?: { baseCurrency?: string; year?: number; month?: number }
  ) {
    await this.assertCompanyAccess(parentCompanyId);
    const parent = await this.prisma.company.findUnique({
      where: { id: parentCompanyId },
      select: { id: true, name: true, code: true, currency: true },
    });
    if (!parent) {
      throw new NotFoundException('Parent company not found');
    }

    const entityIds = await this.getScopedHierarchyIds(parentCompanyId);
    const companies = await this.prisma.company.findMany({
      where: { id: { in: entityIds } },
      select: { id: true, name: true, code: true, currency: true },
    });
    const companyById = new Map(companies.map(company => [company.id, company]));

    const year = options?.year;
    const month = options?.month;
    if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 9999)) {
      throw new BadRequestException('Invalid year filter');
    }
    if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) {
      throw new BadRequestException('Invalid month filter');
    }

    const runs = await this.prisma.payrollRun.findMany({
      where: {
        companyId: { in: entityIds },
        ...(year !== undefined ? { year } : {}),
        ...(month !== undefined ? { month } : {}),
        status: { in: ['PROCESSED', 'APPROVED', 'PAID'] },
      },
      select: {
        companyId: true,
        year: true,
        month: true,
        payDate: true,
        totalEmployees: true,
        totalGross: true,
        totalDeductions: true,
        totalNet: true,
        totalPF: true,
        totalESI: true,
        totalPT: true,
        totalTDS: true,
      },
    });

    const baseCurrency = (options?.baseCurrency || parent.currency || '').trim().toUpperCase();
    if (!baseCurrency) {
      throw new BadRequestException('Base currency is required');
    }
    const grouped = new Map<
      string,
      {
        totalRuns: number;
        totalEmployees: number;
        totalGross: number;
        totalDeductions: number;
        totalNet: number;
        totalTax: number;
        latestPayDate?: Date;
      }
    >();

    runs.forEach(run => {
      const row = grouped.get(run.companyId) ?? {
        totalRuns: 0,
        totalEmployees: 0,
        totalGross: 0,
        totalDeductions: 0,
        totalNet: 0,
        totalTax: 0,
      };
      row.totalRuns += 1;
      row.totalEmployees += run.totalEmployees;
      row.totalGross += this.toNumber(run.totalGross);
      row.totalDeductions += this.toNumber(run.totalDeductions);
      row.totalNet += this.toNumber(run.totalNet);
      row.totalTax +=
        this.toNumber(run.totalPF) +
        this.toNumber(run.totalESI) +
        this.toNumber(run.totalPT) +
        this.toNumber(run.totalTDS);
      if (!row.latestPayDate || run.payDate > row.latestPayDate) {
        row.latestPayDate = run.payDate;
      }
      grouped.set(run.companyId, row);
    });

    const rows = await Promise.all(
      Array.from(grouped.entries()).map(async ([companyId, totals]) => {
        const company = companyById.get(companyId);
        const currency = (company?.currency || baseCurrency).toUpperCase();
        const conversion = await this.resolveConversionRate(
          currency,
          baseCurrency,
          totals.latestPayDate ?? new Date()
        );
        const rate = conversion.rate;

        return {
          companyId,
          companyCode: company?.code ?? '',
          companyName: company?.name ?? companyId,
          currency,
          totalRuns: totals.totalRuns,
          totalEmployees: totals.totalEmployees,
          totals: {
            gross: Number(totals.totalGross.toFixed(2)),
            deductions: Number(totals.totalDeductions.toFixed(2)),
            net: Number(totals.totalNet.toFixed(2)),
            tax: Number(totals.totalTax.toFixed(2)),
          },
          converted: {
            baseCurrency,
            rate,
            missingRate: conversion.missingRate,
            effectiveDate: conversion.effectiveDate,
            gross: Number((totals.totalGross * rate).toFixed(2)),
            deductions: Number((totals.totalDeductions * rate).toFixed(2)),
            net: Number((totals.totalNet * rate).toFixed(2)),
            tax: Number((totals.totalTax * rate).toFixed(2)),
          },
        };
      })
    );

    const consolidated = rows.reduce(
      (acc, row) => {
        acc.totalRuns += row.totalRuns;
        acc.totalEmployees += row.totalEmployees;
        acc.gross += row.converted.gross;
        acc.deductions += row.converted.deductions;
        acc.net += row.converted.net;
        acc.tax += row.converted.tax;
        if (row.converted.missingRate) {
          acc.missingRateCompanies.push({
            companyId: row.companyId,
            companyName: row.companyName,
            currency: row.currency,
          });
        }
        return acc;
      },
      {
        baseCurrency,
        totalRuns: 0,
        totalEmployees: 0,
        gross: 0,
        deductions: 0,
        net: 0,
        tax: 0,
        missingRateCompanies: [] as Array<{
          companyId: string;
          companyName: string;
          currency: string;
        }>,
      }
    );

    return {
      parentCompany: parent,
      totalEntities: entityIds.length,
      period: {
        year: year ?? null,
        month: month ?? null,
      },
      rows,
      consolidated: {
        ...consolidated,
        gross: Number(consolidated.gross.toFixed(2)),
        deductions: Number(consolidated.deductions.toFixed(2)),
        net: Number(consolidated.net.toFixed(2)),
        tax: Number(consolidated.tax.toFixed(2)),
      },
    };
  }

  async getTaxComplianceSummary(
    parentCompanyId: string,
    options?: { year?: number; month?: number }
  ) {
    await this.assertCompanyAccess(parentCompanyId);
    const parent = await this.prisma.company.findUnique({
      where: { id: parentCompanyId },
      select: { id: true, name: true, code: true },
    });
    if (!parent) {
      throw new NotFoundException('Parent company not found');
    }

    const year = options?.year;
    const month = options?.month;
    if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 9999)) {
      throw new BadRequestException('Invalid year filter');
    }
    if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) {
      throw new BadRequestException('Invalid month filter');
    }

    const entityIds = await this.getScopedHierarchyIds(parentCompanyId);
    const companies = await this.prisma.company.findMany({
      where: { id: { in: entityIds } },
      select: { id: true, name: true, code: true, currency: true, settings: true },
    });
    const companyById = new Map(companies.map(company => [company.id, company]));

    const [filings, runs] = await Promise.all([
      this.prisma.payrollStatutoryFiling.findMany({
        where: {
          payrollRun: { companyId: { in: entityIds } },
          ...(year !== undefined ? { filingYear: year } : {}),
          ...(month !== undefined ? { filingMonth: month } : {}),
        },
        select: {
          filingType: true,
          filingStatus: true,
          amount: true,
          dueDate: true,
          payrollRun: {
            select: { companyId: true },
          },
        },
      }),
      this.prisma.payrollRun.findMany({
        where: {
          companyId: { in: entityIds },
          ...(year !== undefined ? { year } : {}),
          ...(month !== undefined ? { month } : {}),
          status: { in: ['PROCESSED', 'APPROVED', 'PAID'] },
        },
        select: {
          companyId: true,
          totalPF: true,
          totalESI: true,
          totalPT: true,
          totalTDS: true,
        },
      }),
    ]);

    const today = new Date();
    const filingSummaryByCompany = new Map<
      string,
      {
        filed: number;
        pending: number;
        failed: number;
        overdue: number;
        totalFilingAmount: number;
        byType: Record<string, { filed: number; pending: number; failed: number; overdue: number }>;
      }
    >();

    filings.forEach(filing => {
      const companyId = filing.payrollRun.companyId;
      const summary = filingSummaryByCompany.get(companyId) ?? {
        filed: 0,
        pending: 0,
        failed: 0,
        overdue: 0,
        totalFilingAmount: 0,
        byType: {},
      };
      const typeBucket = summary.byType[filing.filingType] ?? {
        filed: 0,
        pending: 0,
        failed: 0,
        overdue: 0,
      };

      if (filing.filingStatus === 'FILED') {
        summary.filed += 1;
        typeBucket.filed += 1;
      } else if (filing.filingStatus === 'FAILED') {
        summary.failed += 1;
        typeBucket.failed += 1;
      } else {
        summary.pending += 1;
        typeBucket.pending += 1;
      }

      const isOverdue =
        filing.filingStatus !== 'FILED' &&
        filing.dueDate !== null &&
        new Date(filing.dueDate).getTime() < today.getTime();
      if (isOverdue) {
        summary.overdue += 1;
        typeBucket.overdue += 1;
      }

      summary.totalFilingAmount += this.toNumber(filing.amount);
      summary.byType[filing.filingType] = typeBucket;
      filingSummaryByCompany.set(companyId, summary);
    });

    const taxTotalsByCompany = new Map<
      string,
      { pf: number; esi: number; pt: number; tds: number }
    >();
    runs.forEach(run => {
      const summary = taxTotalsByCompany.get(run.companyId) ?? {
        pf: 0,
        esi: 0,
        pt: 0,
        tds: 0,
      };
      summary.pf += this.toNumber(run.totalPF);
      summary.esi += this.toNumber(run.totalESI);
      summary.pt += this.toNumber(run.totalPT);
      summary.tds += this.toNumber(run.totalTDS);
      taxTotalsByCompany.set(run.companyId, summary);
    });

    const rows = entityIds.map(companyId => {
      const company = companyById.get(companyId);
      const filingSummary = filingSummaryByCompany.get(companyId) ?? {
        filed: 0,
        pending: 0,
        failed: 0,
        overdue: 0,
        totalFilingAmount: 0,
        byType: {},
      };
      const taxSummary = taxTotalsByCompany.get(companyId) ?? {
        pf: 0,
        esi: 0,
        pt: 0,
        tds: 0,
      };
      const companySettings = this.getSettingsObject(company?.settings);
      const countryTaxConfigs = Array.isArray(companySettings.countryTaxConfigs)
        ? (companySettings.countryTaxConfigs as Record<string, unknown>[])
        : [];
      return {
        companyId,
        companyCode: company?.code ?? '',
        companyName: company?.name ?? companyId,
        currency: company?.currency ?? null,
        filings: filingSummary,
        payrollTaxes: {
          pf: Number(taxSummary.pf.toFixed(2)),
          esi: Number(taxSummary.esi.toFixed(2)),
          pt: Number(taxSummary.pt.toFixed(2)),
          tds: Number(taxSummary.tds.toFixed(2)),
        },
        // Non-India statutory tax configured for this entity (multi-country tax).
        countryTaxConfigs,
      };
    });

    const totals = rows.reduce(
      (acc, row) => {
        acc.filed += row.filings.filed;
        acc.pending += row.filings.pending;
        acc.failed += row.filings.failed;
        acc.overdue += row.filings.overdue;
        acc.totalFilingAmount += row.filings.totalFilingAmount;
        acc.pf += row.payrollTaxes.pf;
        acc.esi += row.payrollTaxes.esi;
        acc.pt += row.payrollTaxes.pt;
        acc.tds += row.payrollTaxes.tds;
        return acc;
      },
      {
        filed: 0,
        pending: 0,
        failed: 0,
        overdue: 0,
        totalFilingAmount: 0,
        pf: 0,
        esi: 0,
        pt: 0,
        tds: 0,
      }
    );

    return {
      parentCompany: parent,
      totalEntities: entityIds.length,
      period: {
        year: year ?? null,
        month: month ?? null,
      },
      rows,
      totals: {
        ...totals,
        totalFilingAmount: Number(totals.totalFilingAmount.toFixed(2)),
        pf: Number(totals.pf.toFixed(2)),
        esi: Number(totals.esi.toFixed(2)),
        pt: Number(totals.pt.toFixed(2)),
        tds: Number(totals.tds.toFixed(2)),
      },
    };
  }

  async switchEntityContext(dto: EntitySwitchDto) {
    const tenantContext = this.tenantMiddleware?.getContext() || {};
    if (
      !tenantContext.isSuperAdmin &&
      tenantContext.employeeId &&
      tenantContext.employeeId !== dto.employeeId
    ) {
      throw new ForbiddenException('Users can only switch entity context for themselves');
    }

    const [employee, targetCompany] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: {
          id: true,
          companyId: true,
          isActive: true,
          employmentStatus: true,
        },
      }),
      this.prisma.company.findUnique({
        where: { id: dto.targetCompanyId },
        select: {
          id: true,
          name: true,
          code: true,
          currency: true,
          timezone: true,
          language: true,
        },
      }),
    ]);

    if (!employee || !employee.isActive) {
      throw new NotFoundException('Employee not found');
    }
    if (!targetCompany) {
      throw new NotFoundException('Target company not found');
    }

    const accessibleEntityIds = await this.resolveAccessibleEntityIdsForEmployee(
      employee.companyId,
      dto.employeeId
    );
    if (!accessibleEntityIds.includes(dto.targetCompanyId)) {
      throw new BadRequestException('Employee is not authorized to switch to target entity');
    }

    const accessibleEntities = await this.prisma.company.findMany({
      where: { id: { in: accessibleEntityIds }, isActive: true },
      select: { id: true, name: true, code: true, currency: true, timezone: true, language: true },
      orderBy: { name: 'asc' },
    });

    return {
      switched: true,
      employeeId: dto.employeeId,
      homeCompanyId: employee.companyId,
      fromCompanyId: tenantContext.activeCompanyId ?? tenantContext.companyId ?? employee.companyId,
      activeCompanyId: dto.targetCompanyId,
      activeCompany: targetCompany,
      accessibleEntities,
      switchedAt: new Date().toISOString(),
    };
  }

  async getAccessibleEmployees(companyId?: string) {
    const where: Record<string, unknown> = {
      isActive: true,
      employmentStatus: 'ACTIVE',
    };

    if (companyId) {
      await this.assertCompanyAccess(companyId);
      where.companyId = companyId;
    } else if (!this.isSuperAdmin()) {
      where.companyId = { in: await this.getAccessibleCompanyIds() };
    }

    return this.prisma.employee.findMany({
      where,
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        companyId: true,
        workEmail: true,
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

  async getEntityLocations(entityId: string) {
    const companyIds = await this.resolvePolicyScopedEntityIds(entityId, ['locations', 'location']);

    return this.prisma.location.findMany({
      where: {
        companyId: { in: companyIds },
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        city: true,
        country: true,
        timezone: true,
        companyId: true,
        company: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        _count: {
          select: {
            employees: true,
          },
        },
      },
      orderBy: [{ companyId: 'asc' }, { name: 'asc' }],
    });
  }

  async getEntityHolidays(entityId: string, year?: number, locationId?: string) {
    const companyIds = await this.resolvePolicyScopedEntityIds(entityId, [
      'holidays',
      'holidayCalendar',
      'locations',
    ]);
    const dateFilter =
      year && Number.isInteger(year)
        ? {
            gte: new Date(Date.UTC(year, 0, 1)),
            lt: new Date(Date.UTC(year + 1, 0, 1)),
          }
        : undefined;

    return this.prisma.holiday.findMany({
      where: {
        companyId: { in: companyIds },
        isActive: true,
        ...(dateFilter ? { date: dateFilter } : {}),
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        name: true,
        date: true,
        companyId: true,
        company: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });
  }

  // ─── Inter-Company Transfers ───────────────────────────────────────────

  async createTransfer(dto: CreateTransferDto) {
    const tenantContext = this.tenantMiddleware?.getContext() || {};
    if (
      !tenantContext.isSuperAdmin &&
      tenantContext.employeeId &&
      tenantContext.employeeId !== dto.employeeId
    ) {
      throw new ForbiddenException('Users can only create transfers for themselves');
    }

    // Validate that source and destination are different
    if (dto.fromCompanyId === dto.toCompanyId) {
      throw new BadRequestException('Source and destination companies must be different');
    }

    await Promise.all([
      this.assertCompanyAccess(dto.fromCompanyId),
      this.assertCompanyAccess(dto.toCompanyId),
    ]);

    // Validate that both companies exist
    const [fromCompany, toCompany, employee] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: dto.fromCompanyId } }),
      this.prisma.company.findUnique({ where: { id: dto.toCompanyId } }),
      this.prisma.employee.findUnique({ where: { id: dto.employeeId } }),
    ]);

    if (!fromCompany) {
      throw new NotFoundException('Source company not found');
    }
    if (!toCompany) {
      throw new NotFoundException('Destination company not found');
    }
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (employee.companyId !== dto.fromCompanyId) {
      throw new BadRequestException('Employee does not belong to the specified source company');
    }

    await this.validateTransferTargetAssignments(dto.toCompanyId, dto);
    const normalizedCompensation = this.normalizeTransferCompensation(
      dto.salaryRevision,
      dto.newCompensation,
      dto.effectiveDate
    );
    await this.validateTransferCompensationReferences(dto.toCompanyId, normalizedCompensation);

    return this.prisma.entityTransfer.create({
      data: {
        employeeId: dto.employeeId,
        fromCompanyId: dto.fromCompanyId,
        toCompanyId: dto.toCompanyId,
        transferType: dto.transferType,
        effectiveDate: new Date(dto.effectiveDate),
        reason: dto.reason,
        notes: dto.notes,
        toDepartmentId: dto.toDepartmentId,
        toLocationId: dto.toLocationId,
        toDesignationId: dto.toDesignationId,
        salaryRevision: dto.salaryRevision,
        newCompensation: normalizedCompensation as Prisma.InputJsonValue,
        fromDepartmentId: employee.departmentId,
        fromLocationId: employee.locationId,
        fromDesignationId: employee.designationId,
        status: 'PENDING_APPROVAL',
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        fromCompany: { select: { id: true, name: true, code: true } },
        toCompany: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async getTransfers(filters: { companyId?: string; status?: string; type?: string }) {
    const where: Record<string, unknown> = {};

    if (filters.companyId) {
      await this.assertCompanyAccess(filters.companyId);
      where.OR = [{ fromCompanyId: filters.companyId }, { toCompanyId: filters.companyId }];
    } else if (!this.isSuperAdmin()) {
      const accessibleCompanyIds = await this.getAccessibleCompanyIds();
      where.OR = [
        { fromCompanyId: { in: accessibleCompanyIds } },
        { toCompanyId: { in: accessibleCompanyIds } },
      ];
    }

    if (filters.status) {
      where.status = filters.status;
    }

    if (filters.type) {
      where.transferType = filters.type;
    }

    return this.prisma.entityTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        fromCompany: { select: { id: true, name: true, code: true } },
        toCompany: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async getTransfer(id: string) {
    const transfer = await this.prisma.entityTransfer.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            personalEmail: true,
            workEmail: true,
            departmentId: true,
            locationId: true,
            designationId: true,
          },
        },
        fromCompany: {
          select: { id: true, name: true, code: true, currency: true },
        },
        toCompany: {
          select: { id: true, name: true, code: true, currency: true },
        },
      },
    });

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    await this.assertTransferAccess(transfer);

    return transfer;
  }

  async updateTransfer(id: string, dto: UpdateTransferDto) {
    const transfer = await this.prisma.entityTransfer.findUnique({
      where: { id },
    });

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    await this.assertTransferAccess(transfer);

    if (['COMPLETED', 'CANCELLED'].includes(transfer.status)) {
      throw new BadRequestException('Cannot update a completed or cancelled transfer');
    }

    // Whitelist patchable fields only. status, employeeId, fromCompanyId and
    // toCompanyId are intentionally NOT writable here: status transitions must go
    // through approve/complete/cancel (so the salary-application + idempotency
    // state machine is never skipped), and the employee/company pairing was
    // validated at creation (employee.companyId === fromCompanyId) against the
    // snapshotted from* fields — re-pointing them via PATCH would bypass that
    // consistency check. A blanket { ...dto } spread previously leaked all of
    // these through to entityTransfer.update().
    const data: Prisma.EntityTransferUncheckedUpdateInput = {};
    if (dto.transferType !== undefined) data.transferType = dto.transferType;
    if (dto.effectiveDate !== undefined) data.effectiveDate = new Date(dto.effectiveDate);
    if (dto.reason !== undefined) data.reason = dto.reason;
    if (dto.notes !== undefined) data.notes = dto.notes;
    if (dto.toDepartmentId !== undefined) data.toDepartmentId = dto.toDepartmentId;
    if (dto.toLocationId !== undefined) data.toLocationId = dto.toLocationId;
    if (dto.toDesignationId !== undefined) data.toDesignationId = dto.toDesignationId;
    if (dto.salaryRevision !== undefined) data.salaryRevision = dto.salaryRevision;

    // Source/destination remain the transfer's own (immutable) companies, so target
    // assignment + compensation re-validation runs against the real destination.
    const nextToCompanyId = transfer.toCompanyId;
    await this.validateTransferTargetAssignments(nextToCompanyId, dto);
    if (dto.newCompensation !== undefined || dto.salaryRevision !== undefined) {
      const normalizedCompensation = this.normalizeTransferCompensation(
        dto.salaryRevision ?? transfer.salaryRevision,
        (dto.newCompensation as Record<string, unknown> | undefined) ??
          (transfer.newCompensation as Record<string, unknown> | null) ??
          undefined,
        dto.effectiveDate ? dto.effectiveDate : transfer.effectiveDate.toISOString().slice(0, 10)
      );
      await this.validateTransferCompensationReferences(nextToCompanyId, normalizedCompensation);
      data.newCompensation = normalizedCompensation as Prisma.InputJsonValue;
    }

    return this.prisma.entityTransfer.update({
      where: { id },
      data,
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        fromCompany: { select: { id: true, name: true, code: true } },
        toCompany: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async approveTransfer(id: string, approverId: string) {
    const transfer = await this.prisma.entityTransfer.findUnique({
      where: { id },
    });

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    await this.assertTransferAccess(transfer);

    if (transfer.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException(
        'Transfer can only be approved when in PENDING_APPROVAL status'
      );
    }

    return this.prisma.entityTransfer.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approvedBy: approverId || this.tenantMiddleware?.getContext()?.userId || null,
        approvedAt: new Date(),
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        fromCompany: { select: { id: true, name: true, code: true } },
        toCompany: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async completeTransfer(id: string) {
    const transfer = await this.prisma.entityTransfer.findUnique({
      where: { id },
    });

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    await this.assertTransferAccess(transfer);

    if (transfer.status !== 'APPROVED' && transfer.status !== 'IN_PROGRESS') {
      throw new BadRequestException(
        'Transfer can only be completed when in APPROVED or IN_PROGRESS status'
      );
    }

    const compensation = this.normalizeTransferCompensation(
      transfer.salaryRevision,
      (transfer.newCompensation as Record<string, unknown> | null) ?? undefined,
      transfer.effectiveDate.toISOString().slice(0, 10)
    );
    await this.validateTransferCompensationReferences(transfer.toCompanyId, compensation);

    // Use transaction to update both the transfer and the employee record
    return this.prisma.$transaction(async tx => {
      // Idempotency / race guard: atomically claim the transfer for completion.
      // Only one concurrent (or duplicate) request can flip an APPROVED/IN_PROGRESS
      // transfer to COMPLETED, so the salary revision below cannot be double-applied.
      const claim = await tx.entityTransfer.updateMany({
        where: { id, status: { in: ['APPROVED', 'IN_PROGRESS'] } },
        data: {
          status: 'COMPLETED',
          completedDate: new Date(),
          accessTransferred: true,
        },
      });

      if (claim.count !== 1) {
        throw new BadRequestException(
          'Transfer can only be completed when in APPROVED or IN_PROGRESS status'
        );
      }

      // Update employee's company (and optionally department, location, designation)
      const employeeUpdateData: Record<string, unknown> = {
        companyId: transfer.toCompanyId,
      };

      if (transfer.toDepartmentId) {
        employeeUpdateData.departmentId = transfer.toDepartmentId;
      }
      if (transfer.toLocationId) {
        employeeUpdateData.locationId = transfer.toLocationId;
      }
      if (transfer.toDesignationId) {
        employeeUpdateData.designationId = transfer.toDesignationId;
      }

      await tx.employee.update({
        where: { id: transfer.employeeId },
        data: employeeUpdateData,
      });

      if (compensation) {
        await tx.employeeSalary.updateMany({
          where: { employeeId: transfer.employeeId, isCurrent: true },
          data: {
            isCurrent: false,
            effectiveTo: compensation.effectiveFrom,
          },
        });

        const salary = await tx.employeeSalary.create({
          data: {
            employeeId: transfer.employeeId,
            structureId: compensation.structureId,
            annualCTC: compensation.annualCTC,
            monthlyGross: compensation.monthlyGross,
            monthlyNet: compensation.monthlyNet,
            effectiveFrom: compensation.effectiveFrom,
            revisionReason:
              compensation.revisionReason ||
              transfer.reason ||
              'Inter-company transfer compensation revision',
            isCurrent: true,
          },
        });

        if (compensation.components.length > 0) {
          await tx.employeeSalaryComponent.createMany({
            data: compensation.components.map(component => ({
              employeeSalaryId: salary.id,
              componentId: component.componentId,
              monthlyAmount: component.monthlyAmount,
              annualAmount: component.annualAmount,
            })),
          });
        }
      }

      // Transfer was already marked COMPLETED by the atomic claim above; return it
      // with the standard includes (the claim guarantees this row exists).
      return tx.entityTransfer.findUniqueOrThrow({
        where: { id },
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          fromCompany: { select: { id: true, name: true, code: true } },
          toCompany: { select: { id: true, name: true, code: true } },
        },
      });
    });
  }

  async cancelTransfer(id: string) {
    const transfer = await this.prisma.entityTransfer.findUnique({
      where: { id },
    });

    if (!transfer) {
      throw new NotFoundException('Transfer not found');
    }

    await this.assertTransferAccess(transfer);

    if (transfer.status === 'COMPLETED' || transfer.status === 'CANCELLED') {
      throw new BadRequestException('Transfer is already completed or cancelled');
    }

    return this.prisma.entityTransfer.update({
      where: { id },
      data: { status: 'CANCELLED' },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        fromCompany: { select: { id: true, name: true, code: true } },
        toCompany: { select: { id: true, name: true, code: true } },
      },
    });
  }

  // ─── Currency Exchange Rates ───────────────────────────────────────────

  async upsertExchangeRate(dto: ExchangeRateDto) {
    const effectiveDate = new Date(dto.effectiveDate);

    return this.prisma.currencyExchangeRate.upsert({
      where: {
        fromCurrency_toCurrency_effectiveDate: {
          fromCurrency: dto.fromCurrency.toUpperCase(),
          toCurrency: dto.toCurrency.toUpperCase(),
          effectiveDate,
        },
      },
      update: {
        rate: dto.rate,
        source: dto.source,
      },
      create: {
        fromCurrency: dto.fromCurrency.toUpperCase(),
        toCurrency: dto.toCurrency.toUpperCase(),
        rate: dto.rate,
        effectiveDate,
        source: dto.source,
      },
    });
  }

  async getExchangeRates(fromCurrency?: string, toCurrency?: string) {
    const where: Record<string, unknown> = {};

    if (fromCurrency) {
      where.fromCurrency = fromCurrency.toUpperCase();
    }
    if (toCurrency) {
      where.toCurrency = toCurrency.toUpperCase();
    }

    return this.prisma.currencyExchangeRate.findMany({
      where,
      orderBy: [{ fromCurrency: 'asc' }, { toCurrency: 'asc' }, { effectiveDate: 'desc' }],
    });
  }

  async convertCurrency(from: string, to: string, amount: number) {
    if (isNaN(amount) || amount < 0) {
      throw new BadRequestException('Invalid amount');
    }

    const fromUpper = from.toUpperCase();
    const toUpper = to.toUpperCase();

    if (fromUpper === toUpper) {
      return {
        from: fromUpper,
        to: toUpper,
        originalAmount: amount,
        convertedAmount: amount,
        rate: 1,
        effectiveDate: new Date().toISOString(),
      };
    }

    // Find the most recent exchange rate
    const rate = await this.prisma.currencyExchangeRate.findFirst({
      where: {
        fromCurrency: fromUpper,
        toCurrency: toUpper,
        effectiveDate: { lte: new Date() },
      },
      orderBy: { effectiveDate: 'desc' },
    });

    if (!rate) {
      throw new NotFoundException(`Exchange rate not found for ${fromUpper} to ${toUpper}`);
    }

    const convertedAmount = amount * Number(rate.rate);

    return {
      from: fromUpper,
      to: toUpper,
      originalAmount: amount,
      convertedAmount: Math.round(convertedAmount * 100) / 100,
      rate: Number(rate.rate),
      effectiveDate: rate.effectiveDate,
    };
  }

  async getSupportedCurrencies() {
    const companyWhere: Prisma.CompanyWhereInput = { isActive: true };
    if (!this.isSuperAdmin()) {
      companyWhere.id = { in: await this.getAccessibleCompanyIds() };
    }

    const [companyRows, fromCurrencies, toCurrencies] = await Promise.all([
      this.prisma.company.findMany({
        where: companyWhere,
        select: { id: true, currency: true },
      }),
      this.prisma.currencyExchangeRate.findMany({
        select: { fromCurrency: true },
        distinct: ['fromCurrency'],
      }),
      this.prisma.currencyExchangeRate.findMany({
        select: { toCurrency: true },
        distinct: ['toCurrency'],
      }),
    ]);

    const masterDataRows = await Promise.all(
      companyRows.map(
        async company => this.adminConfigService?.getMasterData(company.id) || { currencies: [] }
      )
    );

    const runtimeCurrencyValues =
      typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [];

    const supportedCodes = new Set<string>();
    companyRows.forEach(row => {
      if (row.currency) {
        supportedCodes.add(row.currency.toUpperCase());
      }
    });
    masterDataRows.forEach(masterData => {
      for (const currency of masterData.currencies) {
        supportedCodes.add(currency.toUpperCase());
      }
    });
    fromCurrencies.forEach(row => {
      if (row.fromCurrency) {
        supportedCodes.add(row.fromCurrency.toUpperCase());
      }
    });
    toCurrencies.forEach(row => {
      if (row.toCurrency) {
        supportedCodes.add(row.toCurrency.toUpperCase());
      }
    });
    runtimeCurrencyValues.forEach(code => supportedCodes.add(code.toUpperCase()));

    const currencyNameDisplay = new Intl.DisplayNames(['en'], { type: 'currency' });
    const rows = Array.from(supportedCodes)
      .filter(code => /^[A-Z]{3}$/.test(code))
      .sort((a, b) => a.localeCompare(b))
      .map(code => {
        let name = code;
        let symbol = code;
        try {
          name = currencyNameDisplay.of(code) || code;
        } catch {
          name = code;
        }
        try {
          symbol =
            new Intl.NumberFormat('en', {
              style: 'currency',
              currency: code,
              currencyDisplay: 'narrowSymbol',
            })
              .formatToParts(0)
              .find(part => part.type === 'currency')?.value || code;
        } catch {
          symbol = code;
        }
        return { code, name, symbol };
      });

    return rows;
  }

  async getLocalizationOptions() {
    const companyWhere: Prisma.CompanyWhereInput = { isActive: true };
    if (!this.isSuperAdmin()) {
      companyWhere.id = { in: await this.getAccessibleCompanyIds() };
    }

    const [currencies, companyRows] = await Promise.all([
      this.getSupportedCurrencies(),
      this.prisma.company.findMany({
        where: companyWhere,
        select: { id: true, language: true, timezone: true },
      }),
    ]);

    const masterDataRows = await Promise.all(
      companyRows.map(
        async company =>
          this.adminConfigService?.getMasterData(company.id) || {
            currencies: [],
            languages: [],
            timezones: [],
          }
      )
    );

    const languageCodes = new Set<string>();
    const configuredTimezones = new Set<string>();
    companyRows.forEach(row => {
      if (row.language?.trim()) {
        languageCodes.add(row.language.trim());
      }
      if (row.timezone?.trim()) {
        configuredTimezones.add(row.timezone.trim());
      }
    });
    masterDataRows.forEach(masterData => {
      masterData.languages.forEach(language => languageCodes.add(language));
      masterData.timezones.forEach(timezone => configuredTimezones.add(timezone));
    });

    const languageDisplay = new Intl.DisplayNames(['en'], { type: 'language' });
    const languages = Array.from(languageCodes)
      .sort((a, b) => a.localeCompare(b))
      .map(code => ({
        code,
        name: languageDisplay.of(code) || code,
      }));

    const timezones =
      typeof Intl.supportedValuesOf === 'function'
        ? Array.from(
            new Set([...Intl.supportedValuesOf('timeZone'), ...Array.from(configuredTimezones)])
          ).sort((a, b) => a.localeCompare(b))
        : Array.from(configuredTimezones).sort((a, b) => a.localeCompare(b));

    return {
      currencies,
      timezones,
      languages,
    };
  }

  // ─── Private Helpers ───────────────────────────────────────────────────

  private isSuperAdmin() {
    return !this.tenantMiddleware || Boolean(this.tenantMiddleware.getContext().isSuperAdmin);
  }

  private async getAccessibleCompanyIds() {
    const context = this.tenantMiddleware?.getContext();
    if (!context) {
      return [];
    }
    if (context.accessibleCompanyIds && context.accessibleCompanyIds.length > 0) {
      return Array.from(new Set(context.accessibleCompanyIds));
    }

    const fallbackCompanyId = context.homeCompanyId ?? context.companyId;
    if (!fallbackCompanyId) {
      throw new ForbiddenException('No active company context is available for this request');
    }

    return [fallbackCompanyId];
  }

  private async assertCompanyAccess(companyId: string) {
    if (this.isSuperAdmin()) {
      return;
    }

    const accessibleCompanyIds = await this.getAccessibleCompanyIds();
    if (!accessibleCompanyIds.includes(companyId)) {
      throw new ForbiddenException('Requested entity is not accessible for this user');
    }
  }

  private async assertTransferAccess(transfer: { fromCompanyId: string; toCompanyId: string }) {
    if (this.isSuperAdmin()) {
      return;
    }

    const accessibleCompanyIds = new Set(await this.getAccessibleCompanyIds());
    if (
      !accessibleCompanyIds.has(transfer.fromCompanyId) &&
      !accessibleCompanyIds.has(transfer.toCompanyId)
    ) {
      throw new ForbiddenException('Transfer is not accessible for this user');
    }
  }

  private async getScopedHierarchyIds(parentCompanyId: string) {
    const hierarchyIds = await this.getEntityHierarchyIds(parentCompanyId);
    if (this.isSuperAdmin()) {
      return hierarchyIds;
    }

    const accessibleCompanyIds = new Set(await this.getAccessibleCompanyIds());
    const scopedIds = hierarchyIds.filter(id => accessibleCompanyIds.has(id));
    if (!scopedIds.includes(parentCompanyId)) {
      throw new ForbiddenException('Requested hierarchy root is not accessible for this user');
    }
    return scopedIds;
  }

  private async resolveAccessibleEntityIdsForEmployee(homeCompanyId: string, employeeId: string) {
    const rootCompanyId = await this.getRootCompanyId(homeCompanyId);
    const hierarchyIds = await this.getEntityHierarchyIds(rootCompanyId);
    const transferRows = await this.prisma.entityTransfer.findMany({
      where: {
        employeeId,
        status: { in: ['APPROVED', 'IN_PROGRESS', 'COMPLETED'] },
      },
      select: {
        fromCompanyId: true,
        toCompanyId: true,
      },
    });

    return Array.from(
      new Set([
        ...hierarchyIds,
        ...transferRows.flatMap(row => [row.fromCompanyId, row.toCompanyId]),
      ])
    );
  }

  private async resolvePolicyScopedEntityIds(entityId: string, policyKeys: string[]) {
    await this.assertCompanyAccess(entityId);

    const company = await this.prisma.company.findUnique({
      where: { id: entityId },
      select: { id: true, settings: true },
    });
    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const settings = this.getSettingsObject(company.settings);
    const sharedDataPolicy = this.getSettingsObject(settings.sharedDataPolicy);
    const usesSharedScope = policyKeys.some(key =>
      this.isSharedPolicyEnabled(sharedDataPolicy[key])
    );

    if (!usesSharedScope) {
      return [entityId];
    }

    const rootCompanyId = await this.getRootCompanyId(entityId);
    return this.getScopedHierarchyIds(rootCompanyId);
  }

  private isSharedPolicyEnabled(value: unknown) {
    if (typeof value === 'string') {
      return value.trim().toUpperCase() === 'SHARED';
    }
    if (typeof value === 'boolean') {
      return value;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const objectValue = value as Record<string, unknown>;
      return (
        objectValue.shared === true ||
        this.getNormalizedString(objectValue.mode)?.toUpperCase() === 'SHARED'
      );
    }
    return false;
  }

  private async validateTransferTargetAssignments(
    targetCompanyId: string,
    dto: Partial<CreateTransferDto> | Partial<UpdateTransferDto>
  ) {
    const [department, location, designation] = await Promise.all([
      dto.toDepartmentId
        ? this.prisma.department.findUnique({
            where: { id: dto.toDepartmentId },
            select: { id: true, companyId: true },
          })
        : Promise.resolve(null),
      dto.toLocationId
        ? this.prisma.location.findUnique({
            where: { id: dto.toLocationId },
            select: { id: true, companyId: true },
          })
        : Promise.resolve(null),
      dto.toDesignationId
        ? this.prisma.designation.findUnique({
            where: { id: dto.toDesignationId },
            select: { id: true, companyId: true },
          })
        : Promise.resolve(null),
    ]);

    if (dto.toDepartmentId && !department) {
      throw new NotFoundException('Target department not found');
    }
    if (dto.toDepartmentId && department?.companyId !== targetCompanyId) {
      throw new BadRequestException('Target department does not belong to the destination entity');
    }

    if (dto.toLocationId && !location) {
      throw new NotFoundException('Target location not found');
    }
    if (dto.toLocationId && location?.companyId !== targetCompanyId) {
      throw new BadRequestException('Target location does not belong to the destination entity');
    }

    if (dto.toDesignationId && !designation) {
      throw new NotFoundException('Target designation not found');
    }
    if (dto.toDesignationId && designation?.companyId !== targetCompanyId) {
      throw new BadRequestException('Target designation does not belong to the destination entity');
    }
  }

  private async validateTransferCompensationReferences(
    targetCompanyId: string,
    compensation: {
      structureId?: string;
      components: Array<{ componentId: string }>;
    } | null
  ) {
    if (!compensation) {
      return;
    }

    if (compensation.structureId) {
      const structure = await this.prisma.salaryStructure.findUnique({
        where: { id: compensation.structureId },
        select: { id: true, companyId: true },
      });
      if (!structure) {
        throw new NotFoundException('Compensation structure not found');
      }
      if (structure.companyId !== targetCompanyId) {
        throw new BadRequestException(
          'Compensation structure does not belong to the destination entity'
        );
      }
    }

    const componentIds = Array.from(
      new Set(compensation.components.map(component => component.componentId))
    );
    if (componentIds.length === 0) {
      return;
    }

    const components = await this.prisma.salaryComponent.findMany({
      where: { id: { in: componentIds } },
      select: { id: true, companyId: true },
    });
    if (components.length !== componentIds.length) {
      throw new NotFoundException('One or more compensation components were not found');
    }

    const invalidComponent = components.find(component => component.companyId !== targetCompanyId);
    if (invalidComponent) {
      throw new BadRequestException(
        'Compensation components must belong to the destination entity'
      );
    }
  }

  private normalizeTransferCompensation(
    salaryRevision: boolean | undefined,
    newCompensation: Record<string, unknown> | undefined,
    effectiveDate: string
  ) {
    if (!salaryRevision) {
      return null;
    }

    if (!newCompensation || typeof newCompensation !== 'object' || Array.isArray(newCompensation)) {
      throw new BadRequestException(
        'New compensation details are required when salary revision is enabled'
      );
    }

    const annualCTC =
      this.readNumericValue(newCompensation, ['annualCTC', 'annualCtc', 'ctc']) ?? null;
    const monthlyGross =
      this.readNumericValue(newCompensation, ['monthlyGross', 'gross', 'monthly']) ?? null;
    const monthlyNet = this.readNumericValue(newCompensation, ['monthlyNet', 'net']);

    if (annualCTC === null && monthlyGross === null) {
      throw new BadRequestException('New compensation must include annualCTC/ctc or monthlyGross');
    }

    const resolvedAnnualCTC =
      annualCTC !== null ? annualCTC : Number(((monthlyGross ?? 0) * 12).toFixed(2));
    const resolvedMonthlyGross =
      monthlyGross !== null ? monthlyGross : Number((resolvedAnnualCTC / 12).toFixed(2));

    const rawComponents = Array.isArray(newCompensation.components)
      ? newCompensation.components
      : [];
    const components = rawComponents.map((component, index) => {
      if (!component || typeof component !== 'object' || Array.isArray(component)) {
        throw new BadRequestException(`Compensation component at index ${index} must be an object`);
      }

      const componentRecord = component as Record<string, unknown>;
      const componentId = this.getNormalizedString(componentRecord.componentId);
      if (!componentId) {
        throw new BadRequestException(
          `Compensation component at index ${index} is missing componentId`
        );
      }

      const monthlyAmount =
        this.readNumericValue(componentRecord, ['monthlyAmount', 'monthly']) ?? null;
      const annualAmount =
        this.readNumericValue(componentRecord, ['annualAmount', 'annual']) ?? null;

      if (monthlyAmount === null && annualAmount === null) {
        throw new BadRequestException(
          `Compensation component ${componentId} must include monthlyAmount or annualAmount`
        );
      }

      const resolvedMonthlyAmount =
        monthlyAmount !== null ? monthlyAmount : Number(((annualAmount ?? 0) / 12).toFixed(2));
      const resolvedAnnualAmount =
        annualAmount !== null ? annualAmount : Number(((monthlyAmount ?? 0) * 12).toFixed(2));

      return {
        componentId,
        monthlyAmount: resolvedMonthlyAmount,
        annualAmount: resolvedAnnualAmount,
      };
    });

    return {
      annualCTC: resolvedAnnualCTC,
      monthlyGross: resolvedMonthlyGross,
      monthlyNet: monthlyNet ?? undefined,
      structureId: this.getNormalizedString(newCompensation.structureId) ?? undefined,
      revisionReason:
        this.getNormalizedString(newCompensation.revisionReason) ??
        this.getNormalizedString(newCompensation.reason) ??
        undefined,
      effectiveFrom: new Date(effectiveDate),
      components,
    };
  }

  private readNumericValue(source: Record<string, unknown>, keys: string[]) {
    for (const key of keys) {
      if (!(key in source)) {
        continue;
      }
      const rawValue = source[key];
      const parsed = Number(rawValue);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Number(parsed.toFixed(2));
      }
      throw new BadRequestException(`${key} must be a valid non-negative number`);
    }

    return undefined;
  }

  private async resolveConversionRate(
    fromCurrency: string,
    toCurrency: string,
    asOfDate: Date
  ): Promise<{ rate: number; missingRate: boolean; effectiveDate: string | null }> {
    const from = fromCurrency.trim().toUpperCase();
    const to = toCurrency.trim().toUpperCase();
    if (from === to) {
      return {
        rate: 1,
        missingRate: false,
        effectiveDate: this.toIsoDateOnly(asOfDate),
      };
    }

    const rate = await this.prisma.currencyExchangeRate.findFirst({
      where: {
        fromCurrency: from,
        toCurrency: to,
        effectiveDate: { lte: asOfDate },
      },
      orderBy: { effectiveDate: 'desc' },
      select: { rate: true, effectiveDate: true },
    });
    if (!rate) {
      return { rate: 0, missingRate: true, effectiveDate: null };
    }
    return {
      rate: this.toNumber(rate.rate),
      missingRate: false,
      effectiveDate: this.toIsoDateOnly(rate.effectiveDate),
    };
  }

  private async getEntityHierarchyIds(rootCompanyId: string): Promise<string[]> {
    const entityIds = await this.getAllDescendantIds(rootCompanyId);
    return Array.from(new Set([rootCompanyId, ...entityIds]));
  }

  private async getRootCompanyId(companyId: string): Promise<string> {
    let cursorId = companyId;
    const visited = new Set<string>();

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new BadRequestException('Invalid company hierarchy: cycle detected');
      }
      visited.add(cursorId);
      const company = await this.prisma.company.findUnique({
        where: { id: cursorId },
        select: { id: true, parentCompanyId: true },
      });
      if (!company) {
        throw new NotFoundException('Company not found in hierarchy');
      }
      if (!company.parentCompanyId) {
        return company.id;
      }
      cursorId = company.parentCompanyId;
    }

    return companyId;
  }

  /**
   * Collects all descendant company IDs from a given parent.
   *
   * Fetches the active parent->child edges in a single query and walks the tree
   * in memory (breadth-first) instead of issuing one query per node, which avoids
   * the previous O(number of entities) sequential round-trips (N+1). A visited set
   * guards against cycles so a corrupted hierarchy cannot loop forever.
   */
  private async getAllDescendantIds(parentId: string): Promise<string[]> {
    const companies = await this.prisma.company.findMany({
      where: { isActive: true },
      select: { id: true, parentCompanyId: true },
    });

    const childrenByParent = new Map<string, string[]>();
    for (const company of companies) {
      if (!company.parentCompanyId) {
        continue;
      }
      const siblings = childrenByParent.get(company.parentCompanyId);
      if (siblings) {
        siblings.push(company.id);
      } else {
        childrenByParent.set(company.parentCompanyId, [company.id]);
      }
    }

    const ids: string[] = [];
    const visited = new Set<string>([parentId]);
    const queue: string[] = [...(childrenByParent.get(parentId) ?? [])];

    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      ids.push(current);
      const children = childrenByParent.get(current);
      if (children) {
        queue.push(...children);
      }
    }

    return ids;
  }

  /**
   * Ensures linking parentId under childId does not create a circular hierarchy.
   */
  private async ensureNoCircularHierarchy(childId: string, parentId: string): Promise<void> {
    const descendants = await this.getAllDescendantIds(childId);
    if (descendants.includes(parentId)) {
      throw new BadRequestException('Cannot link: this would create a circular hierarchy');
    }
  }
}
