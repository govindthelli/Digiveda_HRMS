/**
 * Dev fixture: builds a real org hierarchy (departments -> sub-departments, grades,
 * designations, locations) and one login per role wired into a reporting tree,
 * inside the primary company created by `prisma/seed.ts`.
 *
 * Run after `pnpm db:seed`:
 *   node run-with-env-local.cjs npx ts-node prisma/seed-org-hierarchy.ts
 *
 * Idempotent - re-running upserts the same rows.
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { buildEmployeeContactSearchIndex } from '../src/common/utils/employee-contact-search.util';

// Same rationale as prisma/seed.ts: cross-tenant bootstrap writes need the owner
// connection, not the RLS-enforced runtime role.
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});

const PASSWORD = process.env.SEED_ORG_PASSWORD || 'HrmsDev@2026!';
const JOINED = new Date('2026-01-05');

const LOCATIONS = [
  { code: 'HQ-BLR', name: 'Bengaluru HQ', city: 'Bengaluru', state: 'Karnataka', isHeadOffice: true },
  { code: 'OFF-PUN', name: 'Pune Office', city: 'Pune', state: 'Maharashtra', isHeadOffice: false },
];

const GRADES = [
  { code: 'G1', name: 'Executive', level: 1 },
  { code: 'G2', name: 'Senior Management', level: 2 },
  { code: 'G3', name: 'Management', level: 3 },
  { code: 'G4', name: 'Senior Professional', level: 4 },
  { code: 'G5', name: 'Professional', level: 5 },
];

// Ordered parents-first so parentCode always resolves.
const DEPARTMENTS = [
  { code: 'CORP', name: 'Corporate', parentCode: null },
  { code: 'HR', name: 'Human Resources', parentCode: 'CORP' },
  { code: 'LND', name: 'Learning & Development', parentCode: 'HR' },
  { code: 'FIN', name: 'Finance', parentCode: 'CORP' },
  { code: 'ENG', name: 'Engineering', parentCode: 'CORP' },
  { code: 'PLT', name: 'Platform Engineering', parentCode: 'ENG' },
  { code: 'QA', name: 'Quality Assurance', parentCode: 'ENG' },
];

const DESIGNATIONS = [
  { code: 'CEO', name: 'Chief Executive Officer', gradeCode: 'G1' },
  { code: 'HEAD-HR', name: 'Head of Human Resources', gradeCode: 'G2' },
  { code: 'HEAD-FIN', name: 'Head of Finance', gradeCode: 'G2' },
  { code: 'SYSADMIN', name: 'System Administrator', gradeCode: 'G3' },
  { code: 'MGR-HR', name: 'HR Manager', gradeCode: 'G3' },
  { code: 'MGR-LND', name: 'Learning & Development Manager', gradeCode: 'G3' },
  { code: 'MGR-FIN', name: 'Finance Manager', gradeCode: 'G3' },
  { code: 'MGR-ENG', name: 'Engineering Manager', gradeCode: 'G3' },
  { code: 'SSE', name: 'Senior Software Engineer', gradeCode: 'G4' },
  { code: 'SWE', name: 'Software Engineer', gradeCode: 'G5' },
  { code: 'QAE', name: 'QA Engineer', gradeCode: 'G5' },
];

/**
 * Ordered managers-first so managerCode always resolves.
 * `existingCode` reuses the employee prisma/seed.ts already created (so we update
 * rather than collide on the employeeCode/workEmail unique constraints).
 */
