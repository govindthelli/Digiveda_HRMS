import { readFileSync } from 'fs';
import { join } from 'path';
import { permissionAliases } from '../authorization/permission-compat';
import { MULTI_TENANT_MODELS } from './prisma-schema-metadata';

const MODELS = [
  'ScheduledReportRun',
  'ScheduledReportDelivery',
  'ScheduledReportDeliveryAttempt',
] as const;
const TABLES = [
  'scheduled_report_runs',
  'scheduled_report_deliveries',
  'scheduled_report_delivery_attempts',
] as const;
const PERMISSIONS = [
  'reports.scheduled_delivery.read',
  'reports.scheduled_delivery.resend',
  'reports.scheduled_delivery.manage',
] as const;

describe('scheduled report delivery ledger schema', () => {
  const root = join(__dirname, '../../../prisma');
  const schema = readFileSync(join(root, 'schema.prisma'), 'utf8');
  const migration = readFileSync(
    join(root, 'migrations/20261130120000_scheduled_report_delivery_ledger/migration.sql'),
    'utf8'
  );
  const permissionsMigration = readFileSync(
    join(root, 'migrations/20261130121000_scheduled_report_delivery_permissions/migration.sql'),
    'utf8'
  );

  it('registers the three models as tenant-scoped with a required companyId', () => {
    for (const name of MODELS) {
      expect(MULTI_TENANT_MODELS.has(name)).toBe(true);
      const block = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
      expect(block?.[1]).toMatch(/companyId\s+String\s*\r?\n/);
    }
  });

  it('adds RLS, a company index and the unique run claim', () => {
    for (const table of TABLES) {
      expect(migration).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      expect(migration).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`);
      expect(migration).toContain(`CREATE POLICY ${table}_tenant_isolation ON "${table}"`);
      expect(migration).toContain(`"${table}"("companyId")`);
    }
    expect(migration).toContain('ON "scheduled_report_runs"("scheduleId", "periodKey")');
    expect(migration).toContain('ON "scheduled_report_deliveries"("runId", "recipientEmail")');
  });

  it('binds children to the parent company through composite foreign keys', () => {
    expect(migration).toMatch(
      /FOREIGN KEY \("runId", "companyId"\) REFERENCES "scheduled_report_runs"\("id", "companyId"\)/
    );
    expect(migration).toMatch(
      /FOREIGN KEY \("deliveryId", "companyId"\) REFERENCES "scheduled_report_deliveries"\("id", "companyId"\)/
    );
  });

  it('is additive: no existing table is altered or dropped and no rows are rewritten', () => {
    for (const sql of [migration, permissionsMigration]) {
      expect(sql).not.toMatch(/DROP TABLE|DROP COLUMN|RENAME|TRUNCATE|DELETE FROM/i);
      expect(sql).not.toMatch(
        /ALTER TABLE "(scheduled_reports|saved_reports|companies|permissions|role_permissions)"/
      );
      expect(sql).not.toMatch(/UPDATE "/);
    }
  });

  it('inserts the permission rows with ON CONFLICT DO NOTHING and no legacy alias', () => {
    for (const code of PERMISSIONS) {
      expect(permissionsMigration).toContain(`'${code}'`);
      // Only the code itself in dotted and colon form: no legacy reports:read/update alias.
      expect(permissionAliases(code).sort()).toEqual([code, code.replace(/\./g, ':')].sort());
    }
    expect(permissionsMigration).toContain('ON CONFLICT ("code") DO NOTHING');
    expect(permissionsMigration).toContain('ON CONFLICT ("roleId", "permissionId") DO NOTHING');
  });
});
