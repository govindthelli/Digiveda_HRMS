import { readFileSync } from 'fs';
import { join } from 'path';
import { MULTI_TENANT_MODELS } from './prisma-schema-metadata';

const MODELS = ['JobPortalPosting', 'JobPortalPostingEvent', 'JobPortalFeedToken'] as const;
const TABLES = ['job_portal_postings', 'job_portal_posting_events', 'job_portal_feed_tokens'] as const;

describe('job portal tenant schema', () => {
  const schema = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');
  const migration = readFileSync(
    join(
      __dirname,
      '../../../prisma/migrations/20261123130000_job_portal_postings/migration.sql'
    ),
    'utf8'
  );

  it('registers the three new models as tenant-scoped', () => {
    for (const name of MODELS) {
      expect(MULTI_TENANT_MODELS.has(name)).toBe(true);
      expect(schema).toContain(`model ${name} {`);
    }
  });

  it('keeps companyId required on each new model and does not change boardSyncStatus', () => {
    for (const name of MODELS) {
      const block = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
      expect(block?.[1]).toMatch(/companyId\s+String/);
      expect(block?.[1]).not.toMatch(/companyId\s+String\?/);
    }
    expect(schema).toContain('boardSyncStatus       Json?');
    expect(migration).not.toMatch(/ALTER TABLE "job_postings"/);
    expect(migration).not.toMatch(/"boardSyncStatus"/);
  });

  it('adds RLS and a company index for each new table', () => {
    for (const table of TABLES) {
      expect(migration).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      expect(migration).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`);
      expect(migration).toContain(`CREATE POLICY ${table}_tenant_isolation ON "${table}"`);
      expect(migration).toContain(`"${table}"("companyId")`);
    }
  });

  it('documents that FAILED is terminal and CLOSED or FAILED may return to PENDING', () => {
    expect(schema).toContain('FAILED is terminal');
    expect(schema).toContain('CLOSED -> PENDING');
    expect(schema).toContain('FAILED -> PENDING');
  });
});
