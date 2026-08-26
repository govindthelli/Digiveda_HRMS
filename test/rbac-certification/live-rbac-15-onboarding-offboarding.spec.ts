import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import {
  LOCAL_SEED_BY_ROLE,
  accountByEmail,
  prisma,
  type LocalSeedRoleCode,
} from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Module 15 - onboarding and offboarding.
 *
 * Covers the two lifecycles end to end against the live stack:
 *   HR_ADMIN builds an onboarding template (tasks + required documents +
 *   pre-joining form) -> assigns it to a new hire -> the new hire works through
 *   /onboarding/my-onboarding (task, document upload, policy, form, milestone,
 *   feedback) -> HR verifies and closes the onboarding.
 *   An employee raises a resignation -> HR processes it -> clearances ->
 *   exit interview -> exit documents -> alumni profile.
 *
 * Everything this spec creates is prefixed `E2E RBAC ` so it is greppable in the
 * dev database. The spec is written as a *findings collector*: locator drift
 * must not fail a step, so every interaction is guarded and every problem is
 * pushed onto an `issues` array that is asserted at the end of the test.
 */

const STAMP = Date.now().toString(36).toUpperCase();

const TEMPLATE_NAME = `E2E RBAC Template ${STAMP}`;
const TEMPLATE_DESCRIPTION = `E2E RBAC template created by live-rbac-15 (${STAMP})`;
const TASK_TITLE = `E2E RBAC Task ${STAMP}`;
const TASK_DESCRIPTION = `E2E RBAC task description ${STAMP}`;
const TASK_CATEGORY = 'E2E RBAC Orientation';
const DOC_TYPE = `E2E_RBAC_ID_${STAMP}`;
const DOC_NAME = `E2E RBAC Identity Proof ${STAMP}`;
const POLICY_NAME = `E2E RBAC Code of Conduct ${STAMP}`;
const FORM_TYPE = `E2E RBAC Joining Form ${STAMP}`;
const FIELD_KEY = `e2eRbacTool${STAMP}`;
const FIELD_LABEL = 'E2E RBAC Favourite Tool';
const FIELD_PLACEHOLDER = `E2E RBAC tool name ${STAMP}`;
const FIELD_VALUE = `E2E RBAC Playwright ${STAMP}`;
const WELCOME_CONTENT = `E2E RBAC welcome content ${STAMP}`;
const COMPANY_INFO = `E2E RBAC company information ${STAMP}`;
const TEAM_INTRO = `E2E RBAC team introduction ${STAMP}`;

const MILESTONE_NOTE = `E2E RBAC day-30 check-in ${STAMP}`;
const FEEDBACK_COMMENT = `E2E RBAC onboarding feedback ${STAMP}`;
const VERIFY_REMARKS = `E2E RBAC document verified ${STAMP}`;
const FORM_APPROVAL_REMARKS = `E2E RBAC form approved ${STAMP}`;

const RESIGNATION_REASON = `E2E RBAC resignation reason ${STAMP}`;
const RESIGNATION_CATEGORY = 'E2E RBAC Better Opportunity';
const PROCESS_COMMENTS = `E2E RBAC resignation approved ${STAMP}`;
const CLEARANCE_REMARKS = `E2E RBAC clearance remarks ${STAMP}`;
const CLEARANCE_ITEM_DESCRIPTION = `E2E RBAC laptop return ${STAMP}`;
const INTERVIEW_NOTES = `E2E RBAC exit interview notes ${STAMP}`;
const ALUMNI_SUBJECT = `E2E RBAC alumni subject ${STAMP}`;
const ALUMNI_MESSAGE = `E2E RBAC alumni message ${STAMP}`;
const DELIVERY_CHANNEL = 'E2E RBAC Email';

/** HR owns both template authoring and every approval step. */
const HR = accountByEmail('hr.admin@local.hrms');
/** The new hire whose onboarding journey this spec drives. */
const ONBOARDEE = accountByEmail('qa.engineer@local.hrms');
/** The leaver whose resignation/clearance/exit-interview this spec drives. */
const LEAVER = accountByEmail('employee2@local.hrms');

const MODULE_ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: '/onboarding', heading: 'Onboarding Dashboard' },
  { path: '/onboarding/dashboard', heading: 'Onboarding Dashboard' },
  { path: '/onboarding/templates', heading: 'Onboarding Templates' },
  { path: '/onboarding/my-onboarding', heading: 'My Onboarding' },
  { path: '/offboarding', heading: 'Resignations' },
  { path: '/offboarding/resignations', heading: 'Resignations' },
  { path: '/offboarding/clearances', heading: 'Exit Clearances' },
  { path: '/offboarding/exit-interviews', heading: 'Exit Interviews' },
  { path: '/offboarding/documents', heading: 'Exit Documents' },
  { path: '/offboarding/alumni', heading: 'Alumni Network' },
];

const MATRIX_ROLES: ReadonlyArray<LocalSeedRoleCode> = [
  'SUPER_ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'L&D_MANAGER',
  'FINANCE_ADMIN',
];

/**
 * Accessible-label findings are collected here across every test and asserted in
 * a separate describe at the end of the file. They are real findings, but they
 * are a presentation problem: failing the serial workflow chain on them would
 * hide the functional findings the later steps exist to surface.
 */
const presentationIssues: string[] = [];

type Watcher = {
  issues: string[];
  /** API errors captured while `suppressed` is true (deliberate probes). */
  probeApiErrors: string[];
  suppressed: boolean;
};

