/**
 * Live-stack fixtures for the accounts created by
 * `backend/prisma/seed.ts` + `backend/prisma/seed-org-hierarchy.ts` (see
 * backend/docs/LOCAL_SETUP.md). These already exist in the running dev database,
 * so specs using them need no seeding step and exercise the real org hierarchy
 * (departments, grades, designations, reporting tree) rather than a flat fixture.
 */
export const LOCAL_SEED_DEFAULT_PASSWORD = 'HrmsDev@2026!';

export type LocalSeedRoleCode =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'HR_ADMIN'
  | 'HR_MANAGER'
  | 'MANAGER'
  | 'EMPLOYEE'
  | 'FINANCE_ADMIN'
  | 'FINANCE_MANAGER'
  | 'L&D_MANAGER';

export type LocalSeedAccount = {
  employeeCode: string;
  email: string;
  password: string;
  role: LocalSeedRoleCode;
  firstName: string;
  lastName: string;
  department: string;
  designation: string;
  location: string;
  /** Reporting manager's email, or null for the top of the tree. */
  managerEmail: string | null;
};

/** Ordered managers-first, mirroring the PEOPLE list in seed-org-hierarchy.ts. */
export const LOCAL_SEED_ACCOUNTS: readonly LocalSeedAccount[] = [
  { employeeCode: 'EMP-0001', email: 'admin@local.hrms', password: 'LocalAdminPass2026!', role: 'SUPER_ADMIN', firstName: 'Local', lastName: 'Admin', department: 'Corporate', designation: 'Chief Executive Officer', location: 'Bengaluru HQ', managerEmail: null },
  { employeeCode: 'EMP-0002', email: 'hr.admin@local.hrms', password: 'LocalHrAdminPass2026!', role: 'HR_ADMIN', firstName: 'HR', lastName: 'Admin', department: 'Human Resources', designation: 'Head of Human Resources', location: 'Bengaluru HQ', managerEmail: 'admin@local.hrms' },
  { employeeCode: 'EMP-0003', email: 'sysadmin@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'ADMIN', firstName: 'Sysa', lastName: 'Admin', department: 'Corporate', designation: 'System Administrator', location: 'Bengaluru HQ', managerEmail: 'admin@local.hrms' },
  { employeeCode: 'EMP-0004', email: 'finance.admin@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'FINANCE_ADMIN', firstName: 'Farah', lastName: 'Iyer', department: 'Finance', designation: 'Head of Finance', location: 'Bengaluru HQ', managerEmail: 'admin@local.hrms' },
  { employeeCode: 'EMP-0005', email: 'eng.manager@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'MANAGER', firstName: 'Dev', lastName: 'Rao', department: 'Engineering', designation: 'Engineering Manager', location: 'Bengaluru HQ', managerEmail: 'admin@local.hrms' },
  { employeeCode: 'EMP-0006', email: 'hr.manager@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'HR_MANAGER', firstName: 'Priya', lastName: 'Nair', department: 'Human Resources', designation: 'HR Manager', location: 'Bengaluru HQ', managerEmail: 'hr.admin@local.hrms' },
  { employeeCode: 'EMP-0007', email: 'ld.manager@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'L&D_MANAGER', firstName: 'Leena', lastName: 'Desai', department: 'Learning & Development', designation: 'Learning & Development Manager', location: 'Bengaluru HQ', managerEmail: 'hr.admin@local.hrms' },
  { employeeCode: 'EMP-0008', email: 'finance.manager@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'FINANCE_MANAGER', firstName: 'Manoj', lastName: 'Gupta', department: 'Finance', designation: 'Finance Manager', location: 'Bengaluru HQ', managerEmail: 'finance.admin@local.hrms' },
  { employeeCode: 'EMP-0009', email: 'platform.lead@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'MANAGER', firstName: 'Ananya', lastName: 'Sharma', department: 'Platform Engineering', designation: 'Senior Software Engineer', location: 'Bengaluru HQ', managerEmail: 'eng.manager@local.hrms' },
  { employeeCode: 'EMP-0010', email: 'employee@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'EMPLOYEE', firstName: 'Rahul', lastName: 'Verma', department: 'Platform Engineering', designation: 'Software Engineer', location: 'Bengaluru HQ', managerEmail: 'platform.lead@local.hrms' },
  { employeeCode: 'EMP-0011', email: 'employee2@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'EMPLOYEE', firstName: 'Sneha', lastName: 'Kulkarni', department: 'Platform Engineering', designation: 'Software Engineer', location: 'Pune Office', managerEmail: 'platform.lead@local.hrms' },
  { employeeCode: 'EMP-0012', email: 'qa.engineer@local.hrms', password: LOCAL_SEED_DEFAULT_PASSWORD, role: 'EMPLOYEE', firstName: 'Imran', lastName: 'Sheikh', department: 'Quality Assurance', designation: 'QA Engineer', location: 'Pune Office', managerEmail: 'eng.manager@local.hrms' },
];

/** One representative account per role code, for role-matrix sweeps. */
export const LOCAL_SEED_BY_ROLE = LOCAL_SEED_ACCOUNTS.reduce(
  (acc, account) => {
    if (!acc[account.role]) acc[account.role] = account;
    return acc;
  },
  {} as Record<LocalSeedRoleCode, LocalSeedAccount>
);

export const LOCAL_SEED_ROLE_CODES = Object.keys(
  LOCAL_SEED_BY_ROLE
) as readonly LocalSeedRoleCode[];

export const accountByEmail = (email: string): LocalSeedAccount => {
  const found = LOCAL_SEED_ACCOUNTS.find(account => account.email === email);
  if (!found) throw new Error(`Unknown local-seed account: ${email}`);
  return found;
};

/**
 * Owner (DIRECT_URL) connection, so specs can assert on rows the RLS-enforced
 * runtime role would hide. Reuses the client the live-coverage helper already
 * builds. Run playwright through `node run-with-env-local.cjs` from backend/ so
 * DIRECT_URL is populated.
 */
export { prisma } from './live-coverage';
