import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as winston from 'winston';

// Seeding writes across tenants and bootstraps system rows, so it must use the
// elevated migration/owner connection (DIRECT_URL) that is not subject to RLS.
// The runtime DATABASE_URL points at the least-privilege RLS-enforced app role,
// under which un-scoped seed writes would be (correctly) blocked.
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});
const seedLogger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    process.env.NODE_ENV === 'production' ? winston.format.json() : winston.format.simple()
  ),
  defaultMeta: {
    context: 'PrismaSeed',
    nodeEnv: process.env.NODE_ENV || 'unknown',
  },
  transports: [new winston.transports.Console()],
});

async function main() {
  seedLogger.info('Seeding database');
  const nodeEnvRaw = process.env.NODE_ENV;
  if (!nodeEnvRaw || nodeEnvRaw.trim().length === 0) {
    throw new Error('Missing required NODE_ENV for database seed.');
  }
  const nodeEnv = nodeEnvRaw.trim();
  const isProduction = nodeEnv === 'production';

  function getRequiredSeedEnv(envKey: string, label: string) {
    const fromEnv = process.env[envKey];
    if (!fromEnv || fromEnv.trim().length === 0) {
      throw new Error(`Missing required ${envKey} for ${label}.`);
    }
    return fromEnv.trim();
  }

  function getRequiredSeedPassword(envKey: string, label: string) {
    const value = getRequiredSeedEnv(envKey, label);
    if (value.length < 8) {
      throw new Error(`${envKey} must be at least 8 characters for ${label}.`);
    }
    return value;
  }

  function getOptionalSeedEnv(envKey: string) {
    const fromEnv = process.env[envKey];
    if (!fromEnv || fromEnv.trim().length === 0) {
      return undefined;
    }
    return fromEnv.trim();
  }

  function getOptionalSeedInteger(envKey: string, label: string, min: number, max: number) {
    const fromEnv = getOptionalSeedEnv(envKey);
    if (!fromEnv) {
      return undefined;
    }

    const parsed = Number(fromEnv);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new Error(`${envKey} must be an integer between ${min} and ${max} for ${label}.`);
    }

    return parsed;
  }

  const superAdminEmail = getRequiredSeedEnv('SEED_SUPER_ADMIN_EMAIL', 'Super Admin').toLowerCase();
  const superAdminPassword = getRequiredSeedPassword('SEED_SUPER_ADMIN_PASSWORD', 'Super Admin');

  const hrAdminEmail = getRequiredSeedEnv('SEED_HR_ADMIN_EMAIL', 'HR Admin').toLowerCase();
  const hrAdminPassword = getRequiredSeedPassword('SEED_HR_ADMIN_PASSWORD', 'HR Admin');

  const primaryCompanyName = getRequiredSeedEnv('SEED_PRIMARY_COMPANY_NAME', 'Primary Company');
  const primaryCompanyCode = getRequiredSeedEnv(
    'SEED_PRIMARY_COMPANY_CODE',
    'Primary Company'
  ).toUpperCase();
  const primaryCompanyLegalName = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_LEGAL_NAME');
  const primaryCompanyEmail = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_EMAIL');
  const primaryCompanyPhone = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_PHONE');
  const primaryCompanyWebsite = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_WEBSITE');
  const primaryCompanyFiscalYearStart = getOptionalSeedInteger(
    'SEED_PRIMARY_COMPANY_FISCAL_YEAR_START',
    'Primary Company',
    1,
    12
  );
  const primaryCompanyTimezone = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_TIMEZONE');
  const primaryCompanyCurrency = getRequiredSeedEnv(
    'SEED_PRIMARY_COMPANY_CURRENCY',
    'Primary Company'
  ).toUpperCase();
  const primaryCompanyDateFormat = getOptionalSeedEnv('SEED_PRIMARY_COMPANY_DATE_FORMAT');

  const superAdminEmployeeCode = getRequiredSeedEnv(
    'SEED_SUPER_ADMIN_EMPLOYEE_CODE',
    'Super Admin Employee'
  );
  const superAdminFirstName = getRequiredSeedEnv(
    'SEED_SUPER_ADMIN_FIRST_NAME',
    'Super Admin Employee'
  );
  const superAdminLastName = getRequiredSeedEnv(
    'SEED_SUPER_ADMIN_LAST_NAME',
    'Super Admin Employee'
  );

  const hrAdminEmployeeCode = getRequiredSeedEnv(
    'SEED_HR_ADMIN_EMPLOYEE_CODE',
    'HR Admin Employee'
  );
  const hrAdminFirstName = getRequiredSeedEnv('SEED_HR_ADMIN_FIRST_NAME', 'HR Admin Employee');
  const hrAdminLastName = getRequiredSeedEnv('SEED_HR_ADMIN_LAST_NAME', 'HR Admin Employee');

  if (primaryCompanyCode === 'DEMO') {
    throw new Error('SEED_PRIMARY_COMPANY_CODE cannot be DEMO for production-grade seed data.');
  }

  // Create permissions
  const modules = [
    'advances',
    'admin-config',
    'ai-recommendations',
    'analytics',
    'api-platform',
    'assets',
    'attendance',
    'audit-logs',
    'auth',
    'background-verification',
    'benefits',
    'candidates',
    'certifications',
    'chatbot',
    'client-locations',
    'companies',
    'compensatory-off',
    'corporate-cards',
    'courses',
    'dashboards',
    'departments',
    'designations',
    'divisions',
    'documents',
    'email',
    'employee-referrals',
    'employees',
    'exit-clearances',
    'exit-documents',
    'exit-interviews',
    'expenses',
    'feedback',
    'file-upload',
    'goals',
    'grades',
    'health',
    'helpdesk',
    'holidays',
    'ideas',
    'integrations',
    'interviews',
    'job-postings',
    'job-applications',
    'job-requisitions',
    'manpower-plans',
    'late-requests',
    'learning-analytics',
    'learning-paths',
    'leaves',
    'letters',
    'loans',
    'locations',
    'mood-wellness',
    'multi-entity',
    'offers',
    'onboarding',
    'onboarding-templates',
    'one-on-ones',
    'overtime',
    'payroll',
    'performance-reviews',
    'pip',
    'policy-management',
    'predictive-analytics',
    'projects',
    'recognition',
    'regularizations',
    'reimbursements',
    'reports',
    'resignations',
    'roles',
    'salary-structures',
    'scheduler',
    'service-catalog',
    'shifts',
    'skills',
    'social',
    'sso',
    'surveys',
    'talent-matrix',
    'tax-declarations',
    'three-sixty-feedback',
    'training',
    'users',
    'webhooks',
    'wfh-requests',
  ];
  const actions = ['create', 'read', 'update', 'delete'];

  seedLogger.info('Creating permissions...');
  const permissions: { id: string; code: string }[] = [];

  for (const module of modules) {
    for (const action of actions) {
      const permission = await prisma.permission.upsert({
        where: { code: `${module}:${action}` },
        update: {},
        create: {
          name: `${action.charAt(0).toUpperCase() + action.slice(1)} ${module}`,
          code: `${module}:${action}`,
          module,
          action,
          description: `Can ${action} ${module}`,
        },
      });
      permissions.push({ id: permission.id, code: permission.code });
    }
  }

  // Canonical recruitment permissions are also upserted here so a fresh seed
  // assigns them to the shared system roles without relying on a prior data
  // snapshot. Existing legacy recruitment.job permissions remain unchanged.
  const canonicalJobPortalPermissions = [
    ['Manage job portal connections', 'recruitment.job_portal.manage', 'manage'],
    ['Read job portal status', 'recruitment.job_portal.read', 'read'],
    ['Publish jobs to portals', 'recruitment.job_portal.publish', 'publish'],
    ['Retry portal publishing', 'recruitment.job_portal.retry', 'retry'],
    ['Close portal postings', 'recruitment.job_portal.close', 'close'],
    ['Read confidential job postings', 'recruitment.job_posting.read_confidential', 'read'],
    ['Delete job postings', 'recruitment.job_posting.delete', 'delete'],
  ] as const;
  for (const [name, code, action] of canonicalJobPortalPermissions) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: {
        name,
        code,
        module: 'recruitment',
        action,
        description: name,
        resource: code.startsWith('recruitment.job_posting.') ? 'job_posting' : 'job_portal',
        canonicalKey: code,
        defaultScope: 'COMPANY',
      },
    });
    permissions.push({ id: permission.id, code: permission.code });
  }

  // Scheduled report delivery ledger (migration 20261130121000). SUPER_ADMIN and ADMIN
  // receive every permission below; HR_ADMIN receives read only.
  const canonicalScheduledDeliveryPermissions = [
    ['Read scheduled report deliveries', 'reports.scheduled_delivery.read', 'read'],
    ['Resend scheduled report deliveries', 'reports.scheduled_delivery.resend', 'resend'],
    ['Manage scheduled report delivery ledger', 'reports.scheduled_delivery.manage', 'manage'],
  ] as const;
  for (const [name, code, action] of canonicalScheduledDeliveryPermissions) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: {
        name,
        code,
        module: 'reports',
        action,
        description: name,
        resource: 'scheduled_delivery',
        canonicalKey: code,
        defaultScope: 'COMPANY',
      },
    });
    permissions.push({ id: permission.id, code: permission.code });
  }
  seedLogger.info(`✅ Created ${permissions.length} permissions`);

  // Create roles
  seedLogger.info('Creating roles...');
  const newlyCreatedSystemRoleKeys = new Set<string>();

  const upsertSystemRole = async (data: {
    name: string;
    code: string;
    description: string;
    systemKey?: string;
    isSystem?: boolean;
  }) => {
    const systemKey = data.systemKey ?? data.code;
    const existing = await prisma.role.findFirst({
      where: {
        companyId: null,
        OR: [{ systemKey }, { code: data.code }],
      },
    });

    if (existing) {
      return prisma.role.update({
        where: { id: existing.id },
        data: {
          systemKey,
          isSystem: data.isSystem ?? true,
          companyId: null,
        },
      });
    }

    newlyCreatedSystemRoleKeys.add(systemKey);
    return prisma.role.create({
      data: {
        name: data.name,
        code: data.code,
        systemKey,
        description: data.description,
        isSystem: data.isSystem ?? true,
        companyId: null,
      },
    });
  };

  const superAdminRole = await upsertSystemRole({
    name: 'Super Admin',
    code: 'SUPER_ADMIN',
    description: 'Full system access',
  });

  const hrAdminRole = await upsertSystemRole({
    name: 'HR Admin',
    code: 'HR_ADMIN',
    description: 'HR department administrator',
  });

  const hrManagerRole = await upsertSystemRole({
    name: 'HR Manager',
    code: 'HR_MANAGER',
    description: 'HR team manager',
  });

  const managerRole = await upsertSystemRole({
    name: 'Manager',
    code: 'MANAGER',
    description: 'Department/team manager',
  });

  const employeeRole = await upsertSystemRole({
    name: 'Employee',
    code: 'EMPLOYEE',
    description: 'Regular employee',
  });

  const adminRole = await upsertSystemRole({
    name: 'Admin',
    code: 'ADMIN',
    description: 'System administrator',
  });

  const financeAdminRole = await upsertSystemRole({
    name: 'Finance Admin',
    code: 'FINANCE_ADMIN',
    description: 'Finance administrator',
  });

  const financeManagerRole = await upsertSystemRole({
    name: 'Finance Manager',
    code: 'FINANCE_MANAGER',
    description: 'Finance team manager',
  });

  const ldManagerRole = await upsertSystemRole({
    name: 'L&D Manager',
    code: 'L&D_MANAGER',
    description: 'Learning & Development manager',
  });

  seedLogger.info('✅ Created 9 roles');

  // Assign all permissions to Super Admin
  seedLogger.info('Assigning permissions to roles...');

  const seedRolePermissions = async (
    systemKey: string,
    role: { id: string },
    rolePermissions: Array<{ id: string }>
  ) => {
    if (!newlyCreatedSystemRoleKeys.has(systemKey)) {
      return;
    }

    for (const permission of rolePermissions) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId: permission.id,
        },
      });
    }
  };

  await seedRolePermissions('SUPER_ADMIN', superAdminRole, permissions);
  await seedRolePermissions('ADMIN', adminRole, permissions);

  // Assign HR-related permissions to HR Admin
  const hrPermissions = permissions.filter(p =>
    [
      'employees',
      'departments',
      'designations',
      'grades',
      'locations',
      'divisions',
      'users',
      'roles',
      'admin-config',
    ].some(m => p.code.startsWith(m)) || p.code.startsWith('recruitment.job_portal.')
  );

  await seedRolePermissions('HR_ADMIN', hrAdminRole, hrPermissions);
  await seedRolePermissions(
    'HR_ADMIN',
    hrAdminRole,
    permissions.filter(
      p =>
        p.code === 'recruitment.job_posting.read_confidential' ||
        p.code === 'recruitment.job_posting.delete'
    )
  );

  await seedRolePermissions(
    'HR_ADMIN',
    hrAdminRole,
    permissions.filter(p => p.code === 'reports.scheduled_delivery.read')
  );

  // Assign HR-related permissions to HR Manager
  const hrManagerPermissions = hrPermissions.filter(
    p => p.code !== 'recruitment.job_portal.manage'
  );
  await seedRolePermissions('HR_MANAGER', hrManagerRole, hrManagerPermissions);

  // Assign HR read permissions to Manager
  const hrReadPermissions = hrPermissions.filter(p => p.code.endsWith(':read'));
  await seedRolePermissions('MANAGER', managerRole, hrReadPermissions);

  const managerPortalRead = permissions.filter(p => p.code === 'recruitment.job_portal.read');
  await seedRolePermissions('MANAGER', managerRole, managerPortalRead);

  // Assign Finance permissions to Finance roles
  const financePermissions = permissions.filter(p =>
    [
      'payroll',
      'expenses',
      'advances',
      'corporate-cards',
      'income-tax',
      'professional-tax',
      'reimbursements',
      'vendors',
    ].some(m => p.code.startsWith(m))
  );

  await seedRolePermissions('FINANCE_ADMIN', financeAdminRole, financePermissions);

  const financeReadPermissions = financePermissions.filter(p => p.code.endsWith(':read'));
  await seedRolePermissions('FINANCE_MANAGER', financeManagerRole, financeReadPermissions);

  // Assign Learning & Development permissions
  const learningPermissions = permissions.filter(p =>
    ['courses', 'learning-paths', 'certifications', 'training'].some(m => p.code.startsWith(m))
  );
  await seedRolePermissions('L&D_MANAGER', ldManagerRole, learningPermissions);

  // Assign read permissions to Employee role
  const readPermissions = permissions.filter(p => p.code.endsWith(':read'));
  await seedRolePermissions('EMPLOYEE', employeeRole, readPermissions);

  seedLogger.info('✅ Assigned permissions to roles');

  // Create primary company from environment
  seedLogger.info('Creating primary company...');

  const company = await prisma.company.upsert({
    where: { code: primaryCompanyCode },
    update: {
      name: primaryCompanyName,
      ...(primaryCompanyLegalName ? { legalName: primaryCompanyLegalName } : {}),
      ...(primaryCompanyEmail ? { email: primaryCompanyEmail } : {}),
      ...(primaryCompanyPhone ? { phone: primaryCompanyPhone } : {}),
      ...(primaryCompanyWebsite ? { website: primaryCompanyWebsite } : {}),
      ...(primaryCompanyFiscalYearStart !== undefined
        ? { fiscalYearStart: primaryCompanyFiscalYearStart }
        : {}),
      ...(primaryCompanyTimezone ? { timezone: primaryCompanyTimezone } : {}),
      currency: primaryCompanyCurrency,
      ...(primaryCompanyDateFormat ? { dateFormat: primaryCompanyDateFormat } : {}),
    },
    create: {
      name: primaryCompanyName,
      code: primaryCompanyCode,
      ...(primaryCompanyLegalName ? { legalName: primaryCompanyLegalName } : {}),
      ...(primaryCompanyEmail ? { email: primaryCompanyEmail } : {}),
      ...(primaryCompanyPhone ? { phone: primaryCompanyPhone } : {}),
      ...(primaryCompanyWebsite ? { website: primaryCompanyWebsite } : {}),
      ...(primaryCompanyFiscalYearStart !== undefined
        ? { fiscalYearStart: primaryCompanyFiscalYearStart }
        : {}),
      ...(primaryCompanyTimezone ? { timezone: primaryCompanyTimezone } : {}),
      currency: primaryCompanyCurrency,
      ...(primaryCompanyDateFormat ? { dateFormat: primaryCompanyDateFormat } : {}),
    },
  });

  seedLogger.info(`✅ Upserted primary company (${primaryCompanyCode})`);

  // Create default admin users
  seedLogger.info('Creating default admin user...');

  const superAdminHashedPassword = await bcrypt.hash(superAdminPassword, 10);
  const hrAdminHashedPassword = await bcrypt.hash(hrAdminPassword, 10);

  const upsertScopedUser = async (params: {
    email: string;
    hashedPassword: string;
    roleId: string;
    companyId: string;
  }) => {
    const normalizedEmail = params.email.trim().toLowerCase();
    const existingUser = await prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        companyId: params.companyId,
      },
      select: {
        id: true,
      },
    });

    if (existingUser) {
      return prisma.user.update({
        where: { id: existingUser.id },
        data: {
          email: normalizedEmail,
          password: params.hashedPassword,
          passwordChangedAt: new Date(),
          passwordHistory: [],
          roleId: params.roleId,
          companyId: params.companyId,
          isActive: true,
          isVerified: true,
        },
      });
    }

    return prisma.user.create({
      data: {
        email: normalizedEmail,
        password: params.hashedPassword,
        passwordChangedAt: new Date(),
        passwordHistory: [],
        roleId: params.roleId,
        companyId: params.companyId,
        isActive: true,
        isVerified: true,
      },
    });
  };

  const adminUser = await upsertScopedUser({
    email: superAdminEmail,
    hashedPassword: superAdminHashedPassword,
    roleId: superAdminRole.id,
    companyId: company.id,
  });

  seedLogger.info(`✅ Created Super Admin user (${superAdminEmail})`);
  if (!isProduction) {
    seedLogger.info(`   Password: ${superAdminPassword}`);
  }

  // Create an employee profile for Super Admin so the web UI has a company context
  seedLogger.info('Creating Super Admin employee profile...');

  await prisma.employee.upsert({
    where: {
      employeeCode_companyId: { employeeCode: superAdminEmployeeCode, companyId: company.id },
    },
    update: {
      firstName: superAdminFirstName,
      lastName: superAdminLastName,
      userId: adminUser.id,
      workEmail: superAdminEmail,
      employmentType: 'FULL_TIME',
      employmentStatus: 'ACTIVE',
      workMode: 'OFFICE',
      isActive: true,
    },
    create: {
      employeeCode: superAdminEmployeeCode,
      firstName: superAdminFirstName,
      lastName: superAdminLastName,
      workEmail: superAdminEmail,
      employmentType: 'FULL_TIME',
      employmentStatus: 'ACTIVE',
      dateOfJoining: new Date(),
      workMode: 'OFFICE',
      companyId: company.id,
      userId: adminUser.id,
    },
  });

  seedLogger.info(`✅ Upserted Super Admin employee profile (${superAdminEmployeeCode})`);

  // Create HR Admin employee and user
  seedLogger.info('Creating HR Admin employee profile...');

  const hrAdminUser = await upsertScopedUser({
    email: hrAdminEmail,
    hashedPassword: hrAdminHashedPassword,
    roleId: hrAdminRole.id,
    companyId: company.id,
  });

  await prisma.employee.upsert({
    where: { employeeCode_companyId: { employeeCode: hrAdminEmployeeCode, companyId: company.id } },
    update: {
      firstName: hrAdminFirstName,
      lastName: hrAdminLastName,
      workEmail: hrAdminEmail,
      employmentType: 'FULL_TIME',
      employmentStatus: 'ACTIVE',
      workMode: 'OFFICE',
      userId: hrAdminUser.id,
      isActive: true,
    },
    create: {
      employeeCode: hrAdminEmployeeCode,
      firstName: hrAdminFirstName,
      lastName: hrAdminLastName,
      workEmail: hrAdminEmail,
      employmentType: 'FULL_TIME',
      employmentStatus: 'ACTIVE',
      dateOfJoining: new Date(),
      workMode: 'OFFICE',
      companyId: company.id,
      userId: hrAdminUser.id,
    },
  });

  seedLogger.info(`✅ Created HR Admin employee (${hrAdminEmail})`);
  if (!isProduction) {
    seedLogger.info(`   Password: ${hrAdminPassword}`);
  }

  seedLogger.info('\n✨ Database seeded successfully!');
  seedLogger.info('\n📝 Login credentials:');
  seedLogger.info(`   Company: ${primaryCompanyName} (${primaryCompanyCode})`);
  seedLogger.info(`   Super Admin: ${superAdminEmail}`);
  seedLogger.info(`   HR Admin: ${hrAdminEmail}`);
  if (!isProduction) {
    seedLogger.info(`   Super Admin password: ${superAdminPassword}`);
    seedLogger.info(`   HR Admin password: ${hrAdminPassword}`);
  } else {
    seedLogger.info(
      '   Passwords are read from environment variables (SEED_SUPER_ADMIN_PASSWORD / SEED_HR_ADMIN_PASSWORD).'
    );
  }
}

main()
  .catch(e => {
    seedLogger.error('Seed error', {
      error: e instanceof Error ? e.stack || e.message : String(e),
    });
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