const PEOPLE = [
  {
    code: 'EMP-0001', existingCode: 'EMP-0001', email: 'admin@local.hrms', role: 'SUPER_ADMIN',
    firstName: 'Local', lastName: 'Admin', dept: 'CORP', desig: 'CEO', loc: 'HQ-BLR',
    managerCode: null, ownPassword: process.env.SEED_SUPER_ADMIN_PASSWORD,
  },
  {
    code: 'EMP-0002', existingCode: 'EMP-0002', email: 'hr.admin@local.hrms', role: 'HR_ADMIN',
    firstName: 'HR', lastName: 'Admin', dept: 'HR', desig: 'HEAD-HR', loc: 'HQ-BLR',
    managerCode: 'EMP-0001', ownPassword: process.env.SEED_HR_ADMIN_PASSWORD,
  },
  {
    code: 'EMP-0003', email: 'sysadmin@local.hrms', role: 'ADMIN',
    firstName: 'Sysa', lastName: 'Admin', dept: 'CORP', desig: 'SYSADMIN', loc: 'HQ-BLR',
    managerCode: 'EMP-0001',
  },
  {
    code: 'EMP-0004', email: 'finance.admin@local.hrms', role: 'FINANCE_ADMIN',
    firstName: 'Farah', lastName: 'Iyer', dept: 'FIN', desig: 'HEAD-FIN', loc: 'HQ-BLR',
    managerCode: 'EMP-0001',
  },
  {
    code: 'EMP-0005', email: 'eng.manager@local.hrms', role: 'MANAGER',
    firstName: 'Dev', lastName: 'Rao', dept: 'ENG', desig: 'MGR-ENG', loc: 'HQ-BLR',
    managerCode: 'EMP-0001',
  },
  {
    code: 'EMP-0006', email: 'hr.manager@local.hrms', role: 'HR_MANAGER',
    firstName: 'Priya', lastName: 'Nair', dept: 'HR', desig: 'MGR-HR', loc: 'HQ-BLR',
    managerCode: 'EMP-0002',
  },
  {
    code: 'EMP-0007', email: 'ld.manager@local.hrms', role: 'L&D_MANAGER',
    firstName: 'Leena', lastName: 'Desai', dept: 'LND', desig: 'MGR-LND', loc: 'HQ-BLR',
    managerCode: 'EMP-0002',
  },
  {
    code: 'EMP-0008', email: 'finance.manager@local.hrms', role: 'FINANCE_MANAGER',
    firstName: 'Manoj', lastName: 'Gupta', dept: 'FIN', desig: 'MGR-FIN', loc: 'HQ-BLR',
    managerCode: 'EMP-0004',
  },
  {
    code: 'EMP-0009', email: 'platform.lead@local.hrms', role: 'MANAGER',
    firstName: 'Ananya', lastName: 'Sharma', dept: 'PLT', desig: 'SSE', loc: 'HQ-BLR',
    managerCode: 'EMP-0005',
  },
  {
    code: 'EMP-0010', email: 'employee@local.hrms', role: 'EMPLOYEE',
    firstName: 'Rahul', lastName: 'Verma', dept: 'PLT', desig: 'SWE', loc: 'HQ-BLR',
    managerCode: 'EMP-0009',
  },
  {
    code: 'EMP-0011', email: 'employee2@local.hrms', role: 'EMPLOYEE',
    firstName: 'Sneha', lastName: 'Kulkarni', dept: 'PLT', desig: 'SWE', loc: 'OFF-PUN',
    managerCode: 'EMP-0009',
  },
  {
    code: 'EMP-0012', email: 'qa.engineer@local.hrms', role: 'EMPLOYEE',
    firstName: 'Imran', lastName: 'Sheikh', dept: 'QA', desig: 'QAE', loc: 'OFF-PUN',
    managerCode: 'EMP-0005',
  },
];

// Department head = the employee that owns that box on the org chart.
const DEPARTMENT_HEADS: Record<string, string> = {
  CORP: 'EMP-0001',
  HR: 'EMP-0002',
  LND: 'EMP-0007',
  FIN: 'EMP-0004',
  ENG: 'EMP-0005',
  PLT: 'EMP-0009',
  QA: 'EMP-0005',
};

