/**
 * Test-only salary seed. Creates one CTC structure and APPROVED EmployeeSalary
 * rows for EMP-0001..EMP-0005 from 2026-01-01.
 *
 * Usage (from backend/, with .env loaded):
 *   pnpm run seed:test-salaries
 *
 * Refuses NODE_ENV=production. Optional:
 *   SEED_COMPANY_ID          company UUID (preferred when set)
 *   SEED_PRIMARY_COMPANY_CODE  tenant code (if id not set)
 *   SEED_TEST_MONTHLY_CTC    monthly CTC (default 50000)
 */
import { PrismaClient, CalculationType, ComponentType, SalaryStructureType } from '@prisma/client';

const STRUCTURE_CODE = 'TEST_STD_2026';
const EMPLOYEE_CODES = ['EMP-0001', 'EMP-0002', 'EMP-0003', 'EMP-0004', 'EMP-0005'] as const;
const EFFECTIVE_FROM = new Date('2026-01-01');
const PT_EFFECTIVE_FROM = new Date('2024-04-01');
const DEFAULT_MONTHLY_CTC = 50000;

const KARNATAKA_PT_SLABS = [
  { salaryFrom: 0, salaryTo: 15000, monthlyTax: 0, annualTax: 0 },
  { salaryFrom: 15001, salaryTo: 25000, monthlyTax: 200, annualTax: 2400 },
  { salaryFrom: 25001, salaryTo: 999999999, monthlyTax: 200, annualTax: 2400 },
] as const;

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function assertNotProduction() {
  const nodeEnv = (process.env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production') {
    throw new Error('seed-test-salaries.ts refuses to run when NODE_ENV is production');
  }
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  if (/\/[^/?]*prod(uction)?([^a-z]|$)/i.test(url) && !/test|dev|local/i.test(url)) {
    throw new Error('seed-test-salaries.ts refuses a production-looking DATABASE_URL');
  }
}

function resolveDatabaseUrl() {
  return process.env.DIRECT_URL || process.env.DATABASE_URL || '';
}

