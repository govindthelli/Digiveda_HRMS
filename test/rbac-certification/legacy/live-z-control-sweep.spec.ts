import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  LIVE_COVERAGE_USERS,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  seedLiveCoverageData,
} from '../support/live-coverage';

type ControlCandidate = {
  id: string;
  label: string;
};

type SweepFailure = {
  route: string;
  control?: string;
  reasons: string[];
};

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const PUBLIC_ROUTE_PREFIXES = ['/careers', '/login', '/forgot-password', '/reset-password', '/auth/'];
const MANUAL_ROUTE_ADDITIONS = ['/recruitment/background-verification'];
const ROUTE_PREFIX_FILTERS = (process.env.ROUTE_PREFIXES || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
// Keep this broad interaction sweep late in full-suite order; export-style controls can touch
// server-side files in development and briefly restart watch-mode services.
const MAX_CONTROLS_PER_ROUTE = Number(process.env.CONTROL_SWEEP_MAX_PER_ROUTE || 18);
const WAIT_BETWEEN_CLICKS_MS = Number(process.env.CONTROL_SWEEP_WAIT_MS || 250);
const MAIN_CONTENT_TIMEOUT_MS = Number(process.env.ROUTE_MAIN_TIMEOUT_MS || 30000);

const FATAL_TEXT_PATTERNS = [
  /\[plugin:vite/i,
  /Unexpected token/i,
  /Adjacent JSX elements/i,
  /Maximum update depth exceeded/i,
  /Something went wrong/i,
  /Application error/i,
];

const IGNORABLE_CONSOLE_PATTERNS = [
  /The Content Security Policy directive 'frame-ancestors' is ignored/i,
  /Download the React DevTools/i,
];

const MUTATING_TERMS = [
  'approve',
  'archive',
  'assign',
  'change password',
  'complete',
  'confirm',
  'create',
  'deactivate',
  'delete',
  'disable',
  'enable',
  'generate',
  'import',
  'invite',
  'issue',
  'mark as',
  'pay',
  'process',
  'reject',
  'remove',
  'reset password',
  'revoke',
  'run payroll',
  'save',
  'send',
  'start',
  'stop',
  'submit',
  'unassign',
  'upload',
  'void',
];

const SAFE_TERMS = [
  'apply leave',
  'back',
  'browse',
  'calendar',
  'cancel',
  'choose',
  'clear',
  'close',
  'collapse',
  'configure',
  'copy',
  'details',
  'dismiss',
  'download',
  'edit',
  'expand',
  'export',
  'filter',
  'history',
  'load',
  'menu',
  'more',
  'next',
  'open',
  'preview',
  'previous',
  'print',
  'refresh',
  'reload',
  'search',
  'select',
  'settings',
  'today',
  'view',
];

function getStaticProtectedRoutes() {
  const appPath = path.resolve(currentDir, '../src/App.tsx');
  const source = fs.readFileSync(appPath, 'utf8');
  const discovered = [...source.matchAll(/path="([^"]+)"/g)].map(match => match[1]);
  const routes = new Set([...discovered, ...MANUAL_ROUTE_ADDITIONS]);

  return [...routes]
    .filter(route => route.startsWith('/'))
    .filter(route => route !== '/')
    .filter(route => route !== '*')
    .filter(route => !route.includes(':'))
    .filter(route => !PUBLIC_ROUTE_PREFIXES.some(prefix => route.startsWith(prefix)))
    .filter(
      route =>
        ROUTE_PREFIX_FILTERS.length === 0 ||
        ROUTE_PREFIX_FILTERS.some(prefix => route.startsWith(prefix))
    )
    .sort((left, right) => left.localeCompare(right));
}

function sanitizeMessage(message: string) {
  return message.replace(/\s+/g, ' ').trim();
}

function uniqueIssues(issues: string[]) {
  return [...new Set(issues)].slice(0, 5);
}

async function openRoute(page: Page, route: string) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page
    .locator('main')
    .first()
    .waitFor({ state: 'visible', timeout: MAIN_CONTENT_TIMEOUT_MS })
    .catch(() => undefined);
  await page.waitForTimeout(500);
}

async function collectSafeControls(page: Page): Promise<ControlCandidate[]> {
  const main = page.locator('main').first();

  return main.evaluate(
    (container, options) => {
      const controls = Array.from(
        container.querySelectorAll<HTMLElement>('button, [role="button"], [role="tab"]')
      );

      const normalize = (value: string | null | undefined) =>
        (value || '').replace(/\s+/g, ' ').trim();
      const isVisible = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden'
        );
      };

      const candidates: ControlCandidate[] = [];

      controls.forEach((element, index) => {
        if (candidates.length >= options.maxControls) return;
        if (!isVisible(element)) return;
        if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') {
          return;
        }

        const label = normalize(
          element.getAttribute('aria-label') ||
            element.getAttribute('title') ||
            element.textContent
        );
        if (!label) return;

        const lowerLabel = label.toLowerCase();
        if (options.mutatingTerms.some(term => lowerLabel.includes(term))) return;

        const buttonType =
          element.tagName.toLowerCase() === 'button'
            ? normalize((element as HTMLButtonElement).type).toLowerCase()
            : '';
        if (buttonType === 'submit') return;

        const isTab =
          element.getAttribute('role') === 'tab' || Boolean(element.closest('[role="tablist"]'));
        const isSafe =
          isTab ||
          element.hasAttribute('aria-expanded') ||
          options.safeTerms.some(term => lowerLabel.includes(term));
        if (!isSafe) return;

        const id = `control-sweep-${index}`;
        element.setAttribute('data-live-control-sweep-id', id);
        candidates.push({ id, label });
      });

      return candidates;
    },
    {
      maxControls: MAX_CONTROLS_PER_ROUTE,
      mutatingTerms: MUTATING_TERMS,
      safeTerms: SAFE_TERMS,
    }
  );
}

