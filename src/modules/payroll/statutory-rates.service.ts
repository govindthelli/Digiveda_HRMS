import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma';

/**
 * Statutory rate configuration shapes stored as JSON in the `config` column.
 */
export interface PfRateConfig {
  employeeRate: number; // e.g. 0.12
  employerRate: number; // e.g. 0.12
  wageCeiling: number; // e.g. 15000
}

export interface EsiRateConfig {
  employeeRate: number; // e.g. 0.0075
  employerRate: number; // e.g. 0.0325
  eligibilityCeiling: number; // e.g. 21000
}

export interface TaxSlabEntry {
  upperLimit: number | null; // null = infinity (last slab)
  rate: number; // e.g. 0.05
  cumulativeTaxBelow: number; // pre-computed cumulative tax up to slab start
}

export interface IncomeTaxRateConfig {
  regime: 'new' | 'old';
  slabs: TaxSlabEntry[];
  cessRate: number; // e.g. 0.04
}

/** Fallback defaults matching Indian statutory rates as of FY 2024-25. */
const DEFAULT_PF: PfRateConfig = {
  employeeRate: 0.12,
  employerRate: 0.12,
  wageCeiling: 15000,
};

const DEFAULT_ESI: EsiRateConfig = {
  employeeRate: 0.0075,
  employerRate: 0.0325,
  eligibilityCeiling: 21000,
};

const DEFAULT_INCOME_TAX: IncomeTaxRateConfig = {
  regime: 'new',
  slabs: [
    { upperLimit: 300000, rate: 0, cumulativeTaxBelow: 0 },
    { upperLimit: 700000, rate: 0.05, cumulativeTaxBelow: 0 },
    { upperLimit: 1000000, rate: 0.1, cumulativeTaxBelow: 20000 },
    { upperLimit: 1200000, rate: 0.15, cumulativeTaxBelow: 50000 },
    { upperLimit: 1500000, rate: 0.2, cumulativeTaxBelow: 80000 },
    { upperLimit: null, rate: 0.3, cumulativeTaxBelow: 140000 },
  ],
  cessRate: 0.04,
};

@Injectable()
export class StatutoryRatesService implements OnModuleInit {
  private readonly logger = new Logger(StatutoryRatesService.name);

