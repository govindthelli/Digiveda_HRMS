import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const liveCoverageData = require('../../performance/live-coverage-data.runtime.cjs');

export const {
  LIVE_COVERAGE_ADMIN_EMAIL,
  LIVE_COVERAGE_BENEFIT_PLAN_ID,
  LIVE_COVERAGE_COMPANY_ID,
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_ID,
  LIVE_COVERAGE_EMPLOYEE_NAME,
  LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID,
  LIVE_COVERAGE_ONBOARDING_FORM_ID,
  LIVE_COVERAGE_ONBOARDING_ID,
  LIVE_COVERAGE_ONBOARDING_TASK_ID,
  LIVE_COVERAGE_ONBOARDING_WELCOME,
  LIVE_COVERAGE_PASSWORD,
  LIVE_COVERAGE_PLAN_NAME,
  LIVE_COVERAGE_PROJECT_ID,
  LIVE_COVERAGE_PROJECT_NAME,
  LIVE_COVERAGE_PROJECT_TASK_ID,
  LIVE_COVERAGE_PROJECT_TASK_NAME,
  LIVE_COVERAGE_ROLE_CODES,
  LIVE_COVERAGE_TEMPLATE_NAME,
  LIVE_COVERAGE_USERS,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  prisma,
  seedLiveCoverageData,
} = liveCoverageData;

const API_BASE_URL = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const waitForApiReady = async (page: Page) => {
  const deadline = Date.now() + 30000;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const response = await page.request.get(`${API_BASE_URL}/health/ready`, {
        timeout: 5000,
      });
      if (response.ok()) return;
      lastError = new Error(`API readiness returned ${response.status()}`);
    } catch (error) {
      lastError = error;
    }
    await page.waitForTimeout(1000);
  }

  throw lastError instanceof Error ? lastError : new Error('API did not become ready');
};

export const loginAsLiveUser = async (
  page: Page,
  email: string,
  password: string = LIVE_COVERAGE_PASSWORD
) => {
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForApiReady(page);
    await page.context().clearCookies();
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page
      .evaluate(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
      })
      .catch(() => undefined);
    await page.getByRole('textbox', { name: 'Email address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill(password);
    await page.getByRole('button', { name: 'Sign in to your account' }).click();

    try {
      await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
      return;
    } catch (error) {
      lastError = error;
      const networkErrorVisible = await page
        .getByRole('alert')
        .filter({ hasText: 'Network Error' })
        .isVisible()
        .catch(() => false);
      if (!networkErrorVisible || attempt === 2) {
        throw error;
      }
      await page.waitForTimeout(1500);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Unable to log in live user');
};

export const clearLiveUserSession = async (page: Page) => {
  try {
    const csrfResponse = await page.request.get(`${API_BASE_URL}/auth/csrf-token`, {
      timeout: 5000,
    });
    const csrfPayload = csrfResponse.ok()
      ? ((await csrfResponse.json()) as { csrfToken?: string; data?: { csrfToken?: string } })
      : {};
    const csrfToken = csrfPayload.data?.csrfToken || csrfPayload.csrfToken;
    await page.request.post(`${API_BASE_URL}/auth/logout`, {
      headers: csrfToken ? { 'x-csrf-token': csrfToken } : undefined,
      timeout: 5000,
    });
  } catch {
    // Browser state is still cleared below. The server logout is best-effort for
    // tests that are already unauthenticated or intentionally invalidating tokens.
  }
  await page.context().clearCookies();
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page
    .evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    })
    .catch(() => undefined);
  await expect(page).toHaveURL(/\/login$/);
};
