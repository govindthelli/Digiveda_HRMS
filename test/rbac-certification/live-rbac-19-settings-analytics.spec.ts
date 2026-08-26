import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import { LOCAL_SEED_BY_ROLE, prisma, type LocalSeedRoleCode } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Settings + Analytics + Enterprise certification.
 *
 * Covers the administration surfaces (/settings/*), every analytics dashboard
 * (/analytics/*) and the SUPER_ADMIN-only enterprise platform pages
 * (/enterprise/*), plus the administration workflow: create a role with
 * permissions, create a user for a fresh employee, assign that role to the user,
 * update company settings, and review the compliance workspace.
 *
 * Deliberate omissions, because they would corrupt the shared dev stack for
 * every other spec in this harness:
 *  - /settings/admin-config is rendered and audited but never submitted. Its
 *    "Save security" form rewrites the tenant password/MFA policy, which would
 *    break every other spec's login.
 *  - /settings/security is rendered but "Set up authenticator" is never clicked,
 *    so no seeded account gets an MFA enrollment.
 *  - No seeded role's permissions are touched. The permission matrix is only
 *    exercised through a throwaway `E2E RBAC ` role this spec creates. The
 *    seeded "Employee" role's edit dialog is opened read-only (to assert the
 *    system-role warning) and cancelled without saving.
 */

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const SETTINGS_ROUTES = [
  '/settings/users',
  '/settings/roles',
  '/settings/company',
  '/settings/admin-config',
  '/settings/compliance',
  '/settings/security',
];

const ANALYTICS_ROUTES = [
  '/analytics',
  '/analytics/executive',
  '/analytics/manager',
  '/analytics/hr-operations',
  '/analytics/custom-dashboards',
  '/analytics/people',
  '/analytics/reports',
  '/analytics/predictive',
  '/analytics/chatbot',
  '/analytics/recommendations',
  '/analytics/ai-assistants',
];

const ENTERPRISE_ROUTES = [
  '/enterprise',
  '/enterprise/multi-entity',
  '/enterprise/integrations',
  '/enterprise/webhooks',
  '/enterprise/api-platform',
  '/enterprise/sso',
];

const MODULE_ROUTES = [...SETTINGS_ROUTES, ...ANALYTICS_ROUTES, ...ENTERPRISE_ROUTES];

const ALL_ROLES: readonly LocalSeedRoleCode[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
];

const ANALYTICS_CORE: readonly LocalSeedRoleCode[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
];

/**
 * The role sets this module is SUPPOSED to enforce, transcribed by hand from
 * src/lib/route-access.ts. Hard-coded on purpose: importing the product's table
 * as the expectation would make the test agree with any future widening of it.
 * Observed behaviour is checked against THIS table, and the product's own
 * canAccessPath() is separately compared against it so a silent drift in the
 * client route table is reported rather than absorbed.
 */
const EXPECTED_ROLES: Record<string, readonly LocalSeedRoleCode[]> = {
  '/settings/users': ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'],
  '/settings/roles': ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'],
  '/settings/company': ['SUPER_ADMIN', 'HR_ADMIN'],
  '/settings/admin-config': ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'],
  '/settings/compliance': ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN'],
  // Self-service surface: every authenticated user manages their own MFA.
  '/settings/security': ALL_ROLES,

  '/analytics': ANALYTICS_CORE,
  '/analytics/executive': ANALYTICS_CORE,
  '/analytics/manager': ANALYTICS_CORE,
  '/analytics/hr-operations': ANALYTICS_CORE,
  '/analytics/custom-dashboards': ANALYTICS_CORE,
  '/analytics/people': ANALYTICS_CORE,
  '/analytics/ai-assistants': ANALYTICS_CORE,
  '/analytics/reports': ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'],
  '/analytics/predictive': [...ANALYTICS_CORE, 'FINANCE_ADMIN'],
  '/analytics/chatbot': [...ANALYTICS_CORE, 'EMPLOYEE'],
  '/analytics/recommendations': [...ANALYTICS_CORE, 'EMPLOYEE', 'FINANCE_ADMIN', 'FINANCE_MANAGER'],

  '/enterprise': ['SUPER_ADMIN'],
  '/enterprise/multi-entity': ['SUPER_ADMIN'],
  '/enterprise/integrations': ['SUPER_ADMIN'],
  '/enterprise/webhooks': ['SUPER_ADMIN'],
  '/enterprise/api-platform': ['SUPER_ADMIN'],
  '/enterprise/sso': ['SUPER_ADMIN'],
};

/** /enterprise is a <Navigate> alias, so the URL legitimately changes. */
const LANDING_OVERRIDE: Record<string, string> = {
  '/enterprise': '/enterprise/multi-entity',
};

const STAMP = Date.now().toString(36).toUpperCase().slice(-5);
const PREFIX = 'E2E RBAC ';

const FIXTURE = {
  roleName: `${PREFIX}Role ${STAMP}`,
  roleCode: `E2E_RBAC_${STAMP}`,
  roleDescription: `${PREFIX}throwaway role ${STAMP}`,
  roleDescriptionEdited: `${PREFIX}throwaway role ${STAMP} (edited)`,
  employeeFirstName: 'E2E',
  employeeLastName: `RBAC Settings ${STAMP}`,
  userEmail: `e2e.rbac.settings.${STAMP.toLowerCase()}@local.hrms`,
  userPassword: 'E2eRbacSettings@2026!',
  reportName: `${PREFIX}Report ${STAMP}`,
  tagline: `${PREFIX}tagline ${STAMP}`,
};

/** Ids captured while the suite runs; used by later tests and by teardown. */
const created = {
  employeeId: '',
  userId: '',
  roleId: '',
  dashboardId: '',
  reportId: '',
  companyId: '',
};

/**
 * Cosmetic / accessibility findings are deferred to the final test on purpose:
 * this describe runs in serial mode, so a failing assertion skips every later
 * test. Keeping label/heading/overflow findings out of the functional tests lets
 * the workflow coverage run to completion even when the UI audit fails.
 */
const auditFindings: string[] = [];
const runNotes: string[] = [];

function wireDiagnostics(page: Page, issues: string[], label: () => string) {
  page.on('pageerror', error => {
    issues.push(`${label()} pageerror: ${error.message.split('\n')[0]}`);
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
    issues.push(`${label()} console: ${text.slice(0, 300)}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    if (response.status() < 400) return;
    const { pathname } = new URL(url);
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) return;
    issues.push(`${label()} api ${response.status()}: ${response.request().method()} ${pathname}`);
  });
  page.on('requestfailed', request => {
    if (!request.url().includes('/api/')) return;
    const errorText = request.failure()?.errorText || '';
    if (/net::ERR_ABORTED/i.test(errorText)) return;
    issues.push(
      `${label()} requestfailed: ${request.method()} ${new URL(request.url()).pathname} ${errorText}`
    );
  });
}

async function settle(page: Page) {
  await page
    .locator('main')
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
}

/** main visible + a level-1 heading + no horizontal overflow. Findings deferred. */
async function checkPageShell(page: Page, label: string) {
  const mainVisible = await page
    .locator('main')
    .isVisible()
    .catch(() => false);
  if (!mainVisible) {
    auditFindings.push(`${label}: <main> never became visible`);
    return '';
  }
  const heading = await page
    .locator('main h1')
    .first()
    .innerText({ timeout: 5000 })
    .catch(() => '');
  if (!heading.trim()) auditFindings.push(`${label}: page renders no level-1 heading`);
  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    .catch(() => false);
  if (overflow) auditFindings.push(`${label}: horizontal overflow at 1440px`);
  return heading.trim();
}

async function auditControls(page: Page, label: string) {
  const controls = await collectVisibleControls(page).catch(() => []);
  if (controls.length === 0) {
    auditFindings.push(`${label}: no interactive controls found inside <main>`);
    return controls;
  }
  const unlabeled = controls
    .filter(control => !control.label)
    .map(
      control =>
        `${control.tag}${control.type ? `[${control.type}]` : ''}${control.role ? `{${control.role}}` : ''}`
    );
  if (unlabeled.length) {
    auditFindings.push(
      `${label}: ${unlabeled.length} visible control(s) with no accessible label -> ${[
        ...new Set(unlabeled),
      ].join(', ')}`
    );
  }
  runNotes.push(`${label}: ${controls.length} controls, ${unlabeled.length} unlabeled`);
  return controls;
}

/** react-hot-toast renders role="status" nodes outside <main>. */
async function readToasts(page: Page): Promise<string> {
  return page
    .evaluate(() =>
      Array.from(document.querySelectorAll('[role="status"], [role="alert"]'))
        .filter(node => !node.closest('main'))
        .map(node => (node.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' | ')
    )
    .catch(() => '');
}

async function waitForToastsGone(page: Page) {
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const text = await readToasts(page);
    if (!text) return;
    await page.waitForTimeout(500);
  }
}

async function waitForToast(page: Page, timeoutMs = 20000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = await readToasts(page);
    if (text) return text;
    await page.waitForTimeout(400);
  }
  return '';
}

/**
 * Submit a create form with every field empty and record what the product does.
 * Silently accepting an empty form (dialog closes, nothing said) is the bug we
 * are hunting; a disabled submit, a toast, or an :invalid field all count as
 * validation.
 */
async function probeEmptySubmit(page: Page, label: string, submit: Locator, container: Locator) {
  await waitForToastsGone(page);
  const present = await submit.isVisible().catch(() => false);
  if (!present) {
    auditFindings.push(`${label}: no submit control found on the empty create form`);
    return;
  }
  const disabled = await submit.isDisabled().catch(() => false);
  if (disabled) {
    runNotes.push(`${label}: empty create form -> submit disabled (validation present)`);
    return;
  }
  await submit.click({ timeout: 15000 }).catch(error => {
    auditFindings.push(
      `${label}: could not click submit on the empty create form - ${String(error).split('\n')[0]}`
    );
  });
  await page.waitForTimeout(2500);
  const toast = await readToasts(page);
  const invalidFields = await page
    .evaluate(
      () =>
        document.querySelectorAll('main input:invalid, main select:invalid, main textarea:invalid')
          .length
    )
    .catch(() => 0);
  const stillOpen = await container.isVisible().catch(() => false);

  if (!stillOpen) {
    auditFindings.push(
      `${label}: submitting the EMPTY create form closed the form with no validation message - empty input was silently accepted`
    );
  } else if (!toast && invalidFields === 0) {
    auditFindings.push(
      `${label}: submitting the EMPTY create form showed no validation message and marked no field invalid`
    );
  }
  runNotes.push(
    `${label}: empty create form -> open=${stillOpen} invalidFields=${invalidFields} toast="${toast.slice(0, 140)}"`
  );
  await waitForToastsGone(page);
}

async function readSession(page: Page) {
  const response = await page.request.get(`${API_BASE}/auth/me`, { timeout: 20000 });
  if (!response.ok()) return { companyId: '', employeeId: '' };
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const data = ((payload as { data?: unknown }).data ?? payload) as {
    employee?: { id?: string; companyId?: string };
  };
  return {
    companyId: String(data?.employee?.companyId || ''),
    employeeId: String(data?.employee?.id || ''),
  };
}

/**
 * `page.request` shares the browser context's cookie jar, so every POST it sends
 * carries the session cookies - which means the backend CSRF middleware
 * (backend/src/common/security/csrf-protection.ts) requires a matching
 * `x-csrf-token` header. Without it the request 403s instead of creating.
 */
async function csrfToken(page: Page): Promise<string> {
  const response = await page.request
    .get(`${API_BASE}/auth/csrf-token`, { timeout: 15000 })
    .catch(() => null);
  if (!response || !response.ok()) return '';
  const payload = (await response.json().catch(() => ({}))) as {
    csrfToken?: string;
    data?: { csrfToken?: string };
  };
  return payload.data?.csrfToken || payload.csrfToken || '';
}

/**
 * Wait for a modal without a bare expect(): a dialog that never opens has to be
 * recorded as an issue rather than thrown, so the findings collected so far
 * still reach the single assertion at the end of the test.
 */
async function dialogOpened(dialog: Locator, issues: string[], label: string): Promise<boolean> {
  const opened = await dialog
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!opened) issues.push(`${label}: the dialog never opened`);
  return opened;
}

/**
 * Walk every role="tab" a workspace exposes, clicking each and re-auditing the
 * panel behind it. Leaf sub-views of these modules render as tabs, so a sweep
 * that never clicks them audits only the first slice of the surface.
 */
async function sweepTabs(page: Page, label: string, issues: string[]) {
  const tabs = page.locator('main [role="tab"]');
  const count = await tabs.count().catch(() => 0);
  if (count === 0) {
    runNotes.push(`${label}: no tabs`);
    return;
  }
  for (let index = 0; index < count; index += 1) {
    const tab = tabs.nth(index);
    const name = (await tab.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!name) auditFindings.push(`${label}: tab #${index} has no accessible name`);
    const visible = await tab.isVisible().catch(() => false);
    if (!visible) continue;
    await tab.click({ timeout: 20000 }).catch(error => {
      issues.push(`${label} tab "${name}": click failed - ${String(error).split('\n')[0]}`);
    });
    await settle(page);
    await checkPageShell(page, `${label} tab "${name || index}"`);
    await auditControls(page, `${label} tab "${name || index}"`);
  }
}

test.describe('settings + analytics + enterprise', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterAll(async () => {
    // Best-effort teardown, scoped to exactly the rows this run created. Every
    // step swallows errors: leftover fixtures are a nuisance, a failing teardown
    // would be worse.
    try {
      if (created.dashboardId) {
        await prisma.dashboardWidget
          .deleteMany({ where: { dashboardId: created.dashboardId } })
          .catch(() => undefined);
        await prisma.customDashboard
          .delete({ where: { id: created.dashboardId } })
          .catch(() => undefined);
      }
      await prisma.savedReport
        .deleteMany({ where: { name: FIXTURE.reportName } })
        .catch(() => undefined);
      if (created.userId) {
        await prisma.refreshToken
          .deleteMany({ where: { userId: created.userId } })
          .catch(() => undefined);
        await prisma.auditLog
          .deleteMany({ where: { userId: created.userId } })
          .catch(() => undefined);
      }
      // Covers this run's employee plus any left behind by an aborted run.
      await prisma.employee
        .deleteMany({
          where: {
            firstName: FIXTURE.employeeFirstName,
            lastName: { startsWith: 'RBAC Settings' },
          },
        })
        .catch(() => undefined);
      if (created.userId) {
        await prisma.user.delete({ where: { id: created.userId } }).catch(() => undefined);
      }
      await prisma.role.deleteMany({ where: { code: FIXTURE.roleCode } }).catch(() => undefined);
    } catch {
      // Ignored on purpose: teardown must never fail the certification run.
    }

    try {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, 'settings-analytics.json'),
        JSON.stringify(
          { stamp: STAMP, fixture: FIXTURE, created, auditFindings, runNotes },
          null,
          2
        )
      );
    } catch {
      // Reporting is diagnostic only.
    }
  });

  test('settings, analytics and enterprise routes are gated to the right roles', async ({
    page,
  }) => {
    test.setTimeout(45 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'role-matrix';
    wireDiagnostics(page, issues, () => currentLabel);

    for (const role of ALL_ROLES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        issues.push(`no seeded account for role ${role}`);
        continue;
      }

      currentLabel = `${role} login`;
      const loggedIn = await loginAsLiveUser(page, account.email, account.password)
        .then(() => true)
        .catch(error => {
          issues.push(`${role}: could not sign in - ${String(error).split('\n')[0]}`);
          return false;
        });
      if (!loggedIn) {
        await clearLiveUserSession(page).catch(() => undefined);
        continue;
      }

      for (const route of MODULE_ROUTES) {
        currentLabel = `${role} ${route}`;
        const expected = EXPECTED_ROLES[route];
        if (!expected) {
          issues.push(`${route}: no expected role set declared by this spec`);
          continue;
        }
        const shouldReach = expected.includes(role);

        // The product's own client route table must agree with the intent above;
        // a mismatch is a widened (or narrowed) allowlist, not a test problem.
        const productSays = canAccessPath({ role: { code: role } }, route);
        if (productSays !== shouldReach) {
          issues.push(
            `${route}: src/lib/route-access.ts ${productSays ? 'allows' : 'denies'} ${role}, but this module's contract says it should be ${shouldReach ? 'allowed' : 'denied'}`
          );
        }

        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await settle(page);

        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);
        const finalPath = new URL(page.url()).pathname;
        const expectedLanding = LANDING_OVERRIDE[route] || route;

        if (shouldReach) {
          if (restricted) {
            issues.push(`${role} was denied ${route} but should reach it`);
            continue;
          }
          if (finalPath !== expectedLanding) {
            issues.push(
              `${role} was redirected from ${route} to ${finalPath} (expected ${expectedLanding})`
            );
            continue;
          }
          const mainVisible = await page
            .locator('main')
            .isVisible()
            .catch(() => false);
          if (!mainVisible) issues.push(`${role} ${route}: <main> never became visible`);
          await checkPageShell(page, `${role} ${route}`);
        } else if (!restricted) {
          issues.push(
            `${role} reached ${route} without the "Access restricted" heading (landed ${finalPath})`
          );
        }
      }

      currentLabel = `${role} logout`;
      await clearLiveUserSession(page).catch(() => undefined);
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('SUPER_ADMIN creates a throwaway role, grants permissions, and edits it', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'roles-crud';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.SUPER_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);
    created.companyId = (await readSession(page)).companyId;

    currentLabel = '/settings/roles';
    await page.goto('/settings/roles', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/settings/roles');
    await auditControls(page, '/settings/roles');

    // --- system-role guard: the seeded Employee role must warn, and we cancel ---
    currentLabel = 'system role warning';
    // Innermost <div> holding BOTH the seeded role's heading and its Edit
    // control, i.e. the role card itself rather than one of its wrappers.
    const employeeCard = page
      .locator('main div')
      .filter({ has: page.getByRole('heading', { name: 'Employee', exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Edit', exact: true }) })
      .last();
    if (await employeeCard.isVisible().catch(() => false)) {
      await employeeCard
        .getByRole('button', { name: 'Edit', exact: true })
        .first()
        .click({ timeout: 15000 })
        .catch(() => undefined);
      const systemDialog = page.getByRole('dialog');
      const warned = await systemDialog
        .getByText('This is a system role', { exact: false })
        .isVisible()
        .catch(() => false);
      if (!warned) {
        issues.push(
          'editing the seeded system role "Employee" shows no system-role warning in the dialog'
        );
      }
      // Cancel WITHOUT saving - a save here would rewrite a seeded role.
      await systemDialog
        .getByRole('button', { name: 'Cancel', exact: true })
        .click({ timeout: 15000 })
        .catch(() => undefined);
      await expect(systemDialog)
        .toBeHidden({ timeout: 15000 })
        .catch(() => {
          issues.push('the system-role edit dialog did not close on Cancel');
        });
    } else {
      auditFindings.push('/settings/roles: no card found for the seeded "Employee" role');
    }

    // --- create ---
    currentLabel = 'role create';
    const addRole = page.getByRole('button', { name: 'Add Role', exact: true });
    if (!(await addRole.isVisible().catch(() => false))) {
      issues.push('/settings/roles: no "Add Role" button');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await addRole.click({ timeout: 15000 }).catch(() => undefined);
    const dialog = page.getByRole('dialog');
    if (!(await dialogOpened(dialog, issues, 'settings/roles create'))) {
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const createButton = dialog.getByRole('button', { name: 'Create', exact: true });
    await probeEmptySubmit(page, 'settings/roles create', createButton, dialog);

    // The name/code inputs carry no htmlFor and are not wrapped by their <label>,
    // so they have no accessible name (reported by the control audit). Positional
    // locators are the only stable handle until that is fixed.
    const textInputs = dialog.locator('input[type="text"]');
    if ((await textInputs.count().catch(() => 0)) < 2) {
      issues.push('the role create dialog does not expose the expected name/code text inputs');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await textInputs
      .nth(0)
      .fill(FIXTURE.roleName)
      .catch(() => undefined);
    await textInputs
      .nth(1)
      .fill(FIXTURE.roleCode)
      .catch(() => undefined);
    await dialog
      .locator('textarea')
      .first()
      .fill(FIXTURE.roleDescription)
      .catch(() => undefined);

    const toggles = dialog.locator('table button[type="button"]');
    const toggleCount = await toggles.count().catch(() => 0);
    if (toggleCount === 0) {
      auditFindings.push(
        'the role create dialog renders no permission matrix (the permission catalogue was empty or failed to load)'
      );
    } else {
      // A brand-new role starts with nothing selected, so each click grants.
      for (const index of [0, 1].filter(value => value < toggleCount)) {
        await toggles
          .nth(index)
          .click({ timeout: 15000 })
          .catch(() => undefined);
      }
    }

    await createButton.click({ timeout: 15000 }).catch(error => {
      issues.push(`role create: could not submit the dialog - ${String(error).split('\n')[0]}`);
    });
    const createToast = await waitForToast(page);
    runNotes.push(`role create toast: "${createToast}"`);
    await expect(dialog)
      .toBeHidden({ timeout: 20000 })
      .catch(() => {
        issues.push(
          `the role create dialog stayed open after submitting (toast: "${createToast}")`
        );
      });
    await settle(page);

    const roleCard = page.getByRole('heading', { name: FIXTURE.roleName, exact: true }).first();
    if (!(await roleCard.isVisible().catch(() => false))) {
      issues.push(`the created role "${FIXTURE.roleName}" is not listed on /settings/roles`);
    }

    const persistedRole = await prisma.role
      .findFirst({ where: { code: FIXTURE.roleCode }, include: { permissions: true } })
      .catch(() => null);
    if (!persistedRole) {
      issues.push(`the role ${FIXTURE.roleCode} was not persisted`);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    created.roleId = persistedRole.id;
    const createdPermissionCount = persistedRole.permissions.length;
    if (toggleCount > 0 && createdPermissionCount === 0) {
      issues.push(
        'permissions selected in the role create dialog were not persisted (the role saved with 0 permissions)'
      );
    }
    runNotes.push(`role created with ${createdPermissionCount} permission(s)`);

    // --- edit: description + one more permission ---
    currentLabel = 'role edit';
    const roleSearch = page.locator('main input[placeholder="Search roles..."]').first();
    if (await roleSearch.isVisible().catch(() => false)) {
      await roleSearch.fill(FIXTURE.roleCode);
      await page.waitForTimeout(600);
    } else {
      auditFindings.push('/settings/roles: no role search input');
    }

    const editButton = page.locator('main').getByRole('button', { name: 'Edit', exact: true });
    if ((await editButton.count().catch(() => 0)) === 0) {
      issues.push('no Edit control on the created role card');
    } else {
      await editButton
        .first()
        .click({ timeout: 15000 })
        .catch(() => undefined);
      await dialogOpened(dialog, issues, 'settings/roles edit');
      await dialog
        .locator('textarea')
        .first()
        .fill(FIXTURE.roleDescriptionEdited)
        .catch(() => undefined);

      const editToggles = dialog.locator('table button[type="button"]');
      const editToggleCount = await editToggles.count().catch(() => 0);
      // Index 5 sits in a different module row than the two granted above, so it
      // is still off and this click grants rather than revokes.
      if (editToggleCount > 5) {
        await editToggles
          .nth(5)
          .click({ timeout: 15000 })
          .catch(() => undefined);
      }

      await dialog
        .getByRole('button', { name: 'Update', exact: true })
        .click({ timeout: 15000 })
        .catch(error => {
          issues.push(`role edit: could not submit Update - ${String(error).split('\n')[0]}`);
        });
      const updateToast = await waitForToast(page);
      runNotes.push(`role update toast: "${updateToast}"`);
      await expect(dialog)
        .toBeHidden({ timeout: 20000 })
        .catch(() => {
          issues.push(`the role edit dialog stayed open after Update (toast: "${updateToast}")`);
        });
      await settle(page);

      const editedRole = await prisma.role
        .findFirst({ where: { code: FIXTURE.roleCode }, include: { permissions: true } })
        .catch(() => null);
      if (!editedRole) {
        issues.push(`the role ${FIXTURE.roleCode} disappeared after the edit`);
      } else {
        if (editedRole.description !== FIXTURE.roleDescriptionEdited) {
          issues.push(
            `the edited role description was not persisted (expected "${FIXTURE.roleDescriptionEdited}", stored "${editedRole.description}")`
          );
        }
        if (editToggleCount > 5 && editedRole.permissions.length <= createdPermissionCount) {
          issues.push(
            `granting an extra permission in the role edit dialog did not persist (${createdPermissionCount} -> ${editedRole.permissions.length})`
          );
        }
        runNotes.push(`role edited to ${editedRole.permissions.length} permission(s)`);
      }
    }

    currentLabel = 'roles logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('SUPER_ADMIN creates a user for a new employee and assigns it the throwaway role', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'users-crud';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.SUPER_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);
    const session = await readSession(page);
    created.companyId = created.companyId || session.companyId;

    // Every seeded employee already owns a login, so /users/assignable-employees
    // is empty and the create-user form has nothing to select. Mint a fresh
    // employee (with no user account) via the API so the UI flow has an input;
    // the employee CRUD surface itself is certified by live-rbac-13.
    currentLabel = 'seed employee';
    if (!created.companyId) {
      issues.push(
        'GET /auth/me exposed no employee.companyId, so the fixture employee could not be created'
      );
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    const employeeCsrf = await csrfToken(page);
    if (!employeeCsrf) {
      issues.push('could not obtain a CSRF token for the fixture-employee create');
    }
    const employeeResponse = await page.request.post(`${API_BASE}/employees`, {
      data: {
        firstName: FIXTURE.employeeFirstName,
        lastName: FIXTURE.employeeLastName,
        companyId: created.companyId,
        workEmail: FIXTURE.userEmail,
        dateOfJoining: new Date().toISOString().slice(0, 10),
      },
      headers: employeeCsrf ? { 'x-csrf-token': employeeCsrf } : undefined,
      timeout: 30000,
    });
    if (!employeeResponse.ok()) {
      issues.push(
        `could not create the fixture employee for the user flow: POST /employees -> ${employeeResponse.status()}`
      );
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    const employeePayload = (await employeeResponse.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const employeeData = ((employeePayload as { data?: unknown }).data ??
      employeePayload) as Record<string, unknown>;
    created.employeeId = String(employeeData.id || '');
    if (!created.employeeId) {
      issues.push('POST /employees returned no id for the fixture employee');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    currentLabel = '/settings/users';
    await page.goto('/settings/users', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/settings/users');
    await auditControls(page, '/settings/users');

    // --- create ---
    currentLabel = 'user create';
    const addUser = page.getByRole('button', { name: /Add new user|Add User/i }).first();
    if (!(await addUser.isVisible().catch(() => false))) {
      issues.push('/settings/users: no "Add User" button');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await addUser.click({ timeout: 15000 }).catch(() => undefined);
    const dialog = page.getByRole('dialog');
    if (!(await dialogOpened(dialog, issues, 'settings/users create'))) {
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const submitCreate = dialog.getByRole('button', { name: 'Create', exact: true });
    await probeEmptySubmit(page, 'settings/users create', submitCreate, dialog);

    const employeeSelect = dialog.locator('#user-employee');
    if (!(await employeeSelect.isVisible().catch(() => false))) {
      issues.push('the user create dialog has no employee selector');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await employeeSelect.selectOption(created.employeeId).catch(error => {
      issues.push(
        `the freshly created employee is not offered in the user create dialog - ${String(error).split('\n')[0]}`
      );
    });

    // Selecting an employee is supposed to prefill the login email from that
    // employee's work email.
    const emailInput = dialog.locator('#user-email');
    const prefilled = (await emailInput.inputValue().catch(() => '')).trim();
    if (!prefilled) {
      issues.push('selecting an employee did not prefill the user email from the work email');
      await emailInput.fill(FIXTURE.userEmail).catch(() => undefined);
    } else if (prefilled.toLowerCase() !== FIXTURE.userEmail) {
      runNotes.push(`user email prefilled as "${prefilled}"`);
      await emailInput.fill(FIXTURE.userEmail).catch(() => undefined);
    }

    await dialog
      .locator('#user-password')
      .fill(FIXTURE.userPassword)
      .catch(error => {
        issues.push(
          `the user create dialog exposes no password field - ${String(error).split('\n')[0]}`
        );
      });
    await dialog
      .locator('#user-role')
      .selectOption({ label: 'Employee' })
      .catch(error => {
        issues.push(`could not assign the Employee role - ${String(error).split('\n')[0]}`);
      });

    await submitCreate.click({ timeout: 15000 }).catch(error => {
      issues.push(`user create: could not submit the dialog - ${String(error).split('\n')[0]}`);
    });
    const createToast = await waitForToast(page);
    runNotes.push(`user create toast: "${createToast}"`);
    await expect(dialog)
      .toBeHidden({ timeout: 20000 })
      .catch(() => {
        issues.push(
          `the user create dialog stayed open after submitting (toast: "${createToast}")`
        );
      });
    await settle(page);

    const persistedUser = await prisma.user
      .findFirst({ where: { email: FIXTURE.userEmail }, include: { role: true } })
      .catch(() => null);
    if (!persistedUser) {
      issues.push(`the created user ${FIXTURE.userEmail} was not persisted`);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    created.userId = persistedUser.id;
    if (persistedUser.role?.code !== 'EMPLOYEE') {
      issues.push(
        `the created user was saved with role "${persistedUser.role?.code}" instead of the selected EMPLOYEE`
      );
    }

    // --- it must be findable in the UI it was created from ---
    currentLabel = 'user search';
    const search = page.getByLabel('Search users by name, code, or email').first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill(FIXTURE.userEmail);
      await page.waitForTimeout(700);
    } else {
      auditFindings.push('/settings/users: no labelled search input');
    }
    const userRow = page.locator('main').getByText(FIXTURE.userEmail, { exact: false }).first();
    if (!(await userRow.isVisible().catch(() => false))) {
      issues.push(`the created user ${FIXTURE.userEmail} does not appear in the users table`);
    }

    // --- assign the throwaway role ---
    currentLabel = 'user role assignment';
    if (!created.roleId) {
      auditFindings.push(
        'the role-assignment step was skipped: the throwaway role was not created by the previous test'
      );
    } else {
      const editUser = page.getByRole('button', { name: `Edit ${FIXTURE.userEmail}` }).first();
      if (!(await editUser.isVisible().catch(() => false))) {
        issues.push(`no Edit control for the created user ${FIXTURE.userEmail}`);
      } else {
        await editUser.click({ timeout: 15000 }).catch(() => undefined);
        await dialogOpened(dialog, issues, 'settings/users edit');
        await dialog
          .locator('#user-role')
          .selectOption({ label: FIXTURE.roleName })
          .catch(error => {
            issues.push(
              `the custom role "${FIXTURE.roleName}" is not offered when editing a user - ${String(error).split('\n')[0]}`
            );
          });
        await dialog
          .getByRole('button', { name: 'Update', exact: true })
          .click({ timeout: 15000 })
          .catch(error => {
            issues.push(`user edit: could not submit Update - ${String(error).split('\n')[0]}`);
          });
        const updateToast = await waitForToast(page);
        runNotes.push(`user update toast: "${updateToast}"`);
        await expect(dialog)
          .toBeHidden({ timeout: 20000 })
          .catch(() => {
            issues.push(`the user edit dialog stayed open after Update (toast: "${updateToast}")`);
          });
        await settle(page);

        const reassigned = await prisma.user
          .findFirst({ where: { id: created.userId }, include: { role: true } })
          .catch(() => null);
        if (reassigned?.role?.code !== FIXTURE.roleCode) {
          issues.push(
            `assigning the role "${FIXTURE.roleName}" did not persist (the user still holds "${reassigned?.role?.code}")`
          );
        }
      }
    }

    currentLabel = 'users logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN updates company settings and reviews every compliance tab', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'company-settings';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.HR_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);

    currentLabel = '/settings/company';
    await page.goto('/settings/company', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/settings/company');
    await auditControls(page, '/settings/company');

    // Only the branding tagline is edited, and it is restored afterwards. The
    // identity / statutory / localization fields drive payroll maths and date
    // formatting for every other spec on this shared stack.
    const tagline = page.getByLabel('Branding Tagline').first();
    const save = page.getByRole('button', { name: 'Save Company Settings' }).first();

    if (!(await tagline.isVisible().catch(() => false))) {
      issues.push('/settings/company: no "Branding Tagline" field');
    } else if (!(await save.isVisible().catch(() => false))) {
      issues.push('/settings/company: no "Save Company Settings" button');
    } else {
      const originalTagline = await tagline.inputValue().catch(() => '');
      runNotes.push(`company tagline before: "${originalTagline}"`);

      currentLabel = 'company save';
      await tagline.fill(FIXTURE.tagline).catch(() => undefined);
      await save.click({ timeout: 20000 }).catch(error => {
        issues.push(`company save: could not click Save - ${String(error).split('\n')[0]}`);
      });
      const saveToast = await waitForToast(page);
      runNotes.push(`company save toast: "${saveToast}"`);
      if (!/saved|updated|created/i.test(saveToast)) {
        issues.push(`saving company settings produced no success toast (got "${saveToast}")`);
      }
      await waitForToastsGone(page);

      currentLabel = 'company reload';
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      const reloaded = await page
        .getByLabel('Branding Tagline')
        .first()
        .inputValue()
        .catch(() => '');
      if (reloaded !== FIXTURE.tagline) {
        issues.push(
          `the saved company tagline did not survive a reload (expected "${FIXTURE.tagline}", got "${reloaded}")`
        );
      }

      // Restore, so the seeded company is left exactly as it was found.
      currentLabel = 'company restore';
      const taglineAgain = page.getByLabel('Branding Tagline').first();
      if (await taglineAgain.isVisible().catch(() => false)) {
        await taglineAgain.fill(originalTagline);
        await page
          .getByRole('button', { name: 'Save Company Settings' })
          .first()
          .click({ timeout: 20000 })
          .catch(() => undefined);
        const restoreToast = await waitForToast(page);
        runNotes.push(`company restore toast: "${restoreToast}"`);
        await waitForToastsGone(page);
      }
    }

    currentLabel = '/settings/compliance';
    await page.goto('/settings/compliance', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/settings/compliance');
    await auditControls(page, '/settings/compliance');
    await sweepTabs(page, '/settings/compliance', issues);

    currentLabel = 'company logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('every analytics dashboard renders, and the dashboard + report builders create records', async ({
    page,
  }) => {
    test.setTimeout(25 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'analytics';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.SUPER_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);
    created.companyId = created.companyId || (await readSession(page)).companyId;

    for (const route of ANALYTICS_ROUTES) {
      currentLabel = route;
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const heading = await checkPageShell(page, route);
      runNotes.push(`${route}: heading "${heading}"`);
      await auditControls(page, route);
      await sweepTabs(page, route, issues);
    }

    // --- custom dashboard: create one, then compose a widget onto it ---
    currentLabel = '/analytics/custom-dashboards create';
    await page.goto('/analytics/custom-dashboards', { waitUntil: 'domcontentloaded' });
    await settle(page);

    const newDashboard = page.getByRole('button', { name: 'New Dashboard' }).first();
    if (!(await newDashboard.isVisible().catch(() => false))) {
      issues.push('/analytics/custom-dashboards: no "New Dashboard" button');
    } else {
      const [dashboardResponse] = await Promise.all([
        page
          .waitForResponse(
            response =>
              response.request().method() === 'POST' &&
              /\/dashboards$/.test(new URL(response.url()).pathname),
            { timeout: 30000 }
          )
          .catch(() => null),
        newDashboard.click({ timeout: 15000 }).catch(error => {
          issues.push(`could not click "New Dashboard" - ${String(error).split('\n')[0]}`);
        }),
      ]);
      await settle(page);

      if (!dashboardResponse) {
        issues.push('clicking "New Dashboard" issued no POST /dashboards request');
      } else if (!dashboardResponse.ok()) {
        issues.push(`POST /dashboards returned ${dashboardResponse.status()}`);
      } else {
        const payload = (await dashboardResponse.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        const data = ((payload as { data?: unknown }).data ?? payload) as Record<string, unknown>;
        created.dashboardId = String(data.id || '');
        if (!created.dashboardId) {
          issues.push('POST /dashboards returned no dashboard id');
        }
      }

      if (created.dashboardId) {
        currentLabel = '/analytics/custom-dashboards widget';
        const catalogPanel = page
          .getByRole('heading', { name: 'Widget Catalog' })
          .first()
          .locator('xpath=..');
        const widgetButtons = catalogPanel.getByRole('button');
        const widgetCount = await widgetButtons.count().catch(() => 0);
        if (widgetCount === 0) {
          auditFindings.push(
            '/analytics/custom-dashboards: the widget catalogue is empty, so no widget could be composed'
          );
        } else {
          const firstWidget = widgetButtons.first();
          if (await firstWidget.isDisabled().catch(() => false)) {
            issues.push(
              'the widget catalogue stayed disabled even though a dashboard had just been created and selected'
            );
          } else {
            await firstWidget.click({ timeout: 20000 }).catch(error => {
              issues.push(`could not add a widget - ${String(error).split('\n')[0]}`);
            });
            await settle(page);
            const widgetRows = await prisma.dashboardWidget
              .count({ where: { dashboardId: created.dashboardId } })
              .catch(() => 0);
            if (widgetRows < 1) {
              issues.push('adding a widget from the catalogue did not persist a dashboard widget');
            }
            runNotes.push(`dashboard ${created.dashboardId} has ${widgetRows} widget(s)`);
          }
        }
      }
    }

    // --- report builder: save a custom report, then find it under Saved Reports ---
    currentLabel = '/analytics/reports builder';
    await page.goto('/analytics/reports', { waitUntil: 'domcontentloaded' });
    await settle(page);

    const builderTab = page.getByRole('tab', { name: /Custom Builder/i }).first();
    if (!(await builderTab.isVisible().catch(() => false))) {
      issues.push('/analytics/reports: no "Custom Builder" tab');
    } else {
      await builderTab.click({ timeout: 15000 }).catch(error => {
        issues.push(`could not open the "Custom Builder" tab - ${String(error).split('\n')[0]}`);
      });
      await settle(page);
      const builderPanel = page.locator('#reports-panel-builder');
      const nameInput = builderPanel.locator('input').first();
      if (!(await nameInput.isVisible().catch(() => false))) {
        issues.push('/analytics/reports: the custom builder exposes no report name input');
      } else {
        await nameInput.fill(FIXTURE.reportName);
        const saveReport = builderPanel
          .getByRole('button', { name: /Save Custom Report/i })
          .first();
        if (!(await saveReport.isVisible().catch(() => false))) {
          issues.push('/analytics/reports: no "Save Custom Report" button');
        } else {
          const [reportResponse] = await Promise.all([
            page
              .waitForResponse(
                response =>
                  response.request().method() === 'POST' &&
                  /\/reports$/.test(new URL(response.url()).pathname),
                { timeout: 30000 }
              )
              .catch(() => null),
            saveReport.click({ timeout: 20000 }).catch(error => {
              issues.push(`could not click "Save Custom Report" - ${String(error).split('\n')[0]}`);
            }),
          ]);
          await settle(page);
          if (!reportResponse) {
            issues.push('"Save Custom Report" issued no POST /reports request');
          } else if (!reportResponse.ok()) {
            issues.push(`POST /reports returned ${reportResponse.status()}`);
          }

          const savedReport = await prisma.savedReport
            .findFirst({ where: { name: FIXTURE.reportName } })
            .catch(() => null);
          if (!savedReport) {
            issues.push(`the custom report "${FIXTURE.reportName}" was not persisted`);
          } else {
            created.reportId = savedReport.id;
            const savedTab = page.getByRole('tab', { name: /Saved Reports/i }).first();
            if (await savedTab.isVisible().catch(() => false)) {
              await savedTab.click({ timeout: 15000 }).catch(error => {
                issues.push(
                  `could not open the "Saved Reports" tab - ${String(error).split('\n')[0]}`
                );
              });
              await settle(page);
              const listed = await page
                .locator('main')
                .getByText(FIXTURE.reportName, { exact: false })
                .first()
                .isVisible()
                .catch(() => false);
              if (!listed) {
                issues.push(
                  `the saved custom report "${FIXTURE.reportName}" is not listed under Saved Reports`
                );
              }
            } else {
              auditFindings.push('/analytics/reports: no "Saved Reports" tab');
            }
          }
        }
      }
    }

    currentLabel = 'analytics logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('every settings and enterprise page labels its controls and renders a heading', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'ui-audit';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.SUPER_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);

    for (const route of [...SETTINGS_ROUTES, ...ENTERPRISE_ROUTES]) {
      currentLabel = route;
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const heading = await checkPageShell(page, route);
      runNotes.push(`${route}: heading "${heading}"`);
      await auditControls(page, route);
      // /settings/admin-config is audited but never submitted: its security form
      // rewrites the tenant password policy for every account on this stack.
      await sweepTabs(page, route, issues);
    }

    currentLabel = 'ui-audit logout';
    await clearLiveUserSession(page).catch(() => undefined);

    issues.push(...auditFindings);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});
