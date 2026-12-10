export const MATRIX_ROLES = [
  'SUPER_ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'EMPLOYEE',
] as const;

export type MatrixRole = (typeof MATRIX_ROLES)[number];

const defaultOrgPassword = process.env.SEED_ORG_PASSWORD || 'HrmsDev@2026!';

/** Matches prisma/seed-org-hierarchy.ts; honour per-role overrides from .env.local. */
export const MATRIX_ACTORS: Record<
  MatrixRole,
  { email: string; password: string; label: string }
> = {
  SUPER_ADMIN: {
    email: 'admin@local.hrms',
    password: process.env.SEED_SUPER_ADMIN_PASSWORD || defaultOrgPassword,
    label: 'EMP-0001 Local Admin',
  },
  HR_ADMIN: {
    email: 'hr.admin@local.hrms',
    password: process.env.SEED_HR_ADMIN_PASSWORD || defaultOrgPassword,
    label: 'EMP-0002 HR Admin',
  },
  HR_MANAGER: {
    email: 'hr.manager@local.hrms',
    password: defaultOrgPassword,
    label: 'EMP-0006 Priya Nair',
  },
  FINANCE_ADMIN: {
    email: 'finance.admin@local.hrms',
    password: defaultOrgPassword,
    label: 'EMP-0004 Farah Iyer',
  },
  FINANCE_MANAGER: {
    email: 'finance.manager@local.hrms',
    password: defaultOrgPassword,
    label: 'EMP-0008 Manoj Gupta',
  },
  EMPLOYEE: {
    email: 'employee@local.hrms',
    password: defaultOrgPassword,
    label: 'EMP-0010 Rahul Verma',
  },
};

export const SECOND_HR_MANAGER = {
  email: 'hr.manager2@local.hrms',
  password: defaultOrgPassword,
  employeeCode: 'EMP-MATRIX-HR2',
  firstName: 'Matrix',
  lastName: 'HrManager2',
};