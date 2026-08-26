import { expect, test } from '@playwright/test';
import { LOCAL_SEED_ACCOUNTS, LOCAL_SEED_BY_ROLE, accountByEmail } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

/**
 * The reporting tree seeded by backend/prisma/seed-org-hierarchy.ts, as depth
 * levels. Depth is what the org chart must render: EMP-0001 at the root, their
 * directs one level in, and so on down to the individual contributors.
 */
const EXPECTED_DEPTH: Record<string, number> = {
  'EMP-0001': 0,
  'EMP-0002': 1,
  'EMP-0003': 1,
  'EMP-0004': 1,
  'EMP-0005': 1,
  'EMP-0006': 2,
  'EMP-0007': 2,
  'EMP-0008': 2,
  'EMP-0009': 2,
  'EMP-0012': 2,
  'EMP-0010': 3,
  'EMP-0011': 3,
};

test.describe('Org hierarchy is visible and correctly nested', () => {
  test.describe.configure({ mode: 'serial' });

  test('super admin sees the full reporting tree at the right depths', async ({ page }) => {
    test.setTimeout(4 * 60 * 1000);
    const account = LOCAL_SEED_BY_ROLE.SUPER_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);

    await page.goto('/organization/org-chart', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    // Read presence, name and depth from the rendered cards in one pass. Scoped to
    // the chart's own <li> nodes so it cannot match an employee name that only
    // appears in a filter <option>. Depth is the number of <ul> ancestors, which
    // is exactly what renderTree() emits per generation.
    await page.locator('main li').first().waitFor({ state: 'visible', timeout: 20000 });
    const rendered = await page.evaluate(() => {
      const result: Record<string, { depth: number; name: string }> = {};
      for (const card of Array.from(document.querySelectorAll('main li'))) {
        const code = (card.textContent || '').match(/EMP-\d{4}/)?.[0];
        if (!code || result[code] !== undefined) continue;
        let depth = -1;
        let node: HTMLElement | null = card as HTMLElement;
        while (node) {
          if (node.tagName === 'UL') depth += 1;
          node = node.parentElement;
        }
        result[code] = {
          depth,
          name: (card.querySelector('p')?.textContent || '').replace(/\s+/g, ' ').trim(),
        };
      }
      return result;
    });

    const missing = LOCAL_SEED_ACCOUNTS.filter(seeded => !rendered[seeded.employeeCode]).map(
      seeded => `${seeded.employeeCode} (${seeded.firstName} ${seeded.lastName})`
    );
    expect(missing, `missing from org chart: ${missing.join(', ')}`).toEqual([]);

    const wrongName = LOCAL_SEED_ACCOUNTS.filter(
      seeded => rendered[seeded.employeeCode].name !== `${seeded.firstName} ${seeded.lastName}`
    ).map(
      seeded =>
        `${seeded.employeeCode}: card shows "${rendered[seeded.employeeCode].name}", expected "${seeded.firstName} ${seeded.lastName}"`
    );
    expect(wrongName, wrongName.join('\n')).toEqual([]);

    const depths = Object.fromEntries(
      Object.entries(rendered).map(([code, entry]) => [code, entry.depth])
    );
    expect(depths, `observed depths: ${JSON.stringify(depths)}`).toMatchObject(EXPECTED_DEPTH);

    // The tree indents one level per generation; it must not push the page sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow, 'org chart caused horizontal page overflow').toBe(false);

    await clearLiveUserSession(page);
  });

  test('org chart is restricted to the roles that own org administration', async ({ page }) => {
    test.setTimeout(6 * 60 * 1000);
    // /organization is gated to SUPER_ADMIN + HR_ADMIN in src/lib/route-access.ts.
    const allowed = ['SUPER_ADMIN', 'HR_ADMIN'] as const;
    const denied = ['MANAGER', 'EMPLOYEE', 'FINANCE_ADMIN', 'HR_MANAGER'] as const;

    for (const role of allowed) {
      const account = LOCAL_SEED_BY_ROLE[role];
      await loginAsLiveUser(page, account.email, account.password);
      await page.goto('/organization/org-chart', { waitUntil: 'domcontentloaded' });
      await expect(
        page.getByRole('heading', { name: 'Access restricted' }),
        `${role} should reach the org chart`
      ).toHaveCount(0);
      await clearLiveUserSession(page);
    }

    for (const role of denied) {
      const account = LOCAL_SEED_BY_ROLE[role];
      await loginAsLiveUser(page, account.email, account.password);
      await page.goto('/organization/org-chart', { waitUntil: 'domcontentloaded' });
      await expect(
        page.getByRole('heading', { name: 'Access restricted' }),
        `${role} should NOT reach the org chart`
      ).toBeVisible();
      await clearLiveUserSession(page);
    }
  });

  test('each employee profile reports the manager the seed wired them to', async ({ page }) => {
    test.setTimeout(6 * 60 * 1000);
    const sample = ['employee@local.hrms', 'qa.engineer@local.hrms', 'hr.manager@local.hrms'];
    const mismatches: string[] = [];

    for (const email of sample) {
      const account = accountByEmail(email);
      const manager = account.managerEmail ? accountByEmail(account.managerEmail) : null;
      if (!manager) continue;

      await loginAsLiveUser(page, account.email, account.password);
      // The auth store is in-memory (session lives in httpOnly cookies), so read
      // the identity back from the API using the browser's own cookie jar.
      const meResponse = await page.request.get(`${API_BASE}/auth/me`);
      const mePayload = meResponse.ok()
        ? ((await meResponse.json()) as Record<string, any>)
        : {};
      const employeeId: string = (mePayload.data ?? mePayload)?.employee?.id || '';
      if (!employeeId) {
        mismatches.push(`${email}: no employee id on the authenticated session`);
        await clearLiveUserSession(page);
        continue;
      }
      const response = await page.request.get(`${API_BASE}/employees/${employeeId}`);
      if (!response.ok()) {
        mismatches.push(`${email}: GET /employees/:id returned ${response.status()}`);
        await clearLiveUserSession(page);
        continue;
      }
      const payload = (await response.json()) as Record<string, unknown>;
      const record = (payload.data ?? payload) as Record<string, unknown>;
      const reporting = record.reportingManager as Record<string, unknown> | null | undefined;
      const actual = reporting ? `${reporting.firstName} ${reporting.lastName}` : '(none)';
      const expected = `${manager.firstName} ${manager.lastName}`;
      if (actual !== expected) {
        mismatches.push(`${email}: reporting manager ${actual}, expected ${expected}`);
      }
      await clearLiveUserSession(page);
    }

    expect(mismatches, mismatches.join('\n')).toEqual([]);
  });
});
