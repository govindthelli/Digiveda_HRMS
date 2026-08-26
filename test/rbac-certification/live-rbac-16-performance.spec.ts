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

/**
 * Module 16 - performance management.
 *
 * Drives the module's real transitions end to end against the live stack:
 *   MANAGER writes a SMART goal for a direct report and approves it ->
 *   the report sees it at /performance/my-goals and records progress ->
 *   HR_ADMIN opens a review cycle and initiates reviews ->
 *   the MANAGER files their own self-assessment at /performance/my-review and
 *   the manager assessment for the report at /performance/reviews ->
 *   the report opens /performance/my-review ->
 *   a 1-on-1 is scheduled with an action item that is then completed ->
 *   a 360 cycle is opened and a reviewer request is raised ->
 *   continuous feedback is sent to the report.
 *
 * Everything created is prefixed `E2E RBAC ` so it is greppable in the dev
 * database. The spec is a *findings collector*: locator drift must not fail a
 * step, so every interaction is guarded and every problem is pushed onto an
 * `issues` array that is asserted at the end of the test.
 */

const STAMP = Date.now().toString(36).toUpperCase();

const GOAL_TITLE = `E2E RBAC Goal ${STAMP}`;
const GOAL_DESCRIPTION = `E2E RBAC SMART goal description for ${STAMP}: ship the certification harness.`;
const GOAL_UNIT = 'pts';
const GOAL_TARGET = '100';
const GOAL_PROGRESS_VALUE = '40';
const PROGRESS_NOTE = `E2E RBAC progress note ${STAMP}`;

const SELF_GOAL_TITLE = `E2E RBAC Self Goal ${STAMP}`;
const SELF_GOAL_DESCRIPTION = `E2E RBAC self-service goal description ${STAMP} raised from My Goals.`;

const CYCLE_NAME = `E2E RBAC Cycle ${STAMP}`;
const CYCLE_DESCRIPTION = `E2E RBAC review cycle ${STAMP}`;
const CYCLE_COMPETENCY = `E2E RBAC Quality ${STAMP}`;
const CYCLE_COMPETENCY_LINE = `${CYCLE_COMPETENCY}|E2ERBACQUALITY|Delivers high quality work`;

const SELF_ASSESSMENT_TEXT = `E2E RBAC self-assessment ${STAMP}: delivered the live certification sweep.`;
const MANAGER_ASSESSMENT_TEXT = `E2E RBAC manager assessment ${STAMP}: consistently meets expectations.`;
const MANAGER_STRENGTHS = `E2E RBAC strength ${STAMP}`;
const MANAGER_DEVELOPMENT = `E2E RBAC development area ${STAMP}`;

const MEETING_TITLE = `E2E RBAC 1-on-1 ${STAMP}`;
const MEETING_LOCATION = `E2E RBAC Room ${STAMP}`;
const MEETING_AGENDA = `E2E RBAC agenda ${STAMP}`;
const ACTION_ITEM_TITLE = `E2E RBAC Action ${STAMP}`;

const CYCLE_360_NAME = `E2E RBAC 360 Cycle ${STAMP}`;
const QUESTION_TEXT = `E2E RBAC how effectively did this person collaborate? ${STAMP}`;

const FEEDBACK_TITLE = `E2E RBAC Feedback ${STAMP}`;
const FEEDBACK_BODY = `E2E RBAC feedback content ${STAMP}: excellent ownership of the release.`;

/** Writes goals/reviews/1-on-1s for a direct report. */
const MANAGER = accountByEmail('eng.manager@local.hrms');
/** EMP-0012 reports to EMP-0005, so the manager owns every approval on their records. */
const REPORT = accountByEmail('qa.engineer@local.hrms');
/** A third employee, used as the 360 reviewer so subject != reviewer. */
const PEER = accountByEmail('employee2@local.hrms');
/** Owns review-cycle configuration and the 360 cycle. */
const HR = accountByEmail('hr.admin@local.hrms');

const MODULE_ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: '/performance', heading: 'Goals Management' },
  { path: '/performance/goals', heading: 'Goals Management' },
  { path: '/performance/my-goals', heading: 'My Goals' },
  { path: '/performance/reviews', heading: 'Performance Reviews' },
  { path: '/performance/my-review', heading: 'My Review' },
  { path: '/performance/feedback', heading: 'Continuous Feedback' },
  { path: '/performance/360-feedback', heading: '360-Degree Feedback' },
  { path: '/performance/one-on-ones', heading: '1-on-1 Meetings' },
  { path: '/performance/pip', heading: 'Performance Improvement Plan (PIP)' },
  { path: '/performance/succession', heading: 'Succession Planning' },
  { path: '/performance/talent-matrix', heading: 'Talent Matrix' },
];

const MATRIX_ROLES: ReadonlyArray<LocalSeedRoleCode> = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'L&D_MANAGER',
  'FINANCE_ADMIN',
];

/**
 * Accessible-label findings are collected across every test and asserted in a
 * separate describe at the end of the file. They are real findings, but they are
 * a presentation problem: failing the serial workflow chain on them would hide
 * the functional findings the later steps exist to surface.
 */
const presentationIssues: string[] = [];