// Role inheritance surfaced by admin-config's getRoleHierarchy().
const ROLE_HIERARCHY = {
  SUPER_ADMIN: ['ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE'],
  ADMIN: ['HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE'],
  HR_ADMIN: ['HR_MANAGER', 'L&D_MANAGER', 'EMPLOYEE'],
  HR_MANAGER: ['EMPLOYEE'],
  FINANCE_ADMIN: ['FINANCE_MANAGER', 'EMPLOYEE'],
  FINANCE_MANAGER: ['EMPLOYEE'],
  'L&D_MANAGER': ['EMPLOYEE'],
  MANAGER: ['EMPLOYEE'],
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

async function main() {
  const companyCode = (process.env.SEED_PRIMARY_COMPANY_CODE || '').trim().toUpperCase();
  if (!companyCode) {
    throw new Error('Missing SEED_PRIMARY_COMPANY_CODE - run prisma/seed.ts first.');
  }

  const company = await prisma.company.findUnique({ where: { code: companyCode } });
  if (!company) {
    throw new Error(`Company ${companyCode} not found - run \`pnpm db:seed\` first.`);
  }
  const companyId = company.id;

  const roles = await prisma.role.findMany({ where: { companyId: null }, select: { id: true, code: true } });
  const roleIdByCode = new Map(roles.map(role => [role.code, role.id]));
  const missingRoles = [...new Set(PEOPLE.map(p => p.role))].filter(code => !roleIdByCode.has(code));
  if (missingRoles.length > 0) {
    throw new Error(`Missing system roles: ${missingRoles.join(', ')} - run \`pnpm db:seed\` first.`);
  }

  const locationIdByCode = new Map<string, string>();
  for (const location of LOCATIONS) {
    const row = await prisma.location.upsert({
      where: { code_companyId: { code: location.code, companyId } },
      update: { name: location.name, city: location.city, state: location.state, isHeadOffice: location.isHeadOffice },
      create: { ...location, country: 'India', timezone: 'Asia/Kolkata', companyId },
    });
    locationIdByCode.set(location.code, row.id);
  }

  const gradeIdByCode = new Map<string, string>();
  for (const grade of GRADES) {
    const row = await prisma.grade.upsert({
      where: { code_companyId: { code: grade.code, companyId } },
      update: { name: grade.name, level: grade.level },
      create: { ...grade, companyId },
    });
    gradeIdByCode.set(grade.code, row.id);
  }

  const departmentIdByCode = new Map<string, string>();
  for (const department of DEPARTMENTS) {
    const parentId = department.parentCode ? departmentIdByCode.get(department.parentCode) : null;
    const row = await prisma.department.upsert({
      where: { code_companyId: { code: department.code, companyId } },
      update: { name: department.name, parentId },
      create: { code: department.code, name: department.name, parentId, companyId },
    });
    departmentIdByCode.set(department.code, row.id);
  }

  const designationIdByCode = new Map<string, string>();
  for (const designation of DESIGNATIONS) {
    const gradeId = gradeIdByCode.get(designation.gradeCode) ?? null;
    const row = await prisma.designation.upsert({
      where: { code_companyId: { code: designation.code, companyId } },
      update: { name: designation.name, gradeId },
      create: { code: designation.code, name: designation.name, gradeId, companyId },
    });
    designationIdByCode.set(designation.code, row.id);
  }

  const defaultHash = await bcrypt.hash(PASSWORD, 10);
  const employeeIdByCode = new Map<string, string>();
  const credentials: Array<Record<string, string>> = [];

  for (const person of PEOPLE) {
    const email = person.email.toLowerCase();
    // Existing users keep the password prisma/seed.ts gave them; new ones share PASSWORD.
    const password = person.ownPassword?.trim() || PASSWORD;
    const passwordHash = person.ownPassword?.trim() ? await bcrypt.hash(password, 10) : defaultHash;

    const user = await prisma.user.upsert({
      where: { companyId_email: { companyId, email } },
      update: {
        password: passwordHash,
        passwordChangedAt: new Date(),
        passwordHistory: [],
        roleId: roleIdByCode.get(person.role)!,
        isActive: true,
        isVerified: true,
        lockedUntil: null,
        failedLoginAttempts: 0,
      },
      create: {
        email,
        password: passwordHash,
        passwordChangedAt: new Date(),
        passwordHistory: [],
        roleId: roleIdByCode.get(person.role)!,
        companyId,
        isActive: true,
        isVerified: true,
      },
    });

    const mobileWork = `+91900000${person.code.slice(-4)}`;
    const personalEmail = `${person.firstName}.${person.lastName}`.toLowerCase() + '@personal.hrms.test';
    const profile = {
      firstName: person.firstName,
      lastName: person.lastName,
      workEmail: email,
      personalEmail,
      mobileWork,
      departmentId: departmentIdByCode.get(person.dept)!,
      designationId: designationIdByCode.get(person.desig)!,
      gradeId: gradeIdByCode.get(DESIGNATIONS.find(d => d.code === person.desig)!.gradeCode)!,
      locationId: locationIdByCode.get(person.loc)!,
      reportingManagerId: person.managerCode ? employeeIdByCode.get(person.managerCode)! : null,
      userId: user.id,
      employmentType: 'FULL_TIME' as const,
      employmentStatus: 'ACTIVE' as const,
      workMode: 'OFFICE' as const,
      isActive: true,
      // The runtime PrismaService middleware builds these on every write; a raw
      // client bypasses it, so employees would be invisible to directory search.
      ...buildEmployeeContactSearchIndex({ workEmail: email, personalEmail, mobileWork }),
    };

    const employee = await prisma.employee.upsert({
      where: { employeeCode_companyId: { employeeCode: person.existingCode ?? person.code, companyId } },
      update: profile,
      create: { employeeCode: person.code, companyId, dateOfJoining: JOINED, ...profile },
    });
    employeeIdByCode.set(person.code, employee.id);

    credentials.push({
      email,
      password,
      role: person.role,
      title: DESIGNATIONS.find(d => d.code === person.desig)!.name,
      department: DEPARTMENTS.find(d => d.code === person.dept)!.name,
      reportsTo: person.managerCode ? PEOPLE.find(p => p.code === person.managerCode)!.email : '-',
    });
  }

  for (const [departmentCode, employeeCode] of Object.entries(DEPARTMENT_HEADS)) {
    await prisma.department.update({
      where: { id: departmentIdByCode.get(departmentCode)! },
      data: { headId: employeeIdByCode.get(employeeCode)! },
    });
  }

  const settings = asRecord(company.settings);
  const module25 = asRecord(settings.module25);
  await prisma.company.update({
    where: { id: companyId },
    data: {
      settings: {
        ...settings,
        module25: {
          ...module25,
          systemAdministration: {
            ...asRecord(module25.systemAdministration),
            roleHierarchy: ROLE_HIERARCHY,
          },
        },
      },
    },
  });

  console.log(`\nOrg hierarchy seeded into ${company.name} (${companyCode})`);
  console.log(`  ${DEPARTMENTS.length} departments, ${DESIGNATIONS.length} designations, ${GRADES.length} grades, ${LOCATIONS.length} locations, ${PEOPLE.length} employees\n`);
  console.table(credentials);
}

main()
  .catch(error => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
