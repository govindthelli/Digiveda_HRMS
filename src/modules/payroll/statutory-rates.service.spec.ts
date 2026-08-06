import { StatutoryRatesService } from './statutory-rates.service';

describe('StatutoryRatesService', () => {
  let service: StatutoryRatesService;
  let prisma: any;
  let configValues: Record<string, string>;

  beforeEach(() => {
    prisma = {
      statutoryRate: {
        findFirst: jest.fn(),
      },
      // getRate() runs its lookup in a system (tenant-bypass) scope so the global
      // (companyId = null) fallback rows are not hidden by the tenant middleware.
      runAsSystem: jest.fn((cb: () => unknown) => cb()),
    };

    configValues = {};

    service = new StatutoryRatesService(prisma, {
      get: jest.fn((key: string) => configValues[key]),
    } as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('loads company-specific rates from the database and caches them', async () => {
    prisma.statutoryRate.findFirst.mockResolvedValue({
      config: {
        employeeRate: 0.13,
        employerRate: 0.12,
        wageCeiling: 20000,
      },
    });

    const first = await service.getPfRates('company-1', new Date('2026-04-01'));
    const second = await service.getPfRates('company-1', new Date('2026-04-01'));

    expect(first).toEqual({
      employeeRate: 0.13,
      employerRate: 0.12,
      wageCeiling: 20000,
    });
    expect(second).toEqual(first);
    expect(prisma.statutoryRate.findFirst).toHaveBeenCalledTimes(1);
  });

  it('falls back to environment-configured defaults when no DB rate exists', async () => {
    prisma.statutoryRate.findFirst.mockResolvedValue(null);
    configValues = {
      STATUTORY_ESI_EMPLOYEE_RATE: '0.009',
      STATUTORY_ESI_EMPLOYER_RATE: '0.04',
      STATUTORY_ESI_ELIGIBILITY_CEILING: '25000',
    };

    const result = await service.getEsiRates();

    expect(result).toEqual({
      employeeRate: 0.009,
      employerRate: 0.04,
      eligibilityCeiling: 25000,
    });
  });

  it('calculates monthly TDS from slab configuration including cess', async () => {
    prisma.statutoryRate.findFirst.mockResolvedValue({
      config: {
        regime: 'new',
        slabs: [
          { upperLimit: 300000, rate: 0, cumulativeTaxBelow: 0 },
          { upperLimit: 700000, rate: 0.05, cumulativeTaxBelow: 0 },
          { upperLimit: 1000000, rate: 0.1, cumulativeTaxBelow: 20000 },
          { upperLimit: null, rate: 0.3, cumulativeTaxBelow: 50000 },
        ],
        cessRate: 0.04,
      },
    });

    const monthlyTds = await service.calculateMonthlyTDS(
      900000,
      'company-1',
      new Date('2026-04-01')
    );

    expect(monthlyTds).toBe(3467);
  });

  it('applies the Section 87A rebate so an eligible new-regime salary owes zero TDS', async () => {
    prisma.statutoryRate.findFirst.mockResolvedValue({
      config: {
        regime: 'new',
        slabs: [
          { upperLimit: 300000, rate: 0, cumulativeTaxBelow: 0 },
          { upperLimit: 700000, rate: 0.05, cumulativeTaxBelow: 0 },
          { upperLimit: 1000000, rate: 0.1, cumulativeTaxBelow: 20000 },
          { upperLimit: null, rate: 0.3, cumulativeTaxBelow: 50000 },
        ],
        cessRate: 0.04,
      },
    });

    // ₹6,00,000 is ≤ ₹7,00,000: base tax of ₹15,000 is fully wiped by the ₹25,000 rebate cap,
    // so monthly TDS must be 0 (previously this bracket was over-withheld at ₹1,300/month).
    const monthlyTds = await service.calculateMonthlyTDS(
      600000,
      'company-1',
      new Date('2026-04-01')
    );

    expect(monthlyTds).toBe(0);
  });

  it('does not grant the 87A rebate above the income threshold', async () => {
    prisma.statutoryRate.findFirst.mockResolvedValue({
      config: {
        regime: 'new',
        slabs: [
          { upperLimit: 300000, rate: 0, cumulativeTaxBelow: 0 },
          { upperLimit: 700000, rate: 0.05, cumulativeTaxBelow: 0 },
          { upperLimit: 1000000, rate: 0.1, cumulativeTaxBelow: 20000 },
          { upperLimit: null, rate: 0.3, cumulativeTaxBelow: 50000 },
        ],
        cessRate: 0.04,
      },
    });

    // ₹7,50,000 is above the ₹7,00,000 threshold: no rebate. Base tax = 20000 + 50000*0.1 = 25000;
    // ×1.04 cess = 26000; /12 = 2167.
    const monthlyTds = await service.calculateMonthlyTDS(
      750000,
      'company-1',
      new Date('2026-04-01')
    );

    expect(monthlyTds).toBe(2167);
  });
});
