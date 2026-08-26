import { expect, test } from '@playwright/test';
import { prisma } from '../../support/local-seed';
import {
  LIVE_COVERAGE_PASSWORD,
  captureEvidence,
  certificationRoles,
  certificationUsers,
  collectVisibleControls,
  getProtectedRoutes,
  loginAsRole,
  logout,
  roleCanAccessPath,
  writeEvidence,
  writeMarkdownEvidence,
} from './support/certification';

test.describe('Full role, route, and visible-control certification', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterAll(async () => {
    // The dev-seed accounts are shared fixtures that must survive the run; only
    // release the connection.
    await prisma.$disconnect();
  });

  test('authentication positive, negative, disabled-account, logout, and persistence paths', async ({
    page,
  }, testInfo) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login$/);

    await page.getByRole('textbox', { name: 'Email address' }).fill('not-an-email');
    await page.getByRole('textbox', { name: 'Password' }).fill('short');
    await page.getByRole('button', { name: 'Sign in to your account' }).click();
    await expect(page.getByText('Please enter a valid email address')).toBeVisible();
    await expect(page.getByText('Password must be at least 12 characters')).toBeVisible();

    await page.getByRole('textbox', { name: 'Email address' }).fill(certificationUsers.EMPLOYEE.email);
    await page
      .getByRole('textbox', { name: 'Password' })
      .fill('DefinitelyWrongPassword123!');
    await page.getByRole('button', { name: 'Sign in to your account' }).click();
    await expect(page.getByText('Invalid credentials. Please check and try again.')).toBeVisible();

    await prisma.user.update({
      where: { email: certificationUsers.ADMIN.email },
      data: { isActive: false },
    });
    await page.getByRole('textbox', { name: 'Email address' }).fill(certificationUsers.ADMIN.email);
    await page
      .getByRole('textbox', { name: 'Password' })
      .fill(certificationUsers.ADMIN.password || LIVE_COVERAGE_PASSWORD);
    await page.getByRole('button', { name: 'Sign in to your account' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('alert')).toBeVisible();
    await prisma.user.update({
      where: { email: certificationUsers.ADMIN.email },
      data: { isActive: true, failedLoginAttempts: 0, lockedUntil: null },
    });

    await loginAsRole(page, 'EMPLOYEE');
    await expect(page).toHaveURL(/\/dashboard/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/dashboard/);
    await captureEvidence(page, testInfo, 'authenticated-employee-dashboard');

    await logout(page);
    await expect(page).toHaveURL(/\/login$/);
  });

  test('all nine roles load or are explicitly denied on every protected route', async ({
    page,
  }, testInfo) => {
    test.setTimeout(45 * 60 * 1000);

    const routes = getProtectedRoutes();
    const report: Array<{
      role: string;
      route: string;
      expected: 'allowed' | 'restricted';
      result: 'allowed' | 'restricted' | 'failed';
      finalPath: string;
      controls: ReturnType<typeof collectVisibleControls> extends Promise<infer T> ? T : never;
      apiCalls: string[];
      issues: string[];
    }> = [];
    let activeApiCalls: string[] = [];
    let activeIssues: string[] = [];

    page.on('pageerror', error => {
      activeIssues.push(`pageerror: ${error.message}`);
    });
    page.on('console', message => {
      if (message.type() === 'error' && !/frame-ancestors|React DevTools/i.test(message.text())) {
        activeIssues.push(`console: ${message.text()}`);
      }
    });
    page.on('response', response => {
      if (!response.url().includes('/api/')) return;
      const parsed = new URL(response.url());
      activeApiCalls.push(`${response.request().method()} ${response.status()} ${parsed.pathname}`);
      if (response.status() >= 400) {
        activeIssues.push(
          `api: ${response.request().method()} ${response.status()} ${parsed.pathname}`
        );
      }
    });
    page.on('requestfailed', request => {
      if (!request.url().includes('/api/')) return;
      const errorText = request.failure()?.errorText || '';
      if (/net::ERR_ABORTED/i.test(errorText)) return;
      activeIssues.push(
        `requestfailed: ${request.method()} ${request.url()} ${errorText}`
      );
    });

    for (const roleCode of certificationRoles) {
      await loginAsRole(page, roleCode);
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await captureEvidence(page, testInfo, `${roleCode.toLowerCase()}-dashboard`);

      let denialCaptured = false;
      for (const route of routes) {
        activeApiCalls = [];
        activeIssues = [];
        const expectedAllowed = roleCanAccessPath(roleCode, route);

        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.locator('main').waitFor({ state: 'visible', timeout: 15_000 });
        await page.waitForTimeout(250);

        const finalPath = new URL(page.url()).pathname;
        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);
        const controls = await collectVisibleControls(page);
        const unlabeled = controls.filter(control => !control.label);
        const expected = expectedAllowed ? 'allowed' : 'restricted';
        const result =
          restricted === !expectedAllowed && activeIssues.length === 0 && unlabeled.length === 0
            ? expected
            : 'failed';

        if (unlabeled.length > 0) {
          activeIssues.push(`${unlabeled.length} visible controls have no accessible label`);
        }
        if (expectedAllowed && restricted) {
          activeIssues.push('route was unexpectedly restricted');
        }
        if (!expectedAllowed && !restricted) {
          activeIssues.push('route was unexpectedly accessible');
        }

        report.push({
          role: roleCode,
          route,
          expected,
          result,
          finalPath,
          controls,
          apiCalls: [...new Set(activeApiCalls)],
          issues: [...new Set(activeIssues)],
        });

        if (restricted && !denialCaptured) {
          await captureEvidence(page, testInfo, `${roleCode.toLowerCase()}-permission-denial`);
          denialCaptured = true;
        }
      }

      await logout(page);
    }

    writeEvidence('role-route-control-matrix.json', report);
    const failures = report.filter(entry => entry.result === 'failed');
    const markdown = [
      '# Role, Route, and Control Matrix',
      '',
      `Routes: ${routes.length}`,
      `Roles: ${certificationRoles.length}`,
      `Checks: ${report.length}`,
      `Failures: ${failures.length}`,
      '',
      '| Role | Route | Expected | Result | Controls | API calls |',
      '| --- | --- | --- | --- | ---: | ---: |',
      ...report.map(
        entry =>
          `| ${entry.role} | \`${entry.route}\` | ${entry.expected} | ${entry.result} | ${entry.controls.length} | ${entry.apiCalls.length} |`
      ),
      '',
      ...(failures.length
        ? [
            '## Failures',
            '',
            ...failures.map(
              entry =>
                `- ${entry.role} \`${entry.route}\`: ${entry.issues.join('; ') || 'state mismatch'}`
            ),
          ]
        : ['All role-route-control checks passed.']),
    ].join('\n');
    writeMarkdownEvidence('role-route-control-matrix.md', markdown);

    expect(failures, JSON.stringify(failures.slice(0, 20), null, 2)).toEqual([]);
  });
});