/** Parse host/port/db for logging — never prints credentials. */
export function parseDatabaseTarget(connectionUrl: string) {
  if (!connectionUrl.trim()) {
    return { host: '(missing)', port: '-', database: '(missing)' };
  }
  try {
    const normalized = connectionUrl.replace(/^postgres(ql)?:/i, 'http:');
    const url = new URL(normalized);
    return {
      host: url.hostname || '(unknown)',
      port: url.port || '5432',
      database: decodeURIComponent(url.pathname.replace(/^\//, '') || '(unknown)'),
    };
  } catch {
    return { host: '(unparseable)', port: '-', database: '(unparseable)' };
  }
}

function monthlyBreakdown(monthlyCtc: number) {
  const basic = round2(monthlyCtc * 0.4);
  const hra = round2(basic * 0.5);
  const special = round2(monthlyCtc - basic - hra);
  return { basic, hra, special };
}

async function ensurePrimaryBankAccounts(
  prisma: PrismaClient,
  employees: Array<{ id: string; employeeCode: string }>
) {
  let ensured = 0;
  for (const employee of employees) {
    const existingPrimary = await prisma.employeeBankAccount.findFirst({
      where: { employeeId: employee.id, isPrimary: true },
    });
    if (existingPrimary) {
      continue;
    }
    await prisma.employeeBankAccount.create({
      data: {
        employeeId: employee.id,
        bankName: 'Test Bank',
        branchName: 'Koramangala',
        accountNumber: `TEST${employee.employeeCode.replace(/\D/g, '').padStart(10, '0')}`,
        ifscCode: 'HDFC0000001',
        isPrimary: true,
        isVerified: true,
        verificationStatus: 'VERIFIED',
      },
    });
    ensured += 1;
  }
  console.log(`Ensured primary bank account(s) for ${ensured} employee(s) (${EMPLOYEE_CODES.join(', ')}).`);
}

async function ensureKarnatakaProfessionalTaxSlabs(prisma: PrismaClient) {
  for (const slab of KARNATAKA_PT_SLABS) {
    await prisma.professionalTax.upsert({
      where: {
        state_salaryFrom_salaryTo_effectiveFrom: {
          state: 'Karnataka',
          salaryFrom: slab.salaryFrom,
          salaryTo: slab.salaryTo,
          effectiveFrom: PT_EFFECTIVE_FROM,
        },
      },
      create: {
        state: 'Karnataka',
        salaryFrom: slab.salaryFrom,
        salaryTo: slab.salaryTo,
        monthlyTax: slab.monthlyTax,
        annualTax: slab.annualTax,
        effectiveFrom: PT_EFFECTIVE_FROM,
        effectiveTo: null,
        isActive: true,
      },
      update: {
        monthlyTax: slab.monthlyTax,
        annualTax: slab.annualTax,
        isActive: true,
      },
    });
  }
  console.log(`Ensured ${KARNATAKA_PT_SLABS.length} Karnataka professional_tax slab(s).`);
}

async function upsertComponent(
  prisma: PrismaClient,
  companyId: string,
  input: {
    code: string;
    name: string;
    calculationType: CalculationType;
    percentageValue?: number;
    formulaExpression?: string;
    displayOrder: number;
    isPFApplicable?: boolean;
  }
) {
  const existing = await prisma.salaryComponent.findFirst({
    where: { companyId, code: input.code },
  });
  const data = {
    name: input.name,
    description: input.name,
    componentType: ComponentType.EARNING,
    calculationType: input.calculationType,
    percentageValue: input.percentageValue ?? null,
    formulaExpression: input.formulaExpression ?? null,
    isTaxable: true,
    isPFApplicable: input.isPFApplicable ?? false,
    displayOrder: input.displayOrder,
    showInPayslip: true,
    isActive: true,
  };
  if (existing) {
    return prisma.salaryComponent.update({ where: { id: existing.id }, data });
  }
  return prisma.salaryComponent.create({
    data: { companyId, code: input.code, ...data },
  });
}

type CompanyRow = { id: string; name: string; code: string };

async function resolveCompany(prisma: PrismaClient): Promise<{ company: CompanyRow; selection: string }> {
  const companyId = process.env.SEED_COMPANY_ID?.trim();
  if (companyId) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true, code: true },
    });
    if (!company) {
      throw new Error(`No company with id ${companyId} (SEED_COMPANY_ID).`);
    }
    return { company, selection: `SEED_COMPANY_ID=${companyId}` };
  }

  const companyCode = process.env.SEED_PRIMARY_COMPANY_CODE?.trim();
  if (companyCode) {
    const company = await prisma.company.findFirst({
      where: { code: companyCode },
      select: { id: true, name: true, code: true },
    });
    if (!company) {
      const total = await prisma.company.count();
      throw new Error(
        [
          `No company with code "${companyCode}" (SEED_PRIMARY_COMPANY_CODE).`,
          `Companies in this database: ${total}.`,
          'Set SEED_COMPANY_ID to your tenant UUID, or clear SEED_PRIMARY_COMPANY_CODE to use the oldest company, or fix the code in .env.',
        ].join(' ')
      );
    }
    return { company, selection: `SEED_PRIMARY_COMPANY_CODE=${companyCode}` };
  }

  const company = await prisma.company.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, code: true },
  });
  if (!company) {
    throw new Error(
      'No company rows in this database. Seed the org first, or set SEED_COMPANY_ID.'
    );
  }
  return { company, selection: 'first company by createdAt' };
}

