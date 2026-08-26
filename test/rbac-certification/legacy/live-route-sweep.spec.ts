import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_USERS,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  seedLiveCoverageData,
} from '../support/live-coverage';

type RouteFailure = {
  route: string;
  finalUrl: string;
  reasons: string[];
};

const currentDir = path.dirname(fileURLToPath(import.meta.url));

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

const PUBLIC_ROUTE_PREFIXES = [
  '/careers',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/auth/',
];

const MANUAL_ROUTE_ADDITIONS = ['/recruitment/background-verification'];
const ROUTE_PREFIX_FILTERS = (process.env.ROUTE_PREFIXES || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
const WAIT_BETWEEN_ROUTES_MS = Number(process.env.ROUTE_WAIT_MS || 1500);
const MAIN_CONTENT_TIMEOUT_MS = Number(process.env.ROUTE_MAIN_TIMEOUT_MS || 30000);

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

test.describe('Live Route Sweep', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('admin can load every static protected route without fatal client or API errors', async ({
    page,
  }) => {
    test.setTimeout(12 * 60 * 1000);

    const routes = getStaticProtectedRoutes();
    const failures: RouteFailure[] = [];
    const consoleIssues: string[] = [];
    const apiIssues: string[] = [];

    page.on('pageerror', error => {
      consoleIssues.push(`pageerror: ${sanitizeMessage(error.message)}`);
    });

    page.on('console', message => {
      if (message.type() !== 'error') {
        return;
      }

      const text = sanitizeMessage(message.text());
      if (IGNORABLE_CONSOLE_PATTERNS.some(pattern => pattern.test(text))) {
        return;
      }

      consoleIssues.push(`console: ${text}`);
    });

    page.on('response', response => {
      const url = response.url();
      if (!url.includes('/api/')) {
        return;
      }

      if (response.status() >= 400) {
        const parsed = new URL(url);
        apiIssues.push(
          `${response.status()} ${parsed.pathname}${parsed.search}`.replace(/\s+/g, ' ').trim()
        );
      }
    });

    page.on('requestfailed', request => {
      const url = request.url();
      if (!url.includes('/api/')) {
        return;
      }

      const errorText = request.failure()?.errorText || 'unknown';
      if (/ERR_ABORTED/i.test(errorText)) {
        return;
      }

      apiIssues.push(
        `requestfailed ${request.method()} ${sanitizeMessage(url)} ${errorText}`
      );
    });

    await loginAsLiveUser(page, LIVE_COVERAGE_USERS.SUPER_ADMIN.email);

    for (const route of routes) {
      consoleIssues.length = 0;
      apiIssues.length = 0;

      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page
        .locator('main')
        .first()
        .waitFor({ state: 'visible', timeout: MAIN_CONTENT_TIMEOUT_MS })
        .catch(() => undefined);
      await page.waitForTimeout(WAIT_BETWEEN_ROUTES_MS);

      const finalUrl = new URL(page.url()).pathname;
      const bodyText = sanitizeMessage(await page.locator('body').innerText().catch(() => ''));
      const hasMain = await page
        .locator('main')
        .first()
        .isVisible()
        .catch(() => false);

      const reasons: string[] = [];

      if (finalUrl === '/login') {
        reasons.push('redirected to /login');
      }

      if (!hasMain) {
        reasons.push('main content not visible');
      }

      const fatalText = FATAL_TEXT_PATTERNS.find(pattern => pattern.test(bodyText));
      if (fatalText) {
        reasons.push(`fatal UI text matched ${fatalText}`);
      }

      const uniqueConsoleIssues = [...new Set(consoleIssues)];
      if (uniqueConsoleIssues.length > 0) {
        reasons.push(`console errors: ${uniqueConsoleIssues.slice(0, 3).join(' | ')}`);
      }

      const uniqueApiIssues = [...new Set(apiIssues)];
      if (uniqueApiIssues.length > 0) {
        reasons.push(`api errors: ${uniqueApiIssues.slice(0, 3).join(' | ')}`);
      }

      if (reasons.length > 0) {
        failures.push({ route, finalUrl, reasons });
      }
    }

    if (failures.length > 0) {
      console.log(JSON.stringify(failures, null, 2));
    }

    expect(failures).toEqual([]);
  });
});
