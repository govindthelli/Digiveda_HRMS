/**
 * Test DB only: second HR_MANAGER (hr.manager2@local.hrms) for payroll matrix maker-checker.
 *
 *   node run-with-env-local.cjs npx ts-node scripts/seed-matrix-hr-manager2.ts
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});

const EMAIL = 'hr.manager2@local.hrms';
const EMP_CODE = 'EMP-MATRIX-HR2';
const PASSWORD = process.env.SEED_ORG_PASSWORD || 'HrmsDev@2026!';

function assertTestDb() {
  if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
    throw new Error('refuses NODE_ENV=production');
  }
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  let port = '';
  let database = '';
  try {
    const normalized = url.replace(/^postgres(ql)?:/i, 'http:');
    const parsed = new URL(normalized);
    port = parsed.port || '5432';
    database = decodeURIComponent(parsed.pathname.replace(/^\//, '') || '');
  } catch {
    throw new Error('Could not parse DATABASE_URL');
  }
  if (port !== '5434' || database !== 'hrms_db') {
    throw new Error(`Requires localhost:5434/hrms_db (got port=${port} db=${database})`);
  }
}

async function main() {
  assertTestDb();
  const company =
    (process.env.SEED_COMPANY_ID
      ? await prisma.company.findUnique({ where: { id: process.env.SEED_COMPANY_ID } })
      : null) ||
    (await prisma.company.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }));
  if (!company) throw new Error('No active company');
  const hrManagerRole = await prisma.role.findFirst({
    where: { code: 'HR_MANAGER', companyId: null },
    select: { id: true },
  });
  if (!hrManagerRole) throw new Error('HR_MANAGER role missing');
  const hrDept = await prisma.department.findFirst({
    where: { companyId: company.id, code: 'HR' },
    select: { id: true },
  });
  const mgrDesig = await prisma.designation.findFirst({
    where: { companyId: company.id, code: 'MGR-HR' },
    select: { id: true },
  });
  const loc = await prisma.location.findFirst({
    where: { companyId: company.id, code: 'HQ-BLR' },
    select: { id: true },
  });
  const priya = await prisma.employee.findFirst({
    where: { companyId: company.id, employeeCode: 'EMP-0006' },
    select: { id: true },
  });
  const hash = await bcrypt.hash(PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { companyId_email: { companyId: company.id, email: EMAIL } },
    update: {
      password: hash,
      roleId: hrManagerRole.id,
      isActive: true,
      isVerified: true,
    },
    create: {
      email: EMAIL,
      companyId: company.id,
      password: hash,
      roleId: hrManagerRole.id,
      isActive: true,
      isVerified: true,
    },
  });
  await prisma.employee.upsert({
    where: { employeeCode_companyId: { companyId: company.id, employeeCode: EMP_CODE } },
    update: {
      firstName: 'Matrix',
      lastName: 'HrManager2',
      workEmail: EMAIL,
      userId: user.id,
      departmentId: hrDept?.id,
      designationId: mgrDesig?.id,
      locationId: loc?.id,
      reportingManagerId: priya?.id,
      isActive: true,
    },
    create: {
      companyId: company.id,
      employeeCode: EMP_CODE,
      firstName: 'Matrix',
      lastName: 'HrManager2',
      workEmail: EMAIL,
      userId: user.id,
      departmentId: hrDept?.id ?? undefined,
      designationId: mgrDesig?.id ?? undefined,
      locationId: loc?.id ?? undefined,
      reportingManagerId: priya?.id ?? undefined,
      dateOfJoining: new Date('2026-01-05'),
      isActive: true,
    },
  });
  // eslint-disable-next-line no-console
  console.log(`Seeded ${EMAIL} (${EMP_CODE}) on ${company.code}`);
}

main()
  .finally(() => prisma.$disconnect());