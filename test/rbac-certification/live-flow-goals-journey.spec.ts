import { expect, test, type Page } from '@playwright/test';
import { accountByEmail } from './support/local-seed';
import { loginAsLiveUser, prisma } from './support/live-coverage';

// The local API can be slow on the first calls after a restart.
const expectUi = expect.configure({ timeout: 15000 });

/**
 * Journey tests for the reworked Performance > Goals (Team goals) and My Goals flows.
 *
 * Runs against the live local stack (API + seeded Postgres + web dev server):
 *   FLOW_BROWSER_CHANNEL=chrome PLAYWRIGHT_BASE_URL=http://localhost:5174 \
 *     corepack pnpm exec playwright test live-flow-goals-journey \
 *       --config=playwright.rbac.config.ts --project=chromium
 *
 * 1. Employee adds a goal with the keyboard only, then submits it for approval.
 * 2. Manager sees the approval banner, approves the goal, then records progress.
 * 3. HR creates a goal for the employee and approves it from the drawer.
 * Every page visited is scanned for raw i18n keys, "undefined", "null", "[object Object]"
 * and test-data patterns, and checked for horizontal overflow at 360/768/1366/1920.
 * Goals created here use realistic titles and are deleted in afterAll.
 */

const EMPLOYEE = accountByEmail('qa.engineer@local.hrms'); // Imran Sheikh, reports to Dev Rao
const MANAGER = accountByEmail('eng.manager@local.hrms'); // Dev Rao
const HR = accountByEmail('hr.admin@local.hrms');

const EMPLOYEE_GOAL = 'Cut first response time on support tickets';
const EMPLOYEE_GOAL_DESCRIPTION =
  'Answer every new support ticket within four working hours by the end of the year.';
const HR_GOAL = 'Complete the advanced test automation course';
const HR_GOAL_DESCRIPTION =
  'Finish the internal test automation course and share three learnings with the team.';
const CREATED_TITLES = [EMPLOYEE_GOAL, HR_GOAL];

const WIDTHS = [360, 768, 1366, 1920] as const;
const BAD_TEXT: Array<{ name: string; pattern: RegExp }> = [
  {
    name: 'raw i18n key',
    pattern: /\b(?:goals|myGoals|reviews|myReview|common|performance)\.[a-zA-Z]+(?:\.[a-zA-Z]+)*\b/,
  },
  { name: 'undefined/null', pattern: /\bundefined\b|\bnull\b|\[object Object\]|\bNaN\b/ },
];
// Test-data markers, including the 13-digit Date.now() stamps older specs append to titles.
const TEST_DATA = /\bE2E\b|\bRBAC\b|live test|probe|\b\d{13}\b/i;

if (process.env.FLOW_BROWSER_CHANNEL) {
  test.use({ channel: process.env.FLOW_BROWSER_CHANNEL });
}
test.use({ video: 'off', viewport: { width: 1366, height: 900 } });
test.describe.configure({ mode: 'serial' });

async function deleteCreatedGoals() {
  const goals = await prisma.goal.findMany({
    where: { title: { in: CREATED_TITLES } },
    select: { id: true },
  });
  const ids = goals.map((goal: { id: string }) => goal.id);
  if (ids.length === 0) return;
  await prisma.goalProgress.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goal.deleteMany({ where: { id: { in: ids } } });
}

test.beforeAll(async () => {
  await deleteCreatedGoals();
});

test.afterAll(async () => {
  await deleteCreatedGoals();
});

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(300);
}

/** Text checks on the main content area. Test data is a soft check (existing seed junk). */
async function expectCleanText(page: Page, where: string) {
  const text = await page.locator('main').innerText();
  for (const { name, pattern } of BAD_TEXT) {
    expect(text.match(pattern)?.[0] ?? null, `${name} on ${where}`).toBeNull();
  }
  expect.soft(text.match(TEST_DATA)?.[0] ?? null, `test data visible on ${where}`).toBeNull();
}

async function expectNoOverflow(page: Page, route: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    await settle(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `horizontal overflow on ${route} at ${width}px`).toBeLessThanOrEqual(0);
    await expectCleanText(page, `${route} at ${width}px`);
  }
  await page.setViewportSize({ width: 1366, height: 900 });
}

/** The accessible-ish name of the focused element: aria-label, its <label>, or its text. */
async function focusedName(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return '';
    const labelled = (el as HTMLInputElement).labels?.[0]?.textContent;
    return (el.getAttribute('aria-label') || labelled || el.textContent || '').trim();
  });
}

/** Presses Tab until the focused element's name matches. Keyboard only, no clicks. */
async function tabTo(page: Page, name: RegExp, max = 120) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    if (name.test(await focusedName(page))) return;
  }
  throw new Error(`Could not reach ${name} with the Tab key`);
}

