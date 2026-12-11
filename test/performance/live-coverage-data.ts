import { existsSync, readFileSync } from 'fs';
import * as path from 'path';
import Redis from 'ioredis';
import bcrypt from 'bcrypt';

const loadEnvFile = (filePath: string) => {
  if (!existsSync(filePath)) {
    return;
  }

  const contents = readFileSync(filePath, 'utf8');
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    process.env[key] = line.slice(separatorIndex + 1).trim();
  }
};

loadEnvFile(path.resolve(__dirname, '../../.env.local'));
loadEnvFile(path.resolve(__dirname, '../../.env'));

// Prisma Client reads DATABASE_URL when this module loads, so it stays a require
// after the env files above. A static import would run first.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prismaClient = require('@prisma/client') as typeof import('@prisma/client');
const {
  AttendanceStatus,
  BenefitCategory,
  BenefitEnrollmentStatus,
  CalculationType,
  ComponentType,
  MilestoneStatus,
  MilestoneType,
  OnboardingStatus,
  PrismaClient,
  ProjectLifecycleStatus,
  ProjectTaskPriority,
  ProjectTaskStatus,
  SalaryStructureType,
  TaskAssigneeType,
  TaskStatus,
  TaxRegime,
} = prismaClient;

export const prisma = new PrismaClient();

const RATE_LIMIT_REDIS_PREFIX =
  String(process.env.RATE_LIMIT_REDIS_PREFIX || 'hrms:rate-limit').trim() || 'hrms:rate-limit';

const getCurrentFinancialYear = () => {
  const now = new Date();
  const year = now.getUTCFullYear();
  return now.getUTCMonth() >= 3 ? `${year}-${String(year + 1).slice(-2)}` : `${year - 1}-${String(year).slice(-2)}`;
};

const getFinancialYearStart = (financialYear: string) => {
  const startYear = Number(financialYear.split('-')[0]);
  return new Date(Date.UTC(startYear, 3, 1));
};

export const LIVE_COVERAGE_PASSWORD = 'LiveE2ePassword123!';
export const LIVE_COVERAGE_ROLE_CODES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
] as const;
export type LiveCoverageRoleCode = (typeof LIVE_COVERAGE_ROLE_CODES)[number];
export const LIVE_COVERAGE_COMPANY_ID = '91111111-1111-4111-8111-111111111111';
export const LIVE_COVERAGE_GRADE_ID = '92222222-2222-4222-8222-222222222222';
export const LIVE_COVERAGE_DEPARTMENT_ID = '93333333-3333-4333-8333-333333333333';
export const LIVE_COVERAGE_DESIGNATION_ID = '94444444-4444-4444-8444-444444444444';
export const LIVE_COVERAGE_LOCATION_ID = '95555555-5555-4555-8555-555555555555';
export const LIVE_COVERAGE_DIVISION_ID = '96666666-6666-4666-8666-666666666666';
export const LIVE_COVERAGE_ADMIN_USER_ID = '97777777-7777-4777-8777-777777777777';
export const LIVE_COVERAGE_ADMIN_EMPLOYEE_ID = '98888888-8888-4888-8888-888888888888';
export const LIVE_COVERAGE_EMPLOYEE_USER_ID = '99999999-9999-4999-8999-999999999999';
export const LIVE_COVERAGE_EMPLOYEE_ID = '9aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const LIVE_COVERAGE_ASSIGNABLE_EMPLOYEE_ID = 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const LIVE_COVERAGE_ASSIGNABLE_EMPLOYEE_CODE = 'E2EASN01';
export const LIVE_COVERAGE_ASSIGNABLE_EMPLOYEE_NAME = 'E2E Assignable User';
export const LIVE_COVERAGE_TEMPLATE_ID = '9bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const LIVE_COVERAGE_TEMPLATE_TASK_ID = '9ccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const LIVE_COVERAGE_ONBOARDING_ID = '9ddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const LIVE_COVERAGE_ONBOARDING_TASK_ID = '9eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID = '9fffffff-ffff-4fff-8fff-ffffffffffff';
export const LIVE_COVERAGE_ONBOARDING_POLICY_ID = 'a1111111-1111-4111-8111-111111111111';
export const LIVE_COVERAGE_ONBOARDING_FORM_ID = 'a2222222-2222-4222-8222-222222222222';
export const LIVE_COVERAGE_ONBOARDING_MILESTONE_ID = 'a3333333-3333-4333-8333-333333333333';
export const LIVE_COVERAGE_ONBOARDING_FEEDBACK_ID = 'a4444444-4444-4444-8444-444444444444';
export const LIVE_COVERAGE_PROJECT_ID = 'a5555555-5555-4555-8555-555555555555';
export const LIVE_COVERAGE_PROJECT_TASK_ID = 'a6666666-6666-4666-8666-666666666666';
export const LIVE_COVERAGE_TIMESHEET_ID = 'a7777777-7777-4777-8777-777777777777';
export const LIVE_COVERAGE_BENEFIT_PLAN_ID = 'a8888888-8888-4888-8888-888888888888';
export const LIVE_COVERAGE_BENEFIT_ENROLLMENT_ID = 'a9999999-9999-4999-8999-999999999999';
export const LIVE_COVERAGE_SALARY_COMPONENT_ID = 'e1111111-1111-4111-8111-111111111111';
export const LIVE_COVERAGE_SALARY_STRUCTURE_ID = 'e2222222-2222-4222-8222-222222222222';
export const LIVE_COVERAGE_SALARY_STRUCTURE_COMPONENT_ID =
  'e3333333-3333-4333-8333-333333333333';

