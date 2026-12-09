import { parseDatabaseTarget } from './seed-test-salaries';

describe('seed-test-salaries helpers', () => {
  it('parses database host port and name without exposing credentials', () => {
    const target = parseDatabaseTarget(
      'postgresql://hrms_user:secret@localhost:5434/hrms_db?schema=public'
    );
    expect(target).toEqual({
      host: 'localhost',
      port: '5434',
      database: 'hrms_db',
    });
  });
});