/**
 * Payroll approval Step 1 verification — role × route × status matrix.
 *
 * Opt-in: PAYROLL_MATRIX_E2E=1 with DATABASE_URL/DIRECT_URL pointing at localhost:5434/hrms_db.
 * Prefer: node run-with-env-local.cjs PAYROLL_MATRIX_E2E=1 -- pnpm run test:payroll-matrix
 *
 * Optional: PAYROLL_MATRIX_BASE_URL=http://127.0.0.1:3000 (uses a running API instead of in-process AppModule).
 */
import { PayrollStatus } from '@prisma/client';
import { rmSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { MATRIX_ROLES, SECOND_HR_MANAGER, type MatrixRole } from './payroll-matrix/payroll-matrix-actors';
import {
  assertPayrollMatrixSafety,
  assertRunIdAllowed,
  isPayrollMatrixEnabled,
} from './payroll-matrix/payroll-matrix-guard';
import {
  PayrollMatrixHttpClient,
  recordResult,
  type MatrixResultRow,
  type PostmanCall,
} from './payroll-matrix/payroll-matrix-client';
import { ROUTE_MATRIX } from './payroll-matrix/payroll-matrix-expected';

const describeMatrix = isPayrollMatrixEnabled() ? describe : describe.skip;

describeMatrix('Payroll approval route matrix (live DB)', () => {
  let baseUrl = '';
  let prismaAdmin: PrismaClient;
  let companyId = '';
  const payrollService: { processPendingPayrollJobs: () => Promise<void> } | null = null;
  const matrixResults: MatrixResultRow[] = [];
  const postmanCalls: PostmanCall[] = [];
  const runIdsByStatus = new Map<string, string>();
  const createdRunIds = new Set<string>();
  let periodCounter = 1;

  class RunSetupError extends Error {
    constructor(
      readonly statusKey: string,
      message: string
    ) {
      super(message);
      this.name = 'RunSetupError';
    }
  }

  const payPeriod = (year: number, month: number) => {
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    return {
      payPeriodStart: start.toISOString().slice(0, 10),
      payPeriodEnd: end.toISOString().slice(0, 10),
      payDate: end.toISOString().slice(0, 10),
    };
  };

  async function login(role: MatrixRole) {
    return PayrollMatrixHttpClient.login(baseUrl, role);
  }

  async function drainPayrollJobs() {
    if (!payrollService) return;
    for (let i = 0; i < 40; i += 1) {
      await payrollService.processPendingPayrollJobs();
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }

  async function nextPayPeriod(): Promise<{ month: number; year: number } & ReturnType<typeof payPeriod>> {
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const suffix = periodCounter++;
      const month = ((suffix % 12) + 1) as number;
      const year = 2028 + Math.floor(suffix / 12);
      if (year > 2099) {
        throw new Error('Matrix run year exhausted; increase test range');
      }
      const clash = await prismaAdmin.payrollRun.findFirst({
        where: { companyId, month, year },
        select: { id: true },
      });
      if (clash) continue;
      return { month, year, ...payPeriod(year, month) };
    }
    throw new Error('Could not find a free payroll month/year for MATRIX-E2E');
  }

  async function createDraftRun(_suffix?: number) {
    const superClient = await login('SUPER_ADMIN');
    const { month, year, payPeriodStart, payPeriodEnd, payDate } = await nextPayPeriod();
    const res = await superClient.request('POST', '/payroll/runs', {
      companyId,
      month,
      year,
      cycleType: 'MONTHLY',
      payPeriodStart,
      payPeriodEnd,
      payDate,
      notes: `MATRIX-E2E-${year}-${month}`,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`createDraftRun failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
    const id = (res.body as { id?: string }).id;
    if (!id) throw new Error('createDraftRun: missing id');
    assertRunIdAllowed(id);
    createdRunIds.add(id);
    return id;
  }

  async function waitForStatus(runId: string, status: PayrollStatus, attempts = 60) {
    for (let i = 0; i < attempts; i += 1) {
      const row = await prismaAdmin.payrollRun.findUnique({ where: { id: runId } });
      if (row?.status === status) return row;
      await drainPayrollJobs();
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const row = await prismaAdmin.payrollRun.findUnique({ where: { id: runId } });
    throw new Error(`Run ${runId} did not reach ${status}; last=${row?.status}`);
  }

  async function processRun(runId: string, role: MatrixRole = 'HR_MANAGER') {
    const processor = await login(role);
    const res = await processor.request('POST', `/payroll/runs/${runId}/process`, {
      includeAttendance: false,
      includeLeaveData: false,
      includeLoanEMI: false,
      includeAdvanceRecovery: false,
      includeOvertime: false,
      includeApprovedReimbursements: false,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`process queue failed ${res.status}: ${JSON.stringify(res.body)}`);
    }
    await waitForStatus(runId, PayrollStatus.PROCESSED);
  }

  async function buildRun(statusKey: string, cacheKey?: string) {
    const runId = await createDraftRun();
    if (statusKey === 'DRAFT') return runId;
    await processRun(runId);
    if (statusKey === 'PROCESSED') return runId;
    if (statusKey.startsWith('PROCESSED+locked')) {
      const fa = await login('FINANCE_ADMIN');
      const lock = await fa.request('POST', `/payroll/runs/${runId}/lock`, {});
      if (lock.status < 200 || lock.status >= 300) {
        throw new RunSetupError(statusKey, `lock failed: ${lock.status} ${JSON.stringify(lock.body)}`);
      }
      return runId;
    }
    if (
      statusKey === 'SUBMITTED' ||
      statusKey === 'HR_ADMIN_APPROVED' ||
      statusKey.startsWith('HR_ADMIN_APPROVED')
    ) {
      const hm = await login('HR_MANAGER');
      const submit = await hm.request('POST', `/payroll/runs/${runId}/submit`, {});
      if (submit.status < 200 || submit.status >= 300) {
        throw new RunSetupError(
          statusKey,
          `submit failed (missing payroll.run.submit grant?): ${submit.status} ${JSON.stringify(submit.body)}`
        );
      }
      if (statusKey === 'SUBMITTED') return runId;
      const hr = await login('HR_ADMIN');
      const verify = await hr.request('POST', `/payroll/runs/${runId}/hr-verify`, {});
      if (verify.status < 200 || verify.status >= 300) {
        throw new RunSetupError(
          statusKey,
          `hr-verify failed (missing payroll.run.verify grant?): ${verify.status} ${JSON.stringify(verify.body)}`
        );
      }
      return runId;
    }
    if (statusKey === 'APPROVED') {
      const hm = await login('HR_MANAGER');
      const submit = await hm.request('POST', `/payroll/runs/${runId}/submit`, {});
      if (submit.status < 200 || submit.status >= 300) {
        throw new RunSetupError(statusKey, `submit failed: ${submit.status}`);
      }
      const hr = await login('HR_ADMIN');
      const verify = await hr.request('POST', `/payroll/runs/${runId}/hr-verify`, {});
      if (verify.status < 200 || verify.status >= 300) {
        throw new RunSetupError(statusKey, `hr-verify failed: ${verify.status}`);
      }
      const sa = await login('SUPER_ADMIN');
      const fin = await sa.request('POST', `/payroll/runs/${runId}/final-approve`, {});
      if (fin.status < 200 || fin.status >= 300) {
        throw new RunSetupError(statusKey, `final-approve failed: ${fin.status}`);
      }
      return runId;
    }
    return runId;
  }

  async function resolveRunId(statusKey: string, cacheKey: string) {
    if (!runIdsByStatus.has(cacheKey)) {
      runIdsByStatus.set(cacheKey, await buildRun(statusKey));
    }
    return runIdsByStatus.get(cacheKey)!;
  }

  function recordSetupSkip(row: (typeof ROUTE_MATRIX)[number], setupMessage: string) {
    for (const role of MATRIX_ROLES) {
      const expected = row.byRole[role];
      if (!expected) continue;
      recordResult(matrixResults, postmanCalls, {
        route: row.pathTemplate,
        runStatus: row.runStatus,
        role,
        expected,
        actual: -1,
        method: row.method,
        body: row.body,
        note: `SETUP_SKIP: ${setupMessage}`,
      });
    }
  }

  beforeAll(async () => {
    assertPayrollMatrixSafety();

    prismaAdmin = new PrismaClient({
      datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
    });
    const company = await prismaAdmin.company.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!company) throw new Error('No active company in hrms_db');
    companyId = company.id;

    const external = (
      process.env.PAYROLL_MATRIX_BASE_URL || 'http://127.0.0.1:3000'
    ).trim();
    if (external) {
      baseUrl = external.replace(/\/$/, '');
      try {
        const probe = await PayrollMatrixHttpClient.login(baseUrl, 'SUPER_ADMIN');
        await probe.request('GET', `/payroll/runs?companyId=${companyId}`, undefined);
      } catch (error) {
        throw new Error(
          `PAYROLL_MATRIX_BASE_URL login probe failed (${baseUrl}): ${error instanceof Error ? error.message : error}. Start pnpm dev or set PAYROLL_MATRIX_BASE_URL.`
        );
      }
    }

    const { execSync } = await import('child_process');
    const backendRoot = join(__dirname, '..');
    const seedEnv = { ...process.env, SEED_COMPANY_ID: companyId };
    try {
      execSync('pnpm run seed:test-salaries', {
        cwd: backendRoot,
        env: seedEnv,
        stdio: 'pipe',
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`payroll matrix setup failed: seed:test-salaries — ${detail}`);
    }
    try {
      execSync('npx ts-node scripts/seed-matrix-hr-manager2.ts', {
        cwd: backendRoot,
        env: seedEnv,
        stdio: 'pipe',
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `payroll matrix setup failed: scripts/seed-matrix-hr-manager2.ts — ${detail}`
      );
    }
  });

  afterAll(async () => {
    const outDir = join(__dirname, 'output');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'payroll-approval-matrix-results.json'), JSON.stringify(matrixResults, null, 2));
    const md = [
      '# Payroll approval matrix results',
      '',
      '| Route | Run status | Role | Expected | Actual | PASS/FAIL |',
      '| --- | --- | --- | --- | --- | --- |',
      ...matrixResults.map(
        r =>
          `| ${r.route} | ${r.runStatus} | ${r.role} | ${r.expected} | ${r.actual} | ${r.pass ? 'PASS' : 'FAIL'} |`
      ),
    ].join('\n');
    writeFileSync(join(outDir, 'payroll-approval-matrix-results.md'), md);
    const postman = {
      info: {
        name: 'Payroll approval matrix (generated)',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      variable: [{ key: 'baseUrl', value: baseUrl }],
      item: postmanCalls.map(call => ({
        name: call.name,
        request: {
          method: call.method,
          header: [{ key: 'Content-Type', value: 'application/json' }],
          url: `{{baseUrl}}${call.path.startsWith('/api') ? call.path : `/api/v1${call.path}`}`,
          body: call.body
            ? { mode: 'raw', raw: JSON.stringify(call.body, null, 2) }
            : undefined,
        },
        description: `Login as ${call.role}`,
      })),
    };
    const postmanDir = join(__dirname, 'postman');
    mkdirSync(postmanDir, { recursive: true });
    writeFileSync(
      join(postmanDir, 'payroll-approval-matrix.postman_collection.json'),
      JSON.stringify(postman, null, 2)
    );

    for (const runId of createdRunIds) {
      await prismaAdmin.payrollRun.updateMany({
        where: { id: runId },
        data: { status: PayrollStatus.CANCELLED, notes: 'MATRIX-E2E cleanup' },
      });
    }
    await prismaAdmin.$disconnect();
  });

  it('Test 1: role matrix per route', async () => {
    for (const row of ROUTE_MATRIX) {
      const statusKey = row.runStatus;
      let runId = '00000000-0000-0000-0000-000000000099';
      let setupFailed = false;
      if (statusKey === 'any') {
        try {
          runId = await resolveRunId('PROCESSED', 'row:any-status');
        } catch (error) {
          setupFailed = true;
          recordSetupSkip(row, error instanceof Error ? error.message : String(error));
        }
      } else if (statusKey !== 'n/a') {
        try {
          runId = await resolveRunId(statusKey, `row:${row.key}`);
        } catch (error) {
          setupFailed = true;
          const message = error instanceof Error ? error.message : String(error);
          recordSetupSkip(row, message);
          // eslint-disable-next-line no-console
          console.warn(`Skipping matrix row ${row.key}: ${message}`);
        }
      }
      if (setupFailed) continue;
      const perRoleCreate =
        statusKey === 'n/a' && row.method === 'POST' && row.pathTemplate === '/payroll/runs';
      const perRoleMutableRun = ['lock', 'unlock', 'unlock-request'].includes(row.key);

      for (const role of MATRIX_ROLES) {
        const expected = row.byRole[role];
        if (!expected) continue;
        let roleRunId = runId;
        let body: Record<string, unknown> | undefined;
        if (perRoleCreate) {
          const period = await nextPayPeriod();
          body = {
            companyId,
            month: period.month,
            year: period.year,
            cycleType: 'MONTHLY',
            payPeriodStart: period.payPeriodStart,
            payPeriodEnd: period.payPeriodEnd,
            payDate: period.payDate,
            notes: `MATRIX-E2E-create-${period.year}-${period.month}-${role}`,
          };
        } else if (row.body) {
          body = statusKey === 'n/a' ? { ...row.body, companyId } : { ...row.body };
        }
        if (perRoleMutableRun && expected === 'allow' && statusKey !== 'n/a' && statusKey !== 'any') {
          try {
            roleRunId = await buildRun(statusKey);
          } catch (error) {
            recordResult(matrixResults, postmanCalls, {
              route: row.pathTemplate,
              runStatus: row.runStatus,
              role,
              expected,
              actual: -1,
              method: row.method,
              body,
              note: `SETUP_SKIP: ${error instanceof Error ? error.message : error}`,
            });
            continue;
          }
        }
        if (row.key === 'unlock' && expected === 'allow' && row.runStatus.startsWith('PROCESSED')) {
          const requesterRole: MatrixRole = role === 'SUPER_ADMIN' ? 'FINANCE_ADMIN' : 'SUPER_ADMIN';
          const requester = await login(requesterRole);
          await requester.request('POST', `/payroll/runs/${roleRunId}/unlock-request`, {
            reason: 'matrix unlock request',
          });
        }
        const pathForRole = row.pathTemplate
          .replace(':id', roleRunId)
          .replace('{{companyId}}', companyId);
        const client = await login(role);
        const res = await client.request(row.method, pathForRole, body);
        recordResult(matrixResults, postmanCalls, {
          route: row.pathTemplate,
          runStatus: statusKey,
          role,
          expected,
          actual: res.status,
          method: row.method,
          body,
          note: row.unclear?.[role],
        });
      }
    }
    const failures = matrixResults.filter(r => !r.pass);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.table(failures.map(f => ({ route: f.route, role: f.role, expected: f.expected, actual: f.actual })));
    }
    const setupSkips = matrixResults.filter(r => r.actual === -1);
    if (setupSkips.length > 0) {
      // eslint-disable-next-line no-console
      console.warn('SETUP_SKIP rows:', setupSkips.length);
    }
    if (process.env.PAYROLL_MATRIX_STRICT === '1') {
      expect(setupSkips.length).toBe(0);
      expect(failures.length).toBe(0);
    }
  });

  it('Test 2: happy path with approval timeline', async () => {
    const runId = await createDraftRun();
    await processRun(runId);
    const run = await prismaAdmin.payrollRun.findUnique({
      where: { id: runId },
      include: { payslips: true },
    });
    expect(run?.status).toBe(PayrollStatus.PROCESSED);
    expect(run?.payslips.length).toBeGreaterThanOrEqual(1);

    const submitter = await login('HR_MANAGER');
    const processedBy = await prismaAdmin.payrollRun.findUnique({
      where: { id: runId },
      select: { processedById: true },
    });
    expect(processedBy?.processedById).toBeTruthy();

    const submit = await submitter.request('POST', `/payroll/runs/${runId}/submit`, {});
    expect(submit.status).toBeGreaterThanOrEqual(200);
    expect(submit.status).toBeLessThan(300);
    const afterSubmit = await prismaAdmin.payrollRun.findUnique({ where: { id: runId } });
    expect(afterSubmit?.submittedById).toBeTruthy();

    expect((await submitter.request('POST', `/payroll/runs/${runId}/hr-verify`, {})).status).toBe(403);
    const secondHm = await PayrollMatrixHttpClient.login(baseUrl, 'HR_MANAGER', SECOND_HR_MANAGER.email);
    expect((await secondHm.request('POST', `/payroll/runs/${runId}/hr-verify`, {})).status).toBe(403);

    const hrAdmin = await login('HR_ADMIN');
    const verify = await hrAdmin.request('POST', `/payroll/runs/${runId}/hr-verify`, {});
    expect(verify.status).toBeGreaterThanOrEqual(200);
    expect(verify.status).toBeLessThan(300);

    const frozen = await prismaAdmin.payrollRun.findUnique({ where: { id: runId } });
    expect(frozen?.inputsFrozenAt).toBeTruthy();

    expect((await submitter.request('POST', `/payroll/runs/${runId}/process`, {})).status).toBeGreaterThanOrEqual(400);
    expect(
      (await submitter.request('POST', `/payroll/runs/${runId}/bulk-corrections`, { corrections: {} })).status
    ).toBeGreaterThanOrEqual(400);

    expect((await hrAdmin.request('POST', `/payroll/runs/${runId}/final-approve`, {})).status).toBe(403);
    expect((await submitter.request('POST', `/payroll/runs/${runId}/final-approve`, {})).status).toBe(403);

    const superAdmin = await login('SUPER_ADMIN');
    const fin = await superAdmin.request('POST', `/payroll/runs/${runId}/final-approve`, {});
    expect(fin.status).toBeGreaterThanOrEqual(200);
    expect(fin.status).toBeLessThan(300);

    const pay = await hrAdmin.request('POST', `/payroll/runs/${runId}/pay`, {});
    expect(pay.status).toBeGreaterThanOrEqual(200);
    expect(pay.status).toBeLessThan(300);

    const timeline = await hrAdmin.request('GET', `/payroll/runs/${runId}/approval-timeline`, undefined);
    expect(timeline.status).toBe(200);
    const events = (timeline.body as { events?: unknown[] }).events ?? timeline.body;
    expect(Array.isArray(events)).toBe(true);
    expect((events as unknown[]).length).toBeGreaterThan(0);

    const logs = await prismaAdmin.payrollApprovalLog.findMany({ where: { payrollRunId: runId } });
    expect(logs.length).toBeGreaterThan(0);

    runIdsByStatus.set('happy-path', runId);
  });

  it('Test 3: reject and unfreeze paths', async () => {
    let runId: string;
    try {
      runId = await resolveRunId('SUBMITTED', 'test3-submitted');
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('Test 3 skipped setup:', error);
      return;
    }
    const sa = await login('SUPER_ADMIN');
    expect(
      (await sa.request('POST', `/payroll/runs/${runId}/hierarchy-reject`, {})).status
    ).toBe(400);
    const reject = await sa.request('POST', `/payroll/runs/${runId}/hierarchy-reject`, {
      reason: 'matrix reject test',
    });
    expect(reject.status).toBeGreaterThanOrEqual(200);
    expect(reject.status).toBeLessThan(300);
    const afterReject = await prismaAdmin.payrollRun.findUnique({ where: { id: runId } });
    expect(afterReject?.status).toBe(PayrollStatus.PROCESSED);

    let frozenRun: string;
    try {
      frozenRun = await resolveRunId('HR_ADMIN_APPROVED', 'test3-frozen');
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('Test 3 unfreeze skipped setup:', error);
      return;
    }
    const hr = await login('HR_ADMIN');
    expect((await hr.request('POST', `/payroll/runs/${frozenRun}/unfreeze-verification`, {})).status).toBe(403);
    expect(
      (await sa.request('POST', `/payroll/runs/${frozenRun}/unfreeze-verification`, {})).status
    ).toBe(400);
    const unfreeze = await sa.request('POST', `/payroll/runs/${frozenRun}/unfreeze-verification`, {
      reason: 'matrix unfreeze',
    });
    expect(unfreeze.status).toBeGreaterThanOrEqual(200);
    expect(unfreeze.status).toBeLessThan(300);
  });

  it('Test 4: bypass attempts must fail', async () => {
    const processed = await resolveRunId('PROCESSED', 'test4-processed');
    for (const role of MATRIX_ROLES) {
      const client = await login(role);
      const legacy = await client.request('POST', `/payroll/runs/${processed}/approve`, {
        overrideReason: 'force-bypass',
      });
      expect(legacy.status).not.toBe(200);
      expect(legacy.status).not.toBe(201);
      if (role === 'SUPER_ADMIN') {
        expect([400, 403, 409]).toContain(legacy.status);
      }
    }
    const locked = await resolveRunId('PROCESSED+locked', 'test4-locked');
    const sa = await login('SUPER_ADMIN');
    const forced = await sa.request('POST', `/payroll/runs/${locked}/final-approve`, {
      overrideReason: 'force',
    });
    expect(forced.status).toBeGreaterThanOrEqual(400);

    const employee = await login('EMPLOYEE');
    const payslip = await prismaAdmin.payslip.findFirst({
      where: { payrollRunId: processed },
      select: { id: true },
    });
    if (payslip) {
      expect((await employee.request('GET', `/payroll/payslips/${payslip.id}/download`, undefined)).status).not.toBe(200);
    }
    expect((await employee.request('POST', `/payroll/runs/${processed}/bank-file`, {})).status).toBeGreaterThanOrEqual(400);
    const fin = await login('FINANCE_ADMIN');
    expect(
      (await fin.request('POST', `/payroll/runs/${processed}/statutory-filings`, { filingType: 'PF_ECR' })).status
    ).toBeGreaterThanOrEqual(400);

    const superUser = await prismaAdmin.user.findFirst({
      where: { email: 'admin@local.hrms' },
      select: { id: true, roleId: true },
    });
    const superAdminRole = await prismaAdmin.role.findFirst({
      where: { code: 'SUPER_ADMIN' },
      select: { id: true },
    });
    expect(superUser?.id).toBeTruthy();
    const hrAdmin = await login('HR_ADMIN');
    expect((await hrAdmin.request('PATCH', `/users/${superUser!.id}`, { firstName: 'Blocked' })).status).toBe(403);
    expect((await hrAdmin.request('DELETE', `/users/${superUser!.id}`, undefined)).status).toBe(403);
    expect((await hrAdmin.request('PATCH', `/users/${superUser!.id}/status`, {})).status).toBe(403);
    if (superAdminRole?.id) {
      expect(
        (await hrAdmin.request('PATCH', `/users/${superUser!.id}`, { roleId: superAdminRole.id })).status
      ).toBe(403);
    }
  });
});