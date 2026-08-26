/**
 * Tax Slabs Seed Script
 *
 * Populates income tax slabs for old and new tax regimes.
 * Rate schedule below is the FY 2024-25 Income Tax Act provisions.
 *
 * The financial year is a parameter, NOT a fixed constant: calculateTax() throws
 * "No tax slabs found for <regime> regime in FY <fy>" when the year being viewed has no
 * slabs, which 500s/404s every tax projection on the Tax Declarations page. Seeding only
 * one hardcoded year left every later year broken.
 *
 *   node -r ts-node/register prisma/seeds/tax-slabs.seed.ts            # current FY
 *   TAX_SLAB_FINANCIAL_YEAR=2026-27 node -r ts-node/register prisma/seeds/tax-slabs.seed.ts
 *
 * IMPORTANT: rates are carried forward verbatim from FY 2024-25. Review them against the
 * Finance Act for the year you are seeding before relying on the output for real payroll.
 */

import { PrismaClient, TaxRegime } from '@prisma/client';

// Statutory reference seeding → elevated (RLS-bypassing) connection.
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});

function getCurrentFinancialYear(): string {
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

async function seedTaxSlabs() {
  const financialYear = (process.env.TAX_SLAB_FINANCIAL_YEAR || getCurrentFinancialYear()).trim();
  const startYear = Number(financialYear.split('-')[0]);
  if (!/^\d{4}-\d{2}$/.test(financialYear) || !Number.isFinite(startYear)) {
    throw new Error(`Invalid financial year "${financialYear}". Expected format YYYY-YY, e.g. 2026-27.`);
  }

  console.log(`🌱 Seeding tax slabs for FY ${financialYear}...`);

  // The service only returns slabs where effectiveFrom <= today <= effectiveTo, so these must
  // track the seeded year rather than stay pinned to 2024-25.
  const effectiveFrom = new Date(`${startYear}-04-01`);
  const effectiveTo = new Date(`${startYear + 1}-03-31`);

  // New Tax Regime Slabs (FY 2024-25)
  const newRegimeSlabs = [
    {
      minIncome: 0,
      maxIncome: 300000,
      taxRate: 0,
      baseTax: 0,
      description: 'Up to 3 lakhs - NIL',
    },
    {
      minIncome: 300000,
      maxIncome: 700000,
      taxRate: 0.05, // 5%
      baseTax: 0,
      description: '3L - 7L - 5%',
    },
    {
      minIncome: 700000,
      maxIncome: 1000000,
      taxRate: 0.1, // 10%
      baseTax: 20000, // (700000 - 300000) * 0.05
      description: '7L - 10L - 10%',
    },
    {
      minIncome: 1000000,
      maxIncome: 1200000,
      taxRate: 0.15, // 15%
      baseTax: 50000, // 20000 + (1000000 - 700000) * 0.10
      description: '10L - 12L - 15%',
    },
    {
      minIncome: 1200000,
      maxIncome: 1500000,
      taxRate: 0.2, // 20%
      baseTax: 80000, // 50000 + (1200000 - 1000000) * 0.15
      description: '12L - 15L - 20%',
    },
    {
      minIncome: 1500000,
      maxIncome: null, // No upper limit
      taxRate: 0.3, // 30%
      baseTax: 140000, // 80000 + (1500000 - 1200000) * 0.20
      description: 'Above 15L - 30%',
    },
  ];

  // Old Tax Regime Slabs
  const oldRegimeSlabs = [
    {
      minIncome: 0,
      maxIncome: 250000,
      taxRate: 0,
      baseTax: 0,
      description: 'Up to 2.5 lakhs - NIL',
    },
    {
      minIncome: 250000,
      maxIncome: 500000,
      taxRate: 0.05, // 5%
      baseTax: 0,
      description: '2.5L - 5L - 5%',
    },
    {
      minIncome: 500000,
      maxIncome: 1000000,
      taxRate: 0.2, // 20%
      baseTax: 12500, // (500000 - 250000) * 0.05
      description: '5L - 10L - 20%',
    },
    {
      minIncome: 1000000,
      maxIncome: null, // No upper limit
      taxRate: 0.3, // 30%
      baseTax: 112500, // 12500 + (1000000 - 500000) * 0.20
      description: 'Above 10L - 30%',
    },
  ];

  // Insert New Regime Slabs
  for (const slab of newRegimeSlabs) {
    await prisma.taxSlab.upsert({
      where: {
        financialYear_regime_minIncome: {
          financialYear,
          regime: TaxRegime.NEW_REGIME,
          minIncome: slab.minIncome,
        },
      },
      update: {
        maxIncome: slab.maxIncome,
        taxRate: slab.taxRate,
        baseTax: slab.baseTax,
        cessRate: 0.04, // 4% Health & Education Cess
        effectiveFrom,
        effectiveTo,
        isActive: true,
      },
      create: {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: slab.minIncome,
        maxIncome: slab.maxIncome,
        taxRate: slab.taxRate,
        baseTax: slab.baseTax,
        cessRate: 0.04,
        effectiveFrom,
        effectiveTo,
        isActive: true,
      },
    });
    console.log(`  ✅ New Regime: ${slab.description}`);
  }

  // Insert Old Regime Slabs
  for (const slab of oldRegimeSlabs) {
    await prisma.taxSlab.upsert({
      where: {
        financialYear_regime_minIncome: {
          financialYear,
          regime: TaxRegime.OLD_REGIME,
          minIncome: slab.minIncome,
        },
      },
      update: {
        maxIncome: slab.maxIncome,
        taxRate: slab.taxRate,
        baseTax: slab.baseTax,
        cessRate: 0.04,
        effectiveFrom,
        effectiveTo,
        isActive: true,
      },
      create: {
        financialYear,
        regime: TaxRegime.OLD_REGIME,
        minIncome: slab.minIncome,
        maxIncome: slab.maxIncome,
        taxRate: slab.taxRate,
        baseTax: slab.baseTax,
        cessRate: 0.04,
        effectiveFrom,
        effectiveTo,
        isActive: true,
      },
    });
    console.log(`  ✅ Old Regime: ${slab.description}`);
  }

  console.log('✅ Tax slabs seeded successfully!');
  console.log(`   - New Regime: ${newRegimeSlabs.length} slabs`);
  console.log(`   - Old Regime: ${oldRegimeSlabs.length} slabs`);
}

seedTaxSlabs()
  .catch(error => {
    console.error('❌ Error seeding tax slabs:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