test('employee adds a goal with the keyboard only and submits it for approval', async ({
  page,
}) => {
  test.setTimeout(3 * 60 * 1000);
  await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
  await page.goto('/performance/my-goals', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await expectUi(page.getByRole('heading', { level: 1, name: 'My goals' })).toBeVisible();
  await expectCleanText(page, 'My goals (employee)');

  // Open the wizard and complete it with Tab, typing and Enter only.
  await tabTo(page, /^Add goal$/);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add goal' });
  await expectUi(dialog).toBeVisible();
  // The dialog moves focus inside on the next animation frame.
  await expect.poll(() => focusedName(page)).toBe('Close');

  await tabTo(page, /^Title/);
  await page.keyboard.type(EMPLOYEE_GOAL);
  await tabTo(page, /^Description/);
  await page.keyboard.type('Too short');
  await tabTo(page, /^Next$/);
  await page.keyboard.press('Enter');
  // The 10-character rule is explained inline instead of a silently disabled button.
  await expectUi(dialog.getByText('Enter at least 10 characters.')).toBeVisible();

  await tabTo(page, /^Description/);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(EMPLOYEE_GOAL_DESCRIPTION);
  await tabTo(page, /^Next$/);
  await page.keyboard.press('Enter');
  await expectUi(dialog.getByText('A target is optional.', { exact: false })).toBeVisible();

  await tabTo(page, /^Next$/);
  await page.keyboard.press('Enter');
  await expectUi(dialog.getByText(EMPLOYEE_GOAL_DESCRIPTION)).toBeVisible();
  await tabTo(page, /^Save as draft$/);
  await page.keyboard.press('Enter');

  await expectUi(
    page.getByText("Goal saved as a draft. Submit it for approval when it's ready.")
  ).toBeVisible();
  await expectUi(dialog).toBeHidden();
  await expectUi(page.getByText(/drafts? (is|are) not submitted yet/)).toBeVisible();
  const card = page.getByRole('article', { name: EMPLOYEE_GOAL });
  await expectUi(card).toBeVisible();
  await expectUi(card.getByText('Draft', { exact: true })).toBeVisible();

  await card.getByRole('button', { name: 'Submit for approval' }).click();
  await expectUi(page.getByText('Sent for approval. Your manager will review it.')).toBeVisible();
  await expectUi(card.getByText('Waiting for approval', { exact: true })).toBeVisible();
  await expectUi(card.getByText(/Waiting for your manager's approval/)).toBeVisible();
  await expectCleanText(page, 'My goals after submit');

  await expectNoOverflow(page, '/performance/my-goals');
});

test('manager approves the goal from the banner and records progress', async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
  await page.goto('/performance/goals', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await expectUi(page.getByRole('heading', { level: 1, name: 'Team goals' })).toBeVisible();
  await page.getByLabel('Period').selectOption({ label: 'All periods' });

  await expectUi(page.getByText(/goals? (is|are) waiting for your approval/)).toBeVisible();
  await page.getByRole('button', { name: 'Review now' }).click();
  await expectUi(page.getByRole('tab', { name: /Needs approval/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expectCleanText(page, 'Team goals (manager)');

  await page.getByRole('button', { name: `Review: ${EMPLOYEE_GOAL}` }).click();
  const drawer = page.getByRole('dialog', { name: EMPLOYEE_GOAL });
  await expectUi(drawer).toBeVisible();
  await expectUi(drawer.getByText('Waiting for approval', { exact: true })).toBeVisible();
  await drawer.getByRole('button', { name: 'Approve', exact: true }).click();
  await expectUi(page.getByText('Goal approved. It is now active.')).toBeVisible();
  await expectUi(drawer.getByText('Goal approved', { exact: true })).toBeVisible();
  await expectUi(drawer.getByText('Approved', { exact: true })).toBeVisible();

  await drawer.getByRole('button', { name: 'Update progress' }).click();
  const progress = page.getByRole('dialog', { name: 'Update progress' });
  await progress.getByLabel(/Progress \(%\)/).fill('40');
  await progress.getByRole('button', { name: 'Save progress' }).click();
  await expectUi(page.getByText('Progress saved')).toBeVisible();
  await expectUi(progress).toBeHidden();
  await expectUi(drawer.getByText('In progress', { exact: true })).toBeVisible();
  await expectUi(drawer.getByText('40%').first()).toBeVisible();
  await expectCleanText(page, 'Goal drawer (manager)');

  await expectNoOverflow(page, '/performance/goals');
});

test('HR creates a goal for an employee and approves it', async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  await loginAsLiveUser(page, HR.email, HR.password);
  await page.goto('/performance/goals', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await expectCleanText(page, 'Team goals (HR)');

  await page.getByRole('button', { name: 'Create goal' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create goal' });
  await expectUi(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expectUi(dialog.getByText('Choose who owns this goal.')).toBeVisible();

  await dialog.getByLabel(/^Owner/).selectOption({ label: 'Imran Sheikh (EMP-0012)' });
  await dialog.getByLabel(/^Title/).fill(HR_GOAL);
  await dialog.getByLabel(/^Description/).fill(HR_GOAL_DESCRIPTION);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expectUi(dialog.getByText('Imran Sheikh (EMP-0012)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Create goal' }).click();

  await expectUi(page.getByText('Goal saved as a draft.')).toBeVisible();
  const drawer = page.getByRole('dialog', { name: HR_GOAL });
  await expectUi(drawer).toBeVisible();
  await expectUi(drawer.getByText('Draft', { exact: true })).toBeVisible();
  await drawer.getByRole('button', { name: 'Approve', exact: true }).click();
  await expectUi(page.getByText('Goal approved. It is now active.')).toBeVisible();
  await expectUi(drawer.getByText('Approved', { exact: true })).toBeVisible();
  await expectCleanText(page, 'Goal drawer (HR)');
});
