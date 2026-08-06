/**
 * Tax Slabs Seed Script - FY 2024-25
 *
 * Populates income tax slabs for old and new tax regimes
 * Based on India Income Tax Act provisions
 */

import { PrismaClient, TaxRegime } from '@prisma/client';

// Statutory reference seeding → elevated (RLS-bypassing) connection.
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});

async function seedTaxSlabs() {
  console.log('🌱 Seeding tax slabs for FY 2024-25...');

  const financialYear = '2024-25';
  const effectiveFrom = new Date('2024-04-01');
  const effectiveTo = new Date('2025-03-31');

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
