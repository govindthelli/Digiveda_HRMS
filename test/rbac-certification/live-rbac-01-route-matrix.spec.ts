import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import {
  LOCAL_SEED_BY_ROLE,
  LOCAL_SEED_ROLE_CODES,
  type LocalSeedRoleCode,
} from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, protectedRoutes, reportDir } from './support/rbac';

const roleFilter = (process.env.RBAC_ROLES || '').trim();
const roles = (
  roleFilter
    ? (roleFilter.split(',').map(value => value.trim()) as LocalSeedRoleCode[])
    : LOCAL_SEED_ROLE_CODES
).filter(role => LOCAL_SEED_BY_ROLE[role]);

type RouteResult = {
  role: string;
  route: string;
  expected: 'allowed' | 'restricted';
  observed: 'allowed' | 'restricted' | 'redirected';
  finalPath: string;
  controlCount: number;
  unlabeledControls: string[];
  disabledControls: number;
  overflow: boolean;
  emptyMain: boolean;
  heading: string;
  issues: string[];
};

for (const role of roles) {
  test.describe(`route matrix: ${role}`, () => {
    test.describe.configure({ mode: 'serial' });

    test(`${role} sweeps every protected route`, async ({ page }) => {
      test.setTimeout(40 * 60 * 1000);
      const account = LOCAL_SEED_BY_ROLE[role];
      const results: RouteResult[] = [];
      let issues: string[] = [];

      page.on('pageerror', error => issues.push(`pageerror: ${error.message.split('\n')[0]}`));
      page.on('console', message => {
        if (message.type() !== 'error') return;
        const text = message.text();
        if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
        issues.push(`console: ${text.slice(0, 300)}`);
      });
      page.on('response', response => {
        const url = response.url();
        if (!url.includes('/api/')) return;
        if (response.status() < 400) return;
        const { pathname } = new URL(url);
        if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) {
          return;
        }
        issues.push(`api ${response.status()}: ${response.request().method()} ${pathname}`);
      });
      page.on('requestfailed', request => {
        if (!request.url().includes('/api/')) return;
        const errorText = request.failure()?.errorText || '';
        if (/net::ERR_ABORTED/i.test(errorText)) return;
        issues.push(
          `requestfailed: ${request.method()} ${new URL(request.url()).pathname} ${errorText}`
        );
      });

      await loginAsLiveUser(page, account.email, account.password);

      for (const route of protectedRoutes()) {
        issues = [];
        const expectedAllowed = canAccessPath({ role: { code: role } }, route);

        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page
          .locator('main')
          .waitFor({ state: 'visible', timeout: 20000 })
          .catch(() => {
            issues.push('main never became visible');
          });
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

        const finalPath = new URL(page.url()).pathname;
        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);
        const controls = await collectVisibleControls(page).catch(() => []);
        const mainText = await page
          .locator('main')
          .innerText()
          .catch(() => '');
        const overflow = await page
          .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
          .catch(() => false);
        const heading = await page
          .locator('main h1')
          .first()
          .innerText({ timeout: 2000 })
          .catch(() => '');

        const observed: RouteResult['observed'] = restricted
          ? 'restricted'
          : finalPath === route
            ? 'allowed'
            : 'redirected';

        if (expectedAllowed && restricted) issues.push('route unexpectedly restricted');
        if (!expectedAllowed && !restricted) {
          issues.push(`route unexpectedly accessible (landed ${finalPath})`);
        }
        // A page with no <h1> gives the user nothing to orient by. This catches
        // pages whose loading/empty/error branches skip <PageHeader> entirely,
        // which "main is short" cannot distinguish from a legitimate empty state.
        if (expectedAllowed && !restricted && !heading.trim()) {
          issues.push('page renders no h1 heading');
        }
        if (overflow) issues.push('horizontal overflow at 1440px');
        const unlabeled = controls
          .filter(control => !control.label)
          .map(control => `${control.tag}${control.type ? `[${control.type}]` : ''}`);
        if (unlabeled.length) {
          issues.push(`${unlabeled.length} visible controls have no accessible label`);
        }

        results.push({
          role,
          route,
          expected: expectedAllowed ? 'allowed' : 'restricted',
          observed,
          finalPath,
          controlCount: controls.length,
          unlabeledControls: [...new Set(unlabeled)],
          disabledControls: controls.filter(control => control.disabled).length,
          overflow,
          emptyMain: mainText.trim().length < 40,
          heading: heading.trim(),
          issues: [...new Set(issues)],
        });
      }

      await clearLiveUserSession(page).catch(() => undefined);

      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, `route-matrix-${role.replace(/[^A-Z_]/gi, '_')}.json`),
        JSON.stringify(results, null, 2)
      );

      const failed = results.filter(entry => entry.issues.length > 0);
      expect(
        failed.map(entry => `${entry.role} ${entry.route}: ${entry.issues.join(' | ')}`),
        `${failed.length}/${results.length} routes reported issues`
      ).toEqual([]);
    });
  });
}