function watchPage(page: Page): Watcher {
  const watcher: Watcher = { issues: [], probeApiErrors: [], suppressed: false };

  page.on('pageerror', error => {
    watcher.issues.push(`pageerror: ${error.message.split('\n')[0]}`);
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // "Failed to load resource" is Chromium echoing an HTTP error that the
    // response listener below already reports with far more detail.
    if (
      /frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource/i.test(
        text
      )
    ) {
      return;
    }
    if (watcher.suppressed) return;
    watcher.issues.push(`console: ${text.slice(0, 300)}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    if (response.status() < 400) return;
    const { pathname } = new URL(url);
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) {
      return;
    }
    const line = `api ${response.status()}: ${response.request().method()} ${pathname}`;
    if (watcher.suppressed) watcher.probeApiErrors.push(line);
    else watcher.issues.push(line);
  });
  page.on('requestfailed', request => {
    if (!request.url().includes('/api/')) return;
    const errorText = request.failure()?.errorText || '';
    if (/net::ERR_ABORTED/i.test(errorText)) return;
    watcher.issues.push(
      `requestfailed: ${request.method()} ${new URL(request.url()).pathname} ${errorText}`
    );
  });

  return watcher;
}

/** Navigate, then run the checks every page in this module must pass. */
async function visitPage(
  page: Page,
  route: string,
  issues: string[],
  expectedHeading?: string
): Promise<{ heading: string; restricted: boolean; finalPath: string }> {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page
    .locator('main')
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => {
      issues.push(`${route}: main never became visible`);
    });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

  const finalPath = new URL(page.url()).pathname;
  const restricted = await page
    .getByRole('heading', { name: 'Access restricted' })
    .isVisible()
    .catch(() => false);

  const heading = (
    await page
      .locator('main h1')
      .first()
      .innerText({ timeout: 5000 })
      .catch(() => '')
  ).trim();

  if (!restricted) {
    // Every branch of these pages (loading / empty / error) must keep its
    // <PageHeader>: an untitled card reads as a broken page.
    if (!heading) {
      issues.push(`${route}: page renders no h1 heading`);
    } else if (expectedHeading && heading !== expectedHeading) {
      issues.push(`${route}: h1 is "${heading}", expected "${expectedHeading}"`);
    }
  }

  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    .catch(() => false);
  if (overflow) issues.push(`${route}: horizontal overflow at 1440px`);

  return { heading, restricted, finalPath };
}

/** Record any visible control inside <main> that exposes no accessible name. */
async function auditControls(page: Page, label: string): Promise<number> {
  const controls = await collectVisibleControls(page).catch(() => []);
  const unlabeled = [
    ...new Set(
      controls
        .filter(control => !control.label)
        .map(
          control =>
            `${control.tag}${control.type ? `[${control.type}]` : ''}${
              control.role ? `(role=${control.role})` : ''
            }`
        )
    ),
  ];
  if (unlabeled.length) {
    presentationIssues.push(
      `${label}: ${unlabeled.length} visible control kind(s) with no accessible label -> ${unlabeled.join(', ')}`
    );
  }
  return controls.length;
}

async function isPresent(locator: Locator): Promise<boolean> {
  return locator
    .first()
    .isVisible()
    .catch(() => false);
}

async function clickGuarded(
  locator: Locator,
  label: string,
  issues: string[],
  timeout = 20000
): Promise<boolean> {
  if (!(await isPresent(locator))) {
    issues.push(`${label}: control not present`);
    return false;
  }
  return locator
    .first()
    .click({ timeout })
    .then(() => true)
    .catch(error => {
      issues.push(`${label}: click failed - ${String(error).split('\n')[0]}`);
      return false;
    });
}

async function fillGuarded(
  locator: Locator,
  value: string,
  label: string,
  issues: string[],
  timeout = 20000
): Promise<boolean> {
  if (!(await isPresent(locator))) {
    issues.push(`${label}: field not present`);
    return false;
  }
  return locator
    .first()
    .fill(value, { timeout })
    .then(() => true)
    .catch(error => {
      issues.push(`${label}: fill failed - ${String(error).split('\n')[0]}`);
      return false;
    });
}

/**
 * Find the first <select> inside `scope` that offers an option whose text
 * contains `needle`, and select it by value. Scanning by option text (rather
 * than by select index or by a CSS `:has(option:text-is())` guess) keeps the
 * step working when field order or label formatting ("Name (CODE)" vs "Name")
 * changes, which is exactly the kind of drift that must not fail this spec.
 */
async function selectOptionContaining(
  scope: Locator,
  needle: string,
  label: string,
  issues: string[]
): Promise<boolean> {
  const selects = scope.locator('select');
  const count = await selects.count().catch(() => 0);

  for (let index = 0; index < count; index += 1) {
    const select = selects.nth(index);
    const value = await select
      .evaluate((element, text) => {
        const option = Array.from((element as HTMLSelectElement).options).find(item =>
          (item.textContent || '').includes(text)
        );
        return option && option.value ? option.value : null;
      }, needle)
      .catch(() => null);
    if (!value) continue;

    return select
      .selectOption(value, { timeout: 20000 })
      .then(() => true)
      .catch(error => {
        issues.push(`${label}: selectOption failed - ${String(error).split('\n')[0]}`);
        return false;
      });
  }

  issues.push(`${label}: no dropdown in scope offers an option matching "${needle}"`);
  return false;
}

/** Every native-invalid control currently rendered, with its validation message. */
async function nativeValidationMessages(page: Page): Promise<string[]> {
  return page
    .evaluate(() => {
      const fields = Array.from(
        document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'main input, main select, main textarea'
        )
      );
      return fields
        .filter(field => typeof field.checkValidity === 'function' && !field.checkValidity())
        .map(field => field.validationMessage || 'invalid');
    })
    .catch(() => [] as string[]);
}

async function visibleToastText(page: Page): Promise<string> {
  const text = await page
    .getByRole('status')
    .first()
    .innerText({ timeout: 2500 })
    .catch(() => '');
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Submit a create/edit form with its required fields blank and report what the
 * product did. A form that silently does nothing, or that reaches the API and
 * 5xxs, is a bug; native validation or an inline/toast error is correct.
 */
async function probeEmptySubmit(
  page: Page,
  watcher: Watcher,
  submit: Locator,
  label: string,
  writePathPattern: RegExp
): Promise<void> {
  if (!(await isPresent(submit))) {
    watcher.issues.push(`${label}: submit control not present, empty-submit not probed`);
    return;
  }

  let wrote = false;
  const onRequest = (request: Request) => {
    if (!['POST', 'PUT', 'PATCH'].includes(request.method())) return;
    if (!request.url().includes('/api/')) return;
    if (writePathPattern.test(new URL(request.url()).pathname)) wrote = true;
  };

  watcher.suppressed = true;
  watcher.probeApiErrors.length = 0;
  page.on('request', onRequest);
  await submit
    .first()
    .click({ timeout: 20000 })
    .catch(error => {
      watcher.issues.push(`${label}: empty submit click failed - ${String(error).split('\n')[0]}`);
    });
  await page.waitForTimeout(2500);
  page.off('request', onRequest);

  const invalid = await nativeValidationMessages(page);
  const toast = await visibleToastText(page);
  const inlineError = (
    await page
      .locator('main p.text-red-600')
      .first()
      .innerText({ timeout: 1500 })
      .catch(() => '')
  ).trim();
  const serverErrors = [...watcher.probeApiErrors];
  watcher.suppressed = false;

  const serverFailures = serverErrors.filter(entry => /api 5\d\d/.test(entry));
  if (serverFailures.length) {
    watcher.issues.push(
      `${label}: empty submit produced a server error -> ${serverFailures.join(' | ')}`
    );
  }

  const validated = Boolean(invalid.length || toast || inlineError);
  if (!wrote && !validated) {
    watcher.issues.push(
      `${label}: empty submit silently did nothing - no request, no validation message`
    );
  }
  if (wrote && !validated && !serverErrors.length) {
    watcher.issues.push(
      `${label}: empty submit was accepted by the API with no required-field validation`
    );
  }
}

/**
 * Prisma is best effort: without the owner (DIRECT_URL) connection the query
 * throws, and "the query could not run" must never be reported as "the row was
 * not persisted". `ok: false` therefore means "unknown", not "missing".
 */
async function db<T>(query: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await query() };
  } catch {
    return { ok: false };
  }
}

async function employeeIdFor(email: string): Promise<string | null> {
  const result = await db(() =>
    prisma.user.findFirst({
      where: { email },
      select: { employee: { select: { id: true } } },
    })
  );
  if (!result.ok) return null;
  return (result.value as { employee?: { id?: string } } | null)?.employee?.id ?? null;
}

test.describe('onboarding + offboarding: role matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test('every module route is reachable exactly by the roles that own it', async ({ page }) => {
    // 7 roles x 10 routes, each with a login and a networkidle wait: sized like
    // the sibling module matrices so a slow stack reports findings instead of
    // dying on the test timeout, which would hide every finding collected so far.
    test.setTimeout(25 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];
    const results: Array<Record<string, unknown>> = [];

    for (const role of MATRIX_ROLES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        issues.push(`${role}: no seeded account`);
        continue;
      }

      await loginAsLiveUser(page, account.email, account.password);

      for (const route of MODULE_ROUTES) {
        const expectedAllowed = canAccessPath({ role: { code: role } }, route.path);
        // A 403 on a route the role is not supposed to reach is the product
        // working, not a finding: only collect API errors on allowed routes.
        watcher.suppressed = !expectedAllowed;
        watcher.issues.length = 0;
        watcher.probeApiErrors.length = 0;
        const routeIssues: string[] = [];

        const { heading, restricted, finalPath } = await visitPage(
          page,
          route.path,
          routeIssues,
          expectedAllowed ? route.heading : undefined
        );

        if (expectedAllowed && restricted) {
          routeIssues.push(`${route.path}: ${role} was blocked by "Access restricted"`);
        }
        if (!expectedAllowed && !restricted) {
          routeIssues.push(
            `${route.path}: ${role} reached a route it should not (landed ${finalPath})`
          );
        }
        if (expectedAllowed && !restricted) {
          await auditControls(page, `${role} ${route.path}`);
        }

        const observed = [...new Set([...routeIssues, ...watcher.issues])];
        watcher.suppressed = false;
        results.push({
          role,
          route: route.path,
          expected: expectedAllowed ? 'allowed' : 'restricted',
          observed: restricted ? 'restricted' : finalPath === route.path ? 'allowed' : 'redirected',
          heading,
          issues: observed,
        });
        issues.push(...observed.map(entry => `${role}: ${entry}`));
      }

      await clearLiveUserSession(page).catch(() => undefined);
    }

    try {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, 'onboarding-offboarding-matrix.json'),
        JSON.stringify(results, null, 2)
      );
    } catch {
      // The report is a convenience artifact; never fail the run over it.
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('onboarding + offboarding: end-to-end workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    // Both Onboarding.employeeId and Resignation.employeeId are unique, so a
    // previous run of this spec would otherwise block a re-run. Children cascade
    // on delete. Best effort: if the owner connection is unavailable the flow
    // below detects an existing record in the UI and reuses it instead.
    const onboardeeId = await employeeIdFor(ONBOARDEE.email);
    if (onboardeeId) {
      await db(() => prisma.onboarding.deleteMany({ where: { employeeId: onboardeeId } }));
    }
    const leaverId = await employeeIdFor(LEAVER.email);
    if (leaverId) {
      await db(() => prisma.resignation.deleteMany({ where: { employeeId: leaverId } }));
    }
    await db(() =>
      prisma.onboardingTemplate.deleteMany({ where: { name: { startsWith: 'E2E RBAC ' } } })
    );
  });

  test.afterAll(async () => {
    // The owner connection is opened lazily by the assertions above; without this
    // the worker keeps a pooled connection open after the run finishes.
    await db(() => prisma.$disconnect());
  });

  test('HR_ADMIN builds an onboarding template with tasks, documents and a form', async ({
    page,
  }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/onboarding/templates', issues, 'Onboarding Templates');
    await auditControls(page, 'HR_ADMIN /onboarding/templates');

    const openForm = page.getByRole('button', { name: 'Create Template', exact: true }).first();
    if (!(await clickGuarded(openForm, 'templates: Create Template (header)', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const form = page.locator('main form').first();
    await form.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('templates: create form never rendered');
    });
    await auditControls(page, 'HR_ADMIN /onboarding/templates (create form open)');

    const submit = form.getByRole('button', { name: 'Create Template', exact: true });
    await probeEmptySubmit(
      page,
      watcher,
      submit,
      'templates: create template',
      /\/onboarding-templates$/
    );

    // Template identity.
    await fillGuarded(
      form.getByPlaceholder('e.g. Standard Onboarding'),
      TEMPLATE_NAME,
      'templates: name',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Describe this template...'),
      TEMPLATE_DESCRIPTION,
      'templates: description',
      issues
    );
    const durationField = form.locator('input[type="number"]').first();
    await fillGuarded(durationField, '30', 'templates: durationDays', issues);
    await selectOptionContaining(
      form,
      'Quality Assurance',
      'templates: department',
      issues
    );
    await selectOptionContaining(
      form,
      'QA Engineer',
      'templates: designation',
      issues
    );

    // Pre-boarding portal content.
    await fillGuarded(
      form.getByPlaceholder('Welcome page message for pre-joining portal'),
      WELCOME_CONTENT,
      'templates: welcome content',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Company intro content for pre-boarding portal'),
      COMPANY_INFO,
      'templates: company information',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Team introduction content'),
      TEAM_INTRO,
      'templates: team introduction',
      issues
    );
    await fillGuarded(
      form.locator('textarea[placeholder*="One policy name per line"]'),
      POLICY_NAME,
      'templates: policy documents',
      issues
    );

    // Required document checklist.
    await fillGuarded(
      form.getByPlaceholder('Document type'),
      DOC_TYPE,
      'templates: document type',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Document name'),
      DOC_NAME,
      'templates: document name',
      issues
    );

    // Pre-joining form builder.
    await fillGuarded(form.getByPlaceholder('Form type'), FORM_TYPE, 'templates: form type', issues);
    await fillGuarded(form.getByPlaceholder('Field key'), FIELD_KEY, 'templates: field key', issues);
    await fillGuarded(
      form.getByPlaceholder('Field label'),
      FIELD_LABEL,
      'templates: field label',
      issues
    );
    await selectOptionContaining(
      form,
      'Text',
      'templates: field input type',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Placeholder', { exact: true }),
      FIELD_PLACEHOLDER,
      'templates: field placeholder',
      issues
    );

    // Task builder.
    await fillGuarded(
      form.getByPlaceholder('Task title'),
      TASK_TITLE,
      'templates: task title',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Task description'),
      TASK_DESCRIPTION,
      'templates: task description',
      issues
    );
    await fillGuarded(
      form.getByPlaceholder('Category'),
      TASK_CATEGORY,
      'templates: task category',
      issues
    );
    await selectOptionContaining(
      form,
      'Employee',
      'templates: task assignee type',
      issues
    );
    await fillGuarded(form.getByPlaceholder('Due day'), '1', 'templates: task due day', issues);

    if (await clickGuarded(submit, 'templates: submit create template', issues)) {
      await expect(
        page.getByText(TEMPLATE_NAME, { exact: false }).first(),
        `created template "${TEMPLATE_NAME}" never appeared in the templates list`
      )
        .toBeVisible({ timeout: 25000 })
        .catch(error => {
          issues.push(`templates: ${String(error).split('\n')[0]}`);
        });
    }

    const persisted = await db(() =>
      prisma.onboardingTemplate.findFirst({
        where: { name: TEMPLATE_NAME },
        select: { id: true, tasks: { select: { title: true } } },
      })
    );
    if (persisted.ok) {
      const row = persisted.value as { tasks?: Array<{ title: string }> } | null;
      if (!row) {
        issues.push(`templates: no OnboardingTemplate row named "${TEMPLATE_NAME}" was persisted`);
      } else if (!row.tasks?.some(task => task.title === TASK_TITLE)) {
        issues.push(`templates: template persisted without its task "${TASK_TITLE}"`);
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN starts the onboarding for the new hire', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/onboarding', issues, 'Onboarding Dashboard');
    await auditControls(page, 'HR_ADMIN /onboarding');

    const existingRow = page
      .getByRole('row')
      .filter({ hasText: ONBOARDEE.employeeCode })
      .first();
    const alreadyStarted = await isPresent(existingRow);

    const openForm = page.getByRole('button', { name: 'Start Onboarding', exact: true }).first();
    if (!(await clickGuarded(openForm, 'onboarding: Start Onboarding (header)', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const form = page.locator('main form').first();
    await form.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('onboarding: start form never rendered');
    });
    await auditControls(page, 'HR_ADMIN /onboarding (start form open)');

    const submit = form.getByRole('button', { name: 'Start Onboarding', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'onboarding: start onboarding', /\/onboarding$/);

    if (alreadyStarted) {
      // A previous run left a record and the DB cleanup could not run. Keep the
      // rest of the chain alive rather than failing on a fixture artefact.
      await clickGuarded(
        form.getByRole('button', { name: 'Cancel', exact: true }),
        'onboarding: cancel start form',
        issues
      );
    } else {
      await selectOptionContaining(
        form,
        ONBOARDEE.employeeCode,
        'onboarding: employee',
        issues
      );
      await selectOptionContaining(
        form,
        TEMPLATE_NAME,
        'onboarding: template',
        issues
      );
      await fillGuarded(
        form.locator('input[type="date"]'),
        new Date().toISOString().slice(0, 10),
        'onboarding: start date',
        issues
      );
      await clickGuarded(submit, 'onboarding: submit start onboarding', issues);
    }

    await expect(
      page.getByRole('row').filter({ hasText: ONBOARDEE.employeeCode }).first(),
      `onboarding row for ${ONBOARDEE.employeeCode} never appeared on the dashboard`
    )
      .toBeVisible({ timeout: 30000 })
      .catch(error => {
        issues.push(`onboarding: ${String(error).split('\n')[0]}`);
      });

    const onboardeeId = await employeeIdFor(ONBOARDEE.email);
    if (onboardeeId) {
      const record = await db(() =>
        prisma.onboarding.findUnique({
          where: { employeeId: onboardeeId },
          select: { status: true, tasks: { select: { title: true } } },
        })
      );
      if (record.ok) {
        const row = record.value as { tasks?: Array<{ title: string }> } | null;
        if (!row) {
          issues.push('onboarding: no Onboarding row was persisted for the new hire');
        } else if (!row.tasks?.length) {
          issues.push('onboarding: the started onboarding has no tasks from its template');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('the new hire works through /onboarding/my-onboarding', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, ONBOARDEE.email, ONBOARDEE.password);
    await visitPage(page, '/onboarding/my-onboarding', issues, 'My Onboarding');
    await auditControls(page, 'EMPLOYEE /onboarding/my-onboarding');

    const tabs = page.getByRole('tab');
    const tabCount = await tabs.count().catch(() => 0);
    if (tabCount === 0) {
      issues.push('my-onboarding: no tabs rendered - the assigned onboarding is not visible');
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    // --- Pre-boarding portal: template content, policy, pre-joining form. ---
    await clickGuarded(
      page.getByRole('tab', { name: 'Pre-Boarding Portal' }),
      'my-onboarding: Pre-Boarding Portal tab',
      issues
    );
    for (const [label, text] of [
      ['welcome content', WELCOME_CONTENT],
      ['company information', COMPANY_INFO],
      ['team introduction', TEAM_INTRO],
    ] as const) {
      const shown = await isPresent(page.getByText(text, { exact: false }));
      if (!shown) issues.push(`my-onboarding: portal does not show the template ${label}`);
    }

    const acknowledge = page.getByRole('button', { name: 'Acknowledge', exact: true });
    if (await isPresent(acknowledge)) {
      await clickGuarded(acknowledge, 'my-onboarding: acknowledge policy', issues);
      await page.waitForTimeout(1500);
    } else {
      issues.push(`my-onboarding: policy "${POLICY_NAME}" has no Acknowledge control`);
    }

    const formSubmit = page.getByRole('button', { name: `Submit ${FORM_TYPE}` });
    if (await isPresent(formSubmit)) {
      // The pre-joining form validates required fields client-side with a toast.
      await probeEmptySubmit(
        page,
        watcher,
        formSubmit,
        'my-onboarding: pre-joining form',
        /\/onboarding\/[^/]+\/forms$/
      );
      await fillGuarded(
        page.getByPlaceholder(FIELD_PLACEHOLDER),
        FIELD_VALUE,
        'my-onboarding: pre-joining form field',
        issues
      );
      await clickGuarded(formSubmit, 'my-onboarding: submit pre-joining form', issues);
      await page.waitForTimeout(2000);
    } else {
      issues.push(`my-onboarding: pre-joining form "${FORM_TYPE}" is not rendered in the portal`);
    }

    // --- Tasks: complete the template task. ---
    await clickGuarded(
      page.getByRole('tab', { name: /^Tasks \(/ }),
      'my-onboarding: Tasks tab',
      issues
    );
    const taskVisible = await isPresent(page.getByText(TASK_TITLE, { exact: false }));
    if (!taskVisible) {
      issues.push(`my-onboarding: task "${TASK_TITLE}" is not listed on the Tasks tab`);
    } else {
      await clickGuarded(
        page.getByRole('button', { name: 'Complete', exact: true }),
        'my-onboarding: complete task',
        issues
      );
      await expect(
        page.getByRole('button', { name: 'Complete', exact: true }),
        'the completed task still offers a Complete button'
      )
        .toHaveCount(0, { timeout: 25000 })
        .catch(error => {
          issues.push(`my-onboarding: ${String(error).split('\n')[0]}`);
        });
    }

    // --- Documents: upload the required document. ---
    await clickGuarded(
      page.getByRole('tab', { name: /^Documents \(/ }),
      'my-onboarding: Documents tab',
      issues
    );
    await auditControls(page, 'EMPLOYEE /onboarding/my-onboarding (documents tab)');
    if (!(await isPresent(page.getByText(DOC_NAME, { exact: false })))) {
      issues.push(`my-onboarding: required document "${DOC_NAME}" is not listed`);
    } else if (
      await clickGuarded(
        page.getByRole('button', { name: 'Upload', exact: true }),
        'my-onboarding: open upload dialog',
        issues
      )
    ) {
      const fileInput = page.locator('input[type="file"]');
      if (!(await isPresent(fileInput))) {
        issues.push('my-onboarding: upload dialog rendered no file input');
      } else {
        await fileInput
          .first()
          .setInputFiles({
            name: `e2e-rbac-onboarding-${STAMP}.txt`,
            mimeType: 'text/plain',
            buffer: Buffer.from(`E2E RBAC onboarding document ${STAMP}`),
          })
          .catch(error => {
            issues.push(`my-onboarding: setInputFiles failed - ${String(error).split('\n')[0]}`);
          });
        await clickGuarded(
          page.getByRole('button', { name: 'Submit', exact: true }),
          'my-onboarding: submit uploaded document',
          issues
        );
        await expect(
          page.getByText('Pending verification', { exact: false }).first(),
          'uploaded document never moved to "Pending verification"'
        )
          .toBeVisible({ timeout: 40000 })
          .catch(error => {
            issues.push(`my-onboarding: ${String(error).split('\n')[0]}`);
          });
      }
    }

    // --- 30-60-90 milestone check-in. ---
    await clickGuarded(
      page.getByRole('tab', { name: '30-60-90 Plan' }),
      'my-onboarding: 30-60-90 tab',
      issues
    );
    const checkInNotes = page.getByPlaceholder('Check-in notes / progress review');
    if (await isPresent(checkInNotes)) {
      await fillGuarded(checkInNotes, MILESTONE_NOTE, 'my-onboarding: check-in notes', issues);
      await clickGuarded(
        page.getByRole('button', { name: 'Complete Check-in', exact: true }),
        'my-onboarding: complete check-in',
        issues
      );
      await page.waitForTimeout(2000);
    } else {
      issues.push('my-onboarding: 30-60-90 plan renders no milestone check-in control');
    }

    // --- Feedback. ---
    await clickGuarded(
      page.getByRole('tab', { name: 'Feedback', exact: true }),
      'my-onboarding: Feedback tab',
      issues
    );
    await fillGuarded(
      page.getByPlaceholder('Share your onboarding experience, concerns and suggestions.'),
      FEEDBACK_COMMENT,
      'my-onboarding: feedback comments',
      issues
    );
    await clickGuarded(
      page.getByRole('button', { name: 'Submit Feedback', exact: true }),
      'my-onboarding: submit feedback',
      issues
    );
    await expect(
      page.getByText(FEEDBACK_COMMENT, { exact: false }).first(),
      'submitted onboarding feedback never appeared in the feedback list'
    )
      .toBeVisible({ timeout: 25000 })
      .catch(error => {
        issues.push(`my-onboarding: ${String(error).split('\n')[0]}`);
      });

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN sees the progress, verifies the document and completes the onboarding', async ({
    page,
  }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/onboarding', issues, 'Onboarding Dashboard');

    const row = page.getByRole('row').filter({ hasText: ONBOARDEE.employeeCode }).first();
    if (!(await isPresent(row))) {
      issues.push(`onboarding workspace: no dashboard row for ${ONBOARDEE.employeeCode}`);
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ');
    if (/\b0%/.test(rowText)) {
      issues.push(
        `onboarding workspace: dashboard still shows 0% after the new hire completed a task (${rowText.slice(0, 160)})`
      );
    }

    if (
      !(await clickGuarded(
        row.getByRole('button', { name: 'Open', exact: true }),
        'onboarding workspace: Open',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await expect(
      page.getByRole('heading', { name: 'Onboarding Workspace' }),
      'onboarding workspace modal never opened'
    )
      .toBeVisible({ timeout: 25000 })
      .catch(error => {
        issues.push(`onboarding workspace: ${String(error).split('\n')[0]}`);
      });
    await auditControls(page, 'HR_ADMIN /onboarding (workspace open)');

    if (!(await isPresent(page.getByText(FEEDBACK_COMMENT, { exact: false })))) {
      issues.push('onboarding workspace: the new hire feedback is not visible to HR');
    }

    // HR-side notification actions (safe, non-destructive).
    for (const name of [
      'Send Welcome Message',
      'Send Pending Doc Reminder',
      'Escalate Overdue Tasks',
    ]) {
      await clickGuarded(
        page.getByRole('button', { name, exact: true }),
        `onboarding workspace: ${name}`,
        issues
      );
      await page.waitForTimeout(1500);
    }

    // Document verification.
    const remarks = page.getByPlaceholder('Verification remarks').first();
    if (await isPresent(remarks)) {
      await fillGuarded(remarks, VERIFY_REMARKS, 'onboarding workspace: verify remarks', issues);
      await clickGuarded(
        page.getByRole('button', { name: 'Verify', exact: true }),
        'onboarding workspace: verify document',
        issues
      );
      await page.waitForTimeout(2500);
    } else {
      issues.push('onboarding workspace: no document verification control rendered');
    }

    // Pre-joining form approval.
    const approvalRemarks = page.getByPlaceholder('Approval remarks').first();
    if (await isPresent(approvalRemarks)) {
      await fillGuarded(
        approvalRemarks,
        FORM_APPROVAL_REMARKS,
        'onboarding workspace: approval remarks',
        issues
      );
      await clickGuarded(
        page.getByRole('button', { name: 'Approve', exact: true }),
        'onboarding workspace: approve submitted form',
        issues
      );
      await page.waitForTimeout(2500);
    }

    await clickGuarded(
      page.getByRole('button', { name: 'Complete Onboarding', exact: true }),
      'onboarding workspace: complete onboarding',
      issues
    );
    await page.waitForTimeout(3000);

    const onboardeeId = await employeeIdFor(ONBOARDEE.email);
    if (onboardeeId) {
      const record = await db(() =>
        prisma.onboarding.findUnique({
          where: { employeeId: onboardeeId },
          select: { status: true, completionPercentage: true },
        })
      );
      if (record.ok && record.value) {
        const row = record.value as { status: string; completionPercentage: unknown };
        const percentage = Number(row.completionPercentage ?? 0);
        if (Number.isFinite(percentage) && percentage <= 0) {
          issues.push(
            `onboarding workspace: completionPercentage is ${percentage} after a completed task and a verified document`
          );
        }
        if (row.status !== 'COMPLETED') {
          issues.push(
            `onboarding workspace: status is ${row.status} after "Complete Onboarding" was used`
          );
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('an employee raises a resignation and HR_ADMIN processes it', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    const today = new Date();
    const submissionDate = today.toISOString().slice(0, 10);
    const requestedLwd = new Date(today.getTime() + 45 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    // --- Employee side. ---
    await loginAsLiveUser(page, LEAVER.email, LEAVER.password);
    await visitPage(page, '/offboarding/resignations', issues, 'Resignations');
    await auditControls(page, 'EMPLOYEE /offboarding/resignations');

    const alreadyResigned = await isPresent(
      page.getByRole('row').filter({ hasText: LEAVER.employeeCode })
    );

    const openForm = page.getByRole('button', { name: 'Submit Resignation', exact: true }).first();
    if (!(await clickGuarded(openForm, 'resignations: Submit Resignation (header)', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const form = page.locator('main form').first();
    await form.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('resignations: submit form never rendered');
    });
    await auditControls(page, 'EMPLOYEE /offboarding/resignations (submit form open)');

    const submit = form.getByRole('button', { name: 'Submit', exact: true });
    // Opened with the required "Requested Last Working Day" and "Reason" blank.
    await probeEmptySubmit(page, watcher, submit, 'resignations: submit', /\/resignations$/);

    if (alreadyResigned) {
      await clickGuarded(
        form.getByRole('button', { name: 'Cancel', exact: true }),
        'resignations: cancel submit form',
        issues
      );
    } else {
      await selectOptionContaining(
        form,
        LEAVER.employeeCode,
        'resignations: employee',
        issues
      );
      const dateFields = form.locator('input[type="date"]');
      await fillGuarded(
        dateFields.nth(0),
        submissionDate,
        'resignations: submission date',
        issues
      );
      await fillGuarded(dateFields.nth(1), requestedLwd, 'resignations: requested LWD', issues);
      await fillGuarded(
        form.locator('input[type="number"]').first(),
        '30',
        'resignations: notice period days',
        issues
      );
      await fillGuarded(
        form.getByPlaceholder('e.g. Better Opportunity, Personal, Health'),
        RESIGNATION_CATEGORY,
        'resignations: reason category',
        issues
      );
      await fillGuarded(
        form.locator('textarea'),
        RESIGNATION_REASON,
        'resignations: reason',
        issues
      );
      await clickGuarded(submit, 'resignations: submit resignation', issues);
    }

    await expect(
      page.getByRole('row').filter({ hasText: LEAVER.employeeCode }).first(),
      `the submitted resignation for ${LEAVER.employeeCode} never appeared in the employee's list`
    )
      .toBeVisible({ timeout: 30000 })
      .catch(error => {
        issues.push(`resignations: ${String(error).split('\n')[0]}`);
      });

    await clearLiveUserSession(page).catch(() => undefined);

    // --- HR side: read the detail dialog, then approve. ---
    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/offboarding/resignations', issues, 'Resignations');

    const hrRow = page.getByRole('row').filter({ hasText: LEAVER.employeeCode }).first();
    if (!(await isPresent(hrRow))) {
      issues.push(`resignations: HR cannot see the resignation for ${LEAVER.employeeCode}`);
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    if (
      await clickGuarded(
        hrRow.getByRole('button', { name: 'View Details' }),
        'resignations: View Details',
        issues
      )
    ) {
      await expect(
        page.getByRole('heading', { name: 'Resignation Details' }),
        'resignation detail dialog never opened'
      )
        .toBeVisible({ timeout: 20000 })
        .catch(error => {
          issues.push(`resignations: ${String(error).split('\n')[0]}`);
        });
      await auditControls(page, 'HR_ADMIN /offboarding/resignations (detail dialog)');
      if (!(await isPresent(page.getByText(RESIGNATION_REASON, { exact: false })))) {
        issues.push('resignations: detail dialog does not show the submitted reason');
      }
      await clickGuarded(
        page
          .locator('div.fixed.inset-0')
          .last()
          .getByRole('button', { name: 'Close', exact: true }),
        'resignations: close detail dialog',
        issues
      );
      await page.waitForTimeout(1000);
    }

    if (
      await clickGuarded(
        hrRow.getByRole('button', { name: 'Process', exact: true }),
        'resignations: Process',
        issues
      )
    ) {
      await expect(
        page.getByRole('heading', { name: 'Process Resignation' }),
        'process-resignation dialog never opened'
      )
        .toBeVisible({ timeout: 20000 })
        .catch(error => {
          issues.push(`resignations: ${String(error).split('\n')[0]}`);
        });
      await auditControls(page, 'HR_ADMIN /offboarding/resignations (process dialog)');

      const dialog = page.locator('div.fixed.inset-0').last();
      await selectOptionContaining(
        dialog,
        'Approve',
        'resignations: process decision',
        issues
      );
      await fillGuarded(
        dialog.locator('input[type="date"]'),
        requestedLwd,
        'resignations: approved LWD',
        issues
      );
      await fillGuarded(
        dialog.locator('textarea'),
        PROCESS_COMMENTS,
        'resignations: process comments',
        issues
      );
      await clickGuarded(
        page.getByRole('button', { name: 'Save Decision', exact: true }),
        'resignations: save decision',
        issues
      );
      await page.waitForTimeout(3000);
    }

    // Status is the 5th cell (employee, reason, submitted, LWD, status, actions).
    await expect(
      hrRow.locator('td').nth(4),
      'resignation status did not become Accepted after HR approved it'
    )
      .toContainText('Accepted', { timeout: 25000 })
      .catch(error => {
        issues.push(`resignations: ${String(error).split('\n')[0]}`);
      });

    const leaverId = await employeeIdFor(LEAVER.email);
    if (leaverId) {
      const record = await db(() =>
        prisma.resignation.findUnique({
          where: { employeeId: leaverId },
          select: { status: true, reason: true, clearances: { select: { id: true } } },
        })
      );
      if (record.ok && record.value) {
        const row = record.value as { status: string; clearances?: unknown[] };
        if (row.status !== 'ACCEPTED') {
          issues.push(`resignations: persisted status is ${row.status}, expected ACCEPTED`);
        }
        if (!row.clearances?.length) {
          issues.push('resignations: no exit clearances were created for the resignation');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN clears the exit checklist, runs the exit interview and closes offboarding', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);

    // --- Clearances. ---
    await visitPage(page, '/offboarding/clearances', issues, 'Exit Clearances');
    await auditControls(page, 'HR_ADMIN /offboarding/clearances');

    const clearanceRow = page.getByRole('row').filter({ hasText: LEAVER.employeeCode }).first();
    if (!(await isPresent(clearanceRow))) {
      issues.push(`clearances: no clearance row for ${LEAVER.employeeCode}`);
    } else {
      // Structured items panel: empty add is validated with a toast.
      if (
        await clickGuarded(
          clearanceRow.getByRole('button', { name: /Expand items/i }),
          'clearances: expand items',
          issues
        )
      ) {
        await page.waitForTimeout(1000);
        const addItem = page.getByRole('button', { name: 'Add item', exact: true }).first();
        await probeEmptySubmit(
          page,
          watcher,
          addItem,
          'clearances: add item',
          /\/exit-clearances\/[^/]+\/items$/
        );
        await fillGuarded(
          page.getByPlaceholder('Description', { exact: true }).first(),
          CLEARANCE_ITEM_DESCRIPTION,
          'clearances: item description',
          issues
        );
        await fillGuarded(
          page.getByPlaceholder('Reference ID (asset / account)').first(),
          `E2E-RBAC-ASSET-${STAMP}`,
          'clearances: item reference',
          issues
        );
        await clickGuarded(addItem, 'clearances: add item (valid)', issues);
        await expect(
          page.getByText(CLEARANCE_ITEM_DESCRIPTION, { exact: false }).first(),
          'the added clearance item never appeared in the items table'
        )
          .toBeVisible({ timeout: 25000 })
          .catch(error => {
            issues.push(`clearances: ${String(error).split('\n')[0]}`);
          });
      }

      await selectOptionContaining(clearanceRow, 'Cleared', 'clearances: status', issues);
      await fillGuarded(
        clearanceRow.locator('textarea').first(),
        CLEARANCE_REMARKS,
        'clearances: remarks',
        issues
      );
      await clickGuarded(
        clearanceRow.getByRole('button', { name: 'Save', exact: true }),
        'clearances: save clearance',
        issues
      );
      // Status is the 4th cell (employee, LWD, department, status, remarks, actions).
      // Asserting the cell rather than the row avoids matching the <option> text
      // inside the row's own status <select>.
      await expect(
        clearanceRow.locator('td').nth(3),
        'clearance status did not become Cleared after saving'
      )
        .toContainText('Cleared', { timeout: 25000 })
        .catch(error => {
          issues.push(`clearances: ${String(error).split('\n')[0]}`);
        });
    }

    // --- Exit interview: schedule, then conduct. ---
    await visitPage(page, '/offboarding/exit-interviews', issues, 'Exit Interviews');
    await auditControls(page, 'HR_ADMIN /offboarding/exit-interviews');

    const alreadyScheduled = await isPresent(
      page.getByText(LEAVER.employeeCode, { exact: false })
    );
    if (!alreadyScheduled) {
      if (
        await clickGuarded(
          page.getByRole('button', { name: 'Schedule Interview', exact: true }),
          'exit interviews: Schedule Interview',
          issues
        )
      ) {
        await expect(
          page.getByRole('heading', { name: 'Schedule Exit Interview' }),
          'schedule exit interview dialog never opened'
        )
          .toBeVisible({ timeout: 20000 })
          .catch(error => {
            issues.push(`exit interviews: ${String(error).split('\n')[0]}`);
          });
        await auditControls(page, 'HR_ADMIN /offboarding/exit-interviews (schedule dialog)');

        const dialog = page.locator('div.fixed.inset-0').last();
        await selectOptionContaining(
          dialog,
          LEAVER.employeeCode,
          'exit interviews: resignation',
          issues
        );
        const scheduledAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 16);
        await fillGuarded(
          dialog.locator('input[type="datetime-local"]'),
          scheduledAt,
          'exit interviews: scheduled date',
          issues
        );
        await selectOptionContaining(
          dialog,
          HR.employeeCode,
          'exit interviews: interviewer',
          issues
        );
        await clickGuarded(
          dialog.getByRole('button', { name: 'Schedule', exact: true }),
          'exit interviews: submit schedule',
          issues
        );
        await page.waitForTimeout(3000);
      }
    }

    await expect(
      page.getByText(LEAVER.employeeCode, { exact: false }).first(),
      'the scheduled exit interview never appeared in the list'
    )
      .toBeVisible({ timeout: 25000 })
      .catch(error => {
        issues.push(`exit interviews: ${String(error).split('\n')[0]}`);
      });

    if (
      await clickGuarded(
        page.getByRole('button', { name: 'Conduct Interview', exact: true }),
        'exit interviews: Conduct Interview',
        issues
      )
    ) {
      await expect(
        page.getByRole('heading', { name: 'Conduct Exit Interview' }),
        'conduct exit interview dialog never opened'
      )
        .toBeVisible({ timeout: 20000 })
        .catch(error => {
          issues.push(`exit interviews: ${String(error).split('\n')[0]}`);
        });
      await auditControls(page, 'HR_ADMIN /offboarding/exit-interviews (conduct dialog)');

      const conductDialog = page.locator('div.fixed.inset-0').last();
      await fillGuarded(
        conductDialog.locator('textarea').first(),
        INTERVIEW_NOTES,
        'exit interviews: interview notes',
        issues
      );
      await clickGuarded(
        conductDialog.getByRole('button', { name: 'Submit Interview', exact: true }),
        'exit interviews: submit interview',
        issues
      );
      // A conducted interview swaps its card action to "View Details".
      await expect(
        page.getByRole('button', { name: 'View Details' }).first(),
        'the exit interview card never moved to its conducted state'
      )
        .toBeVisible({ timeout: 25000 })
        .catch(error => {
          issues.push(`exit interviews: ${String(error).split('\n')[0]}`);
        });
    }

    // --- Exit documents: generated on approval, then generate + deliver one. ---
    await visitPage(page, '/offboarding/documents', issues, 'Exit Documents');
    await auditControls(page, 'HR_ADMIN /offboarding/documents');

    const documentRow = page.getByRole('row').filter({ hasText: LEAVER.employeeCode }).first();
    if (!(await isPresent(documentRow))) {
      issues.push(
        `exit documents: approving the resignation created no exit documents for ${LEAVER.employeeCode}`
      );
    } else if (
      await clickGuarded(
        documentRow.getByRole('button', { name: 'Generate PDF', exact: true }),
        'exit documents: Generate PDF',
        issues
      )
    ) {
      await page.waitForTimeout(4000);
      const deliveryInput = documentRow.locator('input[type="text"]').first();
      if (await isPresent(deliveryInput)) {
        await fillGuarded(
          deliveryInput,
          DELIVERY_CHANNEL,
          'exit documents: delivery channel',
          issues
        );
        await clickGuarded(
          documentRow.getByRole('button', { name: 'Mark Delivered', exact: true }),
          'exit documents: Mark Delivered',
          issues
        );
        await page.waitForTimeout(2500);
      } else {
        issues.push('exit documents: generated document exposes no delivery controls');
      }
    }

    // --- Alumni: the approval creates the profile; send one communication. ---
    await visitPage(page, '/offboarding/alumni', issues, 'Alumni Network');
    await auditControls(page, 'HR_ADMIN /offboarding/alumni');

    const alumniRow = page.getByRole('row').filter({ hasText: LEAVER.employeeCode }).first();
    if (!(await isPresent(alumniRow))) {
      issues.push(
        `alumni: approving the resignation created no alumni profile for ${LEAVER.employeeCode}`
      );
    } else if (
      await clickGuarded(
        alumniRow.getByRole('button', { name: 'Communicate', exact: true }),
        'alumni: Communicate',
        issues
      )
    ) {
      await expect(
        page.getByRole('heading', { name: 'Send Alumni Communication' }),
        'alumni communication dialog never opened'
      )
        .toBeVisible({ timeout: 20000 })
        .catch(error => {
          issues.push(`alumni: ${String(error).split('\n')[0]}`);
        });
      await auditControls(page, 'HR_ADMIN /offboarding/alumni (communication dialog)');

      const alumniDialog = page.locator('div.fixed.inset-0').last();
      const send = alumniDialog.getByRole('button', { name: 'Send', exact: true });
      const disabledWhenEmpty = await send
        .first()
        .isDisabled()
        .catch(() => false);
      if (!disabledWhenEmpty) {
        await probeEmptySubmit(
          page,
          watcher,
          send,
          'alumni: send communication',
          /\/alumni\/[^/]+\/communications$/
        );
      }
      await fillGuarded(
        alumniDialog.getByPlaceholder('Subject'),
        ALUMNI_SUBJECT,
        'alumni: subject',
        issues
      );
      await fillGuarded(
        alumniDialog.getByPlaceholder('Message'),
        ALUMNI_MESSAGE,
        'alumni: message',
        issues
      );
      await clickGuarded(send, 'alumni: send communication', issues);
      await page.waitForTimeout(3000);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('onboarding + offboarding: accessible labelling', () => {
  // Reported separately so a11y findings cannot abort the serial workflow chain
  // above and hide the functional findings the later steps exist to surface.
  test('every visible control on the module pages exposes an accessible name', async () => {
    expect(presentationIssues, presentationIssues.join('\n')).toEqual([]);
  });
});
