# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: live-flow-goals-journey.spec.ts >> employee adds a goal with the keyboard only and submits it for approval
- Location: test\rbac-certification\live-flow-goals-journey.spec.ts:120:1

# Error details

```
Error: API readiness returned 500
```

# Test source

```ts
  1   | import { createRequire } from 'node:module';
  2   | import { expect, type Page } from '@playwright/test';
  3   | 
  4   | const require = createRequire(import.meta.url);
  5   | const liveCoverageData = require('../../performance/live-coverage-data.runtime.cjs');
  6   | 
  7   | export const {
  8   |   LIVE_COVERAGE_ADMIN_EMAIL,
  9   |   LIVE_COVERAGE_BENEFIT_PLAN_ID,
  10  |   LIVE_COVERAGE_COMPANY_ID,
  11  |   LIVE_COVERAGE_EMPLOYEE_EMAIL,
  12  |   LIVE_COVERAGE_EMPLOYEE_ID,
  13  |   LIVE_COVERAGE_EMPLOYEE_NAME,
  14  |   LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID,
  15  |   LIVE_COVERAGE_ONBOARDING_FORM_ID,
  16  |   LIVE_COVERAGE_ONBOARDING_ID,
  17  |   LIVE_COVERAGE_ONBOARDING_TASK_ID,
  18  |   LIVE_COVERAGE_ONBOARDING_WELCOME,
  19  |   LIVE_COVERAGE_PASSWORD,
  20  |   LIVE_COVERAGE_PLAN_NAME,
  21  |   LIVE_COVERAGE_PROJECT_ID,
  22  |   LIVE_COVERAGE_PROJECT_NAME,
  23  |   LIVE_COVERAGE_PROJECT_TASK_ID,
  24  |   LIVE_COVERAGE_PROJECT_TASK_NAME,
  25  |   LIVE_COVERAGE_ROLE_CODES,
  26  |   LIVE_COVERAGE_TEMPLATE_NAME,
  27  |   LIVE_COVERAGE_USERS,
  28  |   cleanupLiveCoverageData,
  29  |   disconnectLiveCoverageData,
  30  |   prisma,
  31  |   seedLiveCoverageData,
  32  | } = liveCoverageData;
  33  | 
  34  | const API_BASE_URL = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';
  35  | 
  36  | const waitForApiReady = async (page: Page) => {
  37  |   const deadline = Date.now() + 30000;
  38  |   let lastError: unknown;
  39  | 
  40  |   while (Date.now() < deadline) {
> 41  |     try {
      |                   ^ Error: API readiness returned 500
  42  |       const response = await page.request.get(`${API_BASE_URL}/health/ready`, {
  43  |         timeout: 5000,
  44  |       });
  45  |       if (response.ok()) return;
  46  |       lastError = new Error(`API readiness returned ${response.status()}`);
  47  |     } catch (error) {
  48  |       lastError = error;
  49  |     }
  50  |     await page.waitForTimeout(1000);
  51  |   }
  52  | 
  53  |   throw lastError instanceof Error ? lastError : new Error('API did not become ready');
  54  | };
  55  | 
  56  | export const loginAsLiveUser = async (
  57  |   page: Page,
  58  |   email: string,
  59  |   password: string = LIVE_COVERAGE_PASSWORD
  60  | ) => {
  61  |   let lastError: unknown;
  62  | 
  63  |   for (let attempt = 0; attempt < 3; attempt += 1) {
  64  |     await waitForApiReady(page);
  65  |     await page.context().clearCookies();
  66  |     await page.goto('/login', { waitUntil: 'domcontentloaded' });
  67  |     await page
  68  |       .evaluate(() => {
  69  |         window.localStorage.clear();
  70  |         window.sessionStorage.clear();
  71  |       })
  72  |       .catch(() => undefined);
  73  |     await page.getByRole('textbox', { name: 'Email address' }).fill(email);
  74  |     await page.getByRole('textbox', { name: 'Password' }).fill(password);
  75  |     await page.getByRole('button', { name: 'Sign in to your account' }).click();
  76  | 
  77  |     try {
  78  |       await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  79  |       return;
  80  |     } catch (error) {
  81  |       lastError = error;
  82  |       const networkErrorVisible = await page
  83  |         .getByRole('alert')
  84  |         .filter({ hasText: 'Network Error' })
  85  |         .isVisible()
  86  |         .catch(() => false);
  87  |       if (!networkErrorVisible || attempt === 2) {
  88  |         throw error;
  89  |       }
  90  |       await page.waitForTimeout(1500);
  91  |     }
  92  |   }
  93  | 
  94  |   throw lastError instanceof Error ? lastError : new Error('Unable to log in live user');
  95  | };
  96  | 
  97  | export const clearLiveUserSession = async (page: Page) => {
  98  |   try {
  99  |     const csrfResponse = await page.request.get(`${API_BASE_URL}/auth/csrf-token`, {
  100 |       timeout: 5000,
  101 |     });
  102 |     const csrfPayload = csrfResponse.ok()
  103 |       ? ((await csrfResponse.json()) as { csrfToken?: string; data?: { csrfToken?: string } })
  104 |       : {};
  105 |     const csrfToken = csrfPayload.data?.csrfToken || csrfPayload.csrfToken;
  106 |     await page.request.post(`${API_BASE_URL}/auth/logout`, {
  107 |       headers: csrfToken ? { 'x-csrf-token': csrfToken } : undefined,
  108 |       timeout: 5000,
  109 |     });
  110 |   } catch {
  111 |     // Browser state is still cleared below. The server logout is best-effort for
  112 |     // tests that are already unauthenticated or intentionally invalidating tokens.
  113 |   }
  114 |   await page.context().clearCookies();
  115 |   await page.goto('/login', { waitUntil: 'domcontentloaded' });
  116 |   await page
  117 |     .evaluate(() => {
  118 |       window.localStorage.clear();
  119 |       window.sessionStorage.clear();
  120 |     })
  121 |     .catch(() => undefined);
  122 |   await expect(page).toHaveURL(/\/login$/);
  123 | };
  124 | 
```