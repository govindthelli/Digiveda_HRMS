import { readFileSync } from 'fs';
import { join } from 'path';

describe('Phase 3 hardening regressions', () => {
  const repoApiRoot = join(__dirname, '..', '..', '..');
  const schemaPath = join(repoApiRoot, 'prisma', 'schema.prisma');
  const enumMigrationPath = join(
    repoApiRoot,
    'prisma',
    'migrations',
    '20260319210000_phase3_enum_integrity',
    'migration.sql'
  );
  const schema = readFileSync(schemaPath, 'utf8');
  const enumMigration = readFileSync(enumMigrationPath, 'utf8');

  const readModuleFile = (...parts: string[]) =>
    readFileSync(join(repoApiRoot, 'src', ...parts), 'utf8');

  const getModelBlock = (modelName: string) => {
    const escapedModelName = modelName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const modelMatch = schema.match(new RegExp(`model ${escapedModelName} \\{([\\s\\S]*?)\\n\\}`));
    expect(modelMatch).not.toBeNull();
    return modelMatch![1];
  };

  it('keeps the Phase 3 service entry points split below the god-service threshold', () => {
    const servicePaths = [
      ['modules', 'employees', 'employees.service.ts'],
      ['modules', 'payroll', 'payroll.service.ts'],
      ['modules', 'integrations', 'integrations.service.ts'],
      ['modules', 'leaves', 'leaves.service.ts'],
      ['modules', 'compensation-planning', 'compensation-planning.service.ts'],
      ['modules', 'benefits', 'benefits.service.ts'],
      ['modules', 'compliance', 'compliance.service.ts'],
    ];

    for (const servicePath of servicePaths) {
      const contents = readModuleFile(...servicePath);
      const lineCount = contents.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(500);
    }
  });

  it('keeps the audited financial safety checks explicit in advances and loans', () => {
    const advancesService = readModuleFile('modules', 'advances', 'advances.service.ts');
    const loansService = readModuleFile('modules', 'loans', 'loans.service.ts');

    expect(advancesService).toContain('if (nextBalance < 0)');
    expect(advancesService).not.toContain(
      'Math.max(0, disbursed - currentSettled - nextRecovered)'
    );
    // SEC-M02: repayment/prepay now enforce the over-repayment guard INSIDE a
    // row-locked transaction (applyPaymentWithRowLock + SELECT ... FOR UPDATE)
    // rather than a bare pre-read throw. The safety check must remain present and
    // throwing, and the read must happen under the row lock.
    expect(loansService).toContain("'Repayment amount cannot exceed the remaining balance'");
    expect(loansService).toContain('if (amount > remainingBefore)');
    expect(loansService).toContain('throw new BadRequestException(overflowError)');
    expect(loansService).toContain('FOR UPDATE');
    expect(loansService).not.toMatch(/\/\/\s*await\s+tx\./);
  });

  it('keeps audited token and declaration constraints present in the Prisma schema', () => {
    expect(getModelBlock('Permission')).toContain('updatedAt DateTime @updatedAt');
    expect(getModelBlock('RolePermission')).toContain('updatedAt DateTime @updatedAt');
    expect(getModelBlock('RefreshToken')).toContain('updatedAt DateTime @updatedAt');
    expect(getModelBlock('TaxDeclaration')).toContain('@@unique([employeeId, financialYear])');
  });

  it('declares the audited employee verifier, owner, and creator relations explicitly', () => {
    expect(getModelBlock('EmployeeVerificationEvent')).toContain(
      '@relation("EmployeeVerificationEventVerifier", fields: [verifiedBy], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('TaxDeclaration')).toContain(
      '@relation("TaxDeclarationVerifier", fields: [verifiedById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('OnboardingDocument')).toContain(
      '@relation("OnboardingDocumentVerifier", fields: [verifiedById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('KnowledgeTransferPlan')).toContain(
      '@relation("KnowledgeTransferPlanOwner", fields: [ownerId], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('Survey')).toContain(
      '@relation("SurveyCreator", fields: [createdById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('SocialGroup')).toContain(
      '@relation("SocialGroupCreator", fields: [createdById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('Document')).toContain(
      '@relation("DocumentUploader", fields: [uploadedById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('Document')).toContain(
      '@relation("DocumentVerifier", fields: [verifiedById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('Document')).toContain(
      '@relation("DocumentSigner", fields: [signedById], references: [id], onDelete: SetNull)'
    );
    expect(getModelBlock('DocumentShareLink')).toContain(
      '@relation("DocumentShareLinkCreator", fields: [createdById], references: [id], onDelete: Cascade)'
    );
  });

  it('uses enums for the remaining audited integrity-sensitive schema fields', () => {
    expect(getModelBlock('BiometricDevice')).toContain('provider        BiometricProvider?');
    expect(getModelBlock('BiometricSyncLog')).toContain('status         BiometricSyncStatus');
    expect(getModelBlock('CourseModule')).toContain('contentType CourseModuleContentType?');
    expect(getModelBlock('SocialGroupMember')).toContain(
      'role SocialGroupMemberRole @default(MEMBER)'
    );
    expect(getModelBlock('ApiKeyUsageLog')).toContain('method     ApiKeyUsageMethod');
    expect(schema).toContain('enum BiometricProvider');
    expect(schema).toContain('enum BiometricSyncStatus');
    expect(schema).toContain('enum CourseModuleContentType');
    expect(schema).toContain('enum SocialGroupMemberRole');
    expect(schema).toContain('enum ApiKeyUsageMethod');
  });

  it('keeps the enum migration scoped to audited columns with explicit data validation', () => {
    expect(enumMigration).toContain('CREATE TYPE "BiometricProvider"');
    expect(enumMigration).toContain('CREATE TYPE "BiometricSyncStatus"');
    expect(enumMigration).toContain('CREATE TYPE "CourseModuleContentType"');
    expect(enumMigration).toContain('CREATE TYPE "SocialGroupMemberRole"');
    expect(enumMigration).toContain('CREATE TYPE "ApiKeyUsageMethod"');
    expect(enumMigration).toContain('Invalid biometric_devices.provider values exist');
    expect(enumMigration).toContain('Invalid biometric_sync_logs.status values exist');
    expect(enumMigration).toContain('Invalid course_modules.contentType values exist');
    expect(enumMigration).toContain('Invalid social_group_members.role values exist');
    expect(enumMigration).toContain('Invalid api_key_usage_logs.method values exist');
    expect(enumMigration).toContain('ALTER TABLE "biometric_devices"');
    expect(enumMigration).toContain('ALTER TABLE "biometric_sync_logs"');
    expect(enumMigration).toContain('ALTER TABLE "course_modules"');
    expect(enumMigration).toContain('ALTER TABLE "social_group_members"');
    expect(enumMigration).toContain('ALTER TABLE "api_key_usage_logs"');
    expect(enumMigration).not.toContain('DROP COLUMN "provider"');
    expect(enumMigration).not.toContain('DROP COLUMN "status"');
    expect(enumMigration).not.toContain('DROP COLUMN "contentType"');
    expect(enumMigration).not.toContain('DROP COLUMN "role"');
    expect(enumMigration).not.toContain('DROP COLUMN "method"');
  });
});
