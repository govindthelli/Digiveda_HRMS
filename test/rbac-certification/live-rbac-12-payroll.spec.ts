/**
 * Live payroll certification sweep (module 12).
 *
 * Covers every /payroll route: the declared role matrix, every visible control on
 * every tab, every create/edit form (empty submit first, then a valid submit), and
 * the real cross-role state machines -- salary structure CRUD, a payroll run that
 * ends as a payslip the employee can open, a tax declaration saved/submitted and
 * reviewed by HR, a loan applied for/approved/disbursed/repaid, and a reimbursement
 * claim drafted/submitted/approved/paid.
 *
 * Style: findings, not brittle assertions. Every locator interaction is guarded and
 * records a human-readable issue instead of throwing, so selector drift degrades into
 * a described finding rather than a stack trace. Empty data is never a failure; a
 * crash, a 5xx, a missing <h1>, an unlabeled control, an untranslated i18n key or a
 * silently-accepted empty form is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import {
  LOCAL_SEED_BY_ROLE,
  accountByEmail,
  prisma,
  type LocalSeedRoleCode,
} from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

/** Unique, greppable marker for everything this run creates. */
const STAMP = new Date().toISOString().replace(/[^0-9]/g, '').slice(2, 14);
const MARK = `E2E RBAC ${STAMP}`;

const PAYROLL_ROUTES = [
  '/payroll',
  '/payroll/processing',
  '/payroll/salary-structures',
  '/payroll/payslips',
  '/payroll/tax-declarations',
  '/payroll/loans',
  '/payroll/reimbursements',
  '/payroll/benefits',
  '/payroll/compensation-planning',
] as const;

const MATRIX_ROLES: LocalSeedRoleCode[] = [
  'SUPER_ADMIN',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'HR_ADMIN',
  'MANAGER',
  'EMPLOYEE',
];

/** Seeded people this module drives, by the role each one owns in the workflows. */
const EMPLOYEE_WITH_SALARY = accountByEmail('employee@local.hrms'); // EMP-0010
const EMPLOYEE_WITHOUT_SALARY = accountByEmail('employee2@local.hrms'); // EMP-0011
const DIRECT_MANAGER = accountByEmail('platform.lead@local.hrms'); // EMP-0009, manages EMP-0010
const FINANCE_ADMIN = accountByEmail('finance.admin@local.hrms'); // EMP-0004
const HR_ADMIN = accountByEmail('hr.admin@local.hrms'); // EMP-0002

type ApiCall = { method: string; path: string; status: number };

type ModuleReportEntry = {
  test: string;
  issues: string[];
  notes: string[];
  suppressedApiErrors: string[];
};

const moduleReport: ModuleReportEntry[] = [];

/* ------------------------------------------------------------------ probes */

function attachProbe(page: Page) {
  const issues: string[] = [];
  const notes: string[] = [];
  const apiCalls: ApiCall[] = [];
  const suppressed: string[] = [];
  const state = { where: 'startup', muted: false };

  const push = (message: string) => {
    const line = `${state.where}: ${message}`;
    if (!issues.includes(line)) issues.push(line);
  };

  page.on('pageerror', error => {
    push(`pageerror: ${String(error.message).split('\n')[0].slice(0, 220)}`);
  });

  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
    push(`console error: ${text.slice(0, 260)}`);
  });

  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {
      /* keep the raw url */
    }
    const status = response.status();
    const method = response.request().method();
    apiCalls.push({ method, path: pathname, status });
    if (status < 400) return;
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && status === 401) return;
    if (state.muted) {
      suppressed.push(`${status} ${method} ${pathname}`);
      return;
    }
    push(`api ${status}: ${method} ${pathname}`);
  });

  page.on('requestfailed', request => {
    if (!request.url().includes('/api/')) return;
    const errorText = request.failure()?.errorText || '';
    if (/net::ERR_ABORTED/i.test(errorText)) return;
    let pathname = request.url();
    try {
      pathname = new URL(request.url()).pathname;
    } catch {
      /* keep the raw url */
    }
    push(`requestfailed: ${request.method()} ${pathname} ${errorText}`);
  });

  return {
    issues,
    notes,
    apiCalls,
    suppressed,
    push,
    note: (message: string) => notes.push(`${state.where}: ${message}`),
    at: (where: string) => {
      state.where = where;
    },
    /** Route expected >=400 responses to the suppressed list (deliberate invalid submits). */
    mute: () => {
      state.muted = true;
    },
    unmute: () => {
      state.muted = false;
    },
    mark: () => apiCalls.length,
    since: (mark: number) => apiCalls.slice(mark),
  };
}

type Probe = ReturnType<typeof attachProbe>;

/* --------------------------------------------------------------- utilities */

/** XPath string literal that survives an embedded apostrophe. */
function xpText(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  return `concat('${value.split("'").join(`', "'", '`)}')`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const settle = async (page: Page, ms = 600) => {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(ms);
};

/** Every toast currently on screen (react-hot-toast renders role="status"). */
async function toastText(page: Page): Promise<string> {
  const toasts = page.locator('[role="status"]');
  const count = await toasts.count().catch(() => 0);
  const parts: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const text = await toasts.nth(index).innerText({ timeout: 6000 }).catch(() => '');
    if (text.trim()) parts.push(text.replace(/\s+/g, ' ').trim());
  }
  return parts.join(' | ');
}

/**
 * Resolve a form control from its visible label. The app wires sibling <label>s to
 * their control at runtime (FormAccessibilityBridge), so getByLabel usually works;
 * the XPath sibling fallback covers the frames where that has not run yet.
 */
async function findControl(scope: Locator, label: string): Promise<Locator | null> {
  const labelled = scope.getByLabel(label, { exact: true });
  const labelledCount = await labelled.count().catch(() => 0);
  for (let index = 0; index < labelledCount; index += 1) {
    const candidate = labelled.nth(index);
    if (await candidate.isVisible().catch(() => false)) return candidate;
  }

  const sibling = scope.locator(
    `xpath=.//label[normalize-space(.)=${xpText(label)}]/following-sibling::*[self::input or self::select or self::textarea][1]`
  );
  const siblingCount = await sibling.count().catch(() => 0);
  for (let index = 0; index < siblingCount; index += 1) {
    const candidate = sibling.nth(index);
    if (await candidate.isVisible().catch(() => false)) return candidate;
  }

  return null;
}

async function setText(
  scope: Locator,
  probe: Probe,
  label: string,
  value: string
): Promise<boolean> {
  const control = await findControl(scope, label);
  if (!control) {
    probe.push(`no visible form control for field "${label}"`);
    return false;
  }
  const filled = await control
    .fill(value, { timeout: 15000 })
    .then(() => true)
    .catch((error: Error) => {
      probe.push(`could not type into "${label}": ${error.message.split('\n')[0]}`);
      return false;
    });
  return filled;
}