  /** In-memory cache keyed by `${companyId ?? 'global'}:${category}`. */
  private cache = new Map<string, { config: unknown; loadedAt: number }>();
  private readonly CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService
  ) {}

  async onModuleInit() {
    this.logger.log(
      'StatutoryRatesService initialized — rates loaded from DB with fallback defaults'
    );
  }

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------

  async getPfRates(companyId?: string, referenceDate?: Date): Promise<PfRateConfig> {
    const config = await this.getRate('PF', companyId, referenceDate);
    return config ? (config as PfRateConfig) : this.getFallbackPfConfig();
  }

  async getEsiRates(companyId?: string, referenceDate?: Date): Promise<EsiRateConfig> {
    const config = await this.getRate('ESI', companyId, referenceDate);
    return config ? (config as EsiRateConfig) : this.getFallbackEsiConfig();
  }

  async getIncomeTaxRates(companyId?: string, referenceDate?: Date): Promise<IncomeTaxRateConfig> {
    const config = await this.getRate('INCOME_TAX', companyId, referenceDate);
    return config ? (config as IncomeTaxRateConfig) : this.getFallbackIncomeTaxConfig();
  }

  /**
   * Compute monthly TDS for a given annual income using DB-driven slabs.
   */
  async calculateAnnualTDS(
    annualIncome: number,
    companyId?: string,
    referenceDate?: Date
  ): Promise<number> {
    const taxConfig = await this.getIncomeTaxRates(companyId, referenceDate);
    let tax = 0;
    let previousUpperLimit = 0;

    for (const slab of taxConfig.slabs) {
      if (slab.upperLimit === null) {
        // Last slab — apply rate to everything above previous limit
        if (annualIncome > previousUpperLimit) {
          tax = slab.cumulativeTaxBelow + (annualIncome - previousUpperLimit) * slab.rate;
        }
        break;
      }

      if (annualIncome <= slab.upperLimit) {
        tax = slab.cumulativeTaxBelow + Math.max(0, annualIncome - previousUpperLimit) * slab.rate;
        break;
      }
      previousUpperLimit = slab.upperLimit;
    }

    // Section 87A rebate (applied to base tax BEFORE cess): a resident whose income is within the
    // threshold pays zero tax, so monthly TDS must not be withheld. Without this the low-income
    // bracket is systematically over-withheld. Thresholds/limits follow the configured regime.
    tax = Math.max(0, tax - this.getSection87ARebate(annualIncome, tax, taxConfig.regime));

    // Apply cess
    tax = tax * (1 + taxConfig.cessRate);

    return tax;
  }

  async calculateMonthlyTDS(
    annualIncome: number,
    companyId?: string,
    referenceDate?: Date
  ): Promise<number> {
    const annualTax = await this.calculateAnnualTDS(annualIncome, companyId, referenceDate);
    return Math.round(annualTax / 12);
  }

  /**
   * Section 87A rebate. New regime (FY 2023-24+): income ≤ ₹7,00,000 → rebate up to ₹25,000.
   * Old regime: income ≤ ₹5,00,000 → rebate up to ₹12,500. Thresholds/limits are config-overridable
   * (STATUTORY_87A_*). Applied to base tax before cess.
   */
  private getSection87ARebate(
    annualIncome: number,
    baseTax: number,
    regime: 'new' | 'old'
  ): number {
    const isNewRegime = regime === 'new';
    const rebateLimit = this.getFiniteConfigNumber(
      isNewRegime ? 'STATUTORY_87A_REBATE_LIMIT_NEW' : 'STATUTORY_87A_REBATE_LIMIT_OLD',
      isNewRegime ? 25000 : 12500
    );
    const incomeThreshold = this.getFiniteConfigNumber(
      isNewRegime ? 'STATUTORY_87A_INCOME_THRESHOLD_NEW' : 'STATUTORY_87A_INCOME_THRESHOLD_OLD',
      isNewRegime ? 700000 : 500000
    );
    if (annualIncome > incomeThreshold) {
      return 0;
    }
    return Math.min(baseTax, rebateLimit);
  }

  /**
   * Invalidate cached rates (e.g. after admin updates rates).
   */
  invalidateCache(companyId?: string, category?: string): void {
    if (companyId && category) {
      this.cache.delete(`${companyId}:${category}`);
      this.cache.delete(`global:${category}`);
    } else {
      this.cache.clear();
    }
  }

  // ------------------------------------------------------------------
  // Internal
  // ------------------------------------------------------------------

  private async getRate(
    category: string,
    companyId?: string,
    referenceDate?: Date
  ): Promise<unknown | null> {
    const date = referenceDate ?? new Date();
    const cacheKey = `${companyId ?? 'global'}:${category}`;

    // Check cache
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.loadedAt < this.CACHE_TTL_MS) {
      return cached.config;
    }

    // Try company-specific first, then global (companyId = null).
    //
    // StatutoryRate is on the strict tenant allowlist (MULTI_TENANT_MODELS), so the
    // tenant middleware would AND-inject `where.companyId = context.companyId`, which
    // overrides the OWN-OR-GLOBAL `OR` below and silently hides the global
    // (companyId = null) fallback rows during payroll. Run this read in a system
    // (tenant-bypass) scope so the explicit OR filter — which still constrains results
    // to the caller's own company rows or shared global rows — is honoured.
    const rate = await this.prisma.runAsSystem(() =>
      this.prisma.statutoryRate.findFirst({
        where: {
          category,
          isActive: true,
          effectiveFrom: { lte: date },
          AND: [
            {
              OR: [
                // Effective date range check
                { effectiveTo: null },
                { effectiveTo: { gte: date } },
              ],
            },
            ...(companyId
              ? [
                  {
                    OR: [
                      { companyId },
                      { companyId: null }, // global fallback
                    ],
                  },
                ]
              : [{ companyId: null }]),
          ],
        },
        orderBy: [
          { companyId: 'desc' }, // company-specific takes priority (non-null first)
          { effectiveFrom: 'desc' }, // most recent effective date first
        ],
      })
    );

    if (rate) {
      this.cache.set(cacheKey, { config: rate.config, loadedAt: Date.now() });
      return rate.config;
    }

    return null;
  }

  private getFallbackPfConfig(): PfRateConfig {
    return {
      employeeRate: this.getFiniteConfigNumber(
        'STATUTORY_PF_EMPLOYEE_RATE',
        DEFAULT_PF.employeeRate
      ),
      employerRate: this.getFiniteConfigNumber(
        'STATUTORY_PF_EMPLOYER_RATE',
        DEFAULT_PF.employerRate
      ),
      wageCeiling: this.getFiniteConfigNumber('STATUTORY_PF_WAGE_CEILING', DEFAULT_PF.wageCeiling),
    };
  }

  private getFallbackEsiConfig(): EsiRateConfig {
    return {
      employeeRate: this.getFiniteConfigNumber(
        'STATUTORY_ESI_EMPLOYEE_RATE',
        DEFAULT_ESI.employeeRate
      ),
      employerRate: this.getFiniteConfigNumber(
        'STATUTORY_ESI_EMPLOYER_RATE',
        DEFAULT_ESI.employerRate
      ),
      eligibilityCeiling: this.getFiniteConfigNumber(
        'STATUTORY_ESI_ELIGIBILITY_CEILING',
        DEFAULT_ESI.eligibilityCeiling
      ),
    };
  }

  private getFallbackIncomeTaxConfig(): IncomeTaxRateConfig {
    const configuredSlabs = this.parseJsonConfig<TaxSlabEntry[]>('STATUTORY_INCOME_TAX_SLABS_JSON');
    const configuredCessRate = this.getFiniteConfigNumber(
      'STATUTORY_INCOME_TAX_CESS_RATE',
      DEFAULT_INCOME_TAX.cessRate
    );

    return {
      regime: 'new',
      slabs:
        configuredSlabs && configuredSlabs.length > 0 ? configuredSlabs : DEFAULT_INCOME_TAX.slabs,
      cessRate: configuredCessRate,
    };
  }

  private getFiniteConfigNumber(key: string, fallback: number) {
    const rawValue = this.configService.get<string>(key);
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private parseJsonConfig<T>(key: string): T | null {
    const rawValue = this.configService.get<string>(key);
    if (!rawValue) {
      return null;
    }

    try {
      return JSON.parse(rawValue) as T;
    } catch {
      this.logger.warn(`Ignoring invalid JSON config for ${key}`);
      return null;
    }
  }
}