/** Ids discovered by earlier tests and consumed by later ones in the chain. */
const state: {
  dbAvailable: boolean;
  managerEmployeeId: string | null;
  reportEmployeeId: string | null;
  peerEmployeeId: string | null;
  goalId: string | null;
  reviewCycleId: string | null;
  reportReviewId: string | null;
  managerReviewId: string | null;
  meetingId: string | null;
  cycle360Id: string | null;
} = {
  dbAvailable: false,
  managerEmployeeId: null,
  reportEmployeeId: null,
  peerEmployeeId: null,
  goalId: null,
  reviewCycleId: null,
  reportReviewId: null,
  managerReviewId: null,
  meetingId: null,
  cycle360Id: null,
};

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
    // <PageHeader>: /performance/my-review in particular used to render an
    // untitled card for a user with no review, which reads as a broken page.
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
 * Pick an <option> by a substring of its text and select it by value, so a
 * label-format change ("Name (CODE)" vs "Name") cannot break the step.
 */
async function selectOptionContaining(
  select: Locator,
  needle: string,
  label: string,
  issues: string[]
): Promise<boolean> {
  if (!(await isPresent(select))) {
    issues.push(`${label}: select not present`);
    return false;
  }
  const value = await select
    .first()
    .locator('option', { hasText: needle })
    .first()
    .getAttribute('value')
    .catch(() => null);
  if (!value) {
    issues.push(`${label}: no option matching "${needle}"`);
    return false;
  }
  return select
    .first()
    .selectOption(value, { timeout: 20000 })
    .then(() => true)
    .catch(error => {
      issues.push(`${label}: selectOption failed - ${String(error).split('\n')[0]}`);
      return false;
    });
}

/**
 * These pages render every section as a card whose first child is its heading,
 * so the heading's parent element is the card. Scoping to the card keeps generic
 * field labels ("Title", "Name", "Employee") unambiguous across a long page.
 */
function cardFor(page: Page, heading: string, level: 2 | 3 = 2): Locator {
  return page
    .getByRole('heading', { name: heading, exact: true, level })
    .locator('xpath=..')
    .first();
}

/** Field inside a wrapping <label>, located by the label's visible text. */
function labelledField(
  scope: Locator,
  label: string,
  control: 'input' | 'textarea' | 'select'
): Locator {
  return scope.locator(`label:has-text("${label}") ${control}`).first();
}

/** A <select> identified by one of the options it renders. */
function selectWithOption(scope: Locator, optionText: string): Locator {
  return scope.locator(`select:has(option:text-is("${optionText}"))`);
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
  const status = await page
    .getByRole('status')
    .first()
    .innerText({ timeout: 2500 })
    .catch(() => '');
  if (status.trim()) return status.replace(/\s+/g, ' ').trim();
  const alert = await page
    .getByRole('alert')
    .first()
    .innerText({ timeout: 1500 })
    .catch(() => '');
  return alert.replace(/\s+/g, ' ').trim();
}

/**
 * Submit a create form with its required fields blank and report what the
 * product did. A form that silently does nothing, or that reaches the API and
 * 5xxs, is a bug; native validation, an inline/toast error, or a submit button
 * that stays disabled until the required fields are filled is correct.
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

  // A submit that stays disabled IS this form's required-field validation.
  const disabled = await submit
    .first()
    .isDisabled({ timeout: 5000 })
    .catch(() => false);
  if (disabled) return;

  let wrote = false;
  const onRequest = (request: { method: () => string; url: () => string }) => {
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

/** Prisma is best effort: a missing DIRECT_URL must not manufacture findings. */
async function db<T>(query: () => Promise<T>): Promise<T | null> {
  return query().catch(() => null);
}

