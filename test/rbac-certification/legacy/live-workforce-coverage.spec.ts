import { expect, test } from '@playwright/test';
import { expectNoSeriousAccessibilityViolations } from '../support/accessibility';
import {
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  cleanupLiveCoverageData,
  clearLiveUserSession,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  seedLiveCoverageData,
} from '../support/live-coverage';

test.describe('Live Workforce Coverage', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('admin can load live leave, attendance, and payroll workspaces', async ({ page }) => {
    await loginAsLiveUser(page, 'e2e.hr.admin@local.hrms.test');

    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();
    await expect(page.getByText('Policy Engine')).toBeVisible();
    await expect(page.getByText('Encashment Admin')).toBeVisible();

    await page.goto('/attendance', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Attendance Operations' })).toBeVisible();
    await expect(page.getByText('Office Check-In / Check-Out')).toBeVisible();
    await expect(page.getByText('Reports, Analytics, Exports')).toBeVisible();

    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Payroll Processing' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payroll Runs' })).toBeVisible();
    await expect(page.getByText('Full & Final', { exact: true })).toBeVisible();
  });

  test('employee gets self-service workflows and payroll RBAC protection', async ({ page }) => {
    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);

    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();
    await expect(page.getByText('Apply & Workflow')).toBeVisible();
    await expect(page.getByText('Policy Engine')).toHaveCount(0);

    await page.goto('/attendance', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Attendance Operations' })).toBeVisible();
    await expect(page.getByText('Attendance History')).toBeVisible();

    await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Payslips' })).toBeVisible();
    await expect(page.getByText('Payslip list')).toBeVisible();

    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payroll Processing' })).toHaveCount(0);
  });

  test('live login surfaces invalid credential errors', async ({ page }) => {
    await clearLiveUserSession(page);
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.getByRole('textbox', { name: 'Email address' }).fill(LIVE_COVERAGE_EMPLOYEE_EMAIL);
    await page.getByRole('textbox', { name: 'Password' }).fill('DefinitelyWrong123!');
    await page.getByRole('button', { name: 'Sign in to your account' }).click();

    await expect(page.getByText('Invalid credentials. Please check and try again.')).toBeVisible();
  });

  test('core employee flows pass serious accessibility checks', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Axe coverage is run in Chromium only.');

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await expectNoSeriousAccessibilityViolations(page);

    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);

    await page.goto('/onboarding/my-onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /my onboarding/i })).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page);

    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page);

    await page.goto('/attendance', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Attendance Operations' })).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page);

    await clearLiveUserSession(page);
  });
});
