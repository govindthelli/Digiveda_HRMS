import { expect, test } from '@playwright/test';
import {
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  seedLiveCoverageData,
} from '../../support/live-coverage';
import {
  captureEvidence,
  expectNoHorizontalOverflow,
  loginAsRole,
  logout,
} from './support/certification';

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

test.describe('Responsive visible certification', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  for (const viewport of viewports) {
    test(`${viewport.name} layout remains usable across critical workflows`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await loginAsRole(page, 'EMPLOYEE');

      for (const route of [
        '/dashboard',
        '/profile',
        '/attendance',
        '/leaves',
        '/onboarding/my-onboarding',
        '/payroll/payslips',
        '/documents/vault',
      ]) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('main')).toBeVisible();
        await expectNoHorizontalOverflow(page);
      }

      await captureEvidence(page, testInfo, `${viewport.name}-documents-vault`);
      await logout(page);
    });
  }
});