/** Poll a row until it satisfies `predicate` (mutations settle asynchronously). */
async function waitForRow<T>(
  query: () => Promise<T | null>,
  predicate: (row: T) => boolean,
  timeoutMs = 12000
): Promise<T | null> {
  if (!state.dbAvailable) return null;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const last = (await db(query)) as T | null;
    if (last && predicate(last)) return last;
    if (Date.now() >= deadline) return last;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

async function employeeIdFor(email: string): Promise<string | null> {
  const user = await db(() =>
    prisma.user.findFirst({
      where: { email },
      select: { employee: { select: { id: true } } },
    })
  );
  return (user as { employee?: { id?: string } } | null)?.employee?.id ?? null;
}

test.beforeAll(async () => {
  state.dbAvailable = (await db(() => prisma.employee.count())) !== null;
  if (!state.dbAvailable) return;

  state.managerEmployeeId = await employeeIdFor(MANAGER.email);
  state.reportEmployeeId = await employeeIdFor(REPORT.email);
  state.peerEmployeeId = await employeeIdFor(PEER.email);

  // Best-effort hygiene so repeated runs do not accumulate identical fixtures.
  // Every record this spec writes carries the run STAMP, so a failure here can
  // never make the current run ambiguous.
  await db(() => prisma.goal.deleteMany({ where: { title: { startsWith: 'E2E RBAC ' } } }));
  await db(() =>
    prisma.oneOnOneMeeting.deleteMany({ where: { title: { startsWith: 'E2E RBAC ' } } })
  );
  await db(() => prisma.feedback.deleteMany({ where: { title: { startsWith: 'E2E RBAC ' } } }));
});

test.describe('performance: role matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test('every performance route is reachable exactly by the roles that own it', async ({
    page,
  }) => {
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
        path.join(reportDir, 'performance-matrix.json'),
        JSON.stringify(results, null, 2)
      );
    } catch {
      // The report is a convenience artifact; never fail the run over it.
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: goal workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test('MANAGER writes a SMART goal for a direct report and approves it', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await visitPage(page, '/performance/goals', issues, 'Goals Management');
    await auditControls(page, 'MANAGER /performance/goals');

    // The header action toggles the create card; it is the first "Create Goal"
    // in the DOM, the card's own submit is the second.
    const openForm = page.getByRole('button', { name: 'Create Goal', exact: true }).first();
    if (!(await clickGuarded(openForm, 'goals: Create Goal (header)', issues))) {
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const createCard = cardFor(page, 'Create Goal', 2);
    await createCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('goals: create card never rendered');
    });
    await auditControls(page, 'MANAGER /performance/goals (create form open)');

    const submit = createCard.getByRole('button', { name: 'Create Goal', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'goals: create goal', /\/goals$/);

    await selectOptionContaining(
      selectWithOption(createCard, 'Select employee'),
      REPORT.employeeCode,
      'goals: employee',
      issues
    );
    // KPI is metric-driven, so the form sends metricType/targetValue/unit and the
    // report receives a goal whose progress bar is actually meaningful.
    await selectOptionContaining(selectWithOption(createCard, 'OKR'), 'KPI', 'goals: type', issues);
    await fillGuarded(
      labelledField(createCard, 'Title', 'input'),
      GOAL_TITLE,
      'goals: title',
      issues
    );
    await fillGuarded(
      labelledField(createCard, 'SMART Description', 'textarea'),
      GOAL_DESCRIPTION,
      'goals: description',
      issues
    );
    await selectOptionContaining(
      selectWithOption(createCard, 'Critical'),
      'High',
      'goals: priority',
      issues
    );
    await fillGuarded(
      labelledField(createCard, 'Target Value', 'input'),
      GOAL_TARGET,
      'goals: target value',
      issues
    );
    await fillGuarded(labelledField(createCard, 'Unit', 'input'), GOAL_UNIT, 'goals: unit', issues);

    if (await clickGuarded(submit, 'goals: submit create goal', issues)) {
      await expect(
        page.getByText(GOAL_TITLE, { exact: false }).first(),
        `created goal "${GOAL_TITLE}" never appeared on the goals page`
      )
        .toBeVisible({ timeout: 25000 })
        .catch(error => {
          issues.push(`goals: ${String(error).split('\n')[0]}`);
        });
    }

    const persisted = await waitForRow<{ id: string; status: string; employeeId: string }>(
      () =>
        prisma.goal.findFirst({
          where: { title: GOAL_TITLE },
          select: { id: true, status: true, employeeId: true },
        }),
      row => Boolean(row?.id)
    );
    if (state.dbAvailable) {
      if (!persisted) {
        issues.push(`goals: no Goal row named "${GOAL_TITLE}" was persisted`);
      } else {
        state.goalId = persisted.id;
        if (state.reportEmployeeId && persisted.employeeId !== state.reportEmployeeId) {
          issues.push(
            `goals: goal was created for ${persisted.employeeId}, expected the direct report ${state.reportEmployeeId}`
          );
        }
        if (persisted.status !== 'DRAFT') {
          issues.push(`goals: new goal status is ${persisted.status}, expected DRAFT`);
        }
      }
    }

    // DRAFT -> ACTIVE, driven by the report's own reporting manager.
    await fillGuarded(
      page.getByPlaceholder('Search goals or employees'),
      GOAL_TITLE,
      'goals: search',
      issues
    );
    await page.waitForTimeout(1000);
    const goalRow = page.getByRole('row').filter({ hasText: GOAL_TITLE }).first();
    if (await clickGuarded(goalRow.getByRole('button', { name: 'View' }), 'goals: View', issues)) {
      const approve = page.getByRole('button', { name: 'Approve Goal', exact: true });
      await approve.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('goals: detail panel never rendered an Approve Goal control');
      });
      if (await clickGuarded(approve, 'goals: Approve Goal', issues)) {
        const approved = await waitForRow<{ status: string }>(
          () =>
            state.goalId
              ? prisma.goal.findUnique({ where: { id: state.goalId }, select: { status: true } })
              : Promise.resolve(null),
          row => row?.status === 'ACTIVE'
        );
        if (state.dbAvailable && approved && approved.status !== 'ACTIVE') {
          issues.push(`goals: approved goal is still ${approved.status}, expected ACTIVE`);
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('the direct report sees the goal in My Goals and records progress', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, REPORT.email, REPORT.password);
    await visitPage(page, '/performance/my-goals', issues, 'My Goals');
    await auditControls(page, 'EMPLOYEE /performance/my-goals');

    // Self-service create form: empty submit first, then a valid one.
    if (
      await clickGuarded(
        page.getByRole('button', { name: 'Add Goal' }),
        'my-goals: Add Goal',
        issues
      )
    ) {
      const createCard = cardFor(page, 'Create Goal', 2);
      await createCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('my-goals: create card never rendered');
      });
      await auditControls(page, 'EMPLOYEE /performance/my-goals (create form open)');

      const submit = createCard.getByRole('button', { name: 'Create Goal', exact: true });
      await probeEmptySubmit(page, watcher, submit, 'my-goals: create goal', /\/goals$/);

      await fillGuarded(
        createCard.getByPlaceholder('Goal title'),
        SELF_GOAL_TITLE,
        'my-goals: title',
        issues
      );
      await fillGuarded(
        createCard.getByPlaceholder('Description (optional)'),
        SELF_GOAL_DESCRIPTION,
        'my-goals: description',
        issues
      );
      if (await clickGuarded(submit, 'my-goals: submit create goal', issues)) {
        await expect(
          page.getByText(SELF_GOAL_TITLE, { exact: false }).first(),
          `self-created goal "${SELF_GOAL_TITLE}" never appeared in My Goals`
        )
          .toBeVisible({ timeout: 25000 })
          .catch(error => {
            issues.push(`my-goals: ${String(error).split('\n')[0]}`);
          });
      }
    }

    // The manager-assigned goal must be visible to the employee who owns it.
    const goalCard = page
      .locator('div.rounded-xl')
      .filter({ has: page.getByRole('heading', { name: GOAL_TITLE, exact: true }) })
      .first();
    if (!(await isPresent(goalCard))) {
      issues.push(
        `my-goals: the manager-assigned goal "${GOAL_TITLE}" is not visible to its owner`
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    if (
      await clickGuarded(
        goalCard.getByRole('button', { name: 'Update Progress' }),
        'my-goals: Update Progress',
        issues
      )
    ) {
      await fillGuarded(
        goalCard.getByPlaceholder('New value'),
        GOAL_PROGRESS_VALUE,
        'my-goals: new value',
        issues
      );
      await fillGuarded(
        goalCard.getByPlaceholder('Notes (optional)'),
        PROGRESS_NOTE,
        'my-goals: progress notes',
        issues
      );
      if (
        await clickGuarded(
          goalCard.getByRole('button', { name: 'Save Progress' }),
          'my-goals: Save Progress',
          issues
        )
      ) {
        await page.waitForTimeout(2500);
        const cardText = (await goalCard.innerText().catch(() => '')).replace(/\s+/g, ' ');
        // targetValue/currentValue are Decimal columns: accept "40 / 100" and
        // "40.0000 / 100.0000" alike, so number formatting is not a finding.
        const progressShown = new RegExp(
          `\\b${GOAL_PROGRESS_VALUE}(\\.0+)?\\s*/\\s*${GOAL_TARGET}(\\.0+)?\\b`
        ).test(cardText);
        if (!progressShown) {
          issues.push(
            `my-goals: progress card still reads "${cardText.slice(0, 160)}" after saving ${GOAL_PROGRESS_VALUE}/${GOAL_TARGET}`
          );
        }

        const progressRow = await waitForRow<{ id: string }>(
          () =>
            state.goalId
              ? prisma.goalProgress.findFirst({
                  where: { goalId: state.goalId, notes: PROGRESS_NOTE },
                  select: { id: true },
                })
              : Promise.resolve(null),
          row => Boolean(row?.id)
        );
        if (state.dbAvailable && state.goalId && !progressRow) {
          issues.push('my-goals: no GoalProgress row was persisted for the saved update');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: review cycle workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test('HR_ADMIN creates a review cycle and initiates reviews', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/performance/reviews', issues, 'Performance Reviews');
    await auditControls(page, 'HR_ADMIN /performance/reviews');

    const createCard = cardFor(page, 'Create Review Cycle', 2);
    await createCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('reviews: create-cycle card never rendered');
    });

    const submit = createCard.getByRole('button', { name: 'Create Cycle', exact: true });
    await probeEmptySubmit(
      page,
      watcher,
      submit,
      'reviews: create cycle',
      /\/performance-reviews\/cycles$/
    );

    await fillGuarded(
      labelledField(createCard, 'Name', 'input'),
      CYCLE_NAME,
      'reviews: cycle name',
      issues
    );
    await fillGuarded(
      labelledField(createCard, 'Description', 'input'),
      CYCLE_DESCRIPTION,
      'reviews: cycle description',
      issues
    );
    // One competency, so the initiated reviews carry competency rows - that is
    // what makes the self-assessment screen render its per-competency inputs.
    await fillGuarded(
      createCard.getByPlaceholder('Leadership|LEADERSHIP|Leads teams and decisions'),
      CYCLE_COMPETENCY_LINE,
      'reviews: competencies',
      issues
    );

    if (!(await clickGuarded(submit, 'reviews: submit create cycle', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const cycleButton = page.getByRole('button', { name: new RegExp(CYCLE_NAME) }).first();
    await expect(cycleButton, `created cycle "${CYCLE_NAME}" never appeared in the Cycles list`)
      .toBeVisible({ timeout: 25000 })
      .catch(error => {
        issues.push(`reviews: ${String(error).split('\n')[0]}`);
      });

    const cycleRow = await waitForRow<{ id: string }>(
      () => prisma.reviewCycle.findFirst({ where: { name: CYCLE_NAME }, select: { id: true } }),
      row => Boolean(row?.id)
    );
    if (state.dbAvailable) {
      if (!cycleRow) issues.push(`reviews: no ReviewCycle row named "${CYCLE_NAME}" was persisted`);
      else state.reviewCycleId = cycleRow.id;
    }

    // Initiate reviews for the report and for the manager, who owns a review of
    // their own - that gives the self-assessment step an actor whose role is
    // also allowed to read a review detail.
    if (await clickGuarded(cycleButton, 'reviews: select cycle', issues)) {
      await page
        .getByRole('heading', { name: 'Initiate Reviews', exact: true })
        .waitFor({ state: 'visible', timeout: 20000 })
        .catch(() => issues.push('reviews: Initiate Reviews section never rendered'));

      for (const account of [REPORT, MANAGER]) {
        const checkbox = page
          .locator('label')
          .filter({ hasText: account.employeeCode })
          .first()
          .getByRole('checkbox');
        if (!(await isPresent(checkbox))) {
          issues.push(`reviews: no initiate checkbox for ${account.employeeCode}`);
          continue;
        }
        await checkbox
          .check({ timeout: 20000 })
          .catch(error =>
            issues.push(
              `reviews: could not tick ${account.employeeCode} - ${String(error).split('\n')[0]}`
            )
          );
      }

      if (
        await clickGuarded(
          page.getByRole('button', { name: 'Initiate Reviews', exact: true }),
          'reviews: Initiate Reviews',
          issues
        )
      ) {
        await page.waitForTimeout(3000);

        const targets: Array<{
          account: typeof REPORT;
          employeeId: string | null;
          key: 'reportReviewId' | 'managerReviewId';
        }> = [
          { account: REPORT, employeeId: state.reportEmployeeId, key: 'reportReviewId' },
          { account: MANAGER, employeeId: state.managerEmployeeId, key: 'managerReviewId' },
        ];
        for (const target of targets) {
          const employeeId = target.employeeId;
          const review = await waitForRow<{ id: string }>(
            () =>
              state.reviewCycleId && employeeId
                ? prisma.performanceReview.findFirst({
                    where: { reviewCycleId: state.reviewCycleId, employeeId },
                    select: { id: true },
                  })
                : Promise.resolve(null),
            row => Boolean(row?.id)
          );
          if (state.dbAvailable && state.reviewCycleId && employeeId) {
            if (!review) {
              issues.push(
                `reviews: no PerformanceReview was initiated for ${target.account.employeeCode}`
              );
            } else {
              state[target.key] = review.id;
            }
          }
        }

        const mainText = (await page.locator('main').innerText().catch(() => '')).replace(
          /\s+/g,
          ' '
        );
        if (!mainText.includes(REPORT.employeeCode)) {
          issues.push(
            `reviews: the initiated review for ${REPORT.employeeCode} is not listed in the reviews table`
          );
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('MANAGER files a self-assessment and the report manager assessment', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);

    // --- the manager's own self-assessment --------------------------------
    await visitPage(page, '/performance/my-review', issues, 'My Review');
    await auditControls(page, 'MANAGER /performance/my-review');

    const cycleTab = page.getByRole('button', { name: CYCLE_NAME, exact: true }).first();
    if (await clickGuarded(cycleTab, 'my-review: select cycle', issues)) {
      await page.waitForTimeout(2000);
      const selfText = page.getByPlaceholder(
        'Describe achievements, challenges, and growth areas...'
      );
      if (!(await isPresent(selfText))) {
        issues.push('my-review: the self-assessment editor never rendered for the review owner');
      } else {
        await fillGuarded(selfText, SELF_ASSESSMENT_TEXT, 'my-review: self assessment', issues);
        const assessmentCard = cardFor(page, 'Self-Assessment', 2);
        await fillGuarded(
          labelledField(assessmentCard, 'Overall Rating', 'input'),
          '4',
          'my-review: overall rating',
          issues
        );
        const competencyComment = labelledField(assessmentCard, 'Comments', 'input');
        if (await isPresent(competencyComment)) {
          await fillGuarded(
            competencyComment,
            `E2E RBAC competency comment ${STAMP}`,
            'my-review: competency comment',
            issues
          );
        } else {
          issues.push(
            `my-review: the cycle declared competency "${CYCLE_COMPETENCY}" but no competency rating fields rendered`
          );
        }

        if (
          await clickGuarded(
            page.getByRole('button', { name: 'Submit Self-Assessment', exact: true }),
            'my-review: Submit Self-Assessment',
            issues
          )
        ) {
          const saved = await waitForRow<{ selfAssessment: string | null; status: string }>(
            () =>
              state.managerReviewId
                ? prisma.performanceReview.findUnique({
                    where: { id: state.managerReviewId },
                    select: { selfAssessment: true, status: true },
                  })
                : Promise.resolve(null),
            row => row?.selfAssessment === SELF_ASSESSMENT_TEXT
          );
          if (state.dbAvailable && state.managerReviewId) {
            if (!saved || saved.selfAssessment !== SELF_ASSESSMENT_TEXT) {
              issues.push('my-review: the submitted self-assessment was not persisted');
            } else if (saved.status !== 'SELF_ASSESSMENT') {
              issues.push(
                `my-review: review status is ${saved.status} after self-assessment, expected SELF_ASSESSMENT`
              );
            }
          }
        }
      }
    }

    // --- the manager assessment on the report's review ---------------------
    await visitPage(page, '/performance/reviews', issues, 'Performance Reviews');
    await auditControls(page, 'MANAGER /performance/reviews');

    const cycleButton = page.getByRole('button', { name: new RegExp(CYCLE_NAME) }).first();
    if (!(await clickGuarded(cycleButton, 'reviews: select cycle as manager', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await page.waitForTimeout(2000);

    const reviewRow = page.getByRole('row').filter({ hasText: REPORT.employeeCode }).first();
    if (
      !(await clickGuarded(
        reviewRow.getByRole('button', { name: 'Manage', exact: true }),
        'reviews: Manage report review',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const managerCard = cardFor(page, 'Manager Assessment', 3);
    await managerCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('reviews: Manager Assessment panel never rendered');
    });
    await auditControls(page, 'MANAGER /performance/reviews (review selected)');

    await fillGuarded(
      managerCard.getByPlaceholder('Manager assessment'),
      MANAGER_ASSESSMENT_TEXT,
      'reviews: manager assessment',
      issues
    );
    await fillGuarded(
      labelledField(managerCard, 'Rating', 'input'),
      '4',
      'reviews: manager rating',
      issues
    );
    await fillGuarded(
      managerCard.getByPlaceholder('Development areas, one per line'),
      MANAGER_DEVELOPMENT,
      'reviews: development areas',
      issues
    );
    await fillGuarded(
      managerCard.getByPlaceholder('Strengths, one per line'),
      MANAGER_STRENGTHS,
      'reviews: strengths',
      issues
    );

    if (
      await clickGuarded(
        managerCard.getByRole('button', { name: 'Submit Manager Assessment', exact: true }),
        'reviews: Submit Manager Assessment',
        issues
      )
    ) {
      const saved = await waitForRow<{ managerAssessment: string | null; status: string }>(
        () =>
          state.reportReviewId
            ? prisma.performanceReview.findUnique({
                where: { id: state.reportReviewId },
                select: { managerAssessment: true, status: true },
              })
            : Promise.resolve(null),
        row => row?.managerAssessment === MANAGER_ASSESSMENT_TEXT
      );
      if (
        state.dbAvailable &&
        state.reportReviewId &&
        (!saved || saved.managerAssessment !== MANAGER_ASSESSMENT_TEXT)
      ) {
        issues.push('reviews: the submitted manager assessment was not persisted');
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('the direct report opens their initiated review at /performance/my-review', async ({
    page,
  }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, REPORT.email, REPORT.password);
    // The empty state used to render with no <h1>; visitPage asserts one exists
    // whether or not this employee has a review.
    await visitPage(page, '/performance/my-review', issues, 'My Review');
    await auditControls(page, 'EMPLOYEE /performance/my-review');

    const cycleTab = page.getByRole('button', { name: CYCLE_NAME, exact: true }).first();
    if (!(await isPresent(cycleTab))) {
      issues.push(
        `my-review: the review initiated in cycle "${CYCLE_NAME}" is not offered to its owner`
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await clickGuarded(cycleTab, 'my-review: select cycle', issues);
    await page.waitForTimeout(2500);

    const selfText = page.getByPlaceholder(
      'Describe achievements, challenges, and growth areas...'
    );
    if (!(await isPresent(selfText))) {
      const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ');
      issues.push(
        `my-review: the review owner cannot open their own review - the self-assessment editor never rendered (page reads "${mainText.slice(0, 200)}")`
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await fillGuarded(
      selfText,
      `${SELF_ASSESSMENT_TEXT} (report)`,
      'my-review: self assessment',
      issues
    );
    if (
      await clickGuarded(
        page.getByRole('button', { name: 'Submit Self-Assessment', exact: true }),
        'my-review: Submit Self-Assessment',
        issues
      )
    ) {
      const saved = await waitForRow<{ selfAssessment: string | null }>(
        () =>
          state.reportReviewId
            ? prisma.performanceReview.findUnique({
                where: { id: state.reportReviewId },
                select: { selfAssessment: true },
              })
            : Promise.resolve(null),
        row => Boolean(row?.selfAssessment)
      );
      if (state.dbAvailable && state.reportReviewId && !saved?.selfAssessment) {
        issues.push('my-review: the report self-assessment was not persisted');
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: 1-on-1 workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test('MANAGER schedules a 1-on-1 and closes an action item', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await visitPage(page, '/performance/one-on-ones', issues, '1-on-1 Meetings');
    await auditControls(page, 'MANAGER /performance/one-on-ones');

    const scheduleCard = cardFor(page, 'Schedule Meeting', 2);
    await scheduleCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('one-on-ones: schedule card never rendered');
    });

    const submit = scheduleCard.getByRole('button', { name: 'Schedule 1-on-1', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'one-on-ones: schedule', /\/one-on-ones$/);

    await selectOptionContaining(
      selectWithOption(scheduleCard, 'Select employee'),
      REPORT.employeeCode,
      'one-on-ones: employee',
      issues
    );
    await fillGuarded(
      labelledField(scheduleCard, 'Title', 'input'),
      MEETING_TITLE,
      'one-on-ones: title',
      issues
    );
    await fillGuarded(
      labelledField(scheduleCard, 'Location', 'input'),
      MEETING_LOCATION,
      'one-on-ones: location',
      issues
    );
    await fillGuarded(
      labelledField(scheduleCard, 'Agenda', 'textarea'),
      MEETING_AGENDA,
      'one-on-ones: agenda',
      issues
    );

    if (!(await clickGuarded(submit, 'one-on-ones: Schedule 1-on-1', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const meeting = await waitForRow<{ id: string; employeeId: string }>(
      () =>
        prisma.oneOnOneMeeting.findFirst({
          where: { title: MEETING_TITLE },
          select: { id: true, employeeId: true },
        }),
      row => Boolean(row?.id)
    );
    if (state.dbAvailable) {
      if (!meeting) {
        issues.push(`one-on-ones: no OneOnOneMeeting row titled "${MEETING_TITLE}" was persisted`);
      } else {
        state.meetingId = meeting.id;
        if (state.reportEmployeeId && meeting.employeeId !== state.reportEmployeeId) {
          issues.push('one-on-ones: the meeting was scheduled with the wrong employee');
        }
      }
    }

    const meetingRow = page.getByRole('row').filter({ hasText: REPORT.employeeCode }).first();
    if (
      !(await clickGuarded(
        meetingRow.getByRole('button', { name: 'Manage', exact: true }),
        'one-on-ones: Manage',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await page.waitForTimeout(2000);

    // The meetings table renders only employee/date/status, so the row picked by
    // employee code is not provably the meeting this test just scheduled. Confirm
    // the detail panel is showing our meeting before writing anything into it: an
    // action item must never land on a record this spec did not create.
    if (
      !(await isPresent(page.getByRole('heading', { name: MEETING_TITLE, exact: true, level: 2 })))
    ) {
      issues.push(
        `one-on-ones: Manage opened a meeting other than "${MEETING_TITLE}", so the action-item steps were skipped rather than writing to a record this test does not own`
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await auditControls(page, 'MANAGER /performance/one-on-ones (meeting selected)');

    const actionCard = cardFor(page, 'Add Action Item', 3);
    await actionCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('one-on-ones: Add Action Item panel never rendered');
    });
    await fillGuarded(
      labelledField(actionCard, 'Title', 'input'),
      ACTION_ITEM_TITLE,
      'one-on-ones: action item title',
      issues
    );
    if (
      await clickGuarded(
        actionCard.getByRole('button', { name: 'Add Action Item', exact: true }),
        'one-on-ones: Add Action Item',
        issues
      )
    ) {
      await expect(
        page.getByText(ACTION_ITEM_TITLE, { exact: false }).first(),
        `action item "${ACTION_ITEM_TITLE}" never appeared on the meeting`
      )
        .toBeVisible({ timeout: 25000 })
        .catch(error => {
          issues.push(`one-on-ones: ${String(error).split('\n')[0]}`);
        });

      const item = await waitForRow<{ id: string }>(
        () =>
          state.meetingId
            ? prisma.oneOnOneActionItem.findFirst({
                where: { meetingId: state.meetingId, title: ACTION_ITEM_TITLE },
                select: { id: true },
              })
            : Promise.resolve(null),
        row => Boolean(row?.id)
      );
      if (state.dbAvailable && state.meetingId && !item) {
        issues.push('one-on-ones: no OneOnOneActionItem row was persisted');
      }

      // Open -> completed, on a record this test created.
      const itemCard = page.locator('div.rounded-lg').filter({ hasText: ACTION_ITEM_TITLE }).last();
      if (
        await clickGuarded(
          itemCard.getByRole('button', { name: 'Complete', exact: true }),
          'one-on-ones: Complete action item',
          issues
        )
      ) {
        const completed = await waitForRow<{ isCompleted: boolean }>(
          () =>
            state.meetingId
              ? prisma.oneOnOneActionItem.findFirst({
                  where: { meetingId: state.meetingId, title: ACTION_ITEM_TITLE },
                  select: { isCompleted: true },
                })
              : Promise.resolve(null),
          row => row?.isCompleted === true
        );
        if (state.dbAvailable && state.meetingId && completed && !completed.isCompleted) {
          issues.push('one-on-ones: the action item is still open after Complete');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: 360 and continuous feedback', () => {
  test.describe.configure({ mode: 'serial' });

  test('HR_ADMIN opens a 360 cycle and requests reviewer feedback', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/performance/360-feedback', issues, '360-Degree Feedback');
    await auditControls(page, 'HR_ADMIN /performance/360-feedback');

    const createCard = cardFor(page, 'Create Cycle', 2);
    await createCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('360: create-cycle card never rendered');
    });

    const submit = createCard.getByRole('button', { name: 'Create Cycle', exact: true });
    await probeEmptySubmit(page, watcher, submit, '360: create cycle', /\/360-feedback\/cycles$/);

    await fillGuarded(
      labelledField(createCard, 'Name', 'input'),
      CYCLE_360_NAME,
      '360: cycle name',
      issues
    );
    await fillGuarded(
      createCard.getByPlaceholder('Question text').first(),
      QUESTION_TEXT,
      '360: question text',
      issues
    );
    await fillGuarded(
      createCard.getByPlaceholder('Competency code').first(),
      'E2ERBAC',
      '360: competency code',
      issues
    );

    if (!(await clickGuarded(submit, '360: Create Cycle', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const cycleButton = page.getByRole('button', { name: new RegExp(CYCLE_360_NAME) }).first();
    await expect(cycleButton, `created 360 cycle "${CYCLE_360_NAME}" never appeared in Cycles`)
      .toBeVisible({ timeout: 25000 })
      .catch(error => {
        issues.push(`360: ${String(error).split('\n')[0]}`);
      });

    const cycleRow = await waitForRow<{ id: string }>(
      () =>
        prisma.threeSixtyFeedbackCycle.findFirst({
          where: { name: CYCLE_360_NAME },
          select: { id: true },
        }),
      row => Boolean(row?.id)
    );
    if (state.dbAvailable) {
      if (!cycleRow) {
        issues.push(`360: no ThreeSixtyFeedbackCycle row named "${CYCLE_360_NAME}" was persisted`);
      } else {
        state.cycle360Id = cycleRow.id;
      }
    }

    if (!(await clickGuarded(cycleButton, '360: select cycle', issues))) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await page.waitForTimeout(1500);

    const requestCard = cardFor(page, 'Create Request', 3);
    await requestCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('360: Create Request panel never rendered');
    });
    // Subject first, reviewer second: both render the same EmployeeSelectField.
    const employeeSelects = selectWithOption(requestCard, 'Select employee');
    await selectOptionContaining(
      employeeSelects.nth(0),
      REPORT.employeeCode,
      '360: subject employee',
      issues
    );
    await selectOptionContaining(
      selectWithOption(requestCard, 'Direct Report'),
      'Peer',
      '360: reviewer type',
      issues
    );
    await selectOptionContaining(
      employeeSelects.nth(1),
      PEER.employeeCode,
      '360: reviewer',
      issues
    );

    if (
      await clickGuarded(
        requestCard.getByRole('button', { name: 'Create Request', exact: true }),
        '360: Create Request',
        issues
      )
    ) {
      const request = await waitForRow<{ id: string; reviewerEmployeeId: string }>(
        () =>
          state.cycle360Id && state.reportEmployeeId
            ? prisma.threeSixtyFeedbackRequest.findFirst({
                where: { cycleId: state.cycle360Id, subjectEmployeeId: state.reportEmployeeId },
                select: { id: true, reviewerEmployeeId: true },
              })
            : Promise.resolve(null),
        row => Boolean(row?.id)
      );
      if (state.dbAvailable && state.cycle360Id && state.reportEmployeeId) {
        if (!request) {
          issues.push('360: no ThreeSixtyFeedbackRequest row was persisted for the subject');
        } else if (state.peerEmployeeId && request.reviewerEmployeeId !== state.peerEmployeeId) {
          issues.push('360: the request was raised against the wrong reviewer');
        }
      }

      await page.waitForTimeout(2000);
      const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ');
      if (/Requests:\s*0\b/.test(mainText)) {
        issues.push('360: the selected cycle still reports 0 requests after creating one');
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('MANAGER sends continuous feedback to the direct report', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await visitPage(page, '/performance/feedback', issues, 'Continuous Feedback');
    await auditControls(page, 'MANAGER /performance/feedback');

    // --- request-feedback form: empty submit only --------------------------
    if (
      await clickGuarded(
        page.getByRole('button', { name: 'Request Feedback', exact: true }).first(),
        'feedback: Request Feedback (header)',
        issues
      )
    ) {
      const requestCard = cardFor(page, 'Request Feedback', 2);
      await requestCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('feedback: request card never rendered');
      });
      await auditControls(page, 'MANAGER /performance/feedback (request form open)');
      await probeEmptySubmit(
        page,
        watcher,
        requestCard.getByRole('button', { name: 'Send Request', exact: true }),
        'feedback: request feedback',
        /\/feedback\/request$/
      );
      await clickGuarded(
        requestCard.getByRole('button', { name: 'Cancel', exact: true }),
        'feedback: close request form',
        issues
      );
    }

    // --- give-feedback form: empty submit, then a valid one ----------------
    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'Give Feedback', exact: true }).first(),
        'feedback: Give Feedback (header)',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const giveCard = cardFor(page, 'Give Feedback', 2);
    await giveCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('feedback: give-feedback card never rendered');
    });
    await auditControls(page, 'MANAGER /performance/feedback (give form open)');

    const submit = giveCard.getByRole('button', { name: 'Send Feedback', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'feedback: give feedback', /\/feedback$/);

    await selectOptionContaining(
      selectWithOption(giveCard, 'Select employee'),
      REPORT.employeeCode,
      'feedback: to employee',
      issues
    );
    await fillGuarded(
      giveCard.getByPlaceholder('Brief title...'),
      FEEDBACK_TITLE,
      'feedback: title',
      issues
    );
    await fillGuarded(
      giveCard.getByPlaceholder('Share your feedback...'),
      FEEDBACK_BODY,
      'feedback: content',
      issues
    );
    await fillGuarded(
      giveCard.getByPlaceholder('leadership, communication, ownership'),
      'e2e-rbac',
      'feedback: tags',
      issues
    );

    if (await clickGuarded(submit, 'feedback: Send Feedback', issues)) {
      await expect(
        page.getByText(FEEDBACK_TITLE, { exact: false }).first(),
        `sent feedback "${FEEDBACK_TITLE}" never appeared in the feedback list`
      )
        .toBeVisible({ timeout: 25000 })
        .catch(error => {
          issues.push(`feedback: ${String(error).split('\n')[0]}`);
        });

      const row = await waitForRow<{ id: string; toEmployeeId: string }>(
        () =>
          prisma.feedback.findFirst({
            where: { title: FEEDBACK_TITLE },
            select: { id: true, toEmployeeId: true },
          }),
        item => Boolean(item?.id)
      );
      if (state.dbAvailable) {
        if (!row) {
          issues.push(`feedback: no Feedback row titled "${FEEDBACK_TITLE}" was persisted`);
        } else if (state.reportEmployeeId && row.toEmployeeId !== state.reportEmployeeId) {
          issues.push('feedback: the feedback was addressed to the wrong employee');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: PIP, succession and talent matrix surfaces', () => {
  test.describe.configure({ mode: 'serial' });

  test('the remaining create forms validate an empty submit', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);

    await visitPage(page, '/performance/pip', issues, 'Performance Improvement Plan (PIP)');
    await auditControls(page, 'HR_ADMIN /performance/pip');
    const pipCard = cardFor(page, 'Create PIP', 2);
    await pipCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('pip: create card never rendered');
    });
    await probeEmptySubmit(
      page,
      watcher,
      pipCard.getByRole('button', { name: 'Create PIP', exact: true }),
      'pip: create pip',
      /\/pip$/
    );

    await visitPage(page, '/performance/talent-matrix', issues, 'Talent Matrix');
    await auditControls(page, 'HR_ADMIN /performance/talent-matrix');
    const placementCard = cardFor(page, 'Manual Placement', 2);
    await placementCard.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('talent-matrix: manual placement card never rendered');
    });
    await probeEmptySubmit(
      page,
      watcher,
      placementCard.getByRole('button', { name: 'Create Placement', exact: true }),
      'talent-matrix: create placement',
      /\/talent-matrix$/
    );

    await visitPage(page, '/performance/succession', issues, 'Succession Planning');
    await auditControls(page, 'HR_ADMIN /performance/succession');

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('performance: accessible labels', () => {
  test('every visible control on the performance pages has an accessible name', async () => {
    const findings = [...new Set(presentationIssues)];
    expect(findings, findings.join('\n')).toEqual([]);
  });
});
