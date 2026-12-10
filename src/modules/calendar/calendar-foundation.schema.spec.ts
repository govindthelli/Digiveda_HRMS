import { readFileSync } from 'fs';
import { join } from 'path';
import { MULTI_TENANT_MODELS } from '../../common/prisma/prisma-schema-metadata';

const SCHEMA = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');
const MIGRATION = readFileSync(
  join(__dirname, '../../../prisma/migrations/20261205140000_calendar_integration_foundation/migration.sql'),
  'utf8'
);
const MODELS = ['CalendarConnection', 'InterviewCalendarSync', 'CalendarSyncJob', 'CalendarOAuthState'] as const;

describe('calendar foundation schema', () => {
  it('registers the new company-scoped models and keeps interview columns additive', () => {
    for (const name of MODELS) {
      expect(MULTI_TENANT_MODELS.has(name)).toBe(true);
      expect(SCHEMA).toContain(`model ${name} {`);
    }
    expect(SCHEMA).toMatch(/calendarSyncStatus\s+String\?/);
    expect(SCHEMA).toMatch(/calendarHtmlLink\s+String\?/);
    expect(SCHEMA).toMatch(/timeZone\s+String\?/);
    expect(SCHEMA).toMatch(/calendarEventId\s+String\?/);
    const connection = SCHEMA.match(/model CalendarConnection \{[\s\S]*?\n\}/)?.[0] || '';
    expect(connection).toMatch(/accessTokenCipher\s+String\?/);
    expect(connection).toMatch(/refreshTokenCipher\s+String\?/);
    expect(connection).not.toMatch(/\baccessToken\s+String/);
    expect(connection).not.toMatch(/\brefreshToken\s+String/);
  });

  it('enables tenant RLS and seeds calendar permissions without rewriting roles', () => {
    for (const table of [
      'calendar_connections',
      'interview_calendar_syncs',
      'calendar_sync_jobs',
      'calendar_oauth_states',
    ]) {
      expect(MIGRATION).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      expect(MIGRATION).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    }
    expect(MIGRATION).toContain('recruitment.calendar.read');
    expect(MIGRATION).toContain('recruitment.calendar.manage');
    expect(MIGRATION).toContain('ON CONFLICT ("code") DO NOTHING');
    expect(MIGRATION).not.toMatch(/DELETE FROM "roles"/);
    expect(MIGRATION).not.toMatch(/DROP COLUMN/);
  });
});
