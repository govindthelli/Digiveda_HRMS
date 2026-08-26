import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Dialog, type Locator, type Page } from '@playwright/test';
import { LOCAL_SEED_BY_ROLE, accountByEmail, prisma } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Employees + Organization certification.
 *
 * Covers the employee directory (search / filters / pagination / export), the
 * organization master-data CRUD pages, the employee detail surface, and the
 * cross-role lifecycle-event workflow.
 *
 * The org-chart *depth* assertion lives in live-rbac-02-hierarchy.spec.ts and is
 * deliberately NOT repeated here; this spec only checks that the chart reflects a
 * newly created employee's department assignment.
 */

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const ORG_ROUTES = [
  '/organization/departments',
  '/organization/designations',
  '/organization/grades',
  '/organization/locations',
  '/organization/divisions',
  '/organization/business-units',
  '/organization/cost-centers',
  '/organization/profit-centers',
  '/organization/positions',
  '/organization/teams',
  '/organization/structure',
  '/organization/org-chart',
];

/** Cheap sample used for the denied roles; spec 01 sweeps the full route matrix. */
const ORG_DENIED_SAMPLE = [
  '/organization/departments',
  '/organization/designations',
  '/organization/grades',
  '/organization/structure',
];

// src/lib/route-access.ts: '/organization' -> SUPER_ADMIN + HR_ADMIN,
// '/employees' -> SUPER_ADMIN, ADMIN, HR_ADMIN, HR_MANAGER, MANAGER.
const ROLE_EXPECTATIONS = [
  { role: 'SUPER_ADMIN', employees: true, organization: true },
  { role: 'HR_ADMIN', employees: true, organization: true },
  { role: 'ADMIN', employees: true, organization: false },
  { role: 'HR_MANAGER', employees: true, organization: false },
  { role: 'MANAGER', employees: true, organization: false },
  { role: 'EMPLOYEE', employees: false, organization: false },
  { role: 'FINANCE_ADMIN', employees: false, organization: false },
  { role: 'L&D_MANAGER', employees: false, organization: false },
] as const;

const STAMP = Date.now().toString(36).toUpperCase().slice(-5);
const PREFIX = 'E2E RBAC ';

const FIXTURE = {
  departmentName: `${PREFIX}Dept ${STAMP}`,
  departmentCode: `E2ED${STAMP}`,
  designationName: `${PREFIX}Desig ${STAMP}`,
  designationCode: `E2EG${STAMP}`,
  gradeName: `${PREFIX}Grade ${STAMP}`,
  gradeCode: `E2ER${STAMP}`,
  locationName: `${PREFIX}Loc ${STAMP}`,
  locationCode: `E2EL${STAMP}`,
  unitName: `${PREFIX}Team ${STAMP}`,
  unitCode: `E2EU${STAMP}`,
  employeeFirstName: 'E2E',
  employeeLastName: `RBAC Emp ${STAMP}`,
  employeeEmail: `e2e.rbac.${STAMP.toLowerCase()}@local.hrms`,
  employeePhone: `+9199${String(Date.now()).slice(-8)}`,
};

/** Ids/names captured as the suite runs, used by later tests and by cleanup. */
const created: {
  employeeId: string;
  companyId: string;
  departmentCreated: boolean;
  designationCreated: boolean;
  locationCreated: boolean;
} = {
  employeeId: '',
  companyId: '',
  departmentCreated: false,
  designationCreated: false,
  locationCreated: false,
};

/**
 * Cosmetic / accessibility findings are deferred to the final test on purpose:
 * this describe runs in serial mode, so a failing assertion skips every later
 * test. Keeping label/heading/overflow findings out of the functional tests lets
 * the CRUD and workflow coverage run to completion even when the UI audit fails.
 */
const auditFindings: string[] = [];
const runNotes: string[] = [];

/**
 * probeEmptySubmit deliberately submits invalid forms. A page with no client-side
 * guard answers that with a 400/422, which is the product behaving correctly --
 * not a defect -- so the API-error diagnostic is muted for the duration of the
 * probe (the convention live-rbac-12-payroll.spec.ts already uses). Without this
 * every deliberate probe would fail its own functional test through the response
 * listener, defeating the deferred-audit design. The describe is serial, so a
 * single module-level flag is enough.
 */
const diagnostics = { muted: false, suppressed: [] as string[] };

