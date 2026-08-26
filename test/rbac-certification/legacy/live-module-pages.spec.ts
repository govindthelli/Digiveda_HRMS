import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_ADMIN_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_NAME,
  LIVE_COVERAGE_ONBOARDING_WELCOME,
  LIVE_COVERAGE_PLAN_NAME,
  LIVE_COVERAGE_PROJECT_NAME,
  LIVE_COVERAGE_TEMPLATE_NAME,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  seedLiveCoverageData,
} from '../support/live-coverage';

test.describe('Live Module Pages', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('admin can load core admin onboarding, project, and benefits pages with live data', async ({
    page,
  }) => {
    await loginAsLiveUser(page, LIVE_COVERAGE_ADMIN_EMAIL);

    await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /onboarding/i })).toBeVisible();
    await expect(page.getByText(LIVE_COVERAGE_EMPLOYEE_NAME)).toBeVisible();
    await expect(page.getByText(LIVE_COVERAGE_TEMPLATE_NAME)).toBeVisible();

    await page.goto('/onboarding/templates', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Onboarding Templates' })
    ).toBeVisible();
    await expect(page.getByText(LIVE_COVERAGE_TEMPLATE_NAME)).toBeVisible();
    await expect(page.getByText('Template used by the live browser E2E flow')).toBeVisible();

    await page.goto('/projects', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('cell', { name: LIVE_COVERAGE_PROJECT_NAME }).first()
    ).toBeVisible();
    await expect(page.getByRole('cell', { name: 'E2E-PRJ-WEB' }).first()).toBeVisible();

    await page.goto('/payroll/benefits', { waitUntil: 'domcontentloaded' });
    const planCard = page
      .locator('div.rounded-xl.border.border-gray-200.p-4')
      .filter({ has: page.getByRole('heading', { level: 3, name: LIVE_COVERAGE_PLAN_NAME }) })
      .first();

    await expect(
      page.getByRole('heading', { level: 3, name: LIVE_COVERAGE_PLAN_NAME })
    ).toBeVisible();
    await expect(planCard).toContainText('E2E-PLAN-001');
    await expect(planCard).toContainText('Live E2E Provider');
  });

  test('employee can load core employee onboarding and profile pages with live data', async ({
    page,
  }) => {
    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);

    await page.goto('/onboarding/my-onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /my onboarding/i })).toBeVisible();
    await expect(page.getByText(LIVE_COVERAGE_ONBOARDING_WELCOME)).toBeVisible();
    await expect(page.getByText('Code of Conduct')).toBeVisible();

    await page.goto('/profile', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(LIVE_COVERAGE_EMPLOYEE_NAME)).toBeVisible();
    await expect(page.getByText('E2EEMP01', { exact: true })).toBeVisible();
    await expect(
      page.locator(`input[value="${LIVE_COVERAGE_EMPLOYEE_EMAIL}"]`).first()
    ).toBeVisible();
  });
});