export const LIVE_COVERAGE_ADMIN_EMAIL = 'e2e.hr.admin@local.hrms.test';
export const LIVE_COVERAGE_EMPLOYEE_EMAIL = 'e2e.employee@local.hrms.test';
export const LIVE_COVERAGE_USERS: Record<
  LiveCoverageRoleCode,
  {
    userId: string;
    employeeId: string;
    email: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  }
> = {
  SUPER_ADMIN: {
    userId: 'c1111111-1111-4111-8111-111111111111',
    employeeId: 'd1111111-1111-4111-8111-111111111111',
    email: 'e2e.super.admin@local.hrms.test',
    employeeCode: 'E2ESUP01',
    firstName: 'E2E',
    lastName: 'Super Admin',
  },
  ADMIN: {
    userId: 'c2222222-2222-4222-8222-222222222222',
    employeeId: 'd2222222-2222-4222-8222-222222222222',
    email: 'e2e.admin@local.hrms.test',
    employeeCode: 'E2EADM02',
    firstName: 'E2E',
    lastName: 'Admin',
  },
  HR_ADMIN: {
    userId: LIVE_COVERAGE_ADMIN_USER_ID,
    employeeId: LIVE_COVERAGE_ADMIN_EMPLOYEE_ID,
    email: LIVE_COVERAGE_ADMIN_EMAIL,
    employeeCode: 'E2EADM01',
    firstName: 'E2E',
    lastName: 'HR Admin',
  },
  HR_MANAGER: {
    userId: 'c4444444-4444-4444-8444-444444444444',
    employeeId: 'd4444444-4444-4444-8444-444444444444',
    email: 'e2e.hr.manager@local.hrms.test',
    employeeCode: 'E2EHRM01',
    firstName: 'E2E',
    lastName: 'HR Manager',
  },
  MANAGER: {
    userId: 'c5555555-5555-4555-8555-555555555555',
    employeeId: 'd5555555-5555-4555-8555-555555555555',
    email: 'e2e.manager@local.hrms.test',
    employeeCode: 'E2EMGR01',
    firstName: 'E2E',
    lastName: 'Manager',
  },
  EMPLOYEE: {
    userId: LIVE_COVERAGE_EMPLOYEE_USER_ID,
    employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
    email: LIVE_COVERAGE_EMPLOYEE_EMAIL,
    employeeCode: 'E2EEMP01',
    firstName: 'E2E',
    lastName: 'Employee User',
  },
  FINANCE_ADMIN: {
    userId: 'c7777777-7777-4777-8777-777777777777',
    employeeId: 'd7777777-7777-4777-8777-777777777777',
    email: 'e2e.finance.admin@local.hrms.test',
    employeeCode: 'E2EFNA01',
    firstName: 'E2E',
    lastName: 'Finance Admin',
  },
  FINANCE_MANAGER: {
    userId: 'c8888888-8888-4888-8888-888888888888',
    employeeId: 'd8888888-8888-4888-8888-888888888888',
    email: 'e2e.finance.manager@local.hrms.test',
    employeeCode: 'E2EFNM01',
    firstName: 'E2E',
    lastName: 'Finance Manager',
  },
  'L&D_MANAGER': {
    userId: 'c9999999-9999-4999-8999-999999999999',
    employeeId: 'd9999999-9999-4999-8999-999999999999',
    email: 'e2e.learning.manager@local.hrms.test',
    employeeCode: 'E2ELND01',
    firstName: 'E2E',
    lastName: 'Learning Manager',
  },
};
export const LIVE_COVERAGE_TEMPLATE_NAME = 'E2E Welcome Template';
export const LIVE_COVERAGE_PROJECT_NAME = 'E2E Delivery Platform';
export const LIVE_COVERAGE_PLAN_NAME = 'E2E Wellness Plan';
export const LIVE_COVERAGE_EMPLOYEE_NAME = 'E2E Employee User';
export const LIVE_COVERAGE_ONBOARDING_WELCOME = 'Welcome aboard to the live onboarding flow.';
export const LIVE_COVERAGE_PROJECT_TASK_NAME = 'Launch backend integration';

const buildPermissionCodes = (modules: string[], actions: string[]) =>
  modules.flatMap(moduleKey => actions.map(action => `${moduleKey}:${action}`));

const HR_ADMIN_PERMISSION_CODES = [
  ...buildPermissionCodes(
    [
      'attendance',
      'benefits',
      'employees',
      'leaves',
      'onboarding',
      'onboarding-templates',
      'payroll',
      'projects',
    ],
    ['read']
  ),
  'employees:create',
  'employees:update',
  'employees:delete',
  'onboarding:update',
];

