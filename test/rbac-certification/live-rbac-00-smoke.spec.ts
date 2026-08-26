import { expect, test } from '@playwright/test';
import { LOCAL_SEED_ACCOUNTS } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';

test.describe('Local-seed account smoke', () => {
  test.describe.configure({ mode: 'serial' });

  test('every seeded account signs in and lands on the dashboard', async ({ page }) => {
    test.setTimeout(6 * 60 * 1000);
    const failures: string[] = [];

    for (const account of LOCAL_SEED_ACCOUNTS) {
      try {
        await loginAsLiveUser(page, account.email, account.password);
        await expect(page.locator('main')).toBeVisible({ timeout: 15000 });
        await clearLiveUserSession(page);
      } catch (error) {
        failures.push(`${account.role} ${account.email}: ${(error as Error).message.split('\n')[0]}`);
        await clearLiveUserSession(page).catch(() => undefined);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
