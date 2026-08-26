import { expect, test, type Page } from '@playwright/test';
import {
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  seedLiveCoverageData,
} from '../support/live-coverage';

const expectNoHorizontalOverflow = async (page: Page) => {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  expect(hasOverflow).toBe(false);
};

test.describe('Live Mobile Coverage', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('employee self-service pages remain usable on a mobile viewport', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);

    await page.goto('/onboarding/my-onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /my onboarding/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto('/attendance', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Attendance Operations' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Payslips' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
