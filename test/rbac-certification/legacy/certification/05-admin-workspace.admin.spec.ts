import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_COMPANY_ID,
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  prisma,
  seedLiveCoverageData,
} from '../../support/live-coverage';
import {
  LIVE_COVERAGE_PASSWORD,
  captureEvidence,
  certificationUsers,
} from './support/certification';

test.describe('Standalone admin console certification', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('admin authenticates, navigates every module, creates and toggles a user and role', async ({
    page,
  }, testInfo) => {
    await page.context().clearCookies();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Admin Email').fill(certificationUsers.SUPER_ADMIN.email);
    await page.getByLabel('Admin Password').fill(LIVE_COVERAGE_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(
      page.getByText(`Session authenticated as ${certificationUsers.SUPER_ADMIN.email}.`)
    ).toBeVisible();

    await page.getByRole('button', { name: 'Load Admin Data' }).click();
    await expect(page.getByLabel('Active Company')).toHaveValue(LIVE_COVERAGE_COMPANY_ID);

    const moduleNames = [
      'Employee Management',
      'Lifecycle Management',
      'Directory Management',
      'Document Verification',
      'Organization Management',
      'Org Chart Management',
      'Reporting Structure Admin',
      'Integration Hub',
      'User Management',
      'Role Management',
      'Security & Sessions',
      'Analytics Administration',
      'Communication Administration',
      'Configuration',
    ];
    for (const moduleName of moduleNames) {
      const button = page.getByRole('button', { name: moduleName, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
    }

    await page.getByRole('button', { name: 'User Management', exact: true }).click();
    const userManagement = page.locator('#user-management');
    await userManagement.getByRole('button', { name: 'Create User', exact: true }).click();
    await expect(page.locator('p.error')).toContainText(/required to create user/);

    await userManagement.locator('#new-user-email').fill('e2e.admin.created@local.hrms.test');
    await userManagement.locator('#new-user-password').fill('CreatedAdminPassword123!');
    await userManagement.locator('#new-user-role').selectOption({
      label: 'Employee (EMPLOYEE)',
    });
    await userManagement.locator('#new-user-employee').selectOption({
      label: 'E2E Assignable User (E2EASN01)',
    });
    await userManagement.getByRole('button', { name: 'Create User', exact: true }).click();
    await expect(page.locator('p.success')).toContainText('User created');
    await expect
      .poll(() =>
        prisma.user.count({
          where: {
            companyId: LIVE_COVERAGE_COMPANY_ID,
            email: 'e2e.admin.created@local.hrms.test',
          },
        })
      )
      .toBe(1);

    await userManagement.getByPlaceholder('Search by email').fill('e2e.admin.created@local.hrms.test');
    await userManagement.getByRole('button', { name: 'Search', exact: true }).click();
    const userRow = userManagement
      .locator('tr')
      .filter({ hasText: 'e2e.admin.created@local.hrms.test' });
    await expect(userRow).toBeVisible();
    await userRow.getByRole('button', { name: 'Deactivate' }).click();
    await expect
      .poll(async () =>
        prisma.user.findFirst({
          where: { email: 'e2e.admin.created@local.hrms.test' },
          select: { isActive: true },
        })
      )
      .toEqual({ isActive: false });
    await userRow.getByRole('button', { name: 'Activate' }).click();
    await expect
      .poll(async () =>
        prisma.user.findFirst({
          where: { email: 'e2e.admin.created@local.hrms.test' },
          select: { isActive: true },
        })
      )
      .toEqual({ isActive: true });

    await page.getByRole('button', { name: 'Role Management', exact: true }).click();
    await page.getByPlaceholder('Role name').fill('E2E Auditor');
    await page.getByPlaceholder('ROLE_CODE').fill('E2E_AUDITOR');
    await page.getByPlaceholder('Description (optional)').fill('Created by visible E2E');
    await page.getByRole('button', { name: 'Create Role', exact: true }).click();
    await expect(page.getByText('E2E_AUDITOR', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        prisma.role.count({
          where: {
            companyId: LIVE_COVERAGE_COMPANY_ID,
            code: 'E2E_AUDITOR',
          },
        })
      )
      .toBe(1);

    await captureEvidence(page, testInfo, 'standalone-admin-user-role-lifecycle');
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
  });
});