const EMPLOYEE_PERMISSION_CODES = [
  ...buildPermissionCodes(
    ['attendance', 'benefits', 'employees', 'leaves', 'onboarding', 'payroll', 'projects'],
    ['read']
  ),
  'onboarding:update',
];

const HR_PERMISSION_CODES = [
  ...buildPermissionCodes(
    [
      'admin-config',
      'attendance',
      'benefits',
      'departments',
      'designations',
      'divisions',
      'employees',
      'grades',
      'leaves',
      'locations',
      'onboarding',
      'onboarding-templates',
      'performance-reviews',
      'projects',
      'roles',
      'training',
      'users',
    ],
    ['create', 'read', 'update', 'delete']
  ),
];

const MANAGER_PERMISSION_CODES = [
  ...buildPermissionCodes(
    [
      'attendance',
      'employees',
      'feedback',
      'goals',
      'leaves',
      'one-on-ones',
      'overtime',
      'performance-reviews',
      'projects',
      'regularizations',
      'wfh-requests',
    ],
    ['read', 'update']
  ),
];

const FINANCE_PERMISSION_CODES = buildPermissionCodes(
  ['advances', 'corporate-cards', 'expenses', 'payroll', 'reimbursements'],
  ['create', 'read', 'update', 'delete']
);

const FINANCE_READ_PERMISSION_CODES = buildPermissionCodes(
  ['advances', 'corporate-cards', 'expenses', 'payroll', 'reimbursements'],
  ['read']
);

const LEARNING_PERMISSION_CODES = buildPermissionCodes(
  ['certifications', 'courses', 'learning-analytics', 'learning-paths', 'skills', 'training'],
  ['create', 'read', 'update', 'delete']
);

const LIVE_COVERAGE_ROLE_IDS: Record<LiveCoverageRoleCode, string> = {
  SUPER_ADMIN: 'ab333333-3333-4333-8333-333333333333',
  ADMIN: 'ab444444-4444-4444-8444-444444444444',
  HR_ADMIN: 'ab111111-1111-4111-8111-111111111111',
  HR_MANAGER: 'ab555555-5555-4555-8555-555555555555',
  MANAGER: 'ab666666-6666-4666-8666-666666666666',
  EMPLOYEE: 'ab222222-2222-4222-8222-222222222222',
  FINANCE_ADMIN: 'ab777777-7777-4777-8777-777777777777',
  FINANCE_MANAGER: 'ab888888-8888-4888-8888-888888888888',
  'L&D_MANAGER': 'ab999999-9999-4999-8999-999999999999',
};

const LIVE_COVERAGE_ROLE_NAMES: Record<LiveCoverageRoleCode, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  HR_ADMIN: 'HR Admin',
  HR_MANAGER: 'HR Manager',
  MANAGER: 'Manager',
  EMPLOYEE: 'Employee',
  FINANCE_ADMIN: 'Finance Admin',
  FINANCE_MANAGER: 'Finance Manager',
  'L&D_MANAGER': 'L&D Manager',
};