async function setSelect(
  scope: Locator,
  probe: Probe,
  label: string,
  optionLabel: string
): Promise<boolean> {
  const control = await findControl(scope, label);
  if (!control) {
    probe.push(`no visible select for field "${label}"`);
    return false;
  }
  const exact = await control
    .selectOption({ label: optionLabel }, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (exact) return true;

  // Fall back to a contains match so JSX whitespace inside <option> cannot break the flow.
  const options = control.locator('option');
  const count = await options.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const text = (await options.nth(index).innerText({ timeout: 6000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!text.includes(optionLabel.replace(/\s+/g, ' ').trim())) continue;
    const value = await options.nth(index).getAttribute('value', { timeout: 6000 }).catch(() => null);
    if (value === null) continue;
    const picked = await control
      .selectOption(value, { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (picked) return true;
  }

  const offered = await options.allInnerTexts().catch(() => [] as string[]);
  probe.push(
    `select "${label}" has no option "${optionLabel}" (offered: ${offered.join(' / ') || 'none'})`
  );
  return false;
}

async function setCheckbox(
  scope: Locator,
  probe: Probe,
  label: string,
  checked: boolean
): Promise<boolean> {
  const control = await findControl(scope, label);
  if (!control) {
    probe.push(`no visible checkbox for "${label}"`);
    return false;
  }
  const done = await control
    .setChecked(checked, { timeout: 15000 })
    .then(() => true)
    .catch((error: Error) => {
      probe.push(`could not toggle "${label}": ${error.message.split('\n')[0]}`);
      return false;
    });
  return done;
}

async function clickButton(
  scope: Locator | Page,
  probe: Probe,
  name: string | RegExp,
  options: { exact?: boolean; required?: boolean } = {}
): Promise<boolean> {
  const { exact = true, required = true } = options;
  const button = scope.getByRole('button', { name, exact: typeof name === 'string' ? exact : undefined });
  const count = await button.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = button.nth(index);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    if (await candidate.isDisabled({ timeout: 6000 }).catch(() => false)) {
      if (required) probe.push(`button "${String(name)}" is present but disabled`);
      return false;
    }
    const clicked = await candidate
      .click({ timeout: 15000 })
      .then(() => true)
      .catch((error: Error) => {
        probe.push(`could not click "${String(name)}": ${error.message.split('\n')[0]}`);
        return false;
      });
    return clicked;
  }
  if (required) probe.push(`no visible enabled button named "${String(name)}"`);
  return false;
}

async function clickTab(page: Page, probe: Probe, name: string): Promise<boolean> {
  const tab = page.getByRole('tab', { name, exact: true }).first();
  if (!(await tab.count().catch(() => 0))) {
    probe.push(`tab "${name}" is missing`);
    return false;
  }
  const clicked = await tab
    .click({ timeout: 15000 })
    .then(() => true)
    .catch((error: Error) => {
      probe.push(`could not open tab "${name}": ${error.message.split('\n')[0]}`);
      return false;
    });
  if (clicked) await settle(page, 700);
  return clicked;
}

/** The SectionCard whose <h2> matches the given title. */
function sectionByHeading(page: Page, heading: string | RegExp): Locator {
  return page
    .locator('main section')
    .filter({ has: page.getByRole('heading', { name: heading, level: 2 }) })
    .first();
}

/** The open ModalFrame, if any. */
function dialog(page: Page): Locator {
  return page.getByRole('dialog').first();
}

/* ------------------------------------------------------------- page audits */

const FILE_OR_HOST_SUFFIX =
  /\.(pdf|png|jpe?g|gif|svg|csv|xlsx?|docx?|json|txt|zip|html?|com|net|org|io|in|co|dev|local|hrms|invalid)$/i;

async function auditView(
  page: Page,
  probe: Probe,
  where: string,
  options: { expectHeading?: string | RegExp } = {}
): Promise<{ heading: string; restricted: boolean; controlCount: number }> {
  probe.at(where);

  await page
    .locator('main')
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => probe.push('main never became visible'));
  await settle(page, 500);

  const restricted = await page
    .getByRole('heading', { name: 'Access restricted' })
    .first()
    .isVisible()
    .catch(() => false);

  const heading = await page
    .locator('main h1')
    .first()
    .innerText({ timeout: 3000 })
    .catch(() => '');

  if (!heading.trim()) {
    probe.push('page renders no level-1 heading');
  } else if (options.expectHeading && !restricted) {
    const matches =
      typeof options.expectHeading === 'string'
        ? heading.includes(options.expectHeading)
        : options.expectHeading.test(heading);
    if (!matches) {
      probe.push(`h1 is "${heading.trim()}" (expected to contain "${String(options.expectHeading)}")`);
    }
  }

  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    .catch(() => false);
  if (overflow) probe.push('horizontal overflow at 1440px');

  const controls = await collectVisibleControls(page).catch(() => []);
  const unlabeled = [
    ...new Set(
      controls
        .filter(control => !control.label)
        .map(
          control =>
            `${control.tag}${control.type ? `[${control.type}]` : ''}${control.role ? `{${control.role}}` : ''}`
        )
    ),
  ];
  if (unlabeled.length) {
    probe.push(`visible control(s) with no accessible label: ${unlabeled.join(', ')}`);
  }

  const rawKeys = await page
    .locator('main')
    .evaluate(root => {
      const found = new Set<string>();
      const pattern = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+)+$/;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = (node.textContent || '').trim();
        if (text && text.length < 80 && pattern.test(text)) found.add(text);
        node = walker.nextNode();
      }
      return [...found];
    })
    .catch(() => [] as string[]);
  const leaked = rawKeys.filter(key => !FILE_OR_HOST_SUFFIX.test(key));
  if (leaked.length) {
    probe.push(`untranslated i18n key rendered as visible text: ${leaked.join(', ')}`);
  }

  return { heading: heading.trim(), restricted, controlCount: controls.length };
}

/**
 * Submit a form with nothing filled in and record what happened. A form that silently
 * does nothing, or 500s, is a bug; native constraint validation, an inline error or a
 * 400/422 all count as real validation.
 */
async function probeEmptySubmit(
  page: Page,
  probe: Probe,
  scope: Locator,
  submitName: string | RegExp,
  formLabel: string
): Promise<void> {
  const mark = probe.mark();
  probe.mute();
  const clicked = await clickButton(scope, probe, submitName, { required: false });
  if (!clicked) {
    probe.unmute();
    probe.push(`${formLabel}: could not reach its submit control ("${String(submitName)}")`);
    return;
  }
  await page.waitForTimeout(1500);

  const mutations = probe.since(mark).filter(call => call.method !== 'GET');
  const serverError = mutations.find(call => call.status >= 500);
  const accepted = mutations.find(call => call.status >= 200 && call.status < 300);
  const rejected = mutations.find(call => call.status === 400 || call.status === 422);
  const invalidControls = await scope.locator(':invalid').count().catch(() => 0);
  const toast = await toastText(page);
  probe.unmute();

  if (serverError) {
    probe.push(
      `${formLabel}: empty submit returned ${serverError.status} from ${serverError.method} ${serverError.path}`
    );
  }
  if (accepted) {
    probe.push(
      `${formLabel}: empty submit was ACCEPTED (${accepted.method} ${accepted.path} -> ${accepted.status}) instead of failing validation`
    );
  }

  const validationVisible =
    invalidControls > 0 ||
    Boolean(rejected) ||
    /required|invalid|enter |select |must |cannot|failed/i.test(toast);

  if (!validationVisible && !accepted && !serverError) {
    probe.push(
      `${formLabel}: empty submit produced no request, no invalid field and no message -- the form silently does nothing`
    );
  }
}

/* ----------------------------------------------------------- api utilities */

async function readMe(
  page: Page,
  probe: Probe
): Promise<{ employeeId: string; companyId: string; roleCode: string }> {
  const empty = { employeeId: '', companyId: '', roleCode: '' };
  try {
    const response = await page.request.get(`${API_BASE}/auth/me`, { timeout: 15000 });
    if (!response.ok()) {
      probe.push(`/auth/me returned ${response.status()}`);
      return empty;
    }
    const body = (await response.json()) as Record<string, unknown>;
    const payload = ((body.data as Record<string, unknown>) || body) as Record<string, unknown>;
    const employee = (payload.employee || {}) as Record<string, unknown>;
    const role = (payload.role || {}) as Record<string, unknown>;
    return {
      employeeId: String(employee.id || ''),
      companyId: String(employee.companyId || ''),
      roleCode: String(role.code || ''),
    };
  } catch (error) {
    probe.push(`/auth/me failed: ${(error as Error).message.split('\n')[0]}`);
    return empty;
  }
}

