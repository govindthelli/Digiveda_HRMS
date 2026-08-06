import { Prisma, DepreciationMethod } from '@prisma/client';
import { AssetDepreciationService } from './asset-depreciation.service';

describe('AssetDepreciationService — calculation engine', () => {
  let service: AssetDepreciationService;
  const D = (v: number | string) => new Prisma.Decimal(v);
  // Private method under test.
  const compute = (
    method: DepreciationMethod,
    opening: number,
    purchase: number,
    salvage: number,
    rate: number,
    life: number
  ) =>
    (
      service as never as {
        computeMonthly: (...args: unknown[]) => {
          depreciationAmount: Prisma.Decimal;
          closingBookValue: Prisma.Decimal;
        };
      }
    ).computeMonthly(method, D(opening), D(purchase), D(salvage), D(rate), life);

  beforeEach(() => {
    service = new AssetDepreciationService({} as never);
  });

  describe('SLM (straight line)', () => {
    it('depreciates (cost - salvage) / life each month', () => {
      const r = compute(DepreciationMethod.SLM, 100000, 100000, 10000, 0, 36);
      expect(r.depreciationAmount.toNumber()).toBeCloseTo(2500);
      expect(r.closingBookValue.toNumber()).toBeCloseTo(97500);
    });

    it('never depreciates below the salvage floor', () => {
      // Opening already close to salvage: only the remainder above salvage may be taken.
      const r = compute(DepreciationMethod.SLM, 11000, 100000, 10000, 0, 36);
      expect(r.closingBookValue.toNumber()).toBeCloseTo(10000);
      expect(r.depreciationAmount.toNumber()).toBeCloseTo(1000);
    });
  });

  describe('WDV (written down value)', () => {
    it('depreciates openingBookValue × monthly rate', () => {
      // 24%/yr => 2%/month => 2000 on 100000.
      const r = compute(DepreciationMethod.WDV, 100000, 100000, 10000, 24, 60);
      expect(r.depreciationAmount.toNumber()).toBeCloseTo(2000);
      expect(r.closingBookValue.toNumber()).toBeCloseTo(98000);
    });

    it('clamps the final installment at the salvage floor', () => {
      // 2% of 10100 = 202 would drop below salvage (10000), so only 100 may be taken.
      const r = compute(DepreciationMethod.WDV, 10100, 100000, 10000, 24, 60);
      expect(r.closingBookValue.toNumber()).toBeCloseTo(10000);
      expect(r.depreciationAmount.toNumber()).toBeCloseTo(100);
    });

    it('returns zero depreciation once at/below salvage', () => {
      const r = compute(DepreciationMethod.WDV, 10000, 100000, 10000, 24, 60);
      expect(r.depreciationAmount.toNumber()).toBe(0);
      expect(r.closingBookValue.toNumber()).toBeCloseTo(10000);
    });
  });
});

describe('AssetDepreciationService — tenant scoping (SEC-029/030)', () => {
  const buildPrisma = () => ({
    location: { findMany: jest.fn().mockResolvedValue([{ id: 'loc-1' }]) },
    asset: { count: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    assetDepreciationEntry: { findMany: jest.fn().mockResolvedValue([]) },
  });

  it('404s a cross-company depreciation schedule read', async () => {
    const prisma = buildPrisma();
    prisma.asset.count.mockResolvedValue(0); // asset not in actor company
    const service = new AssetDepreciationService(prisma as never);

    await expect(
      service.getDepreciationSchedule('a1', { roleCode: 'FINANCE_ADMIN', companyId: 'company-1' })
    ).rejects.toThrow('Asset not found');
    expect(prisma.asset.findUnique).not.toHaveBeenCalled();
  });

  it('allows an in-company depreciation schedule read', async () => {
    const prisma = buildPrisma();
    prisma.asset.count.mockResolvedValue(1); // asset in actor company
    prisma.asset.findUnique.mockResolvedValue({
      id: 'a1',
      assetCode: 'AST-1',
      name: 'Laptop',
      purchasePrice: new Prisma.Decimal(1000),
    });
    const service = new AssetDepreciationService(prisma as never);

    await expect(
      service.getDepreciationSchedule('a1', { roleCode: 'FINANCE_ADMIN', companyId: 'company-1' })
    ).resolves.toBeDefined();
  });

  it('confines a bulk depreciation run to the actor company', async () => {
    const prisma = buildPrisma();
    prisma.asset.findMany.mockResolvedValue([]); // no eligible assets after scoping
    const service = new AssetDepreciationService(prisma as never);

    await expect(
      service.runDepreciation({} as never, 'admin-1', {
        roleCode: 'HR_ADMIN',
        companyId: 'company-1',
      })
    ).rejects.toThrow('No assets configured for depreciation');

    const where = prisma.asset.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('company-1');
  });
});
