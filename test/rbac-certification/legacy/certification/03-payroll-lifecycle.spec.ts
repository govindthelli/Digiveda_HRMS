import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_COMPANY_ID,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  prisma,
  seedLiveCoverageData,
} from '../../support/live-coverage';
import { captureEvidence, loginAsRole, logout } from './support/certification';

test.describe('Payroll lifecycle certification', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('finance admin creates, processes, locks, approves, and pays a payroll run', async ({
    page,
  }, testInfo) => {
    test.setTimeout(5 * 60 * 1000);
    await loginAsRole(page, 'FINANCE_ADMIN');
    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Payroll Processing' })).toBeVisible();

    const createCard = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Create Payroll Run' }) });
    await expect(createCard).toBeVisible({ timeout: 30_000 });
    const inputs = createCard.locator('input');
    await expect(inputs).toHaveCount(5);
    await inputs.nth(0).fill('5');
    await inputs.nth(1).fill('2026');
    await inputs.nth(2).fill('2026-05-01');
    await inputs.nth(3).fill('2026-05-31');
    await inputs.nth(4).fill('2026-06-01');
    await createCard.getByRole('button', { name: 'Create' }).click();

    await expect
      .poll(async () =>
        prisma.payrollRun.findFirst({
          where: {
            companyId: LIVE_COVERAGE_COMPANY_ID,
            year: 2026,
            month: 5,
          },
          select: { id: true, status: true },
        })
      )
      .toEqual(expect.objectContaining({ status: 'DRAFT' }));
    const payrollRun = await prisma.payrollRun.findFirstOrThrow({
      where: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
        year: 2026,
        month: 5,
      },
      select: { id: true },
    });
    const runId = payrollRun.id;
    const runSelect = page
      .locator('section')
      .filter({ hasText: 'Select a run to inspect' })
      .locator('select');

    const operations = page
      .locator('section')
      .filter({ hasText: 'Run Operations' })
      .last();
    await runSelect.selectOption(runId);
    await expect(runSelect).toHaveValue(runId);
    const processButton = operations.getByRole('button', { name: 'Process' });
    await expect(processButton).toBeEnabled();
    await processButton.click();
    await expect
      .poll(async () => {
        const [run, job] = await Promise.all([
          prisma.payrollRun.findUnique({
            where: { id: runId },
            select: { status: true },
          }),
          prisma.payrollProcessingJob.findFirst({
            where: { payrollRunId: runId },
            orderBy: { createdAt: 'desc' },
            select: { status: true, errorMessage: true },
          }),
        ]);
        return {
          runStatus: run?.status,
          jobStatus: job?.status ?? null,
          errorMessage: job?.errorMessage ?? null,
        };
      })
      .toEqual(
        expect.objectContaining({
          runStatus: expect.stringMatching(/^(PROCESSING|PROCESSED)$/),
        })
      );
    await expect
      .poll(
        async () => {
          const [run, job] = await Promise.all([
            prisma.payrollRun.findFirst({
              where: {
                companyId: LIVE_COVERAGE_COMPANY_ID,
                year: 2026,
                month: 5,
              },
              select: { status: true },
            }),
            prisma.payrollProcessingJob.findFirst({
              where: { payrollRunId: runId },
              orderBy: { createdAt: 'desc' },
              select: { status: true, errorMessage: true },
            }),
          ]);
          return job?.status === 'FAILED'
            ? `FAILED: ${job.errorMessage || 'unknown payroll processing error'}`
            : run?.status;
        },
        { timeout: 120_000 }
      )
      .toBe('PROCESSED');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await runSelect.selectOption(runId);
    await operations.getByRole('button', { name: 'Lock' }).click();
    await expect
      .poll(async () =>
        prisma.payrollRun.findFirst({
          where: { companyId: LIVE_COVERAGE_COMPANY_ID, year: 2026, month: 5 },
          select: { lockedAt: true },
        })
      )
      .toEqual(expect.objectContaining({ lockedAt: expect.any(Date) }));

    await operations.getByRole('button', { name: 'Approve' }).click();
    await expect
      .poll(async () =>
        prisma.payrollRun.findFirst({
          where: { companyId: LIVE_COVERAGE_COMPANY_ID, year: 2026, month: 5 },
          select: { status: true },
        })
      )
      .toEqual({ status: 'APPROVED' });

    await operations.getByRole('button', { name: 'Mark as Paid' }).click();
    await expect
      .poll(async () =>
        prisma.payrollRun.findFirst({
          where: { companyId: LIVE_COVERAGE_COMPANY_ID, year: 2026, month: 5 },
          select: { status: true, totalEmployees: true },
        })
      )
      .toEqual(expect.objectContaining({ status: 'PAID', totalEmployees: 9 }));
    await captureEvidence(page, testInfo, 'payroll-run-paid');
    await logout(page);
  });

  test('finance manager has read-only payroll access and direct mutation is denied', async ({
    page,
  }, testInfo) => {
    await loginAsRole(page, 'FINANCE_MANAGER');
    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Payroll Processing' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Create Payroll Run' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Process' })).toHaveCount(0);

    const response = await page.request.post(
      'http://127.0.0.1:3100/api/v1/payroll/runs',
      {
        data: {
          companyId: LIVE_COVERAGE_COMPANY_ID,
          month: 6,
          year: 2026,
          payPeriodStart: '2026-06-01',
          payPeriodEnd: '2026-06-30',
          payDate: '2026-07-01',
        },
      }
    );
    expect(response.status()).toBe(403);
    await captureEvidence(page, testInfo, 'finance-manager-read-only-payroll');
    await logout(page);
  });
});
