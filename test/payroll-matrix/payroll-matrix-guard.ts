const FORBIDDEN_RUN_IDS = new Set([
  '2cced686-0137-4b39-9ee1-2fe858844ed2',
  '3fd5e12a-0137-4b39-9ee1-2fe858844ed2',
]);

export function assertPayrollMatrixSafety() {
  const nodeEnv = (process.env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production') {
    throw new Error('Payroll matrix e2e refuses NODE_ENV=production');
  }

  const url = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  if (!url) {
    throw new Error('DATABASE_URL (or DIRECT_URL) is required for payroll matrix e2e');
  }

  let port = '';
  let database = '';
  try {
    const normalized = url.replace(/^postgres(ql)?:/i, 'http:');
    const parsed = new URL(normalized);
    port = parsed.port || '5432';
    database = decodeURIComponent(parsed.pathname.replace(/^\//, '') || '');
  } catch {
    throw new Error('Could not parse DATABASE_URL for payroll matrix safety check');
  }

  if (port !== '5434' || database !== 'hrms_db') {
    throw new Error(
      `Payroll matrix e2e requires localhost:5434/hrms_db (got port=${port || '?'} db=${database || '?'})`
    );
  }

  if (/\/[^/?]*prod(uction)?([^a-z]|$)/i.test(url) && !/test|dev|local/i.test(url)) {
    throw new Error('DATABASE_URL looks like production; aborting payroll matrix e2e');
  }
}

export function assertRunIdAllowed(runId: string) {
  if (FORBIDDEN_RUN_IDS.has(runId)) {
    throw new Error(`Refusing to use forbidden payroll run id ${runId}`);
  }
}

export function isPayrollMatrixEnabled() {
  return process.env.PAYROLL_MATRIX_E2E === '1';
}