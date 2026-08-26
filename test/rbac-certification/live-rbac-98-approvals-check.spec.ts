import { expect, test } from '@playwright/test';
import { accountByEmail } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

/**
 * Focused check for the one module-suite finding that survived two runs: whether
 * a reporting manager actually sees a direct report's pending leave in the
 * Approvals tab. Backend /leaves/pending-approvals returns the row and
 * LeaveDashboardPage gates the tab on MANAGER, so this decides whether the
 * finding is a real UI defect or spec drift.
 */
test('a reporting manager sees their report pending leave in the Approvals tab', async ({
  page,
}) => {
  test.setTimeout(4 * 60 * 1000);
  const manager = accountByEmail('platform.lead@local.hrms');

  await loginAsLiveUser(page, manager.email, manager.password);

  // What the API says this manager should see.
  const response = await page.request.get(`${API_BASE}/leaves/pending-approvals`);
  expect(response.ok(), `pending-approvals returned ${response.status()}`).toBe(true);
  const pending = (await response.json()) as Array<{ id: string }>;
  console.log(`API reports ${pending.length} pending approval(s) for ${manager.email}`);

  await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
  await page.locator('main').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

  const tabs = await page.getByRole('tab').allInnerTexts();
  console.log('tabs visible to MANAGER:', JSON.stringify(tabs));

  const approvals = page.getByRole('tab', { name: /approval/i });
  expect(await approvals.count(), `no Approvals tab; tabs were ${JSON.stringify(tabs)}`).toBeGreaterThan(0);

  await approvals.first().click();
  // The tab click triggers a state change, whose effect then starts the fetch, so
  // networkidle can settle before the request has even been issued. Wait for the
  // panel's own loading state to clear instead.
  await page
    .locator('main')
    .getByText(/loading approvals/i)
    .waitFor({ state: 'hidden', timeout: 30000 })
    .catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

  const mainText = await page.locator('main').innerText();
  console.log('--- approvals panel text (first 600 chars) ---');
  console.log(mainText.slice(0, 600));

  if (pending.length > 0) {
    // Every pending row the API returned should be represented in the panel.
    const rows = await page.locator('main table tbody tr').count();
    console.log(`rows rendered in approvals panel: ${rows}`);
    expect(rows, 'API returned pending approvals but the panel rendered no rows').toBeGreaterThan(0);
  }

  await clearLiveUserSession(page);
});