async function main() {
  assertNotProduction();

  const monthlyCtc = Number(process.env.SEED_TEST_MONTHLY_CTC || DEFAULT_MONTHLY_CTC);
  if (!Number.isFinite(monthlyCtc) || monthlyCtc <= 0) {
    throw new Error('SEED_TEST_MONTHLY_CTC must be a positive number');
  }

  const connectionUrl = resolveDatabaseUrl();
  if (!connectionUrl) {
    throw new Error('DATABASE_URL or DIRECT_URL is required');
  }

  const dbTarget = parseDatabaseTarget(connectionUrl);
  console.log(
    `Database target: host=${dbTarget.host} port=${dbTarget.port} database=${dbTarget.database}`
  );

  const prisma = new PrismaClient({
    datasources: { db: { url: connectionUrl } },
  });

  try {
    const { company, selection } = await resolveCompany(prisma);
    console.log(
      `Company: "${company.name}" (code=${company.code}, id=${company.id}) [${selection}]`
    );
    console.log(
      `Will assign APPROVED salaries for ${EMPLOYEE_CODES.join(', ')} only; effectiveFrom ${EFFECTIVE_FROM.toISOString().slice(0, 10)}`
    );

    const basicComp = await upsertComponent(prisma, company.id, {
      code: 'BASIC',
      name: 'Basic Salary',
      calculationType: CalculationType.PERCENTAGE_OF_GROSS,
      percentageValue: 40,
      displayOrder: 1,
      isPFApplicable: true,
    });
    const hraComp = await upsertComponent(prisma, company.id, {
      code: 'HRA',
      name: 'House Rent Allowance',
      calculationType: CalculationType.PERCENTAGE_OF_BASIC,
      percentageValue: 50,
      displayOrder: 2,
    });
    const specialComp = await upsertComponent(prisma, company.id, {
      code: 'SPECIAL_ALLOWANCE',
      name: 'Special Allowance',
      calculationType: CalculationType.FORMULA,
      formulaExpression: 'GROSS - BASIC - HRA',
      displayOrder: 3,
    });

    let structure = await prisma.salaryStructure.findFirst({
      where: { companyId: company.id, code: STRUCTURE_CODE },
    });
    if (!structure) {
      structure = await prisma.salaryStructure.create({
        data: {
          companyId: company.id,
          name: 'Test Standard 2026',
          code: STRUCTURE_CODE,
          description: 'Basic 40% of monthly CTC, HRA 50% of Basic, special allowance remainder',
          structureType: SalaryStructureType.CTC_BASED,
          effectiveFrom: EFFECTIVE_FROM,
          isDefault: true,
          isActive: true,
        },
      });
    }

    const structureLinks = [
      {
        componentId: basicComp.id,
        calculationType: CalculationType.PERCENTAGE_OF_GROSS,
        percentageValue: 40,
      },
      {
        componentId: hraComp.id,
        calculationType: CalculationType.PERCENTAGE_OF_BASIC,
        percentageValue: 50,
      },
      {
        componentId: specialComp.id,
        calculationType: CalculationType.FORMULA,
        percentageValue: null,
      },
    ];
    for (const link of structureLinks) {
      await prisma.salaryStructureComponent.upsert({
        where: {
          structureId_componentId: {
            structureId: structure.id,
            componentId: link.componentId,
          },
        },
        create: { structureId: structure.id, ...link },
        update: {
          calculationType: link.calculationType,
          percentageValue: link.percentageValue,
        },
      });
    }

    await ensureKarnatakaProfessionalTaxSlabs(prisma);

    const employeesEarly = await prisma.employee.findMany({
      where: { companyId: company.id, employeeCode: { in: [...EMPLOYEE_CODES] } },
      select: { id: true, employeeCode: true },
    });
    await ensurePrimaryBankAccounts(prisma, employeesEarly);

    const { basic, hra, special } = monthlyBreakdown(monthlyCtc);
    const annualCtc = round2(monthlyCtc * 12);

    const employees = await prisma.employee.findMany({
      where: { companyId: company.id, employeeCode: { in: [...EMPLOYEE_CODES] } },
      select: { id: true, employeeCode: true },
    });
    const byCode = new Map(employees.map(e => [e.employeeCode, e]));

    let created = 0;
    for (const code of EMPLOYEE_CODES) {
      const employee = byCode.get(code);
      if (!employee) {
        console.warn(`Skipping ${code}: employee not found in company ${company.code}`);
        continue;
      }

      const existing = await prisma.employeeSalary.findFirst({
        where: { employeeId: employee.id, isCurrent: true },
      });
      if (existing) {
        await prisma.employeeSalary.update({
          where: { id: existing.id },
          data: { isCurrent: false, effectiveTo: EFFECTIVE_FROM },
        });
      }

      const salary = await prisma.employeeSalary.create({
        data: {
          employeeId: employee.id,
          structureId: structure.id,
          annualCTC: annualCtc,
          monthlyGross: monthlyCtc,
          effectiveFrom: EFFECTIVE_FROM,
          revisionReason: 'Test seed EMP-0001..EMP-0005',
          isCurrent: true,
          approvalStatus: 'APPROVED',
          components: {
            create: [
              {
                componentId: basicComp.id,
                monthlyAmount: basic,
                annualAmount: round2(basic * 12),
              },
              {
                componentId: hraComp.id,
                monthlyAmount: hra,
                annualAmount: round2(hra * 12),
              },
              {
                componentId: specialComp.id,
                monthlyAmount: special,
                annualAmount: round2(special * 12),
              },
            ],
          },
        },
      });
      created += 1;
      console.log(`${code} salary ${salary.id} approvalStatus=APPROVED monthlyGross=${monthlyCtc}`);
    }

    console.log(
      `Done. Created ${created} APPROVED salary row(s) for ${EMPLOYEE_CODES.join(', ')}. Structure ${STRUCTURE_CODE} (${structure.id}).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}