function wireDiagnostics(page: Page, issues: string[], label: () => string) {
  const record = (message: string) => {
    const line = `${label()} ${message}`;
    if (!issues.includes(line)) issues.push(line);
  };

  page.on('pageerror', error => {
    record(`pageerror: ${error.message.split('\n')[0]}`);
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
    record(`console: ${text.slice(0, 300)}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    if (response.status() < 400) return;
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {
      // Keep the raw url: an event listener must never throw.
    }
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) return;
    const line = `api ${response.status()}: ${response.request().method()} ${pathname}`;
    if (diagnostics.muted) {
      diagnostics.suppressed.push(`${label()} ${line}`);
      return;
    }
    record(line);
  });
}

async function settle(page: Page) {
  await page
    .locator('main')
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
}

/** main visible + an h1 + no horizontal overflow. Findings are deferred (see above). */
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

async function waitForToast(page: Page, timeoutMs = 15000): Promise<string> {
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
  diagnostics.muted = true;
  try {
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
          document.querySelectorAll(
            'main input:invalid, main select:invalid, main textarea:invalid'
          ).length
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
  } finally {
    // Never leave the diagnostic muted: a leak would swallow real API errors for
    // the rest of the run.
    diagnostics.muted = false;
  }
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

async function apiList(
  page: Page,
  apiPath: string,
  params: Record<string, string>
): Promise<Array<Record<string, unknown>>> {
  const query = new URLSearchParams(params).toString();
  const response = await page.request
    .get(`${API_BASE}${apiPath}?${query}`, { timeout: 20000 })
    .catch(() => null);
  if (!response || !response.ok()) return [];
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const data = (payload as { data?: unknown }).data ?? payload;
  return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
}

type CrudCase = {
  key: string;
  route: string;
  addButton: string;
  modalTitle: string;
  submitButton: string;
  searchPlaceholder: string;
  recordName: string;
  apiPath: string;
  fill: (dialog: Locator) => Promise<void>;
};

const CRUD_CASES: CrudCase[] = [
  {
    key: 'departments',
    route: '/organization/departments',
    addButton: 'Add Department',
    modalTitle: 'Add Department',
    submitButton: 'Save',
    searchPlaceholder: 'Search departments',
    recordName: FIXTURE.departmentName,
    apiPath: '/departments',
    fill: async dialog => {
      await dialog.locator('input').nth(0).fill(FIXTURE.departmentName);
      await dialog.locator('input').nth(1).fill(FIXTURE.departmentCode);
      await dialog
        .locator('textarea')
        .first()
        .fill(`${PREFIX}certification fixture`)
        .catch(() => undefined);
    },
  },
  {
    key: 'designations',
    route: '/organization/designations',
    addButton: 'Add Designation',
    modalTitle: 'Add Designation',
    submitButton: 'Create',
    searchPlaceholder: 'Search designations',
    recordName: FIXTURE.designationName,
    apiPath: '/designations',
    fill: async dialog => {
      await dialog.locator('input[type="text"]').nth(0).fill(FIXTURE.designationName);
      await dialog.locator('input[type="text"]').nth(1).fill(FIXTURE.designationCode);
      await dialog
        .locator('input[type="number"]')
        .first()
        .fill('7')
        .catch(() => undefined);
    },
  },
  {
    key: 'grades',
    route: '/organization/grades',
    addButton: 'Add Grade',
    modalTitle: 'Add Grade',
    submitButton: 'Create Grade',
    searchPlaceholder: 'Search grades',
    recordName: FIXTURE.gradeName,
    apiPath: '/grades',
    fill: async dialog => {
      await dialog.getByPlaceholder('Name', { exact: true }).fill(FIXTURE.gradeName);
      await dialog.getByPlaceholder('Code', { exact: true }).fill(FIXTURE.gradeCode);
      await dialog
        .getByPlaceholder('Level', { exact: true })
        .fill('7')
        .catch(() => undefined);
    },
  },
  {
    key: 'locations',
    route: '/organization/locations',
    addButton: 'Add Location',
    modalTitle: 'Add Location',
    submitButton: 'Create Location',
    searchPlaceholder: 'Search locations',
    recordName: FIXTURE.locationName,
    apiPath: '/locations',
    fill: async dialog => {
      await dialog.getByLabel('Name *').fill(FIXTURE.locationName);
      await dialog.getByLabel('Code *').fill(FIXTURE.locationCode);
      await dialog
        .getByLabel('City')
        .fill('Bengaluru')
        .catch(() => undefined);
    },
  },
  {
    key: 'organization-units',
    route: '/organization/teams',
    addButton: 'Add Team',
    modalTitle: 'Create Organization Unit',
    submitButton: 'Create Unit',
    searchPlaceholder: 'Search by unit name/code',
    recordName: FIXTURE.unitName,
    apiPath: '/organization-units',
    fill: async dialog => {
      await dialog.getByLabel('Name *').fill(FIXTURE.unitName);
      await dialog.getByLabel('Code *').fill(FIXTURE.unitCode);
    },
  },
];

test.describe('employees + organization', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterAll(async () => {
    // Best-effort teardown so repeated sweeps do not accumulate fixtures. Every
    // step is scoped to the exact records this run created and swallows errors:
    // leftover rows are a nuisance, a failing teardown would be worse.
    try {
      if (created.employeeId) {
        await prisma.employeeLifecycleEvent
          .deleteMany({ where: { employeeId: created.employeeId } })
          .catch(() => undefined);
        await prisma.employee.delete({ where: { id: created.employeeId } }).catch(() => undefined);
      }
      await prisma.organizationUnit
        .deleteMany({ where: { name: FIXTURE.unitName } })
        .catch(() => undefined);
      await prisma.designation
        .deleteMany({ where: { name: FIXTURE.designationName } })
        .catch(() => undefined);
      await prisma.location
        .deleteMany({ where: { name: FIXTURE.locationName } })
        .catch(() => undefined);
      await prisma.grade.deleteMany({ where: { name: FIXTURE.gradeName } }).catch(() => undefined);
      await prisma.department
        .deleteMany({ where: { name: FIXTURE.departmentName } })
        .catch(() => undefined);
    } catch {
      // Ignored on purpose: teardown must never fail the certification run.
    }

    try {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, 'employees-org.json'),
        JSON.stringify(
          {
            stamp: STAMP,
            fixture: FIXTURE,
            auditFindings,
            runNotes,
            suppressedApiErrors: diagnostics.suppressed,
          },
          null,
          2
        )
      );
    } catch {
      // Reporting is diagnostic only.
    }
  });

  test('employees and organization routes are gated to the right roles', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'role-matrix';
    wireDiagnostics(page, issues, () => currentLabel);

    for (const expectation of ROLE_EXPECTATIONS) {
      const account = LOCAL_SEED_BY_ROLE[expectation.role];
      if (!account) {
        issues.push(`no seeded account for role ${expectation.role}`);
        continue;
      }

      currentLabel = `${expectation.role} login`;
      await loginAsLiveUser(page, account.email, account.password);

      const routes = ['/employees', ...(expectation.organization ? ORG_ROUTES : ORG_DENIED_SAMPLE)];
      for (const route of routes) {
        currentLabel = `${expectation.role} ${route}`;
        const shouldReach = route === '/employees' ? expectation.employees : expectation.organization;

        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await settle(page);

        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);
        const finalPath = new URL(page.url()).pathname;

        if (shouldReach) {
          if (restricted) {
            issues.push(`${expectation.role} was denied ${route} but should reach it`);
            continue;
          }
          if (finalPath !== route) {
            issues.push(`${expectation.role} was redirected from ${route} to ${finalPath}`);
            continue;
          }
          const mainVisible = await page
            .locator('main')
            .isVisible()
            .catch(() => false);
          if (!mainVisible) issues.push(`${expectation.role} ${route}: <main> never became visible`);
          await checkPageShell(page, `${expectation.role} ${route}`);
        } else if (!restricted) {
          issues.push(
            `${expectation.role} reached ${route} without the "Access restricted" heading (landed ${finalPath})`
          );
        }
      }

      currentLabel = `${expectation.role} logout`;
      await clearLiveUserSession(page).catch(() => undefined);
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN creates department, designation, grade, location and org unit', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'org-crud';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.HR_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);
    const session = await readSession(page);
    created.companyId = session.companyId;
    if (!created.companyId) issues.push('could not resolve companyId from /auth/me');

    for (const crud of CRUD_CASES) {
      currentLabel = crud.route;
      await page.goto(crud.route, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await checkPageShell(page, crud.route);

      const addButton = page.getByRole('button', { name: crud.addButton, exact: true }).first();
      if (!(await addButton.isVisible().catch(() => false))) {
        issues.push(`${crud.route}: "${crud.addButton}" button is not present`);
        continue;
      }
      await addButton.click({ timeout: 15000 }).catch(error => {
        issues.push(`${crud.route}: clicking "${crud.addButton}" failed - ${String(error).split('\n')[0]}`);
      });

      const dialog = page
        .getByRole('dialog')
        .filter({ hasText: crud.modalTitle })
        .first();
      if (!(await dialog.isVisible({ timeout: 15000 }).catch(() => false))) {
        issues.push(`${crud.route}: the "${crud.modalTitle}" dialog never opened`);
        continue;
      }

      await auditControls(page, `${crud.route} (create dialog)`);

      const submit = dialog.getByRole('button', { name: crud.submitButton, exact: true }).first();
      await probeEmptySubmit(page, `${crud.route} create form`, submit, dialog);

      // Fill validly and save.
      await crud.fill(dialog).catch(error => {
        issues.push(
          `${crud.route}: could not fill the create form - ${String(error).split('\n')[0]}`
        );
      });

      if (!(await submit.isVisible().catch(() => false))) {
        issues.push(`${crud.route}: submit button "${crud.submitButton}" disappeared before save`);
        continue;
      }
      await submit.click({ timeout: 15000 }).catch(error => {
        issues.push(`${crud.route}: saving the filled form failed - ${String(error).split('\n')[0]}`);
      });

      const toast = await waitForToast(page, 20000);
      const dialogClosed = await dialog
        .waitFor({ state: 'hidden', timeout: 20000 })
        .then(() => true)
        .catch(() => false);
      if (!dialogClosed) {
        issues.push(
          `${crud.route}: the create dialog stayed open after saving a valid record (toast: "${toast.slice(0, 160)}")`
        );
      }
      await waitForToastsGone(page);
      await settle(page);

      // The created record must be findable in the list UI.
      const searchBox = page.locator('main').getByPlaceholder(crud.searchPlaceholder).first();
      if (await searchBox.isVisible().catch(() => false)) {
        await searchBox.fill(crud.recordName).catch(() => undefined);
        await page.waitForTimeout(1200);
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
      } else {
        issues.push(`${crud.route}: no search box matching "${crud.searchPlaceholder}"`);
      }

      const visibleInList = await page
        .locator('main')
        .getByText(crud.recordName, { exact: false })
        .first()
        .isVisible({ timeout: 15000 })
        .catch(() => false);

      if (visibleInList) {
        if (crud.key === 'departments') created.departmentCreated = true;
        if (crud.key === 'designations') created.designationCreated = true;
        if (crud.key === 'locations') created.locationCreated = true;
      } else {
        const rows = await apiList(page, crud.apiPath, {
          companyId: created.companyId,
          page: '1',
          limit: '100',
        });
        const existsInApi = rows.some(row => String(row.name || '') === crud.recordName);
        if (existsInApi) {
          if (crud.key === 'departments') created.departmentCreated = true;
          if (crud.key === 'designations') created.designationCreated = true;
          if (crud.key === 'locations') created.locationCreated = true;
          issues.push(
            `${crud.route}: "${crud.recordName}" was persisted (returned by GET ${crud.apiPath}) but the page never renders it - the list is stuck on the API's default first page and its search box filters client-side`
          );
        } else {
          issues.push(
            `${crud.route}: saving the create form did not produce "${crud.recordName}" in the UI or via GET ${crud.apiPath}`
          );
        }
      }

      // Reopening the record in edit mode must pre-populate what was just saved.
      if (visibleInList) {
        const editButton = page
          .locator('main')
          .getByRole('button', { name: 'Edit', exact: true })
          .first();
        if (await editButton.isVisible().catch(() => false)) {
          await editButton.click({ timeout: 15000 }).catch(() => undefined);
          const editDialog = page.getByRole('dialog').first();
          const opened = await editDialog.isVisible({ timeout: 15000 }).catch(() => false);
          if (!opened) {
            issues.push(`${crud.route}: the edit dialog never opened for the created record`);
          } else {
            // React keeps input state in the DOM property, not the attribute, so
            // the values have to be read off the live elements.
            const values = await editDialog
              .locator('input, textarea')
              .evaluateAll(nodes =>
                nodes.map(node => (node as HTMLInputElement | HTMLTextAreaElement).value)
              )
              .catch(() => [] as string[]);
            if (!values.includes(crud.recordName)) {
              issues.push(
                `${crud.route}: the edit dialog did not pre-populate the record name "${crud.recordName}" (field values: ${values.filter(Boolean).join(' | ').slice(0, 200)})`
              );
            }
            const cancel = editDialog.getByRole('button', { name: 'Cancel', exact: true }).first();
            if (await cancel.isVisible().catch(() => false)) {
              await cancel.click({ timeout: 10000 }).catch(() => undefined);
            } else {
              await page.keyboard.press('Escape').catch(() => undefined);
            }
            await editDialog.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => undefined);
          }
        }
      }
    }

    currentLabel = 'org-crud logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('employee directory search, filters, pagination and export behave', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = '/employees';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.HR_ADMIN;
    const seeded = accountByEmail('employee@local.hrms');
    await loginAsLiveUser(page, account.email, account.password);
    await page.goto('/employees', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/employees');

    const table = page.locator('main table').first();
    if (!(await table.isVisible({ timeout: 20000 }).catch(() => false))) {
      issues.push('/employees: the directory table never rendered');
    }

    // --- server-side search ---------------------------------------------------
    currentLabel = '/employees search';
    const search = page.getByPlaceholder('Search employees').first();
    if (!(await search.isVisible().catch(() => false))) {
      issues.push('/employees: search box is not present');
    } else {
      await search.fill(seeded.lastName).catch(() => undefined);
      await page.waitForTimeout(1200);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

      const seededVisible = await page
        .locator('main table')
        .getByText(`${seeded.firstName} ${seeded.lastName}`, { exact: false })
        .first()
        .isVisible({ timeout: 15000 })
        .catch(() => false);
      if (!seededVisible) {
        issues.push(
          `/employees: searching for "${seeded.lastName}" did not surface the seeded employee ${seeded.employeeCode}`
        );
      }

      const rowTexts = await page
        .locator('main table tbody tr')
        .allInnerTexts()
        .catch(() => [] as string[]);
      const offTarget = rowTexts.filter(
        text => !text.toLowerCase().includes(seeded.lastName.toLowerCase())
      );
      if (rowTexts.length > 0 && offTarget.length === rowTexts.length) {
        issues.push(
          `/employees: search for "${seeded.lastName}" returned ${rowTexts.length} rows and none of them match the term`
        );
      }

      await search.fill('').catch(() => undefined);
      await page.waitForTimeout(1000);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
    }

    // --- who's who directory lookup ------------------------------------------
    currentLabel = '/employees whos-who';
    const whosWho = page.getByPlaceholder('Search by code, email, mobile, or name').first();
    const whosWhoFallback = page.locator('main #emp-whoswho-search');
    const whosWhoBox = (await whosWho.isVisible().catch(() => false)) ? whosWho : whosWhoFallback;
    if (await whosWhoBox.isVisible().catch(() => false)) {
      await whosWhoBox.fill(seeded.lastName).catch(() => undefined);
      await page.waitForTimeout(1500);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
      const panelText = await page
        .locator('main')
        .innerText()
        .catch(() => '');
      if (!panelText.includes(seeded.lastName)) {
        issues.push(
          `/employees: the Who's Who lookup returned nothing for the seeded employee "${seeded.lastName}"`
        );
      }
      await whosWhoBox.fill('').catch(() => undefined);
    } else {
      issues.push("/employees: the Who's Who search box is not present");
    }

    // --- filters --------------------------------------------------------------
    currentLabel = '/employees filters';
    const filtersButton = page.getByRole('button', { name: 'Filters', exact: true }).first();
    if (!(await filtersButton.isVisible().catch(() => false))) {
      issues.push('/employees: the Filters button is not present');
    } else {
      await filtersButton.click({ timeout: 15000 }).catch(() => undefined);
      const filterDialog = page.getByRole('dialog').filter({ hasText: 'Filters' }).first();
      if (!(await filterDialog.isVisible({ timeout: 15000 }).catch(() => false))) {
        issues.push('/employees: the Filters dialog never opened');
      } else {
        await auditControls(page, '/employees (filters dialog)');

        const departmentSelect = filterDialog.locator('select').first();
        const chosen = seeded.department;
        const selected = await departmentSelect
          .selectOption({ label: chosen })
          .then(() => true)
          .catch(() => false);
        if (!selected) {
          issues.push(`/employees filters: department "${chosen}" is not offered in the filter`);
        }

        const apply = filterDialog.getByRole('button', { name: 'Apply', exact: true }).first();
        await apply.click({ timeout: 15000 }).catch(() => undefined);
        await filterDialog.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined);
        await settle(page);

        if (selected) {
          const filteredRows = await page
            .locator('main table tbody tr')
            .allInnerTexts()
            .catch(() => [] as string[]);
          const wrongDepartment = filteredRows.filter(text => !text.includes(chosen));
          if (filteredRows.length === 0) {
            issues.push(
              `/employees filters: filtering by department "${chosen}" returned no rows, but the seed places ${seeded.employeeCode} there`
            );
          } else if (wrongDepartment.length > 0) {
            issues.push(
              `/employees filters: ${wrongDepartment.length}/${filteredRows.length} rows are not in department "${chosen}" after filtering`
            );
          }
        }

        // Reset back to the unfiltered directory.
        await filtersButton.click({ timeout: 15000 }).catch(() => undefined);
        const reopened = page.getByRole('dialog').filter({ hasText: 'Filters' }).first();
        if (await reopened.isVisible({ timeout: 15000 }).catch(() => false)) {
          await reopened
            .getByRole('button', { name: 'Reset', exact: true })
            .first()
            .click({ timeout: 15000 })
            .catch(() => undefined);
          await reopened
            .getByRole('button', { name: 'Cancel', exact: true })
            .first()
            .click({ timeout: 15000 })
            .catch(() => undefined);
          await reopened.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined);
        }
        await settle(page);
      }
    }

    // --- pagination -----------------------------------------------------------
    currentLabel = '/employees pagination';
    const pageLabel = page.locator('main').getByText(/^Page \d+ of \d+$/).first();
    const pageLabelText = await pageLabel.innerText({ timeout: 15000 }).catch(() => '');
    const totalPages = Number(pageLabelText.match(/of (\d+)/)?.[1] || '0');
    const next = page.locator('main').getByRole('button', { name: 'Next', exact: true }).first();
    const previous = page
      .locator('main')
      .getByRole('button', { name: 'Previous', exact: true })
      .first();

    if (!pageLabelText) {
      issues.push('/employees: no "Page X of Y" pagination indicator rendered');
    } else if (!(await next.isVisible().catch(() => false))) {
      issues.push('/employees: pagination Next button is not present');
    } else if (totalPages > 1) {
      const firstPageRows = await page
        .locator('main table tbody tr')
        .allInnerTexts()
        .catch(() => [] as string[]);
      await next.click({ timeout: 15000 }).catch(() => undefined);
      await settle(page);
      const afterNext = await pageLabel.innerText({ timeout: 15000 }).catch(() => '');
      if (!/^Page 2 of/.test(afterNext)) {
        issues.push(`/employees: clicking Next left the indicator at "${afterNext}"`);
      }
      const secondPageRows = await page
        .locator('main table tbody tr')
        .allInnerTexts()
        .catch(() => [] as string[]);
      if (secondPageRows.length > 0 && secondPageRows.join('|') === firstPageRows.join('|')) {
        issues.push('/employees: page 2 shows exactly the same rows as page 1');
      }
      await previous.click({ timeout: 15000 }).catch(() => undefined);
      await settle(page);
      const afterPrev = await pageLabel.innerText({ timeout: 15000 }).catch(() => '');
      if (!/^Page 1 of/.test(afterPrev)) {
        issues.push(`/employees: clicking Previous left the indicator at "${afterPrev}"`);
      }
    } else {
      const nextDisabled = await next.isDisabled().catch(() => false);
      if (!nextDisabled) {
        issues.push('/employees: only one page of results but the Next button is enabled');
      }
    }

    // --- CSV export -----------------------------------------------------------
    currentLabel = '/employees export';
    const exportButton = page.getByRole('button', { name: 'Export CSV', exact: true }).first();
    if (!(await exportButton.isVisible().catch(() => false))) {
      issues.push('/employees: the Export CSV button is not present');
    } else {
      await waitForToastsGone(page);
      await exportButton.click({ timeout: 15000 }).catch(() => undefined);
      const exportToast = await waitForToast(page, 20000);
      if (!exportToast) {
        issues.push('/employees: Export CSV gave no feedback at all (no success or error toast)');
      } else if (/fail|error/i.test(exportToast)) {
        issues.push(`/employees: Export CSV reported "${exportToast.slice(0, 160)}"`);
      }
      await waitForToastsGone(page);
    }

    currentLabel = '/employees logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN creates and edits an employee, the org chart reflects the assignment, and HR_MANAGER approves the lifecycle event', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'employee-flow';
    wireDiagnostics(page, issues, () => currentLabel);

    const hrAdmin = LOCAL_SEED_BY_ROLE.HR_ADMIN;
    const hrManager = LOCAL_SEED_BY_ROLE.HR_MANAGER;
    await loginAsLiveUser(page, hrAdmin.email, hrAdmin.password);
    if (!created.companyId) {
      created.companyId = (await readSession(page)).companyId;
    }

    // ---- create -------------------------------------------------------------
    currentLabel = '/employees create';
    await page.goto('/employees', { waitUntil: 'domcontentloaded' });
    await settle(page);

    const addEmployee = page.getByRole('button', { name: 'Add Employee', exact: true }).first();
    if (!(await addEmployee.isVisible().catch(() => false))) {
      issues.push('/employees: the Add Employee button is not present');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await addEmployee.click({ timeout: 15000 }).catch(() => undefined);

    const dialog = page.getByRole('dialog').filter({ hasText: 'Add Employee' }).first();
    if (!(await dialog.isVisible({ timeout: 15000 }).catch(() => false))) {
      issues.push('/employees: the Add Employee dialog never opened');
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await auditControls(page, '/employees (create dialog)');

    const save = dialog.getByRole('button', { name: 'Save', exact: true }).first();
    await probeEmptySubmit(page, '/employees create form', save, dialog);

    await dialog
      .getByLabel('First Name')
      .fill(FIXTURE.employeeFirstName)
      .catch(error => issues.push(`create form: First Name - ${String(error).split('\n')[0]}`));
    await dialog
      .getByLabel('Last Name')
      .fill(FIXTURE.employeeLastName)
      .catch(error => issues.push(`create form: Last Name - ${String(error).split('\n')[0]}`));
    await dialog
      .locator('input[type="email"]')
      .first()
      .fill(FIXTURE.employeeEmail)
      .catch(error => issues.push(`create form: Work Email - ${String(error).split('\n')[0]}`));

    const statusSelect = dialog.locator('select').filter({ hasText: 'Probation' }).first();
    const typeSelect = dialog.locator('select').filter({ hasText: 'Freelancer' }).first();
    const departmentSelect = dialog.locator('select').filter({ hasText: 'Select Department' }).first();
    const designationSelect = dialog
      .locator('select')
      .filter({ hasText: 'Select Designation' })
      .first();
    const locationSelect = dialog.locator('select').filter({ hasText: 'Select Location' }).first();

    await statusSelect.selectOption('ACTIVE').catch(() => {
      issues.push('create form: could not set Employment Status');
    });
    await typeSelect.selectOption('FULL_TIME').catch(() => {
      issues.push('create form: could not set Employment Type');
    });

    const departmentLabel = created.departmentCreated ? FIXTURE.departmentName : 'Engineering';
    const designationLabel = created.designationCreated
      ? FIXTURE.designationName
      : 'Software Engineer';
    const locationLabel = created.locationCreated ? FIXTURE.locationName : 'Bengaluru HQ';

    await departmentSelect.selectOption({ label: departmentLabel }).catch(() => {
      issues.push(`create form: department "${departmentLabel}" is not offered in the dropdown`);
    });
    await designationSelect.selectOption({ label: designationLabel }).catch(() => {
      issues.push(`create form: designation "${designationLabel}" is not offered in the dropdown`);
    });
    await locationSelect.selectOption({ label: locationLabel }).catch(() => {
      issues.push(`create form: location "${locationLabel}" is not offered in the dropdown`);
    });

    await save.click({ timeout: 15000 }).catch(() => undefined);
    const createToast = await waitForToast(page, 25000);
    const dialogClosed = await dialog
      .waitFor({ state: 'hidden', timeout: 25000 })
      .then(() => true)
      .catch(() => false);
    if (!dialogClosed) {
      issues.push(
        `/employees: the Add Employee dialog stayed open after a valid save (toast: "${createToast.slice(0, 200)}")`
      );
    }
    await waitForToastsGone(page);
    await settle(page);

    // ---- the new employee is findable and carries its hierarchy -------------
    currentLabel = '/employees verify-create';
    const search = page.getByPlaceholder('Search employees').first();
    await search.fill(STAMP).catch(() => undefined);
    await page.waitForTimeout(1200);
    await settle(page);

    const row = page
      .locator('main table tbody tr')
      .filter({ hasText: FIXTURE.employeeLastName })
      .first();
    if (!(await row.isVisible({ timeout: 20000 }).catch(() => false))) {
      issues.push(
        `/employees: the created employee "${FIXTURE.employeeLastName}" is not in the directory after saving`
      );
    } else {
      const rowText = await row.innerText().catch(() => '');
      if (!rowText.includes(departmentLabel)) {
        issues.push(
          `/employees: the created employee's row does not show the assigned department "${departmentLabel}" (row: ${rowText.replace(/\s+/g, ' ').slice(0, 200)})`
        );
      }
      if (!rowText.includes(designationLabel)) {
        issues.push(
          `/employees: the created employee's row does not show the assigned designation "${designationLabel}"`
        );
      }
    }

    const persisted = await apiList(page, '/employees', {
      companyId: created.companyId,
      page: '1',
      limit: '50',
      search: STAMP,
    });
    const record = persisted.find(entry => String(entry.lastName || '') === FIXTURE.employeeLastName);
    if (!record) {
      issues.push('/employees: the created employee was not returned by GET /employees');
    } else {
      created.employeeId = String(record.id || '');
    }

    // ---- edit ---------------------------------------------------------------
    currentLabel = '/employees edit';
    if (await row.isVisible().catch(() => false)) {
      const editButton = row.getByRole('button', { name: 'Edit', exact: true }).first();
      if (!(await editButton.isVisible().catch(() => false))) {
        issues.push('/employees: no Edit control on the created employee row');
      } else {
        await editButton.click({ timeout: 15000 }).catch(() => undefined);
        const editDialog = page.getByRole('dialog').filter({ hasText: 'Edit Employee' }).first();
        if (!(await editDialog.isVisible({ timeout: 15000 }).catch(() => false))) {
          issues.push('/employees: the Edit Employee dialog never opened');
        } else {
          const prefilled = await editDialog
            .getByLabel('Last Name')
            .inputValue()
            .catch(() => '');
          if (prefilled !== FIXTURE.employeeLastName) {
            issues.push(
              `/employees edit: Last Name pre-populated as "${prefilled}" instead of "${FIXTURE.employeeLastName}"`
            );
          }
          await editDialog
            .locator('input[type="text"]')
            .nth(3)
            .fill(FIXTURE.employeePhone)
            .catch(() => issues.push('/employees edit: could not set Work Phone'));

          const editSave = editDialog.getByRole('button', { name: 'Save', exact: true }).first();
          await editSave.click({ timeout: 15000 }).catch(() => undefined);
          const editToast = await waitForToast(page, 25000);
          const editClosed = await editDialog
            .waitFor({ state: 'hidden', timeout: 25000 })
            .then(() => true)
            .catch(() => false);
          if (!editClosed) {
            issues.push(
              `/employees edit: the dialog stayed open after saving (toast: "${editToast.slice(0, 200)}")`
            );
          }
          await waitForToastsGone(page);
          await settle(page);

          const editedRowText = await page
            .locator('main table tbody tr')
            .filter({ hasText: FIXTURE.employeeLastName })
            .first()
            .innerText()
            .catch(() => '');
          if (!editedRowText.includes(FIXTURE.employeePhone)) {
            issues.push(
              `/employees edit: the directory row still does not show the edited work phone "${FIXTURE.employeePhone}"`
            );
          }
        }
      }
    }

    // ---- the org chart reflects the department assignment -------------------
    currentLabel = '/organization/org-chart';
    await page.goto('/organization/org-chart', { waitUntil: 'domcontentloaded' });
    await settle(page);
    await checkPageShell(page, '/organization/org-chart');

    const viewSelect = page.locator('main select').filter({ hasText: 'Matrix' }).first();
    const chartDepartmentSelect = page
      .locator('main select')
      .filter({ hasText: 'All departments' })
      .first();

    if (!(await viewSelect.isVisible().catch(() => false))) {
      issues.push('/organization/org-chart: the view-mode selector is not present');
    } else {
      await viewSelect.selectOption('list').catch(() => {
        issues.push('/organization/org-chart: could not switch to the List view');
      });
      await settle(page);

      const departmentApplied = await chartDepartmentSelect
        .selectOption({ label: departmentLabel })
        .then(() => true)
        .catch(() => false);
      if (!departmentApplied) {
        issues.push(
          `/organization/org-chart: department "${departmentLabel}" is not offered in the chart filter`
        );
      }
      await settle(page);

      const chartText = await page
        .locator('main')
        .innerText()
        .catch(() => '');
      if (!chartText.includes(FIXTURE.employeeLastName)) {
        issues.push(
          `/organization/org-chart: the List view filtered to "${departmentLabel}" does not include the newly assigned employee "${FIXTURE.employeeLastName}"`
        );
      }
    }

    // ---- employee detail surface -------------------------------------------
    currentLabel = '/employees/:id';
    if (!created.employeeId) {
      issues.push('skipping the employee detail + lifecycle flow: no employee id was captured');
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await page.goto(`/employees/${created.employeeId}`, { waitUntil: 'domcontentloaded' });
    await settle(page);
    const detailHeading = await checkPageShell(page, '/employees/:id');
    if (!detailHeading.includes(FIXTURE.employeeLastName)) {
      issues.push(
        `/employees/:id: the heading is "${detailHeading}" and does not name the employee "${FIXTURE.employeeLastName}"`
      );
    }
    await auditControls(page, '/employees/:id');

    const detailText = await page
      .locator('main')
      .innerText()
      .catch(() => '');
    for (const section of [
      'Contact Information',
      'Employment Details',
      'Personal Information',
      'Lifecycle Events',
    ]) {
      if (!detailText.includes(section)) {
        issues.push(`/employees/:id: the "${section}" section is missing from the detail page`);
      }
    }
    if (!detailText.includes(departmentLabel)) {
      issues.push(
        `/employees/:id: the detail page does not show the assigned department "${departmentLabel}"`
      );
    }
    if (!detailText.includes(FIXTURE.employeeEmail)) {
      issues.push(
        `/employees/:id: the detail page does not show the work email "${FIXTURE.employeeEmail}"`
      );
    }

    // ---- lifecycle event: empty submit, then a real PROMOTION ---------------
    currentLabel = '/employees/:id lifecycle';
    const createEvent = page
      .locator('main')
      .getByRole('button', { name: 'Create Lifecycle Event', exact: true })
      .first();
    if (!(await createEvent.isVisible().catch(() => false))) {
      issues.push('/employees/:id: HR_ADMIN sees no "Create Lifecycle Event" control');
    } else {
      await probeEmptySubmit(
        page,
        '/employees/:id lifecycle form',
        createEvent,
        page.locator('main')
      );

      const effectiveDate = page.getByLabel('Effective date', { exact: true }).first();
      const today = new Date().toISOString().slice(0, 10);
      await effectiveDate
        .fill(today)
        .catch(() => issues.push('/employees/:id: could not set the lifecycle effective date'));

      // Move the employee into Engineering as part of the promotion.
      const lifecycleDepartment = page
        .locator('main select')
        .filter({ hasText: 'Department change' })
        .first();
      const departmentChangeApplied = await lifecycleDepartment
        .selectOption({ label: 'Engineering' })
        .then(() => true)
        .catch(() => false);
      if (!departmentChangeApplied) {
        issues.push(
          '/employees/:id: the lifecycle "Department change" dropdown does not offer "Engineering"'
        );
      }

      const reason = page.getByPlaceholder('Reason', { exact: true }).first();
      await reason.fill(`${PREFIX}promotion ${STAMP}`).catch(() => undefined);

      await waitForToastsGone(page);
      await createEvent.click({ timeout: 15000 }).catch(() => undefined);
      const eventToast = await waitForToast(page, 25000);
      if (/fail/i.test(eventToast)) {
        issues.push(`/employees/:id: creating the lifecycle event reported "${eventToast.slice(0, 200)}"`);
      }
      await waitForToastsGone(page);
      await settle(page);

      const pendingVisible = await page
        .locator('main')
        .getByText(/Promotion[^A-Za-z]*Pending/i)
        .first()
        .isVisible({ timeout: 20000 })
        .catch(() => false);
      if (!pendingVisible) {
        issues.push(
          '/employees/:id: the created lifecycle event does not appear as "Promotion • Pending" in the Lifecycle Events list'
        );
      }

      // Segregation of duties: the requester cannot approve their own request,
      // so the approval must come from a different privileged role.
      const selfApprove = page
        .locator('main')
        .getByRole('button', { name: 'Approve', exact: true })
        .first();
      if (!(await selfApprove.isVisible().catch(() => false))) {
        issues.push('/employees/:id: no Approve control on the pending lifecycle event');
      }

      currentLabel = 'switch to HR_MANAGER';
      await clearLiveUserSession(page).catch(() => undefined);
      await loginAsLiveUser(page, hrManager.email, hrManager.password);

      currentLabel = '/employees/:id approve (HR_MANAGER)';
      await page.goto(`/employees/${created.employeeId}`, { waitUntil: 'domcontentloaded' });
      await settle(page);

      const approve = page
        .locator('main')
        .getByRole('button', { name: 'Approve', exact: true })
        .first();
      if (!(await approve.isVisible({ timeout: 20000 }).catch(() => false))) {
        issues.push(
          '/employees/:id: HR_MANAGER cannot see an Approve control for the pending lifecycle event'
        );
      } else {
        // reviewLifecycleEvent() collects review comments with window.prompt().
        const acceptPrompt = (dlg: Dialog) => {
          dlg.accept(`${PREFIX}approval ${STAMP}`).catch(() => undefined);
        };
        page.on('dialog', acceptPrompt);
        await waitForToastsGone(page);
        await approve.click({ timeout: 15000 }).catch(() => undefined);
        const approveToast = await waitForToast(page, 25000);
        page.off('dialog', acceptPrompt);
        if (/fail|permission|cannot/i.test(approveToast)) {
          issues.push(
            `/employees/:id: HR_MANAGER approval reported "${approveToast.slice(0, 200)}"`
          );
        }
        await waitForToastsGone(page);
        await settle(page);

        const approvedVisible = await page
          .locator('main')
          .getByText(/Promotion[^A-Za-z]*Approved/i)
          .first()
          .isVisible({ timeout: 20000 })
          .catch(() => false);
        if (!approvedVisible) {
          issues.push(
            '/employees/:id: the lifecycle event did not move to "Promotion • Approved" after HR_MANAGER approved it'
          );
        }

        // The approved promotion must have applied the department change.
        currentLabel = '/employees verify-transition';
        await page.goto('/employees', { waitUntil: 'domcontentloaded' });
        await settle(page);
        const finalSearch = page.getByPlaceholder('Search employees').first();
        await finalSearch.fill(STAMP).catch(() => undefined);
        await page.waitForTimeout(1200);
        await settle(page);
        const finalRowText = await page
          .locator('main table tbody tr')
          .filter({ hasText: FIXTURE.employeeLastName })
          .first()
          .innerText()
          .catch(() => '');
        if (departmentChangeApplied && finalRowText && !finalRowText.includes('Engineering')) {
          issues.push(
            `/employees: the approved promotion did not move the employee into "Engineering" (row still reads: ${finalRowText.replace(/\s+/g, ' ').slice(0, 200)})`
          );
        }
      }
    }

    currentLabel = 'employee-flow logout';
    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('every employees and organization page labels its controls and renders a heading', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const issues: string[] = [];
    let currentLabel = 'ui-audit';
    wireDiagnostics(page, issues, () => currentLabel);

    const account = LOCAL_SEED_BY_ROLE.HR_ADMIN;
    await loginAsLiveUser(page, account.email, account.password);

    for (const route of ['/employees', ...ORG_ROUTES]) {
      currentLabel = route;
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await checkPageShell(page, route);
      await auditControls(page, route);
    }

    // The structure workspace has a list/tree toggle that swaps the whole body.
    currentLabel = '/organization/structure tree';
    await page.goto('/organization/structure', { waitUntil: 'domcontentloaded' });
    await settle(page);
    const treeToggle = page.locator('main').getByRole('button', { name: 'Tree', exact: true }).first();
    if (await treeToggle.isVisible().catch(() => false)) {
      await treeToggle.click({ timeout: 15000 }).catch(() => undefined);
      await settle(page);
      await checkPageShell(page, '/organization/structure (tree view)');
      await auditControls(page, '/organization/structure (tree view)');
    } else {
      auditFindings.push('/organization/structure: no Tree view toggle found');
    }

    // Org chart matrix + list views.
    currentLabel = '/organization/org-chart views';
    await page.goto('/organization/org-chart', { waitUntil: 'domcontentloaded' });
    await settle(page);
    const viewSelect = page.locator('main select').filter({ hasText: 'Matrix' }).first();
    if (await viewSelect.isVisible().catch(() => false)) {
      for (const mode of ['matrix', 'list']) {
        await viewSelect.selectOption(mode).catch(() => undefined);
        await settle(page);
        await checkPageShell(page, `/organization/org-chart (${mode} view)`);
        await auditControls(page, `/organization/org-chart (${mode} view)`);
      }
    } else {
      auditFindings.push('/organization/org-chart: no view-mode selector found');
    }

    currentLabel = 'ui-audit logout';
    await clearLiveUserSession(page).catch(() => undefined);

    issues.push(...auditFindings);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});