async function dismissTransientOverlays(page: Page) {
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(100);

  const dialogs = page.getByRole('dialog');
  const dialogCount = await dialogs.count().catch(() => 0);
  for (let index = dialogCount - 1; index >= 0; index -= 1) {
    const dialog = dialogs.nth(index);
    const isVisible = await dialog.isVisible().catch(() => false);
    if (!isVisible) continue;

    const closeButtons = dialog.getByRole('button', {
      name: /^(close|cancel|dismiss|back|no)$/i,
    });
    const closeCount = await closeButtons.count().catch(() => 0);
    for (let closeIndex = 0; closeIndex < closeCount; closeIndex += 1) {
      const closeButton = closeButtons.nth(closeIndex);
      const canClick =
        (await closeButton.isVisible().catch(() => false)) &&
        (await closeButton.isEnabled().catch(() => false));
      if (!canClick) continue;
      await closeButton.click({ timeout: 2000 }).catch(() => undefined);
      break;
    }
  }
}

test.describe('Live Control Sweep', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('admin can exercise non-destructive controls across protected routes', async ({ page }) => {
    test.setTimeout(25 * 60 * 1000);

    const routes = getStaticProtectedRoutes();
    const failures: SweepFailure[] = [];
    const consoleIssues: string[] = [];
    const apiIssues: string[] = [];
    let clickedControls = 0;

    page.on('pageerror', error => {
      consoleIssues.push(`pageerror: ${sanitizeMessage(error.message)}`);
    });

    page.on('console', message => {
      if (message.type() !== 'error') return;
      const text = sanitizeMessage(message.text());
      if (IGNORABLE_CONSOLE_PATTERNS.some(pattern => pattern.test(text))) return;
      consoleIssues.push(`console: ${text}`);
    });

    page.on('response', response => {
      const url = response.url();
      if (!url.includes('/api/')) return;
      if (response.status() < 400) return;

      const parsed = new URL(url);
      apiIssues.push(
        `${response.status()} ${parsed.pathname}${parsed.search}`.replace(/\s+/g, ' ').trim()
      );
    });

    page.on('requestfailed', request => {
      const url = request.url();
      if (!url.includes('/api/')) return;

      const errorText = request.failure()?.errorText || 'unknown';
      if (/ERR_ABORTED/i.test(errorText)) return;
      apiIssues.push(`requestfailed ${request.method()} ${sanitizeMessage(url)} ${errorText}`);
    });

    await loginAsLiveUser(page, LIVE_COVERAGE_USERS.SUPER_ADMIN.email);

    for (const route of routes) {
      consoleIssues.length = 0;
      apiIssues.length = 0;

      await openRoute(page, route);

      const routeReasons: string[] = [];
      const finalPath = new URL(page.url()).pathname;
      const hasMain = await page
        .locator('main')
        .first()
        .isVisible()
        .catch(() => false);
      const bodyText = sanitizeMessage(await page.locator('body').innerText().catch(() => ''));
      const fatalText = FATAL_TEXT_PATTERNS.find(pattern => pattern.test(bodyText));

      if (finalPath === '/login') routeReasons.push('redirected to /login');
      if (!hasMain) routeReasons.push('main content not visible');
      if (fatalText) routeReasons.push(`fatal UI text matched ${fatalText}`);
      if (apiIssues.length > 0) routeReasons.push(`api errors: ${uniqueIssues(apiIssues).join(' | ')}`);
      if (consoleIssues.length > 0) {
        routeReasons.push(`console errors: ${uniqueIssues(consoleIssues).join(' | ')}`);
      }

      if (routeReasons.length > 0) {
        failures.push({ route, reasons: routeReasons });
        continue;
      }

      const controls = await collectSafeControls(page).catch(error => {
        failures.push({
          route,
          reasons: [`failed to collect controls: ${sanitizeMessage(String(error))}`],
        });
        return [];
      });

      for (const control of controls) {
        await dismissTransientOverlays(page);

        const issueStart = consoleIssues.length + apiIssues.length;
        const locator = page.locator(`main [data-live-control-sweep-id="${control.id}"]`);
        const count = await locator.count().catch(() => 0);
        if (count !== 1) continue;

        const canClick =
          (await locator.isVisible().catch(() => false)) &&
          (await locator.isEnabled().catch(() => false));
        if (!canClick) continue;

        await locator.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
        let clickFailed = false;
        await locator.click({ timeout: 4000 }).catch(error => {
          clickFailed = true;
          failures.push({
            route,
            control: control.label,
            reasons: [`click failed: ${sanitizeMessage(String(error))}`],
          });
        });
        if (clickFailed) {
          await dismissTransientOverlays(page);
          break;
        }
        clickedControls += 1;

        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
        await page.waitForTimeout(WAIT_BETWEEN_CLICKS_MS);
        await dismissTransientOverlays(page);

        const currentPath = new URL(page.url()).pathname;
        if (currentPath !== route) {
          await openRoute(page, route);
        }

        const newIssueCount = consoleIssues.length + apiIssues.length;
        if (newIssueCount > issueStart) {
          failures.push({
            route,
            control: control.label,
            reasons: [
              ...uniqueIssues(apiIssues),
              ...uniqueIssues(consoleIssues),
            ],
          });
          break;
        }
      }
    }

    console.log(
      `Live control sweep visited ${routes.length} routes and clicked ${clickedControls} safe controls.`
    );

    if (failures.length > 0) {
      console.log(JSON.stringify(failures, null, 2));
    }

    expect(failures).toEqual([]);
  });
});
