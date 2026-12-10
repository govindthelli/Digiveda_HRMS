import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type Page } from '@playwright/test';
import { accountByEmail } from './support/local-seed';
import { loginAsLiveUser } from './support/live-coverage';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Flow-review capture for Performance > Goals and My Goals.
 *
 * Read-only: it logs in per role, visits each page at four widths, and records a
 * full-page screenshot, horizontal overflow, and text that looks like raw i18n keys,
 * "undefined"/"null"/"[object Object]", or test data. It never submits forms, so it
 * can be run before and after a UI change to compare.
 *
 *   FLOW_CAPTURE_LABEL=before PLAYWRIGHT_BASE_URL=http://localhost:5174 \
 *     corepack pnpm exec playwright test --config playwright.rbac.config.ts live-flow-capture-goals
 *
 * Output: test-results/flow-review/<label>/ (git-ignored).
 */

const LABEL = process.env.FLOW_CAPTURE_LABEL || 'capture';
const OUT_DIR = path.resolve(__dirname, '../../test-results/flow-review', LABEL);
const WIDTHS = [360, 768, 1366, 1920] as const;

const ROLES = [
  { key: 'hr', email: 'hr.admin@local.hrms' },
  { key: 'manager', email: 'eng.manager@local.hrms' },
  { key: 'employee', email: 'qa.engineer@local.hrms' },
] as const;

const PAGES: Record<(typeof ROLES)[number]['key'], string[]> = {
  hr: ['/performance/goals', '/performance/my-goals'],
  manager: ['/performance/goals', '/performance/my-goals'],
  employee: ['/performance/my-goals', '/performance/goals'],
};

const TEXT_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'raw-i18n-key', pattern: /\b(?:goals|myGoals|reviews|myReview|common|performance)\.[a-zA-Z]+(?:\.[a-zA-Z]+)*\b/g },
  { name: 'undefined-null', pattern: /\bundefined\b|\bnull\b|\[object Object\]|\bNaN\b/g },
  { name: 'test-data', pattern: /\bE2E\b|\bRBAC\b|live test/gi },
];

type PageFinding = {
  role: string;
  route: string;
  width: number;
  finalUrl: string;
  heading: string | null;
  overflowPx: number;
  textHits: Record<string, string[]>;
  screenshot: string;
};

const findings: PageFinding[] = [];

async function measure(page: Page, role: string, route: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(800);

  const heading = await page
    .locator('main h1, h1')
    .first()
    .textContent({ timeout: 5000 })
    .catch(() => null);
  const overflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  const bodyText = await page.locator('main').innerText().catch(() => '');
  const textHits: Record<string, string[]> = {};
  for (const { name, pattern } of TEXT_PATTERNS) {
    const hits = Array.from(new Set(bodyText.match(pattern) || [])).slice(0, 10);
    if (hits.length) textHits[name] = hits;
  }

  const file = `${role}${route.replace(/\//g, '_')}-${width}.png`;
  await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });

  findings.push({
    role,
    route,
    width,
    finalUrl: new URL(page.url()).pathname,
    heading: heading?.trim() || null,
    overflowPx,
    textHits,
    screenshot: file,
  });
}

test.describe.configure({ mode: 'serial' });

// Use an installed browser (e.g. FLOW_BROWSER_CHANNEL=chrome) when Playwright's own
// browsers are not downloaded on this machine.
if (process.env.FLOW_BROWSER_CHANNEL) {
  test.use({ channel: process.env.FLOW_BROWSER_CHANNEL });
}
// Screenshots are the artifact here; video would need Playwright's ffmpeg download.
test.use({ video: 'off' });

test.beforeAll(() => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
});

test.afterAll(() => {
  fs.writeFileSync(path.join(OUT_DIR, 'findings.json'), JSON.stringify(findings, null, 2));
});

for (const role of ROLES) {
  test(`capture goals pages as ${role.key}`, async ({ page }) => {
    test.setTimeout(5 * 60 * 1000);
    const account = accountByEmail(role.email);
    await loginAsLiveUser(page, account.email, account.password);

    for (const route of PAGES[role.key]) {
      for (const width of WIDTHS) {
        await measure(page, role.key, route, width);
      }
    }

    // Interaction states at desktop width: open the create surface and the first detail.
    await page.setViewportSize({ width: 1366, height: 900 });
    for (const route of PAGES[role.key]) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      if (new URL(page.url()).pathname !== route) continue;

      const create = page
        .getByRole('button', { name: /^(\+ )?(create goal|add goal)$/i })
        .first();
      if (await create.isVisible().catch(() => false)) {
        await create.click();
        await page.waitForTimeout(500);
        await page.screenshot({
          path: path.join(OUT_DIR, `${role.key}${route.replace(/\//g, '_')}-create-open.png`),
          fullPage: true,
        });
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle').catch(() => undefined);
      }

      const firstRowAction = page.getByRole('row').nth(1).getByRole('button').first();
      if (await firstRowAction.isVisible().catch(() => false)) {
        await firstRowAction.click();
        await page.waitForTimeout(800);
        await page.screenshot({
          path: path.join(OUT_DIR, `${role.key}${route.replace(/\//g, '_')}-detail-open.png`),
          fullPage: true,
        });
      }
    }
  });
}