const createRedisClient = () => {
  const redisUrl = String(process.env.REDIS_URL || '').trim();
  if (redisUrl) {
    return new Redis(redisUrl, {
      connectTimeout: 500,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
  }

  const redisHost = String(process.env.REDIS_HOST || '').trim();
  if (!redisHost) {
    return null;
  }

  const redisPort = Number(process.env.REDIS_PORT || 6379);
  const redisDb = Number(process.env.REDIS_DB || 0);
  const redisPassword = String(process.env.REDIS_PASSWORD || '').trim();

  return new Redis({
    host: redisHost,
    port: Number.isFinite(redisPort) ? redisPort : 6379,
    db: Number.isFinite(redisDb) ? redisDb : 0,
    password: redisPassword || undefined,
    connectTimeout: 500,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
};

const waitForRedisReady = async (redis: Redis) => {
  if (redis.status === 'ready') {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for Redis test cleanup client to become ready'));
    }, 2_000);

    const cleanup = () => {
      clearTimeout(timeout);
      redis.off('ready', onReady);
      redis.off('error', onError);
    };

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    redis.once('ready', onReady);
    redis.once('error', onError);
  });
};

export const resetLiveCoverageRateLimits = async () => {
  const redis = createRedisClient();
  if (!redis) {
    return;
  }

  try {
    await waitForRedisReady(redis);
    const authKeys = await redis.keys(`${RATE_LIMIT_REDIS_PREFIX}:auth:*`);
    if (authKeys.length > 0) {
      await redis.del(...authKeys);
    }
  } finally {
    await redis.quit().catch(() => undefined);
  }
};

const ensureSystemRole = async (id: string, code: string, name: string) => {
  const existing = await prisma.role.findFirst({
    where: { code, companyId: null },
    select: { id: true },
  });

  if (existing) {
    return existing.id;
  }

  const created = await prisma.role.create({
    data: {
      id,
      code,
      name,
      description: `${name} role for live coverage`,
      isSystem: true,
      companyId: null,
    },
    select: { id: true },
  });

  return created.id;
};

const ensureRolePermissions = async (roleId: string, permissionCodes: string[]) => {
  const normalizedPermissionCodes = Array.from(
    new Set(permissionCodes.map(code => code.trim().toLowerCase()).filter(code => code.length > 0))
  );

  if (normalizedPermissionCodes.length === 0) {
    return;
  }

  const permissions = await prisma.permission.findMany({
    where: {
      code: {
        in: normalizedPermissionCodes,
      },
    },
    select: {
      id: true,
      code: true,
    },
  });

  if (permissions.length !== normalizedPermissionCodes.length) {
    const resolvedCodes = new Set(permissions.map(permission => permission.code));
    const missingCodes = normalizedPermissionCodes.filter(code => !resolvedCodes.has(code));
    throw new Error(
      `Missing required permissions for live coverage seed: ${missingCodes.join(', ')}`
    );
  }

  await prisma.rolePermission.createMany({
    data: permissions.map(permission => ({
      roleId,
      permissionId: permission.id,
    })),
    skipDuplicates: true,
  });
};

export const cleanupLiveCoverageData = async () => {
  const userIds = LIVE_COVERAGE_ROLE_CODES.map(roleCode => LIVE_COVERAGE_USERS[roleCode].userId);
  const employeeIds = LIVE_COVERAGE_ROLE_CODES.map(
    roleCode => LIVE_COVERAGE_USERS[roleCode].employeeId
  );
  await prisma.refreshToken.deleteMany({
    where: {
      userId: {
        in: userIds,
      },
    },
  });
  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        { userId: { in: userIds } },
        { companyId: LIVE_COVERAGE_COMPANY_ID },
      ],
    },
  });

  await prisma.timesheetEntry.deleteMany({ where: { id: LIVE_COVERAGE_TIMESHEET_ID } });
  await prisma.projectTask.deleteMany({ where: { id: LIVE_COVERAGE_PROJECT_TASK_ID } });
  await prisma.project.deleteMany({ where: { id: LIVE_COVERAGE_PROJECT_ID } });

  await prisma.benefitEnrollment.deleteMany({ where: { id: LIVE_COVERAGE_BENEFIT_ENROLLMENT_ID } });
  await prisma.benefitPlan.deleteMany({ where: { id: LIVE_COVERAGE_BENEFIT_PLAN_ID } });

  await prisma.payslipItem.deleteMany({
    where: {
      payslip: {
        payrollRun: {
          companyId: LIVE_COVERAGE_COMPANY_ID,
        },
      },
    },
  });
  await prisma.payrollAdvanceRecovery.deleteMany({
    where: {
      payrollRun: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.payrollLoanRecovery.deleteMany({
    where: {
      payrollRun: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.payslip.deleteMany({
    where: {
      payrollRun: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.payrollStatutoryFiling.deleteMany({
    where: {
      payrollRun: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.payrollProcessingJob.deleteMany({
    where: {
      payrollRun: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.payrollRun.deleteMany({
    where: {
      companyId: LIVE_COVERAGE_COMPANY_ID,
    },
  });

  await prisma.employeeSalaryComponent.deleteMany({
    where: {
      employeeSalary: {
        employee: {
          companyId: LIVE_COVERAGE_COMPANY_ID,
        },
      },
    },
  });
  await prisma.employeeSalary.deleteMany({
    where: {
      employee: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.salaryStructureComponent.deleteMany({
    where: {
      structure: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
      },
    },
  });
  await prisma.salaryStructure.deleteMany({
    where: {
      companyId: LIVE_COVERAGE_COMPANY_ID,
    },
  });
  await prisma.salaryComponent.deleteMany({
    where: {
      companyId: LIVE_COVERAGE_COMPANY_ID,
    },
  });

  await prisma.onboardingFeedback.deleteMany({
    where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID },
  });
  await prisma.onboardingMilestone.deleteMany({
    where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID },
  });
  await prisma.onboardingFormSubmission.deleteMany({
    where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID },
  });
  await prisma.onboardingPolicyAcknowledgment.deleteMany({
    where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID },
  });
  await prisma.onboardingDocument.deleteMany({
    where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID },
  });
  await prisma.onboardingTask.deleteMany({ where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID } });
  await prisma.onboarding.deleteMany({ where: { id: LIVE_COVERAGE_ONBOARDING_ID } });
  await prisma.onboardingTemplateTask.deleteMany({ where: { id: LIVE_COVERAGE_TEMPLATE_TASK_ID } });
  await prisma.onboardingTemplate.deleteMany({ where: { id: LIVE_COVERAGE_TEMPLATE_ID } });

  await prisma.user.deleteMany({
    where: {
      id: {
        in: userIds,
      },
    },
  });
  await prisma.user.deleteMany({
    where: {
      companyId: LIVE_COVERAGE_COMPANY_ID,
    },
  });
  await prisma.employee.deleteMany({
    where: {
      id: {
        in: employeeIds,
      },
    },
  });
  await prisma.employee.deleteMany({
    where: {
      companyId: LIVE_COVERAGE_COMPANY_ID,
    },
  });
  await prisma.designation.deleteMany({ where: { id: LIVE_COVERAGE_DESIGNATION_ID } });
  await prisma.department.deleteMany({ where: { id: LIVE_COVERAGE_DEPARTMENT_ID } });
  await prisma.location.deleteMany({ where: { id: LIVE_COVERAGE_LOCATION_ID } });
  await prisma.division.deleteMany({ where: { id: LIVE_COVERAGE_DIVISION_ID } });
  await prisma.grade.deleteMany({ where: { id: LIVE_COVERAGE_GRADE_ID } });
  await prisma.company.deleteMany({ where: { id: LIVE_COVERAGE_COMPANY_ID } });
};

export const seedLiveCoverageData = async () => {
  await resetLiveCoverageRateLimits();
  const roleIds = {} as Record<LiveCoverageRoleCode, string>;
  for (const roleCode of LIVE_COVERAGE_ROLE_CODES) {
    roleIds[roleCode] = await ensureSystemRole(
      LIVE_COVERAGE_ROLE_IDS[roleCode],
      roleCode,
      LIVE_COVERAGE_ROLE_NAMES[roleCode]
    );
  }
  const allPermissionCodes = (
    await prisma.permission.findMany({
      select: { code: true },
    })
  ).map(permission => permission.code);
  const baselineEmployeeReadPermissionCodes = allPermissionCodes.filter(code =>
    code.endsWith(':read')
  );
  const withBaselineEmployeeRead = (permissionCodes: string[]) =>
    Array.from(new Set([...permissionCodes, ...baselineEmployeeReadPermissionCodes]));

  await ensureRolePermissions(roleIds.SUPER_ADMIN, allPermissionCodes);
  await ensureRolePermissions(roleIds.ADMIN, allPermissionCodes);
  await ensureRolePermissions(
    roleIds.HR_ADMIN,
    withBaselineEmployeeRead([...HR_ADMIN_PERMISSION_CODES, ...HR_PERMISSION_CODES])
  );
  await ensureRolePermissions(roleIds.HR_MANAGER, withBaselineEmployeeRead(HR_PERMISSION_CODES));
  await ensureRolePermissions(roleIds.MANAGER, withBaselineEmployeeRead(MANAGER_PERMISSION_CODES));
  await ensureRolePermissions(roleIds.EMPLOYEE, withBaselineEmployeeRead(EMPLOYEE_PERMISSION_CODES));
  await ensureRolePermissions(
    roleIds.FINANCE_ADMIN,
    withBaselineEmployeeRead(FINANCE_PERMISSION_CODES)
  );
  await ensureRolePermissions(
    roleIds.FINANCE_MANAGER,
    withBaselineEmployeeRead(FINANCE_READ_PERMISSION_CODES)
  );
  await ensureRolePermissions(
    roleIds['L&D_MANAGER'],
    withBaselineEmployeeRead(LEARNING_PERMISSION_CODES)
  );
  const passwordHash = await bcrypt.hash(LIVE_COVERAGE_PASSWORD, 10);

  await cleanupLiveCoverageData();

  await prisma.company.create({
    data: {
      id: LIVE_COVERAGE_COMPANY_ID,
      name: 'Live Browser E2E Company',
      code: 'LIVE_WEB_E2E',
      currency: 'USD',
      settings: {
        module25: {
          systemAdministration: {
            securityPolicy: {
              sessionTimeoutMinutes: 60,
              concurrentSessionLimit: 50,
            },
            roleHierarchy: {
              ADMIN: ['EMPLOYEE'],
              HR_ADMIN: ['EMPLOYEE'],
              HR_MANAGER: ['EMPLOYEE'],
              MANAGER: ['EMPLOYEE'],
              FINANCE_ADMIN: ['EMPLOYEE'],
              FINANCE_MANAGER: ['FINANCE_ADMIN', 'EMPLOYEE'],
              'L&D_MANAGER': ['MANAGER', 'EMPLOYEE'],
            },
          },
        },
      },
    },
  });

  const financialYear = getCurrentFinancialYear();
  const effectiveFrom = getFinancialYearStart(financialYear);
  await prisma.taxSlab.createMany({
    data: [
      {
        financialYear,
        regime: TaxRegime.OLD_REGIME,
        minIncome: 0,
        maxIncome: 250000,
        taxRate: 0,
        baseTax: 0,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.OLD_REGIME,
        minIncome: 250000,
        maxIncome: 500000,
        taxRate: 0.05,
        baseTax: 0,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.OLD_REGIME,
        minIncome: 500000,
        maxIncome: 1000000,
        taxRate: 0.2,
        baseTax: 12500,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.OLD_REGIME,
        minIncome: 1000000,
        maxIncome: null,
        taxRate: 0.3,
        baseTax: 112500,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 0,
        maxIncome: 300000,
        taxRate: 0,
        baseTax: 0,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 300000,
        maxIncome: 600000,
        taxRate: 0.05,
        baseTax: 0,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 600000,
        maxIncome: 900000,
        taxRate: 0.1,
        baseTax: 15000,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 900000,
        maxIncome: 1200000,
        taxRate: 0.15,
        baseTax: 45000,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 1200000,
        maxIncome: 1500000,
        taxRate: 0.2,
        baseTax: 90000,
        cessRate: 0.04,
        effectiveFrom,
      },
      {
        financialYear,
        regime: TaxRegime.NEW_REGIME,
        minIncome: 1500000,
        maxIncome: null,
        taxRate: 0.3,
        baseTax: 150000,
        cessRate: 0.04,
        effectiveFrom,
      },
    ],
    skipDuplicates: true,
  });

  await prisma.professionalTax.createMany({
    data: [
      {
        state: 'Karnataka',
        salaryFrom: 0,
        salaryTo: 14999,
        monthlyTax: 0,
        annualTax: 0,
        effectiveFrom,
      },
      {
        state: 'Karnataka',
        salaryFrom: 15000,
        salaryTo: 999999999,
        monthlyTax: 200,
        annualTax: 2400,
        effectiveFrom,
      },
    ],
    skipDuplicates: true,
  });

  await prisma.grade.create({
    data: {
      id: LIVE_COVERAGE_GRADE_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-GRD-1',
      name: 'E2E Grade 1',
      level: 1,
    },
  });

  await prisma.department.create({
    data: {
      id: LIVE_COVERAGE_DEPARTMENT_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-ENG',
      name: 'E2E Engineering',
    },
  });

  await prisma.designation.create({
    data: {
      id: LIVE_COVERAGE_DESIGNATION_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-SWE',
      name: 'E2E Software Engineer',
      gradeId: LIVE_COVERAGE_GRADE_ID,
    },
  });

  await prisma.location.create({
    data: {
      id: LIVE_COVERAGE_LOCATION_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-BLR',
      name: 'E2E Bengaluru',
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      timezone: 'Asia/Kolkata',
    },
  });

  await prisma.division.create({
    data: {
      id: LIVE_COVERAGE_DIVISION_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-PRODUCT',
      name: 'E2E Product',
    },
  });

  for (const roleCode of LIVE_COVERAGE_ROLE_CODES) {
    const fixture = LIVE_COVERAGE_USERS[roleCode];
    await prisma.user.create({
      data: {
        id: fixture.userId,
        companyId: LIVE_COVERAGE_COMPANY_ID,
        email: fixture.email,
        password: passwordHash,
        isActive: true,
        isVerified: true,
        roleId: roleIds[roleCode],
      },
    });
  }

  const managerByRole: Partial<Record<LiveCoverageRoleCode, LiveCoverageRoleCode>> = {
    ADMIN: 'SUPER_ADMIN',
    HR_ADMIN: 'SUPER_ADMIN',
    HR_MANAGER: 'HR_ADMIN',
    MANAGER: 'HR_ADMIN',
    EMPLOYEE: 'MANAGER',
    FINANCE_ADMIN: 'SUPER_ADMIN',
    FINANCE_MANAGER: 'FINANCE_ADMIN',
    'L&D_MANAGER': 'HR_ADMIN',
  };

  for (const [index, roleCode] of LIVE_COVERAGE_ROLE_CODES.entries()) {
    const fixture = LIVE_COVERAGE_USERS[roleCode];
    const managerRole = managerByRole[roleCode];
    await prisma.employee.create({
      data: {
        id: fixture.employeeId,
        userId: fixture.userId,
        companyId: LIVE_COVERAGE_COMPANY_ID,
        employeeCode: fixture.employeeCode,
        firstName: fixture.firstName,
        lastName: fixture.lastName,
        workEmail: fixture.email,
        personalEmail: `${roleCode.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@personal.hrms.test`,
        mobileWork: `+155500000${String(index + 1).padStart(2, '0')}`,
        departmentId: LIVE_COVERAGE_DEPARTMENT_ID,
        designationId: LIVE_COVERAGE_DESIGNATION_ID,
        locationId: LIVE_COVERAGE_LOCATION_ID,
        divisionId: LIVE_COVERAGE_DIVISION_ID,
        gradeId: LIVE_COVERAGE_GRADE_ID,
        reportingManagerId: managerRole
          ? LIVE_COVERAGE_USERS[managerRole].employeeId
          : undefined,
        dateOfJoining: new Date('2026-01-05'),
      },
    });
  }

  await prisma.employee.create({
    data: {
      id: LIVE_COVERAGE_ASSIGNABLE_EMPLOYEE_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      employeeCode: LIVE_COVERAGE_ASSIGNABLE_EMPLOYEE_CODE,
      firstName: 'E2E',
      lastName: 'Assignable User',
      personalEmail: 'e2e.assignable@personal.hrms.test',
      mobileWork: '+15550000100',
      departmentId: LIVE_COVERAGE_DEPARTMENT_ID,
      designationId: LIVE_COVERAGE_DESIGNATION_ID,
      locationId: LIVE_COVERAGE_LOCATION_ID,
      divisionId: LIVE_COVERAGE_DIVISION_ID,
      gradeId: LIVE_COVERAGE_GRADE_ID,
      reportingManagerId: LIVE_COVERAGE_ADMIN_EMPLOYEE_ID,
      dateOfJoining: new Date('2026-01-05'),
    },
  });

  await prisma.salaryComponent.create({
    data: {
      id: LIVE_COVERAGE_SALARY_COMPONENT_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      name: 'E2E Basic Salary',
      code: 'E2E_BASIC',
      componentType: ComponentType.EARNING,
      calculationType: CalculationType.FIXED,
      isTaxable: true,
      isPFApplicable: true,
      isESIApplicable: true,
      isPTApplicable: true,
      displayOrder: 1,
      showInPayslip: true,
      isActive: true,
    },
  });

  await prisma.salaryStructure.create({
    data: {
      id: LIVE_COVERAGE_SALARY_STRUCTURE_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      name: 'E2E Standard Salary',
      code: 'E2E_STD',
      structureType: SalaryStructureType.CUSTOM,
      effectiveFrom: new Date('2026-01-01'),
      isDefault: true,
      isActive: true,
    },
  });

  await prisma.salaryStructureComponent.create({
    data: {
      id: LIVE_COVERAGE_SALARY_STRUCTURE_COMPONENT_ID,
      structureId: LIVE_COVERAGE_SALARY_STRUCTURE_ID,
      componentId: LIVE_COVERAGE_SALARY_COMPONENT_ID,
      calculationType: CalculationType.FIXED,
      fixedAmount: '5000',
    },
  });

  for (const [index, roleCode] of LIVE_COVERAGE_ROLE_CODES.entries()) {
    const employeeSalary = await prisma.employeeSalary.create({
      data: {
        employeeId: LIVE_COVERAGE_USERS[roleCode].employeeId,
        structureId: LIVE_COVERAGE_SALARY_STRUCTURE_ID,
        annualCTC: '60000',
        monthlyGross: '5000',
        monthlyNet: '5000',
        effectiveFrom: new Date('2026-01-01'),
        revisionReason: 'Live browser certification fixture',
        isCurrent: true,
      },
    });
    await prisma.employeeSalaryComponent.create({
      data: {
        employeeSalaryId: employeeSalary.id,
        componentId: LIVE_COVERAGE_SALARY_COMPONENT_ID,
        monthlyAmount: String(5000 + index),
        annualAmount: String((5000 + index) * 12),
      },
    });
  }

  const attendanceRows = LIVE_COVERAGE_ROLE_CODES.flatMap(roleCode => {
    const employeeId = LIVE_COVERAGE_USERS[roleCode].employeeId;
    return Array.from({ length: 31 }, (_, dayIndex) => ({
      employeeId,
      date: new Date(Date.UTC(2026, 4, dayIndex + 1)),
      status: AttendanceStatus.PRESENT,
      totalWorkingMinutes: 480,
      remarks: 'Seeded for payroll lifecycle certification',
    }));
  });

  await prisma.attendance.createMany({
    data: attendanceRows,
    skipDuplicates: true,
  });

  await prisma.employeeStatutoryProfile.create({
    data: {
      employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      pfNumber: 'PF-E2E-0001',
      uanNumber: '100200300400',
      esiIpNumber: 'ESI-E2E-0001',
      ptRegistrationNumber: 'PT-E2E-0001',
      lwfRegistrationNumber: 'LWF-E2E-0001',
      pfRegisteredAt: new Date('2026-03-10'),
      esiRegisteredAt: new Date('2026-03-10'),
      remarks: 'Live coverage statutory profile',
    },
  });

  await prisma.onboardingTemplate.create({
    data: {
      id: LIVE_COVERAGE_TEMPLATE_ID,
      name: LIVE_COVERAGE_TEMPLATE_NAME,
      description: 'Template used by the live browser E2E flow',
      durationDays: 90,
      departmentId: LIVE_COVERAGE_DEPARTMENT_ID,
      designationId: LIVE_COVERAGE_DESIGNATION_ID,
      welcomePageContent: LIVE_COVERAGE_ONBOARDING_WELCOME,
      companyInformation: 'Our company ships end-to-end HR workflows without placeholder data.',
      teamIntroduction: 'You will work with the E2E Product and Engineering teams.',
      formSchema: [
        {
          formType: 'Tax Declaration',
          fieldKey: 'panNumber',
          label: 'PAN Number',
          inputType: 'text',
          required: true,
        },
      ],
      policyDocuments: ['Code of Conduct'],
      requiredDocuments: [
        {
          documentType: 'ID_PROOF',
          documentName: 'Government ID',
          isRequired: true,
        },
      ],
      isDefault: true,
      isActive: true,
    },
  });

  await prisma.onboardingTemplateTask.create({
    data: {
      id: LIVE_COVERAGE_TEMPLATE_TASK_ID,
      templateId: LIVE_COVERAGE_TEMPLATE_ID,
      title: 'Submit identification proof',
      description: 'Upload government-issued identification before day one.',
      category: 'Documentation',
      assigneeType: TaskAssigneeType.EMPLOYEE,
      dueDay: 1,
      isRequired: true,
      displayOrder: 1,
    },
  });

  await prisma.onboarding.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_ID,
      employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      templateId: LIVE_COVERAGE_TEMPLATE_ID,
      status: OnboardingStatus.IN_PROGRESS,
      startDate: new Date('2026-03-10'),
      expectedEndDate: new Date('2026-06-08'),
      completionPercentage: 42,
      notes: 'Live onboarding record for strict browser verification.',
    },
  });

  await prisma.onboardingTask.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_TASK_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      title: 'Submit identification proof',
      description: 'Upload government-issued identification before day one.',
      category: 'Documentation',
      assigneeType: TaskAssigneeType.EMPLOYEE,
      status: TaskStatus.IN_PROGRESS,
      dueDate: new Date('2026-03-11'),
    },
  });

  await prisma.onboardingDocument.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      documentType: 'ID_PROOF',
      documentName: 'Government ID',
      isRequired: true,
      isSubmitted: true,
      submittedAt: new Date('2026-03-10T10:00:00Z'),
      isVerified: false,
      fileName: 'e2e-id-proof.pdf',
      fileUrl: '/uploads/e2e-id-proof.pdf',
    },
  });

  await prisma.onboardingPolicyAcknowledgment.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_POLICY_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      policyName: 'Code of Conduct',
      policyVersion: '2026.1',
      isAcknowledged: true,
      isAccepted: true,
      acknowledgedById: LIVE_COVERAGE_EMPLOYEE_ID,
      acknowledgedAt: new Date('2026-03-10T12:00:00Z'),
    },
  });

  await prisma.onboardingFormSubmission.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_FORM_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      formType: 'Tax Declaration',
      formData: { panNumber: 'ABCDE1234F' },
      submittedById: LIVE_COVERAGE_EMPLOYEE_ID,
      submittedAt: new Date('2026-03-10T12:30:00Z'),
      isApproved: false,
    },
  });

  await prisma.onboardingMilestone.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_MILESTONE_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      milestoneType: MilestoneType.DAY_30,
      targetDate: new Date('2026-04-09'),
      status: MilestoneStatus.IN_PROGRESS,
      checkInNotes: 'Ramp-up is on track.',
    },
  });

  await prisma.onboardingFeedback.create({
    data: {
      id: LIVE_COVERAGE_ONBOARDING_FEEDBACK_ID,
      onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
      milestoneType: MilestoneType.DAY_30,
      employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      rating: 4,
      comments: 'The onboarding content is clear and complete.',
      submittedAt: new Date('2026-03-15T09:00:00Z'),
    },
  });

  await prisma.project.create({
    data: {
      id: LIVE_COVERAGE_PROJECT_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      code: 'E2E-PRJ-WEB',
      name: LIVE_COVERAGE_PROJECT_NAME,
      description: 'Project seeded for strict browser verification.',
      managerEmployeeId: LIVE_COVERAGE_ADMIN_EMPLOYEE_ID,
      startDate: new Date('2026-03-01'),
      plannedHours: '80',
      budget: '12000',
      status: ProjectLifecycleStatus.ACTIVE,
      actualHours: '6',
      progressPercent: '18',
      resourceUtilizationPercent: '12',
    },
  });

  await prisma.projectTask.create({
    data: {
      id: LIVE_COVERAGE_PROJECT_TASK_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      projectId: LIVE_COVERAGE_PROJECT_ID,
      title: LIVE_COVERAGE_PROJECT_TASK_NAME,
      code: 'E2E-TASK-WEB',
      status: ProjectTaskStatus.IN_PROGRESS,
      priority: ProjectTaskPriority.HIGH,
      assigneeEmployeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      startDate: new Date('2026-03-02'),
      dueDate: new Date('2026-03-20'),
      estimatedHours: '16',
      loggedHours: '6',
      progressPercent: '38',
    },
  });

  await prisma.timesheetEntry.create({
    data: {
      id: LIVE_COVERAGE_TIMESHEET_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      projectId: LIVE_COVERAGE_PROJECT_ID,
      taskId: LIVE_COVERAGE_PROJECT_TASK_ID,
      employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      workDate: new Date('2026-03-12'),
      hours: '6',
      description: 'Live browser coverage implementation',
      entryType: 'PROJECT',
      source: 'WEB',
      isBillable: true,
      status: 'APPROVED',
      submittedAt: new Date('2026-03-12T12:00:00Z'),
      approvedAt: new Date('2026-03-12T13:00:00Z'),
      approverEmployeeId: LIVE_COVERAGE_ADMIN_EMPLOYEE_ID,
    },
  });

  await prisma.benefitPlan.create({
    data: {
      id: LIVE_COVERAGE_BENEFIT_PLAN_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      name: LIVE_COVERAGE_PLAN_NAME,
      code: 'E2E-PLAN-001',
      category: BenefitCategory.OTHER,
      provider: 'Live E2E Provider',
      description: 'Benefit plan used by the real browser E2E suite.',
      annualCost: '1500',
      isActive: true,
      createdByEmployeeId: LIVE_COVERAGE_ADMIN_EMPLOYEE_ID,
    },
  });

  await prisma.benefitEnrollment.create({
    data: {
      id: LIVE_COVERAGE_BENEFIT_ENROLLMENT_ID,
      companyId: LIVE_COVERAGE_COMPANY_ID,
      benefitPlanId: LIVE_COVERAGE_BENEFIT_PLAN_ID,
      employeeId: LIVE_COVERAGE_EMPLOYEE_ID,
      status: BenefitEnrollmentStatus.ENROLLED,
      startDate: new Date('2026-03-10'),
      remarks: 'Live employee enrollment',
    },
  });
};

export const disconnectLiveCoverageData = async () => {
  await prisma.$disconnect();
};