async function apiJson(page: Page, probe: Probe, relativePath: string): Promise<unknown> {
  try {
    const response = await page.request.get(`${API_BASE}${relativePath}`, { timeout: 20000 });
    if (!response.ok()) {
      probe.note(`GET ${relativePath} -> ${response.status()}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    probe.note(`GET ${relativePath} failed: ${(error as Error).message.split('\n')[0]}`);
    return null;
  }
}

function listOf(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
  if (payload && typeof payload === 'object') {
    const data = (payload as Record<string, unknown>).data;
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
    if (data && typeof data === 'object') return listOf(data);
  }
  return [];
}

/**
 * Guarded prisma read: an owner-connection failure downgrades to a note, not a failure.
 *
 * `query` is typed as `() => T` rather than `() => Promise<T>` on purpose. The live
 * client is re-exported from an untyped .cjs runtime module, so it is `any`; TypeScript
 * cannot infer a type argument out of `any` through a `Promise<T>` reference and silently
 * falls back to `unknown`, which makes every `row.status` / `row.hraLandlordPAN` read
 * below a type error. A naked type parameter infers `any` and `Awaited` unwraps it.
 */
async function prismaProbe<T>(
  probe: Probe,
  label: string,
  query: () => T
): Promise<Awaited<T> | null> {
  try {
    return await query();
  } catch (error) {
    probe.note(`prisma check skipped (${label}): ${(error as Error).message.split('\n')[0]}`);
    return null;
  }
}

const lastDayOfMonth = (year: number, month: number) => new Date(year, month, 0).getDate();
const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

function finishTest(testName: string, probe: Probe) {
  moduleReport.push({
    test: testName,
    issues: [...probe.issues],
    notes: [...probe.notes],
    suppressedApiErrors: [...probe.suppressed],
  });
  // eslint-disable-next-line no-console
  if (probe.notes.length) console.log(`[${testName}] notes:\n  ${probe.notes.join('\n  ')}`);
}

/* --------------------------------------------------------------- the suite */

test.describe('payroll module certification', () => {
  test.describe.configure({ mode: 'serial' });
  // The shared live config leaves actionTimeout at 0 (wait forever). Cap it here so a
  // control that never appears becomes a recorded finding instead of a hung sweep.
  test.use({ actionTimeout: 20000, navigationTimeout: 45000 });

  test.afterEach(async ({ page }) => {
    await clearLiveUserSession(page).catch(() => undefined);
  });

  test.afterAll(async () => {
    try {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, 'payroll-module.json'),
        JSON.stringify({ marker: MARK, entries: moduleReport }, null, 2)
      );
    } catch {
      /* the assertions carry the result; the report file is a convenience */
    }
  });

  /* ------------------------------------------------------------- 1. matrix */

  test('every payroll route honours the declared role policy', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const probe = attachProbe(page);

    for (const role of MATRIX_ROLES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        probe.push(`no seeded account for role ${role}`);
        continue;
      }

      probe.at(`login ${role}`);
      // One unusable account must not blind the sweep for the other five roles.
      const signedIn = await loginAsLiveUser(page, account.email, account.password)
        .then(() => true)
        .catch((error: Error) => {
          probe.push(`could not sign in: ${error.message.split('\n')[0]}`);
          return false;
        });
      if (!signedIn) {
        await clearLiveUserSession(page).catch(() => undefined);
        continue;
      }

      for (const route of PAYROLL_ROUTES) {
        const expectedAllowed = canAccessPath({ role: { code: role } }, route);
        const where = `${role} ${route}`;

        await page.goto(route, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
        const view = await auditView(page, probe, where);
        probe.at(where);

        const finalPath = new URL(page.url()).pathname;
        if (finalPath !== route) {
          probe.push(`navigation landed on ${finalPath} instead of ${route}`);
        }

        if (expectedAllowed && view.restricted) {
          probe.push('route policy allows this role but the app shows "Access restricted"');
        }
        if (!expectedAllowed && !view.restricted) {
          probe.push(
            `route policy denies this role but the page rendered anyway (h1 "${view.heading}") -- the route is missing its RequireRole gate`
          );
        }
        if (expectedAllowed && !view.restricted && view.controlCount === 0) {
          probe.push('page rendered with zero interactive controls');
        }
      }

      probe.at(`logout ${role}`);
      await clearLiveUserSession(page).catch(() => undefined);
    }

    finishTest('route matrix', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* --------------------------------------------- 2. salary structures CRUD */

  test('salary structures: component, structure, mapping and calculator CRUD', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    const probe = attachProbe(page);

    const componentName = `${MARK} Component`;
    const componentCode = `E2E${STAMP}`;
    const structureName = `${MARK} Structure`;
    const structureCode = `E2ES${STAMP}`;

    probe.at('login FINANCE_ADMIN');
    await loginAsLiveUser(page, FINANCE_ADMIN.email, FINANCE_ADMIN.password);

    await page.goto('/payroll/salary-structures', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'salary-structures landing', {
      expectHeading: 'Salary Structures',
    });

    for (const tab of ['Components', 'Structures', 'Assignments', 'Calculator']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `salary-structures / ${tab} tab`);
    }

    /* --- components ---------------------------------------------------- */
    probe.at('salary components create');
    await clickTab(page, probe, 'Components');
    const componentsCard = sectionByHeading(page, 'Salary Components');
    if (!(await clickButton(componentsCard, probe, 'Add Component'))) {
      probe.push('cannot open the salary component create form');
    } else {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('component modal never became visible');
      });
      await auditView(page, probe, 'salary component modal');
      probe.at('salary component create');

      await probeEmptySubmit(page, probe, modal, 'Create Component', 'salary component form');

      await setText(modal, probe, 'Name', componentName);
      await setText(modal, probe, 'Code', componentCode);
      await setSelect(modal, probe, 'Component Type', 'Earning');
      await setSelect(modal, probe, 'Calculation Type', 'Fixed');
      await setText(modal, probe, 'Tax Exempt Limit', '5000');
      await setText(modal, probe, 'Description', `${MARK} created by the payroll certification sweep`);
      await setText(modal, probe, 'Display Order', '95');
      await setCheckbox(modal, probe, 'Taxable', true);
      await setCheckbox(modal, probe, 'PF Applicable', true);
      await setCheckbox(modal, probe, 'Show in Payslip', true);

      await clickButton(modal, probe, 'Create Component');
      await settle(page, 1500);

      if (await modal.isVisible().catch(() => false)) {
        probe.push(`component modal stayed open after a valid submit (toast: ${await toastText(page)})`);
      }
      const componentRow = page.getByText(componentName, { exact: false }).first();
      if (!(await componentRow.isVisible().catch(() => false))) {
        probe.push('the created salary component does not appear in the components table');
      }
      const persisted = await prismaProbe(probe, 'salary component', () =>
        prisma.salaryComponent.count({ where: { code: componentCode } })
      );
      if (persisted === 0) probe.push('salary component was not persisted');
    }

    /* --- structures ---------------------------------------------------- */
    probe.at('salary structure create');
    await clickTab(page, probe, 'Structures');
    const structuresCard = sectionByHeading(page, /^Salary Structures$/);
    if (!(await clickButton(structuresCard, probe, 'Add Structure'))) {
      probe.push('cannot open the salary structure create form');
    } else {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('structure modal never became visible');
      });
      await auditView(page, probe, 'salary structure modal');
      probe.at('salary structure create');

      await probeEmptySubmit(page, probe, modal, 'Create Structure', 'salary structure form');

      await setText(modal, probe, 'Name', structureName);
      await setText(modal, probe, 'Code', structureCode);
      await setSelect(modal, probe, 'Structure Type', 'CTC Based');
      await setText(modal, probe, 'Effective From', iso(2026, 4, 1));
      await setText(modal, probe, 'Description', `${MARK} structure`);

      await clickButton(modal, probe, 'Create Structure');
      await settle(page, 1500);

      if (await modal.isVisible().catch(() => false)) {
        probe.push(`structure modal stayed open after a valid submit (toast: ${await toastText(page)})`);
      }
      if (!(await page.getByText(structureName, { exact: false }).first().isVisible().catch(() => false))) {
        probe.push('the created salary structure does not appear in the structures list');
      }
    }

    /* --- map the component onto the structure -------------------------- */
    probe.at('structure component mapping');
    const structureCardButton = page.getByRole('button', { name: `Select ${structureName}` }).first();
    if (!(await structureCardButton.isVisible().catch(() => false))) {
      probe.push('cannot select the created structure to manage its components');
    } else {
      await structureCardButton.click({ timeout: 15000 }).catch((error: Error) => {
        probe.push(`could not select the structure: ${error.message.split('\n')[0]}`);
      });
      await settle(page, 1200);

      const mappingCard = sectionByHeading(page, new RegExp(`${escapeRegExp(structureName)} components`));
      if (!(await mappingCard.count().catch(() => 0))) {
        probe.push('structure components card did not switch to the selected structure');
      } else if (await clickButton(mappingCard, probe, 'Add Component')) {
        const modal = dialog(page);
        await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
          probe.push('structure-component modal never became visible');
        });
        await auditView(page, probe, 'structure component modal');
        probe.at('structure component mapping');

        await setSelect(modal, probe, 'Component', `${componentName} (${componentCode})`);
        await setText(modal, probe, 'Fixed Amount', '25000');
        await clickButton(modal, probe, /Add Component|Save Changes/, { exact: false });
        await settle(page, 1500);

        if (await modal.isVisible().catch(() => false)) {
          probe.push(
            `structure-component modal stayed open after submit (toast: ${await toastText(page)})`
          );
        }
      }
    }

    /* --- assignments (read-only sweep) --------------------------------- */
    probe.at('salary assignments');
    await clickTab(page, probe, 'Assignments');
    await auditView(page, probe, 'salary assignments');
    const historyCard = sectionByHeading(page, 'Employee Salary History');
    if (await historyCard.count().catch(() => 0)) {
      const selects = historyCard.locator('select');
      if (await selects.count().catch(() => 0)) {
        await selects
          .first()
          .selectOption({ index: 1 }, { timeout: 10000 })
          .catch(() => probe.note('salary history has no selectable employee'));
        await settle(page, 1200);
        await auditView(page, probe, 'salary assignments / history for one employee');
      }
    }

    /* --- calculator ---------------------------------------------------- */
    probe.at('salary calculator');
    await clickTab(page, probe, 'Calculator');
    const calculatorCard = sectionByHeading(page, 'Salary Calculator');
    await setSelect(calculatorCard, probe, 'Select structure', `${structureName} (${structureCode})`);
    await setText(calculatorCard, probe, 'Monthly gross', '150000');
    await clickButton(calculatorCard, probe, 'Calculate');
    await settle(page, 1500);
    await auditView(page, probe, 'salary calculator result');
    probe.at('salary calculator');
    const breakdownCard = sectionByHeading(page, 'Salary Breakdown');
    const breakdownText = await breakdownCard.innerText({ timeout: 6000 }).catch(() => '');
    if (!breakdownText.trim()) {
      probe.push('salary breakdown card rendered nothing at all');
    }

    /* --- clean up the records this test created ------------------------ */
    probe.at('salary structures cleanup');
    await clickTab(page, probe, 'Structures');
    const ourStructureRow = page
      .locator('[role="button"]')
      .filter({ hasText: structureName })
      .first();
    if (await ourStructureRow.isVisible().catch(() => false)) {
      await clickButton(ourStructureRow, probe, 'Archive', { required: false });
      await settle(page, 1200);
    }
    await clickTab(page, probe, 'Components');
    const ourComponentRow = page.getByRole('row', {
      name: new RegExp(escapeRegExp(componentName)),
    });
    if (await ourComponentRow.first().isVisible().catch(() => false)) {
      await clickButton(ourComponentRow.first(), probe, 'Archive', { required: false });
      await settle(page, 1200);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('salary structures CRUD', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* ------------------------------------------- 3. payroll run -> payslip */

  test('payroll run lifecycle produces a payslip the employee can open', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const probe = attachProbe(page);

    /* --- who are we paying? -------------------------------------------- */
    probe.at('employee baseline');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    const employee = await readMe(page, probe);
    if (!employee.employeeId) probe.push('could not resolve the employee id for EMP-0010');

    await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'employee payslips (before the run)', { expectHeading: 'Payslips' });
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- finance admin drives the run ----------------------------------- */
    probe.at('login FINANCE_ADMIN');
    await loginAsLiveUser(page, FINANCE_ADMIN.email, FINANCE_ADMIN.password);
    const finance = await readMe(page, probe);

    // Pick a period with no existing run. Only 2021-2026 are reachable from the
    // employee payslip year filter, and August 2026 is the create-form default that
    // a concurrent sweep would grab, so it is skipped.
    const existingRuns = listOf(
      await apiJson(page, probe, `/payroll/runs?companyId=${finance.companyId}`)
    );
    const taken = new Set(existingRuns.map(run => `${run.year}-${run.month}`));
    const candidates: Array<{ year: number; month: number }> = [];
    for (const month of [4, 5, 6, 7, 9, 10, 11, 12]) candidates.push({ year: 2026, month });
    for (let month = 1; month <= 12; month += 1) candidates.push({ year: 2025, month });
    const period = candidates.find(candidate => !taken.has(`${candidate.year}-${candidate.month}`));

    if (!period) {
      probe.note('every reachable payroll period already has a run; lifecycle drive skipped');
    } else {
      const periodStart = iso(period.year, period.month, 1);
      const periodEnd = iso(period.year, period.month, lastDayOfMonth(period.year, period.month));
      const periodLabel = `${String(period.month).padStart(2, '0')}/${period.year}`;

      await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
      await auditView(page, probe, 'payroll processing landing', {
        expectHeading: 'Payroll Processing',
      });

      for (const tab of ['Runs', 'Compliance', 'Banking', 'Full & Final']) {
        if (!(await clickTab(page, probe, tab))) continue;
        await auditView(page, probe, `payroll processing / ${tab} tab`);
      }
      await clickTab(page, probe, 'Runs');

      /* --- create the run ---------------------------------------------- */
      probe.at('payroll run create');
      const createCard = sectionByHeading(page, 'Create Payroll Run');
      // The form is prefilled, so blank out a required field to exercise validation.
      await setText(createCard, probe, 'Month', '');
      await probeEmptySubmit(page, probe, createCard, 'Create', 'payroll run create form');

      await setText(createCard, probe, 'Month', String(period.month));
      await setText(createCard, probe, 'Year', String(period.year));
      await setSelect(createCard, probe, 'Cycle Type', 'Monthly');
      await setText(createCard, probe, 'Pay Period Start', periodStart);
      await setText(createCard, probe, 'Pay Period End', periodEnd);
      await setText(createCard, probe, 'Pay Date', periodEnd);
      await setText(createCard, probe, 'Notes', `${MARK} certification run`);
      await clickButton(createCard, probe, 'Create');
      await settle(page, 2000);

      const createToast = await toastText(page);
      if (!/created/i.test(createToast)) {
        probe.push(`payroll run creation did not confirm success (toast: ${createToast || 'none'})`);
      }

      /* --- select it --------------------------------------------------- */
      probe.at('payroll run select');
      const runListCard = sectionByHeading(page, 'Payroll Runs');
      const runSelect = runListCard.locator('select').first();
      let runOptionValue = '';
      if (await runSelect.count().catch(() => 0)) {
        runOptionValue = await runSelect
          .locator('option')
          .filter({ hasText: periodLabel })
          .first()
          .getAttribute('value', { timeout: 6000 })
          .catch(() => '')
          .then(value => value || '');
      }
      if (!runOptionValue) {
        probe.push(`the created run ${periodLabel} is not selectable in the run list`);
      } else {
        await runSelect.selectOption(runOptionValue, { timeout: 10000 }).catch((error: Error) => {
          probe.push(`could not select the run: ${error.message.split('\n')[0]}`);
        });
        await settle(page, 1500);

        const opsCard = sectionByHeading(page, 'Run Operations');
        await auditView(page, probe, 'payroll run operations');
        probe.at('payroll run lifecycle');

        // Restrict every mutation to the single employee this sweep pays.
        if (employee.employeeId) {
          await setText(
            opsCard,
            probe,
            'Employee IDs (JSON array)',
            JSON.stringify([employee.employeeId])
          );
        }

        /* --- simulate ------------------------------------------------- */
        await clickButton(opsCard, probe, 'Simulate');
        await settle(page, 2500);
        const simulateToast = await toastText(page);
        if (/fail/i.test(simulateToast)) probe.push(`simulate reported: ${simulateToast}`);
        const simulationShown = await opsCard
          .getByText('Simulation Result', { exact: false })
          .first()
          .isVisible()
          .catch(() => false);
        if (!simulationShown) {
          probe.push('simulate produced no simulation-result table for the selected run');
        }

        /* --- process -------------------------------------------------- */
        await clickButton(opsCard, probe, 'Process');
        await settle(page, 2000);
        const processToast = await toastText(page);
        if (!/queue|process/i.test(processToast)) {
          probe.push(`process did not confirm queueing (toast: ${processToast || 'none'})`);
        }

        // The backend drains the queue from a 10s cron; give it a generous window.
        let status = '';
        let failure = '';
        const deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
          const runs = listOf(
            await apiJson(page, probe, `/payroll/runs?companyId=${finance.companyId}`)
          );
          const current = runs.find(
            run => Number(run.year) === period.year && Number(run.month) === period.month
          );
          status = String(current?.status || '');
          const job = (current?.latestProcessingJob || {}) as Record<string, unknown>;
          failure = String(job.errorMessage || '');
          if (status && status !== 'PROCESSING' && status !== 'DRAFT') break;
          if (failure) break;
          await page.waitForTimeout(5000);
        }

        if (failure) {
          probe.push(`payroll processing failed in the background worker: ${failure.slice(0, 200)}`);
        } else if (status !== 'PROCESSED') {
          probe.push(
            `payroll run did not reach PROCESSED within 3 minutes (last status: ${status || 'unknown'})`
          );
        }

        const payslipCount = await prismaProbe(probe, 'payslip', () =>
          prisma.payslip.count({
            where: { year: period.year, month: period.month, employeeId: employee.employeeId },
          })
        );
        if (payslipCount === 0) {
          probe.push('processing completed but produced no payslip for the targeted employee');
        }

        /* --- lock / approve / pay ------------------------------------- */
        await page.reload({ waitUntil: 'domcontentloaded' });
        await settle(page, 1500);
        const reloadedRunSelect = sectionByHeading(page, 'Payroll Runs').locator('select').first();
        if (await reloadedRunSelect.count().catch(() => 0)) {
          await reloadedRunSelect.selectOption(runOptionValue, { timeout: 10000 }).catch(() => undefined);
          await settle(page, 1500);
        }
        const opsAfter = sectionByHeading(page, 'Run Operations');

        for (const step of ['Lock', 'Approve', 'Mark as Paid'] as const) {
          probe.at(`payroll run ${step.toLowerCase()}`);
          // The previous transition refetches in the background; give the control a
          // moment to become enabled before calling it unavailable.
          const control = opsAfter.getByRole('button', { name: step, exact: true }).first();
          await control
            .waitFor({ state: 'visible', timeout: 10000 })
            .catch(() => undefined);
          for (let attempt = 0; attempt < 6; attempt += 1) {
            if (!(await control.isDisabled({ timeout: 5000 }).catch(() => true))) break;
            await page.waitForTimeout(2000);
          }
          const done = await clickButton(opsAfter, probe, step, { required: false });
          if (!done) {
            probe.push(`"${step}" was not available on the run (status ${status || 'unknown'})`);
            continue;
          }
          await settle(page, 2000);
          const toast = await toastText(page);
          if (/fail/i.test(toast)) probe.push(`"${step}" reported: ${toast}`);
        }

        const finalRun = await prismaProbe(probe, 'payroll run status', () =>
          prisma.payrollRun.findFirst({
            where: { year: period.year, month: period.month, companyId: finance.companyId },
            select: { status: true },
          })
        );
        if (finalRun && finalRun.status !== 'PAID') {
          probe.push(
            `run did not reach PAID after lock/approve/pay (ended ${String(finalRun.status)})`
          );
        }
      }

      await clearLiveUserSession(page).catch(() => undefined);

      /* --- employee sees the payslip ----------------------------------- */
      probe.at('employee payslip visibility');
      await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
      await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
      await auditView(page, probe, 'employee payslips (after the run)', {
        expectHeading: 'Payslips',
      });
      probe.at('employee payslip visibility');

      const yearSelect = page.locator('main select').first();
      await yearSelect.selectOption(String(period.year), { timeout: 10000 }).catch(() => {
        probe.push(`the employee payslip year filter cannot reach ${period.year}`);
      });
      await settle(page, 1500);

      const listCard = sectionByHeading(page, 'Payslip list');
      const listText = await listCard.innerText({ timeout: 6000 }).catch(() => '');
      if (!listText.includes(periodLabel)) {
        probe.push(
          `the ${periodLabel} payslip produced by the run is not visible to the employee it belongs to`
        );
      } else {
        const payslipSelect = listCard.locator('select').first();
        const optionValue = await payslipSelect
          .locator('option')
          .filter({ hasText: periodLabel })
          .first()
          .getAttribute('value', { timeout: 6000 })
          .catch(() => '');
        if (optionValue) {
          await payslipSelect.selectOption(optionValue, { timeout: 10000 }).catch(() => undefined);
          await settle(page, 1500);
          await clickTab(page, probe, 'Detail');
          await auditView(page, probe, 'employee payslip detail');
          probe.at('employee payslip visibility');
          const detailText = await page.locator('main').innerText({ timeout: 6000 }).catch(() => '');
          if (!/YTD|Year To Date|Tax Summary/i.test(detailText)) {
            probe.push('payslip detail rendered without any YTD or tax summary content');
          }
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('payroll run lifecycle', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* ------------------------------------------------- 4. tax declarations */

  test('tax declaration: every field, computed totals, submit and HR review', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const probe = attachProbe(page);

    probe.at('login EMPLOYEE');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    const employee = await readMe(page, probe);

    await page.goto('/payroll/tax-declarations', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'tax declarations landing', { expectHeading: 'Tax Declarations' });

    for (const tab of ['Declaration', 'Proofs', 'Documents']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `tax declarations / ${tab} tab`);
    }
    await clickTab(page, probe, 'Declaration');

    const declarationCard = sectionByHeading(page, 'Declaration');

    /* --- regime toggle -------------------------------------------------- */
    probe.at('tax regime toggle');
    await clickButton(declarationCard, probe, 'New regime');
    await page.waitForTimeout(600);
    if (
      !(await page
        .getByText('The new regime grants only the standard deduction', { exact: false })
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      probe.push('switching to the new regime does not explain that declarations are ignored');
    }
    const ppfUnderNewRegime = await findControl(declarationCard, '80C PPF');
    if (ppfUnderNewRegime && !(await ppfUnderNewRegime.isDisabled({ timeout: 6000 }).catch(() => false))) {
      probe.push('deduction fields stay editable under the new regime, where they are ignored');
    }
    await clickButton(declarationCard, probe, 'Old regime');
    await page.waitForTimeout(600);

    /* --- every numeric + text field ------------------------------------- */
    probe.at('tax declaration fields');
    const numericFields: Array<[string, string]> = [
      ['80C PPF', '50000'],
      ['80C ELSS', '25000'],
      ['80C LIC', '20000'],
      ['80C Home Loan Principal', '15000'],
      ['80C Tuition Fee', '10000'],
      ['80C NSC', '5000'],
      ['80C Other', '5000'],
      ['80D Self', '25000'],
      ['80D Parents', '50000'],
      ['80D Preventive', '5000'],
      ['HRA Rent Paid', '240000'],
      ['Home Loan Interest', '200000'],
      ['80E Education', '12000'],
      ['80G Donations', '5000'],
      ['80TTA Savings', '10000'],
      ['80CCD NPS', '50000'],
      ['80EE Home Loan', '50000'],
      ['80EEA Home Loan', '150000'],
      ['Other Deductions', '1000'],
      ['Previous Employer Income', '0'],
      ['Previous Employer TDS', '0'],
      ['Other Income Sources', '25000'],
    ];
    for (const [label, value] of numericFields) {
      await setText(declarationCard, probe, label, value);
    }
    await setText(declarationCard, probe, 'Landlord PAN', 'ABCDE1234F');
    await setText(declarationCard, probe, 'Lender Name', `${MARK} Lender`);
    await setText(declarationCard, probe, 'Lender PAN', 'AAAPL1234C');
    await setCheckbox(declarationCard, probe, 'Metro city HRA exemption', true);

    /* --- computed 80C total + cap notice -------------------------------- */
    probe.at('tax computed totals');
    const totalLine = declarationCard.getByText(/80C declared:/i).first();
    if (!(await totalLine.isVisible().catch(() => false))) {
      probe.push('the running 80C total is not shown while declaring investments');
    }
    await setText(declarationCard, probe, '80C Other', '60000');
    await page.waitForTimeout(500);
    const cappedText = await totalLine.innerText({ timeout: 6000 }).catch(() => '');
    if (!/ignored/i.test(cappedText)) {
      probe.push(
        `declaring above the 150,000 80C cap gives no warning that the excess is ignored (saw: "${cappedText}")`
      );
    }
    await setText(declarationCard, probe, '80C Other', '5000');
    await page.waitForTimeout(400);

    /* --- negative-amount validation ------------------------------------- */
    probe.at('tax field validation');
    await setText(declarationCard, probe, '80D Self', '-5');
    await page.waitForTimeout(500);
    if (
      !(await declarationCard
        .getByText(/Enter a valid amount of 0 or more/i)
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      probe.push('a negative declared amount produces no validation message');
    }
    const saveButton = declarationCard.getByRole('button', { name: 'Save Declaration' }).first();
    if (!(await saveButton.isDisabled({ timeout: 6000 }).catch(() => false))) {
      probe.push('Save stays enabled while a declared amount is negative');
    }
    await setText(declarationCard, probe, '80D Self', '25000');
    await page.waitForTimeout(400);

    /* --- statutory landlord-PAN rule ------------------------------------ */
    await setText(declarationCard, probe, 'Landlord PAN', '');
    await page.waitForTimeout(500);
    if (
      !(await declarationCard
        .getByText(/Landlord PAN is required/i)
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      probe.push('rent above 100,000 with no landlord PAN is accepted without the statutory warning');
    }
    await setText(declarationCard, probe, 'Landlord PAN', 'ABCDE1234F');
    await page.waitForTimeout(500);

    /* --- save ----------------------------------------------------------- */
    probe.at('tax declaration save');
    await clickButton(declarationCard, probe, 'Save Declaration');
    await settle(page, 2000);
    const saveToast = await toastText(page);
    if (/fail/i.test(saveToast)) probe.push(`saving the declaration reported: ${saveToast}`);

    const declarationRow = await prismaProbe(probe, 'tax declaration', () =>
      prisma.taxDeclaration.findFirst({
        where: { employeeId: employee.employeeId },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, status: true, financialYear: true, hraLandlordPAN: true },
      })
    );
    if (declarationRow && declarationRow.hraLandlordPAN !== 'ABCDE1234F') {
      probe.push(
        `the landlord PAN typed into the form was not persisted (stored: ${String(declarationRow.hraLandlordPAN)})`
      );
    }

    /* --- computed projections ------------------------------------------- */
    probe.at('tax projections');
    const liabilityCard = sectionByHeading(page, 'Tax Liability');
    const liabilityText = await liabilityCard.innerText({ timeout: 6000 }).catch(() => '');
    const projectionsUnavailable = await page
      .getByText(/Tax projections could not be calculated/i)
      .first()
      .isVisible()
      .catch(() => false);
    if (projectionsUnavailable) {
      probe.note('tax slabs are unconfigured for the selected year; projection cards degraded');
    } else if (!/Annual Tax/i.test(liabilityText)) {
      probe.push('the tax liability card shows neither a computed annual tax nor an explanation');
    }
    const comparisonCard = sectionByHeading(page, 'Regime Comparison');
    const comparisonText = await comparisonCard.innerText({ timeout: 6000 }).catch(() => '');
    if (!projectionsUnavailable && !/Better for you/i.test(comparisonText)) {
      probe.push('the regime comparison card does not say which regime is better');
    }

    /* --- proofs ---------------------------------------------------------- */
    probe.at('tax proof upload');
    await clickTab(page, probe, 'Proofs');
    const proofCard = sectionByHeading(page, 'Tax Proofs');
    const proofFormPresent = await proofCard
      .getByRole('button', { name: 'Submit Proof' })
      .first()
      .isVisible()
      .catch(() => false);
    if (!proofFormPresent) {
      probe.note('proof submission form is not offered for this declaration state');
    } else {
      await probeEmptySubmit(page, probe, proofCard, 'Submit Proof', 'tax proof form');
      await setText(proofCard, probe, 'Proof Type', 'RENT_RECEIPT');
      await setText(proofCard, probe, 'Name', `${MARK} Proof`);
      await setText(
        proofCard,
        probe,
        'Document URL',
        `https://example.invalid/${STAMP}-rent-receipt.pdf`
      );
      await setText(proofCard, probe, 'Submission Deadline', iso(2027, 3, 31));
      await clickButton(proofCard, probe, 'Submit Proof');
      await settle(page, 2000);

      const proofToast = await toastText(page);
      if (/fail/i.test(proofToast)) probe.push(`submitting a proof reported: ${proofToast}`);
      const submittedCard = sectionByHeading(page, 'Submitted Proofs');
      const submittedText = await submittedCard.innerText({ timeout: 6000 }).catch(() => '');
      if (!submittedText.includes('RENT_RECEIPT')) {
        probe.push('the submitted proof does not appear in the submitted-proofs table');
      }
    }
    await auditView(page, probe, 'tax declarations / proofs after upload');

    /* --- statutory documents --------------------------------------------- */
    await clickTab(page, probe, 'Documents');
    await auditView(page, probe, 'tax declarations / documents');
    probe.at('tax documents');
    const documentsText = await page.locator('main').innerText({ timeout: 6000 }).catch(() => '');
    if (!/Form 12BB/i.test(documentsText) || !/Form 16/i.test(documentsText)) {
      probe.push('the documents tab is missing the Form 12BB / Form 16 cards');
    }

    /* --- submit for review ------------------------------------------------ */
    probe.at('tax declaration submit');
    await clickTab(page, probe, 'Declaration');
    const declarationCardAgain = sectionByHeading(page, 'Declaration');
    const submitVisible = await declarationCardAgain
      .getByRole('button', { name: 'Submit for Review' })
      .first()
      .isVisible()
      .catch(() => false);
    let submitted = false;
    if (submitVisible) {
      await clickButton(declarationCardAgain, probe, 'Submit for Review');
      await settle(page, 2000);
      const submitToast = await toastText(page);
      if (/fail/i.test(submitToast)) probe.push(`submitting the declaration reported: ${submitToast}`);
      submitted = true;
    } else {
      probe.note(
        `no "Submit for Review" control offered (declaration status ${String(declarationRow?.status || 'unknown')})`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);

    /* --- HR reviews it ---------------------------------------------------- */
    probe.at('login HR_ADMIN');
    await loginAsLiveUser(page, HR_ADMIN.email, HR_ADMIN.password);
    await page.goto('/payroll/tax-declarations', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'HR tax declarations landing', {
      expectHeading: 'Tax Declarations',
    });

    if (!(await clickTab(page, probe, 'Review'))) {
      probe.push('HR_ADMIN has no Review tab on tax declarations');
    } else {
      await auditView(page, probe, 'tax declarations / review tab');
      probe.at('tax declaration review');
      const reviewCard = sectionByHeading(page, 'Review Queue');
      const employeeLabel = `${EMPLOYEE_WITH_SALARY.firstName} ${EMPLOYEE_WITH_SALARY.lastName} (${EMPLOYEE_WITH_SALARY.employeeCode})`;
      const employeePicked = await setSelect(reviewCard, probe, 'Employee', employeeLabel);
      if (employeePicked) {
        await settle(page, 1500);
        const declarationSelect = await findControl(reviewCard, 'Declaration');
        if (!declarationSelect) {
          probe.push('the review queue offers no declaration picker after choosing an employee');
        } else {
          const optionCount = await declarationSelect.locator('option').count().catch(() => 0);
          if (optionCount <= 1) {
            probe.push(
              "the employee's saved declaration is not listed for review in the HR review queue"
            );
          } else {
            await declarationSelect.selectOption({ index: 1 }, { timeout: 10000 }).catch(() => undefined);
            await settle(page, 1500);
            await auditView(page, probe, 'tax declarations / review detail');
            probe.at('tax declaration review');

            await setText(reviewCard, probe, 'Review Comments', `${MARK} reviewed by certification`);

            // Approve the proof (harmless, keeps the audit trail complete).
            const proofSelect = await findControl(reviewCard, 'Proof');
            if (proofSelect && (await proofSelect.locator('option').count().catch(() => 0)) > 1) {
              await proofSelect.selectOption({ index: 1 }, { timeout: 10000 }).catch(() => undefined);
              await setText(
                reviewCard,
                probe,
                'Proof Review Comments',
                `${MARK} proof verified`
              );
              await clickButton(reviewCard, probe, 'Approve Proof');
              await settle(page, 1800);
              const proofToast = await toastText(page);
              if (/fail/i.test(proofToast)) probe.push(`approving a proof reported: ${proofToast}`);
            }

            if (submitted) {
              // Reject rather than verify: a VERIFIED declaration is permanently
              // locked for the employee, which would poison the shared seed data.
              const rejectable = await reviewCard
                .getByRole('button', { name: 'Reject Declaration' })
                .first()
                .isVisible()
                .catch(() => false);
              if (!rejectable) {
                probe.push('a SUBMITTED declaration offers no verify/reject controls to HR');
              } else {
                await clickButton(reviewCard, probe, 'Reject Declaration');
                await settle(page, 2000);
                const reviewToast = await toastText(page);
                if (/fail/i.test(reviewToast)) {
                  probe.push(`rejecting the declaration reported: ${reviewToast}`);
                }
              }
            }
          }
        }
      }

      const auditCard = sectionByHeading(page, 'Audit Report');
      const auditText = await auditCard.innerText({ timeout: 6000 }).catch(() => '');
      if (!auditText.trim()) probe.push('the company audit report card rendered nothing at all');
    }

    await clearLiveUserSession(page).catch(() => undefined);

    /* --- can the employee recover from a rejection? ------------------------ */
    probe.at('tax declaration after rejection');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    await page.goto('/payroll/tax-declarations', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'employee tax declarations after review');
    probe.at('tax declaration after rejection');

    const finalDeclaration = await prismaProbe(probe, 'tax declaration status', () =>
      prisma.taxDeclaration.findFirst({
        where: { employeeId: employee.employeeId },
        orderBy: { updatedAt: 'desc' },
        select: { status: true },
      })
    );
    if (finalDeclaration && String(finalDeclaration.status) === 'REJECTED') {
      const canResubmit = await page
        .getByRole('button', { name: 'Submit for Review' })
        .first()
        .isVisible()
        .catch(() => false);
      if (!canResubmit) {
        probe.push(
          'a REJECTED tax declaration offers the employee no way to correct and resubmit it -- the record is a dead end'
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('tax declarations', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* ------------------------------------------------------------- 5. loans */

  test('loans: eligibility for both salary states, then apply, approve, disburse, repay', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const probe = attachProbe(page);
    const loanReason = `${MARK} loan request`;

    /* --- regression guard: an employee with no salary record --------------- */
    probe.at('loans for an employee with no salary record');
    await loginAsLiveUser(page, EMPLOYEE_WITHOUT_SALARY.email, EMPLOYEE_WITHOUT_SALARY.password);
    const noSalaryMark = probe.mark();
    await page.goto('/payroll/loans', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'loans (employee with no salary record)', {
      expectHeading: 'Loans & Advances',
    });
    probe.at('loans for an employee with no salary record');

    const noSalaryErrors = probe
      .since(noSalaryMark)
      .filter(call => call.status >= 400 && call.status < 500 && /loan/i.test(call.path));
    if (noSalaryErrors.length) {
      probe.push(
        `/payroll/loans still 4xxs for an employee with no salary record: ${noSalaryErrors
          .map(call => `${call.status} ${call.path}`)
          .join(', ')}`
      );
    }
    if (await clickTab(page, probe, 'Eligibility')) {
      await auditView(page, probe, 'loans / eligibility (no salary record)');
      probe.at('loans for an employee with no salary record');
      const eligibilityText = await page.locator('main').innerText({ timeout: 6000 }).catch(() => '');
      if (!/Requires Review|Eligible/i.test(eligibilityText)) {
        probe.push('the eligibility card shows no eligibility status for an unsalaried employee');
      }
      if (!/salary/i.test(eligibilityText)) {
        probe.push('the eligibility card does not explain that no salary record is on file');
      }
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- salaried employee applies ---------------------------------------- */
    probe.at('loan application');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    const employee = await readMe(page, probe);
    await page.goto('/payroll/loans', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'loans landing (salaried employee)', {
      expectHeading: 'Loans & Advances',
    });

    for (const tab of ['Requests', 'Eligibility']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `loans / ${tab} tab`);
    }
    probe.at('loan eligibility');
    const eligibilityText = await page.locator('main').innerText({ timeout: 6000 }).catch(() => '');
    if (!/Annual CTC/i.test(eligibilityText) || !/EMI Limit/i.test(eligibilityText)) {
      probe.push('the eligibility drilldown is missing its CTC / limit metrics');
    }

    probe.at('loan application');
    await clickTab(page, probe, 'Requests');
    if (!(await clickButton(page, probe, 'Apply For Loan'))) {
      probe.push('an employee cannot open the loan application form');
    } else {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('loan application modal never became visible');
      });
      await auditView(page, probe, 'loan application modal');
      probe.at('loan application');

      await probeEmptySubmit(page, probe, modal, 'Submit Request', 'loan application form');

      await setSelect(modal, probe, 'Loan Type', 'Salary Advance');
      await setText(modal, probe, 'Amount', '24000');
      await setText(modal, probe, 'Interest Rate %', '0');
      await setText(modal, probe, 'Tenure (Months)', '6');
      await setText(modal, probe, 'Reason', loanReason);
      await clickButton(modal, probe, 'Submit Request');
      await settle(page, 2000);

      if (await modal.isVisible().catch(() => false)) {
        probe.push(`loan modal stayed open after a valid submit (toast: ${await toastText(page)})`);
      }
      if (!(await page.getByText(loanReason, { exact: false }).first().isVisible().catch(() => false))) {
        probe.push('the submitted loan request does not appear in "My Loan Requests"');
      }
    }

    const createdLoan = await prismaProbe(probe, 'loan', () =>
      prisma.loan.findFirst({
        where: { employeeId: employee.employeeId, reason: loanReason },
        select: { id: true, status: true, emiAmount: true },
      })
    );
    if (createdLoan === null) {
      probe.note('loan persistence could not be verified through prisma');
    } else if (!createdLoan) {
      probe.push('the loan request was not persisted');
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- reporting manager approves ---------------------------------------- */
    probe.at('loan approval by the reporting manager');
    await loginAsLiveUser(page, DIRECT_MANAGER.email, DIRECT_MANAGER.password);
    await page.goto('/payroll/loans', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'loans (reporting manager)', { expectHeading: 'Loans & Advances' });
    probe.at('loan approval by the reporting manager');

    const approvalsCard = sectionByHeading(page, 'Pending Approvals');
    if (!(await approvalsCard.count().catch(() => 0))) {
      probe.push("the reporting manager sees no pending-approvals queue for a direct report's loan");
    } else {
      const loanRow = approvalsCard.getByRole('row', { name: new RegExp(escapeRegExp(loanReason)) });
      if (!(await loanRow.first().isVisible().catch(() => false))) {
        probe.push("the direct report's loan request is missing from the manager approval queue");
      } else if (await clickButton(loanRow.first(), probe, 'Review')) {
        const modal = dialog(page);
        await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
          probe.push('loan review modal never became visible');
        });
        await auditView(page, probe, 'loan review modal');
        probe.at('loan approval by the reporting manager');

        await setText(modal, probe, 'Approved Tenure', '6');
        await setText(modal, probe, 'Disbursement Date', iso(2026, 9, 1));
        await setText(modal, probe, 'Repayment Start', iso(2026, 10, 1));
        await setText(modal, probe, 'Comments', `${MARK} approved by manager`);
        await clickButton(modal, probe, 'Approve');
        await settle(page, 2000);
        const toast = await toastText(page);
        if (/fail/i.test(toast)) probe.push(`loan approval reported: ${toast}`);
      }
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- finance disburses and closes it ------------------------------------ */
    probe.at('loan disbursement');
    await loginAsLiveUser(page, FINANCE_ADMIN.email, FINANCE_ADMIN.password);
    await page.goto('/payroll/loans', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'loans (finance admin)', { expectHeading: 'Loans & Advances' });

    if (await clickTab(page, probe, 'Company Report')) {
      await auditView(page, probe, 'loans / company report');
      probe.at('loan company report');
      const reportText = await page.locator('main').innerText({ timeout: 6000 }).catch(() => '');
      if (!/Company Summary/i.test(reportText)) {
        probe.push('the company loan report renders no summary section');
      }
    }
    await clickTab(page, probe, 'Requests');
    probe.at('loan disbursement');

    const registerCard = sectionByHeading(page, 'Company Loan Register');
    const financeRow = registerCard.getByRole('row', { name: new RegExp(escapeRegExp(loanReason)) });
    if (!(await financeRow.first().isVisible().catch(() => false))) {
      probe.push('the approved loan is missing from the company loan register');
    } else {
      for (const step of ['Disburse', 'Start Repayment'] as const) {
        const row = registerCard
          .getByRole('row', { name: new RegExp(escapeRegExp(loanReason)) })
          .first();
        if (!(await clickButton(row, probe, step, { required: false }))) {
          probe.push(`"${step}" was not offered on the loan in the company register`);
          continue;
        }
        await settle(page, 2200);
        const toast = await toastText(page);
        if (/fail/i.test(toast)) probe.push(`"${step}" reported: ${toast}`);
      }

      // Close the loan out so this sweep leaves no outstanding balance behind.
      const prepayRow = registerCard
        .getByRole('row', { name: new RegExp(escapeRegExp(loanReason)) })
        .first();
      if (await clickButton(prepayRow, probe, 'Prepay', { required: false })) {
        const modal = dialog(page);
        await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
        await auditView(page, probe, 'loan prepayment modal');
        probe.at('loan prepayment');
        // The modal prefills the outstanding balance, so clear it before probing
        // validation -- otherwise the "empty" submit would settle the loan for real.
        const amountField = await findControl(modal, 'Prepayment Amount');
        const prefilled = amountField
          ? await amountField.inputValue({ timeout: 6000 }).catch(() => '')
          : '';
        await setText(modal, probe, 'Prepayment Amount', '');
        await probeEmptySubmit(page, probe, modal, 'Record Prepayment', 'loan prepayment form');
        await setText(modal, probe, 'Prepayment Amount', prefilled || '1000');
        await clickButton(modal, probe, 'Record Prepayment');
        await settle(page, 2200);
        const toast = await toastText(page);
        if (/fail/i.test(toast)) probe.push(`recording a prepayment reported: ${toast}`);
      }
    }

    const finalLoan = await prismaProbe(probe, 'loan status', () =>
      prisma.loan.findFirst({
        where: { reason: loanReason },
        select: { status: true, remainingAmount: true },
      })
    );
    if (finalLoan && !['CLOSED', 'REPAYING', 'DISBURSED'].includes(String(finalLoan.status))) {
      probe.push(
        `the loan did not progress past approval (ended ${String(finalLoan.status)}) after disburse/repay`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('loans workflow', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* ---------------------------------------------------- 6. reimbursements */

  test('reimbursements: draft, submit, manager approval and finance payout', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const probe = attachProbe(page);
    const claimDescription = `${MARK} reimbursement claim`;

    probe.at('reimbursement claim create');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    const employee = await readMe(page, probe);

    await page.goto('/payroll/reimbursements', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'reimbursements landing', { expectHeading: 'Reimbursements' });

    for (const tab of ['Claims', 'Approvals', 'Insights']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `reimbursements / ${tab} tab`);
    }
    await clickTab(page, probe, 'Claims');

    probe.at('reimbursement claim create');
    if (!(await clickButton(page, probe, 'New Claim'))) {
      probe.push('an employee cannot open the reimbursement claim form');
    } else {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('claim modal never became visible');
      });
      await auditView(page, probe, 'reimbursement claim modal');
      probe.at('reimbursement claim create');

      await probeEmptySubmit(page, probe, modal, /Submit Claim|Save Draft/, 'reimbursement claim form');

      await setSelect(modal, probe, 'Category', 'Travel');
      await setText(modal, probe, 'Expense Date', iso(2026, 8, 1));
      await setSelect(modal, probe, 'Tax Treatment', 'Taxable');
      await setSelect(modal, probe, 'Payout Mode', 'Direct');
      await setText(modal, probe, 'Amount', '4321');
      await setText(modal, probe, 'Description', claimDescription);
      await setText(
        modal,
        probe,
        'Receipt URLs',
        `https://example.invalid/${STAMP}-receipt.pdf`
      );
      await setCheckbox(modal, probe, 'Save as draft', true);
      await clickButton(modal, probe, 'Save Draft');
      await settle(page, 2000);

      if (await modal.isVisible().catch(() => false)) {
        probe.push(`claim modal stayed open after a valid submit (toast: ${await toastText(page)})`);
      }
    }

    const claimsCard = sectionByHeading(page, 'My Claims');
    const claimRow = () =>
      claimsCard.getByRole('row', { name: new RegExp(escapeRegExp(claimDescription)) }).first();
    if (!(await claimRow().isVisible().catch(() => false))) {
      probe.push('the drafted claim does not appear in "My Claims"');
    } else {
      /* --- edit the draft ------------------------------------------------ */
      probe.at('reimbursement draft edit');
      if (await clickButton(claimRow(), probe, 'Edit', { required: false })) {
        const modal = dialog(page);
        await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
        await auditView(page, probe, 'reimbursement edit modal');
        probe.at('reimbursement draft edit');
        await setText(modal, probe, 'Amount', '4500');
        await clickButton(modal, probe, 'Update Claim');
        await settle(page, 2000);
        const toast = await toastText(page);
        if (/fail/i.test(toast)) probe.push(`updating the draft claim reported: ${toast}`);
      }

      /* --- draft -> submitted -> pending approval ------------------------ */
      for (const step of ['Submit', 'Send For Approval'] as const) {
        probe.at(`reimbursement ${step.toLowerCase()}`);
        if (!(await clickButton(claimRow(), probe, step, { required: false }))) {
          probe.push(`"${step}" was not offered on the claim`);
          continue;
        }
        await settle(page, 2200);
        const toast = await toastText(page);
        if (/fail/i.test(toast)) probe.push(`"${step}" reported: ${toast}`);
      }
    }

    const createdClaim = await prismaProbe(probe, 'reimbursement', () =>
      prisma.reimbursement.findFirst({
        where: { employeeId: employee.employeeId, description: claimDescription },
        select: { id: true, status: true, amount: true },
      })
    );
    if (createdClaim === null) {
      probe.note('reimbursement persistence could not be verified through prisma');
    } else if (!createdClaim) {
      probe.push('the reimbursement claim was not persisted');
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- manager approves --------------------------------------------------- */
    probe.at('reimbursement approval by the reporting manager');
    await loginAsLiveUser(page, DIRECT_MANAGER.email, DIRECT_MANAGER.password);
    await page.goto('/payroll/reimbursements', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'reimbursements (reporting manager)', {
      expectHeading: 'Reimbursements',
    });
    await clickTab(page, probe, 'Approvals');
    await auditView(page, probe, 'reimbursements / approval inbox');
    probe.at('reimbursement approval by the reporting manager');

    const inbox = sectionByHeading(page, 'Approval Inbox');
    const inboxRow = inbox.getByRole('row', { name: new RegExp(escapeRegExp(claimDescription)) });
    if (!(await inboxRow.first().isVisible().catch(() => false))) {
      probe.push("the direct report's claim is missing from the manager approval inbox");
    } else if (await clickButton(inboxRow.first(), probe, 'Review')) {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('claim review modal never became visible');
      });
      await auditView(page, probe, 'reimbursement review modal');
      probe.at('reimbursement approval by the reporting manager');

      await setText(modal, probe, 'Approved Amount', '4500');
      await setSelect(modal, probe, 'Tax Treatment', 'Tax Exempt');
      await setText(modal, probe, 'Comments', `${MARK} approved by manager`);
      await clickButton(modal, probe, 'Approve');
      await settle(page, 2200);
      const toast = await toastText(page);
      if (/fail/i.test(toast)) probe.push(`approving the claim reported: ${toast}`);
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- finance pays it out ------------------------------------------------ */
    probe.at('reimbursement payout');
    await loginAsLiveUser(page, FINANCE_ADMIN.email, FINANCE_ADMIN.password);
    await page.goto('/payroll/reimbursements', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'reimbursements (finance admin)', {
      expectHeading: 'Reimbursements',
    });
    probe.at('reimbursement payout');

    const companyCard = sectionByHeading(page, 'Company Claims');
    const statusFilter = companyCard.locator('select').first();
    if (await statusFilter.count().catch(() => 0)) {
      await statusFilter.selectOption({ label: 'Approved' }, { timeout: 10000 }).catch(() => undefined);
      await settle(page, 1800);
    }

    const financeRow = companyCard.getByRole('row', {
      name: new RegExp(escapeRegExp(claimDescription)),
    });
    if (!(await financeRow.first().isVisible().catch(() => false))) {
      probe.push('the approved claim is missing from the finance company-claims view');
    } else if (await clickButton(financeRow.first(), probe, 'Mark Paid')) {
      const modal = dialog(page);
      await modal.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
        probe.push('mark-paid modal never became visible');
      });
      await auditView(page, probe, 'reimbursement mark-paid modal');
      probe.at('reimbursement payout');

      await probeEmptySubmit(page, probe, modal, 'Mark Paid', 'reimbursement payout form');
      await setText(modal, probe, 'Direct Payment Reference', `${MARK} NEFT`);
      await clickButton(modal, probe, 'Mark Paid');
      await settle(page, 2200);
      const toast = await toastText(page);
      if (/fail/i.test(toast)) probe.push(`marking the claim paid reported: ${toast}`);
    }

    const finalClaim = await prismaProbe(probe, 'reimbursement status', () =>
      prisma.reimbursement.findFirst({
        where: { description: claimDescription },
        select: { status: true, approvedAmount: true, directPaymentReference: true },
      })
    );
    if (finalClaim && String(finalClaim.status) !== 'PAID') {
      probe.push(
        `the claim did not reach PAID after the full approval chain (ended ${String(finalClaim.status)})`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('reimbursements workflow', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });

  /* -------------------------------- 7. payslip templates + benefits sweep */

  test('payslip templates and every benefits section render and accept input', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    const probe = attachProbe(page);

    /* --- payslip templates (finance admin) --------------------------------- */
    probe.at('payslip templates');
    await loginAsLiveUser(page, FINANCE_ADMIN.email, FINANCE_ADMIN.password);
    await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'payslips (finance admin)', { expectHeading: 'Payslips' });

    for (const tab of ['Payslips', 'Detail', 'Templates']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `payslips / ${tab} tab`);
    }

    await clickTab(page, probe, 'Templates');
    probe.at('payslip template create');
    const templateCard = sectionByHeading(page, 'Payslip Templates');
    if (!(await templateCard.count().catch(() => 0))) {
      probe.push('the payslip templates card is missing for a finance administrator');
    } else {
      await probeEmptySubmit(page, probe, templateCard, 'Save Template', 'payslip template form');

      const templateCode = `E2ET${STAMP}`;
      await setText(templateCard, probe, 'Template Code', templateCode);
      await setText(templateCard, probe, 'Template Name', `${MARK} Template`);
      await setText(templateCard, probe, 'Language Code', 'en');
      await setText(templateCard, probe, 'Labels (JSON)', '{"netPay":"Net Pay"}');
      await setText(templateCard, probe, 'Layout (JSON)', '{"sections":["earnings"]}');
      // Deliberately not marking it default: that would change payslip rendering for everyone.
      await clickButton(templateCard, probe, 'Save Template');
      await settle(page, 2200);

      const toast = await toastText(page);
      if (/fail/i.test(toast)) probe.push(`saving a payslip template reported: ${toast}`);
      const configuredCard = sectionByHeading(page, 'Configured Templates');
      const configuredText = await configuredCard.innerText({ timeout: 6000 }).catch(() => '');
      if (!configuredText.includes(templateCode)) {
        probe.push('the saved payslip template does not appear in the configured-templates table');
      }
    }

    /* --- benefits, every section, as an administrator ----------------------- */
    const benefitsSections = [
      'Overview',
      'Insurance',
      'Flexi-Pay',
      'Perks & Discounts',
      'ESOP',
      'Retirement',
    ];

    probe.at('benefits (finance admin)');
    await page.goto('/payroll/benefits', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'benefits landing (finance admin)', {
      expectHeading: 'Benefits Administration',
    });
    for (const section of benefitsSections) {
      if (!(await clickTab(page, probe, section))) continue;
      await auditView(page, probe, `benefits / ${section} (finance admin)`);
    }
    await clearLiveUserSession(page).catch(() => undefined);

    /* --- benefits, every section, as an employee ---------------------------- */
    probe.at('benefits (employee)');
    await loginAsLiveUser(page, EMPLOYEE_WITH_SALARY.email, EMPLOYEE_WITH_SALARY.password);
    await page.goto('/payroll/benefits', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'benefits landing (employee)', {
      expectHeading: 'Benefits Administration',
    });
    for (const section of benefitsSections) {
      if (!(await clickTab(page, probe, section))) continue;
      await auditView(page, probe, `benefits / ${section} (employee)`);
    }

    /* --- the employee-facing payslip page ----------------------------------- */
    probe.at('payslips (employee)');
    await page.goto('/payroll/payslips', { waitUntil: 'domcontentloaded' });
    await auditView(page, probe, 'payslips (employee)', { expectHeading: 'Payslips' });
    probe.at('payslips (employee)');
    if (await page.getByRole('tab', { name: 'Templates', exact: true }).isVisible().catch(() => false)) {
      probe.push('an EMPLOYEE is offered the administrator-only payslip Templates tab');
    }
    for (const tab of ['Payslips', 'Detail']) {
      if (!(await clickTab(page, probe, tab))) continue;
      await auditView(page, probe, `payslips (employee) / ${tab} tab`);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finishTest('payslip templates and benefits', probe);
    expect(probe.issues, probe.issues.join('\n')).toEqual([]);
  });
});
