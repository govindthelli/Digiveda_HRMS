import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import {
  certificationRoles,
  getProtectedRoutes,
  loginAsRole,
  roleCanAccessPath,
  collectVisibleControls,
  type CertificationRoleCode,
} from './certification/support/certification';

/**
 * Exhaustive every-button × every-role exerciser.
 *
 * For each role (run in parallel via Playwright workers), logs in and visits every
 * route the role is permitted to access, then clicks every visible, enabled, NON-
 * destructive control on each page, capturing uncaught JS exceptions and 5xx API
 * responses triggered by the interaction. Results are written per-role to
 * test-results/exhaustive/<role>.json and summarised to stdout.
 */

const DESTRUCTIVE = /delete|remove|deactivat|terminat|\beras|revok|disabl|log\s?out|sign\s?out|wipe|purge|reset password|destroy/i;
const NAV_AWAY = /^(logout|sign out)$/i;
const MAX_CONTROLS_PER_ROUTE = 40;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(currentDir, '../test-results/exhaustive');

type Issue = { route: string; control: string; kind: 'pageerror' | 'http5xx' | 'click-throw'; detail: string };

for (const roleCode of certificationRoles) {
  test(`exercise:${roleCode}`, async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);

    const issues: Issue[] = [];
    const pageErrors: string[] = [];
    const http5xx: string[] = [];
    page.on('pageerror', e => pageErrors.push(String(e?.message || e).slice(0, 200)));
    page.on('response', r => {
      if (r.status() >= 500 && r.url().includes('/api/')) http5xx.push(`${r.status()} ${r.url().split('/api/')[1]?.split('?')[0]}`);
    });

    await loginAsRole(page, roleCode as CertificationRoleCode);

    const routes = getProtectedRoutes().filter(rt => roleCanAccessPath(roleCode as CertificationRoleCode, rt));
    let routesVisited = 0;
    let controlsClicked = 0;

    for (const route of routes) {
      pageErrors.length = 0; http5xx.length = 0;
      try {
        await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(700);
      } catch {
        issues.push({ route, control: '(navigation)', kind: 'click-throw', detail: 'goto failed' });
        continue;
      }
      routesVisited += 1;
      // record any load-time errors
      for (const e of pageErrors) issues.push({ route, control: '(page load)', kind: 'pageerror', detail: e });
      for (const h of http5xx) issues.push({ route, control: '(page load)', kind: 'http5xx', detail: h });

      const controls = await collectVisibleControls(page).catch(() => []);
      const clickable = controls
        .filter(c => !c.disabled && (c.tag === 'button' || c.role === 'button' || c.role === 'tab'))
        .filter(c => c.label && !DESTRUCTIVE.test(c.label) && !NAV_AWAY.test(c.label))
        .slice(0, MAX_CONTROLS_PER_ROUTE);

      for (const c of clickable) {
        pageErrors.length = 0; http5xx.length = 0;
        try {
          const target = page.locator('main').getByRole(
            (c.role === 'tab' ? 'tab' : 'button') as 'button' | 'tab',
            { name: c.label, exact: true }
          ).first();
          if (!(await target.count())) continue;
          await target.click({ timeout: 3000, trial: false });
          controlsClicked += 1;
          await page.waitForTimeout(350);
        } catch (err) {
          // click throwing is usually a detached/animating element, not a product bug; record lightly
          issues.push({ route, control: c.label, kind: 'click-throw', detail: String((err as Error).message).slice(0, 80) });
        }
        for (const e of pageErrors) issues.push({ route, control: c.label, kind: 'pageerror', detail: e });
        for (const h of http5xx) issues.push({ route, control: c.label, kind: 'http5xx', detail: h });
        // close any opened dialog / dismiss, return to a clean state
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(120);
        if (!page.url().includes(route)) {
          await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
          await page.waitForTimeout(300);
        }
      }
    }

    const real = issues.filter(i => i.kind === 'pageerror' || i.kind === 'http5xx');
    const summary = { role: roleCode, routesVisited, controlsClicked, totalIssues: issues.length, realErrors: real.length, real, clickThrows: issues.filter(i => i.kind === 'click-throw').length };
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${roleCode.replace(/[^a-z0-9]/gi, '_')}.json`), JSON.stringify(summary, null, 2));
    console.log(`[EXERCISE ${roleCode}] routes=${routesVisited} clicks=${controlsClicked} realErrors=${real.length} clickThrows=${summary.clickThrows}`);
    if (real.length) console.log(`[EXERCISE ${roleCode}] REAL ERRORS:\n` + real.map(r => `  ${r.route} :: ${r.control} :: ${r.kind} :: ${r.detail}`).join('\n'));
  });
}
