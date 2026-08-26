import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import {
  LOCAL_SEED_BY_ROLE,
  accountByEmail,
  prisma,
  type LocalSeedAccount,
  type LocalSeedRoleCode,
} from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Module 17 - learning & development and employee engagement.
 *
 * Learning:
 *   L&D_MANAGER is checked against every /learning admin surface (the client
 *   route table grants it those routes), then HR_ADMIN drives the real flow:
 *   create a course -> publish it -> build a learning path around it -> enrol
 *   an employee -> the employee works it at /learning/my-learning -> the admin
 *   sees the learner's progress back on the course.
 *
 * Engagement:
 *   HR_ADMIN publishes an announcement, runs a survey (create -> add question
 *   -> activate), gives recognition and submits an idea; a MANAGER then answers
 *   the survey and the response is verified back on the admin surface.
 *
 * Everything created is prefixed `E2E RBAC ` so it is greppable in the dev
 * database. The spec is a *findings collector*: selector drift must not fail a
 * step, so every interaction is guarded and every problem is pushed onto an
 * `issues` array that is asserted at the end of the test.
 */

const STAMP = Date.now().toString(36).toUpperCase();

const COURSE_TITLE = `E2E RBAC Course ${STAMP}`;
const COURSE_CODE = `E2ERBACC${STAMP}`;
const COURSE_CATEGORY = 'E2E RBAC Compliance';
const COURSE_INSTRUCTOR = `E2E RBAC Instructor ${STAMP}`;
const COURSE_DESCRIPTION = `E2E RBAC course description ${STAMP}`;
const LD_COURSE_TITLE = `E2E RBAC LD Course ${STAMP}`;
const LD_COURSE_CODE = `E2ERBACLD${STAMP}`;

const PATH_TITLE = `E2E RBAC Path ${STAMP}`;
const PATH_CODE = `E2ERBACP${STAMP}`;
const PATH_CATEGORY = 'E2E RBAC Onboarding Track';

const LEARNER_FEEDBACK = `E2E RBAC learner feedback ${STAMP}`;
const LEARNER_PROGRESS = '40';
const LEARNER_MINUTES = '30';

const ANNOUNCEMENT_TITLE = `E2E RBAC Announcement ${STAMP}`;
const ANNOUNCEMENT_CONTENT = `E2E RBAC announcement content ${STAMP}`;
const ANNOUNCEMENT_CATEGORY = 'E2E RBAC Notices';

const SURVEY_TITLE = `E2E RBAC Survey ${STAMP}`;
const SURVEY_DESCRIPTION = `E2E RBAC survey description ${STAMP}`;
const SURVEY_QUESTION = `E2E RBAC how usable is the tooling ${STAMP}`;
const SURVEY_ANSWER = `E2E RBAC survey answer ${STAMP}`;

const RECOGNITION_TITLE = `E2E RBAC Recognition ${STAMP}`;
const RECOGNITION_MESSAGE = `E2E RBAC recognition message ${STAMP}`;

const IDEA_TITLE = `E2E RBAC Idea ${STAMP}`;
const IDEA_DESCRIPTION = `E2E RBAC idea description ${STAMP}`;
const IDEA_TAGS = 'e2e-rbac, automation';

/** Owns course authoring, enrolment and every engagement admin surface. */
const HR = accountByEmail('hr.admin@local.hrms');
/** The role the module is named after - checked against the admin surfaces. */
const LD = accountByEmail('ld.manager@local.hrms');
/** The learner who is enrolled and then drives /learning/my-learning. */
const LEARNER = accountByEmail('employee@local.hrms');
/** Answers the survey: EMPLOYEE cannot reach /engagement/surveys, MANAGER can. */
const RESPONDENT = accountByEmail('eng.manager@local.hrms');

const LEARNER_NAME = `${LEARNER.firstName} ${LEARNER.lastName}`;

const LEARNING_ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: '/learning', heading: 'Course Catalog' },
  { path: '/learning/courses', heading: 'Course Catalog' },
  { path: '/learning/paths', heading: 'Learning Paths' },
  { path: '/learning/certifications', heading: 'Certification Management' },
  { path: '/learning/skills', heading: 'Skill Management' },
  { path: '/learning/training', heading: 'Training Management' },
  { path: '/learning/analytics', heading: 'Learning Analytics' },
  { path: '/learning/my-learning', heading: 'My Learning' },
];

const ENGAGEMENT_ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: '/engagement', heading: 'Recognition & Rewards' },
  { path: '/engagement/recognition', heading: 'Recognition & Rewards' },
  { path: '/engagement/surveys', heading: 'Employee Surveys' },
  { path: '/engagement/ideas', heading: 'Ideas & Innovation' },
  { path: '/engagement/social', heading: 'Social Feed' },
  { path: '/engagement/communication', heading: 'Communication Hub' },
  { path: '/engagement/mood-wellness', heading: 'Mood & Wellness' },
];

const MODULE_ROUTES = [...LEARNING_ROUTES, ...ENGAGEMENT_ROUTES];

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
 * Presentation findings (missing accessible names, untranslated i18n keys) are
 * collected across every test and asserted in a separate describe at the end.
 * They are real findings, but failing the serial workflow chain on them would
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
    if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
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

/**
 * Untranslated i18n keys leaking into the UI. `t('surveys.title')` with no such
 * key renders the literal key, which reads as a broken label to the user and as
 * a nonsense accessible name to a screen reader.
 */
const I18N_NAMESPACES =
  'courses|myLearning|learningPaths|training|skills|certifications|analytics|recognition|surveys|ideas|socialFeed|moodWellness|communicationHub';
/** Skip file names such as "courses.zip", which are data, not leaked keys. */
const FILE_EXTENSIONS = 'zip|pdf|docx?|pptx?|xlsx?|txt|csv|mp4|mov|avi|wmv|png|jpe?g|html?|json';
const RAW_KEY_PATTERN = new RegExp(
  `\\b(?:${I18N_NAMESPACES})\\.(?!(?:${FILE_EXTENSIONS})\\b)[A-Za-z][A-Za-z0-9]*(?:\\.[A-Za-z0-9]+)*`,
  'g'
);

async function auditI18nKeys(page: Page, label: string): Promise<void> {
  const mainText = await page
    .locator('main')
    .innerText()
    .catch(() => '');
  const leaked = [...new Set(mainText.match(RAW_KEY_PATTERN) || [])];
  if (leaked.length) {
    presentationIssues.push(
      `${label}: untranslated i18n key(s) rendered as visible text -> ${leaked.join(', ')}`
    );
  }

  const ariaLabels = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll('main [role="tablist"], main [aria-label]')).map(
        element => element.getAttribute('aria-label') || ''
      )
    )
    .catch(() => [] as string[]);
  const leakedLabels = [
    ...new Set(ariaLabels.filter(value => new RegExp(`^(?:${I18N_NAMESPACES})\\.[A-Za-z]`).test(value))),
  ];
  if (leakedLabels.length) {
    presentationIssues.push(
      `${label}: untranslated i18n key(s) used as an accessible name -> ${leakedLabels.join(', ')}`
    );
  }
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
    // <PageHeader>: an untitled workspace reads as a broken page.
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

async function checkGuarded(locator: Locator, label: string, issues: string[]): Promise<boolean> {
  if (!(await isPresent(locator))) {
    issues.push(`${label}: checkbox not present`);
    return false;
  }
  return locator
    .first()
    .check({ timeout: 20000 })
    .then(() => true)
    .catch(error => {
      issues.push(`${label}: check failed - ${String(error).split('\n')[0]}`);
      return false;
    });
}

/**
 * Find the first <select> inside `scope` that offers an option whose text
 * contains `needle`, and select it by value. Scanning by option text (rather
 * than by select index or by a CSS guess) keeps the step working when field
 * order or label formatting ("Name (CODE)" vs "Name") changes, which is exactly
 * the kind of drift that must not fail this spec.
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

/**
 * The deepest <div> that contains both a heading and a button. Modals on these
 * pages are anonymous style-only divs, so anchoring on two things the modal is
 * known to own is the least brittle way to scope inside one.
 */
function panelScope(page: Page, headingName: string, buttonName: string): Locator {
  return page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: headingName, exact: true }) })
    .filter({ has: page.getByRole('button', { name: buttonName, exact: true }) })
    .last();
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
 * product did. A disabled submit is valid required-field feedback and is
 * recorded as such; a form that silently does nothing, or that reaches the API
 * and 5xxs, is a bug.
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

  // A disabled submit is legitimate required-field validation: the product is
  // telling the user the form is incomplete, so there is nothing to probe.
  const disabled = await submit
    .first()
    .isDisabled()
    .catch(() => false);
  if (disabled) return;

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
  // These pages render their inline form errors as style-only divs, so match on
  // the error copy itself rather than on a class that does not exist.
  const inlineError = (
    await page
      .locator('main')
      .getByText(/failed to (submit|create)|is required|please try again|cannot be empty/i)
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

/**
 * `loginAsLiveUser` asserts on the post-login URL, so a failed sign-in throws
 * and would abort the test before its `issues` array is ever asserted, losing
 * every finding collected so far. Record it as a finding instead: the steps
 * that follow degrade into their own "control not present" findings because the
 * app bounces them back to /login.
 */
async function loginGuarded(
  page: Page,
  account: LocalSeedAccount,
  issues: string[]
): Promise<boolean> {
  try {
    await loginAsLiveUser(page, account.email, account.password);
    return true;
  } catch (error) {
    issues.push(
      `${account.email} (${account.role}): login failed - ${String(error).split('\n')[0]}`
    );
    return false;
  }
}

/** Type into a search box and let the debounced query settle. */
async function searchFor(
  page: Page,
  placeholder: string,
  term: string,
  label: string,
  issues: string[]
): Promise<void> {
  const box = page.getByPlaceholder(placeholder);
  if (!(await fillGuarded(box, term, label, issues))) return;
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
}

test.describe('learning + engagement: role matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test('every module route is reachable exactly by the roles that own it', async ({ page }) => {
    test.setTimeout(45 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];
    const results: Array<Record<string, unknown>> = [];

    for (const role of MATRIX_ROLES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        issues.push(`${role}: no seeded account`);
        continue;
      }

      if (!(await loginGuarded(page, account, issues))) {
        await clearLiveUserSession(page).catch(() => undefined);
        continue;
      }

      for (const route of MODULE_ROUTES) {
        watcher.issues.length = 0;
        const routeIssues: string[] = [];
        const expectedAllowed = canAccessPath({ role: { code: role } }, route.path);

        const { heading, restricted, finalPath } = await visitPage(
          page,
          route.path,
          routeIssues,
          expectedAllowed ? route.heading : undefined
        );

        if (expectedAllowed && restricted) {
          routeIssues.push(`${route.path}: ${role} was blocked by "Access restricted"`);
        }
        if (expectedAllowed && !restricted && finalPath !== route.path) {
          routeIssues.push(`${route.path}: ${role} was redirected to ${finalPath}`);
        }
        // Only a role that actually *stayed* on the route reached it. Being
        // bounced elsewhere (e.g. back to /login) is a denial, not a leak, and
        // must not be reported as one.
        if (!expectedAllowed && !restricted && finalPath === route.path) {
          routeIssues.push(`${route.path}: ${role} reached a route it should not`);
        }
        if (expectedAllowed && !restricted) {
          await auditControls(page, `${role} ${route.path}`);
          await auditI18nKeys(page, `${role} ${route.path}`);
        }

        const observed = [...new Set([...routeIssues, ...watcher.issues])];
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
        path.join(reportDir, 'learning-engagement-matrix.json'),
        JSON.stringify(results, null, 2)
      );
    } catch {
      // The report is a convenience artifact; never fail the run over it.
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('learning: L&D_MANAGER admin surfaces', () => {
  test.describe.configure({ mode: 'serial' });

  /**
   * The client route table (src/lib/route-access.ts LEARNING_ADMIN_ROLES) lists
   * L&D_MANAGER as an owner of every /learning route, so the role must be able
   * to actually *use* those pages. This test opens each of them and reports any
   * endpoint the backend denies, plus whether course authoring works at all.
   */
  test('L&D_MANAGER can use every /learning surface the route table grants it', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];

    await loginGuarded(page, LD, issues);

    for (const route of LEARNING_ROUTES) {
      const expectedAllowed = canAccessPath({ role: { code: LD.role } }, route.path);
      if (!expectedAllowed) continue;

      const routeIssues: string[] = [];
      watcher.issues.length = 0;
      watcher.probeApiErrors.length = 0;
      watcher.suppressed = true;

      const { restricted } = await visitPage(page, route.path, routeIssues, route.heading);

      const denied = [...new Set(watcher.probeApiErrors.filter(entry => /api 40[13]/.test(entry)))];
      const failed = [...new Set(watcher.probeApiErrors.filter(entry => /api 5\d\d/.test(entry)))];
      watcher.suppressed = false;

      if (restricted) {
        routeIssues.push(`${route.path}: L&D_MANAGER was blocked by "Access restricted"`);
      }
      if (denied.length) {
        routeIssues.push(
          `${route.path}: the route table grants L&D_MANAGER this page but the API denies ` +
            `${denied.join(' | ')} - the page renders with permanently empty/zeroed data`
        );
      }
      if (failed.length) {
        routeIssues.push(`${route.path}: server error(s) -> ${failed.join(' | ')}`);
      }

      if (!restricted) {
        await auditControls(page, `L&D_MANAGER ${route.path}`);
        await auditI18nKeys(page, `L&D_MANAGER ${route.path}`);
      }

      issues.push(...new Set([...routeIssues, ...watcher.issues]));
    }

    // Can the Learning & Development manager actually author a course?
    const createIssues: string[] = [];
    await visitPage(page, '/learning/courses', createIssues, 'Course Catalog');
    issues.push(...createIssues);

    if (await clickGuarded(page.getByRole('button', { name: 'Add Course' }), 'L&D: Add Course', issues)) {
      const createPanel = panelScope(page, 'Create Course', 'Create Course');
      await fillGuarded(
        createPanel.getByPlaceholder('Title'),
        LD_COURSE_TITLE,
        'L&D: course title',
        issues
      );
      await fillGuarded(
        createPanel.getByPlaceholder('Code'),
        LD_COURSE_CODE,
        'L&D: course code',
        issues
      );

      watcher.suppressed = true;
      watcher.probeApiErrors.length = 0;
      await clickGuarded(
        createPanel.getByRole('button', { name: 'Create Course', exact: true }),
        'L&D: submit course',
        issues
      );
      await page.waitForTimeout(3000);
      const writeErrors = [...watcher.probeApiErrors];
      watcher.suppressed = false;

      const created = await db(() => prisma.course.findFirst({ where: { code: LD_COURSE_CODE } }));
      const persisted = created.ok && created.value !== null;
      const denied = writeErrors.some(entry => /api 40[13]/.test(entry));

      if (!persisted && denied) {
        issues.push(
          'L&D_MANAGER cannot create a course: the client route table grants /learning/courses ' +
            `to L&D_MANAGER but POST /courses is denied (${writeErrors.join(' | ')}), so the ` +
            'role that owns Learning & Development cannot author any learning content'
        );
      } else if (!persisted && !denied) {
        issues.push(
          `L&D: course create produced no row and no denial (api: ${writeErrors.join(' | ') || 'none'})`
        );
      }
      if (persisted) {
        await db(() => prisma.course.deleteMany({ where: { code: LD_COURSE_CODE } }));
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('learning: course -> enrolment -> my-learning workflow', () => {
  test.describe.configure({ mode: 'serial' });

  // Course.code / LearningPath.code are unique, but STAMP is wall-clock derived
  // so each run gets fresh codes and no cleanup step is needed.
  test('HR_ADMIN authors and publishes a course, enrols a learner, and the learner works it', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];

    await loginGuarded(page, HR, issues);

    // ---------------------------------------------------------------- course
    await visitPage(page, '/learning/courses', issues, 'Course Catalog');
    await auditControls(page, 'HR_ADMIN /learning/courses');

    await clickGuarded(page.getByRole('button', { name: 'Add Course' }), 'Add Course', issues);
    const createPanel = panelScope(page, 'Create Course', 'Create Course');
    await auditControls(page, 'HR_ADMIN /learning/courses (create course form)');

    await probeEmptySubmit(
      page,
      watcher,
      createPanel.getByRole('button', { name: 'Create Course', exact: true }),
      'course: empty create',
      /\/courses$/
    );

    await fillGuarded(createPanel.getByPlaceholder('Title'), COURSE_TITLE, 'course: title', issues);
    await fillGuarded(createPanel.getByPlaceholder('Code'), COURSE_CODE, 'course: code', issues);
    await fillGuarded(
      createPanel.getByPlaceholder('Category'),
      COURSE_CATEGORY,
      'course: category',
      issues
    );
    await fillGuarded(
      createPanel.getByPlaceholder('Instructor'),
      COURSE_INSTRUCTOR,
      'course: instructor',
      issues
    );
    await fillGuarded(
      createPanel.getByPlaceholder('Duration minutes'),
      '90',
      'course: duration',
      issues
    );
    await fillGuarded(
      createPanel.getByPlaceholder('Credit hours'),
      '2',
      'course: credit hours',
      issues
    );
    await fillGuarded(
      createPanel.getByPlaceholder('Description'),
      COURSE_DESCRIPTION,
      'course: description',
      issues
    );
    await selectOptionContaining(createPanel, 'E-Learning', 'course: type', issues);

    await clickGuarded(
      createPanel.getByRole('button', { name: 'Create Course', exact: true }),
      'course: submit create',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    const courseRow = await db(() =>
      prisma.course.findFirst({ where: { code: COURSE_CODE }, select: { id: true, status: true } })
    );
    if (courseRow.ok && !courseRow.value) {
      issues.push(`course: no Course row persisted for code ${COURSE_CODE}`);
    }
    const courseId = courseRow.ok
      ? ((courseRow.value as { id?: string } | null)?.id ?? null)
      : null;

    // Narrow the catalog to the new course so the manager panel selects it.
    await searchFor(page, 'Search courses...', COURSE_TITLE, 'course: search', issues);
    const courseCard = page.locator('main button').filter({ hasText: COURSE_TITLE }).first();
    if (!(await isPresent(courseCard))) {
      issues.push(`course: "${COURSE_TITLE}" never appeared in the catalog after creation`);
    } else {
      await clickGuarded(courseCard, 'course: open in manager panel', issues);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
    }
    await auditControls(page, 'HR_ADMIN /learning/courses (course manager panel)');

    // --------------------------------------------------------------- publish
    const savePanel = panelScope(page, 'Course Setup', 'Save Course');
    const publishScope = (await isPresent(savePanel)) ? savePanel : page.locator('main');
    await selectOptionContaining(publishScope, 'Published', 'course: status -> Published', issues);
    await clickGuarded(
      page.getByRole('button', { name: 'Save Course', exact: true }),
      'course: save (publish)',
      issues
    );
    await page.waitForTimeout(3000);

    if (courseId) {
      const published = await db(() =>
        prisma.course.findUnique({ where: { id: courseId }, select: { status: true } })
      );
      const status = published.ok
        ? ((published.value as { status?: string } | null)?.status ?? '')
        : '';
      if (published.ok && status !== 'PUBLISHED') {
        issues.push(`course: status is "${status}" after saving it as Published`);
      }
    }

    // ---------------------------------------------------------------- enrol
    await selectOptionContaining(
      page.locator('main'),
      LEARNER.employeeCode,
      `course: pick learner ${LEARNER.employeeCode}`,
      issues
    );
    await clickGuarded(
      page.getByRole('button', { name: 'Enroll Employee', exact: true }),
      'course: enrol learner',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    const enrolmentVisible = await isPresent(page.getByText(LEARNER_NAME).first());
    if (!enrolmentVisible) {
      issues.push(`course: enrolled learner "${LEARNER_NAME}" is not listed under Enrollments`);
    }

    const learnerId = await employeeIdFor(LEARNER.email);
    if (courseId && learnerId) {
      const enrolment = await db(() =>
        prisma.courseEnrollment.findFirst({
          where: { courseId, employeeId: learnerId },
          select: { id: true, status: true },
        })
      );
      if (enrolment.ok && !enrolment.value) {
        issues.push('course: no CourseEnrollment row persisted for the enrolled learner');
      }
    }

    // --------------------------------------------------------- learning path
    await visitPage(page, '/learning/paths', issues, 'Learning Paths');
    await auditControls(page, 'HR_ADMIN /learning/paths');

    await clickGuarded(page.getByRole('button', { name: 'Create Path' }), 'path: open form', issues);
    const pathPanel = panelScope(page, 'Create Learning Path', 'Create Path');
    await auditControls(page, 'HR_ADMIN /learning/paths (create path form)');

    await probeEmptySubmit(
      page,
      watcher,
      pathPanel.getByRole('button', { name: 'Create Path', exact: true }),
      'path: empty create',
      /\/learning-paths$/
    );

    await fillGuarded(pathPanel.getByPlaceholder('Title'), PATH_TITLE, 'path: title', issues);
    await fillGuarded(pathPanel.getByPlaceholder('Code'), PATH_CODE, 'path: code', issues);
    await fillGuarded(
      pathPanel.getByPlaceholder('Category'),
      PATH_CATEGORY,
      'path: category',
      issues
    );
    await fillGuarded(
      pathPanel.getByPlaceholder('Estimated days'),
      '14',
      'path: estimated days',
      issues
    );
    await clickGuarded(
      pathPanel.getByRole('button', { name: 'Create Path', exact: true }),
      'path: submit create',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    const pathRow = await db(() =>
      prisma.learningPath.findFirst({ where: { code: PATH_CODE }, select: { id: true } })
    );
    if (pathRow.ok && !pathRow.value) {
      issues.push(`path: no LearningPath row persisted for code ${PATH_CODE}`);
    }

    await searchFor(page, 'Search learning paths...', PATH_TITLE, 'path: search', issues);
    const pathCard = page.locator('main button').filter({ hasText: PATH_TITLE }).first();
    if (!(await isPresent(pathCard))) {
      issues.push(`path: "${PATH_TITLE}" never appeared in the list after creation`);
    } else {
      await clickGuarded(pathCard, 'path: open detail', issues);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
      await auditControls(page, 'HR_ADMIN /learning/paths (path detail)');

      await selectOptionContaining(page.locator('main'), COURSE_TITLE, 'path: pick course', issues);
      await clickGuarded(
        page.getByRole('button', { name: 'Add Course', exact: true }),
        'path: add course',
        issues
      );
      await page.waitForTimeout(3000);
      const courseOnPath = await isPresent(page.getByText(COURSE_TITLE).first());
      if (!courseOnPath) {
        issues.push(`path: "${COURSE_TITLE}" is not listed under the path courses after adding it`);
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);

    // ------------------------------------------------------- learner journey
    await loginGuarded(page, LEARNER, issues);
    await visitPage(page, '/learning/my-learning', issues, 'My Learning');
    await auditControls(page, 'EMPLOYEE /learning/my-learning');
    await auditI18nKeys(page, 'EMPLOYEE /learning/my-learning');

    const myCourse = page.locator('main button').filter({ hasText: COURSE_TITLE }).first();
    if (!(await isPresent(myCourse))) {
      issues.push(
        `my-learning: the enrolled course "${COURSE_TITLE}" is not visible to ${LEARNER.employeeCode}`
      );
    } else {
      await clickGuarded(myCourse, 'my-learning: open enrolled course', issues);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
      await auditControls(page, 'EMPLOYEE /learning/my-learning (course detail)');

      await selectOptionContaining(
        page.locator('main'),
        'In Progress',
        'my-learning: status -> In Progress',
        issues
      );
      await fillGuarded(
        page.getByLabel('Progress Percent'),
        LEARNER_PROGRESS,
        'my-learning: progress percent',
        issues
      );
      await fillGuarded(
        page.getByLabel('Time Spent (Minutes)'),
        LEARNER_MINUTES,
        'my-learning: time spent',
        issues
      );
      await fillGuarded(
        page.getByLabel('Feedback'),
        LEARNER_FEEDBACK,
        'my-learning: feedback',
        issues
      );
      await clickGuarded(
        page.getByRole('button', { name: 'Save Progress', exact: true }),
        'my-learning: save progress',
        issues
      );
      await page.waitForTimeout(3000);

      if (courseId && learnerId) {
        const updated = await db(() =>
          prisma.courseEnrollment.findFirst({
            where: { courseId, employeeId: learnerId },
            select: { status: true, progressPercent: true, feedbackText: true },
          })
        );
        if (updated.ok) {
          const row = updated.value as {
            status?: string;
            progressPercent?: unknown;
            feedbackText?: string | null;
          } | null;
          if (!row) {
            issues.push('my-learning: enrolment row disappeared after saving progress');
          } else {
            if (row.status !== 'IN_PROGRESS') {
              issues.push(`my-learning: enrolment status is "${row.status}" after selecting In Progress`);
            }
            if (Math.round(Number(row.progressPercent ?? 0)) !== Number(LEARNER_PROGRESS)) {
              issues.push(
                `my-learning: persisted progress is ${String(row.progressPercent)}, expected ${LEARNER_PROGRESS}`
              );
            }
            if ((row.feedbackText || '') !== LEARNER_FEEDBACK) {
              issues.push('my-learning: learner feedback was not persisted');
            }
          }
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);

    // --------------------------------------------- admin sees the progress
    await loginGuarded(page, HR, issues);
    await visitPage(page, '/learning/courses', issues, 'Course Catalog');
    await searchFor(page, 'Search courses...', COURSE_TITLE, 'course: re-search', issues);
    const reopened = page.locator('main button').filter({ hasText: COURSE_TITLE }).first();
    if (await isPresent(reopened)) {
      await clickGuarded(reopened, 'course: reopen manager panel', issues);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
      const progressVisible = await isPresent(
        page.locator('main').getByText(`${LEARNER_PROGRESS}%`).first()
      );
      if (!progressVisible) {
        issues.push(
          `course: the learner's ${LEARNER_PROGRESS}% progress is not reflected on the admin enrolment list`
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('engagement: announcement, survey, recognition, idea', () => {
  test.describe.configure({ mode: 'serial' });

  test('HR_ADMIN runs every engagement flow and a MANAGER answers the survey', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];

    await loginGuarded(page, HR, issues);

    // --------------------------------------------------------- announcement
    await visitPage(page, '/engagement/communication', issues, 'Communication Hub');
    await auditControls(page, 'HR_ADMIN /engagement/communication');
    await auditI18nKeys(page, 'HR_ADMIN /engagement/communication');

    const announcementPanel = panelScope(page, 'Create Announcement', 'Create Announcement');
    const announcementScope = (await isPresent(announcementPanel))
      ? announcementPanel
      : page.locator('main');

    await probeEmptySubmit(
      page,
      watcher,
      announcementScope.getByRole('button', { name: 'Create Announcement', exact: true }),
      'announcement: empty create',
      /\/communication\/announcements$/
    );

    await fillGuarded(
      announcementScope.getByPlaceholder('Title'),
      ANNOUNCEMENT_TITLE,
      'announcement: title',
      issues
    );
    await fillGuarded(
      announcementScope.getByPlaceholder('Content'),
      ANNOUNCEMENT_CONTENT,
      'announcement: content',
      issues
    );
    await fillGuarded(
      announcementScope.getByPlaceholder('Board category'),
      ANNOUNCEMENT_CATEGORY,
      'announcement: board category',
      issues
    );
    // By its label, not "the first checkbox in scope": when the panel lookup
    // falls back to <main> the first checkbox is not necessarily this one, and
    // ticking the wrong box would report a false "stored unpublished" finding.
    await checkGuarded(
      announcementScope.getByLabel('Publish immediately'),
      'announcement: publish immediately',
      issues
    );
    await clickGuarded(
      announcementScope.getByRole('button', { name: 'Create Announcement', exact: true }),
      'announcement: submit',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    if (!(await isPresent(page.getByText(ANNOUNCEMENT_TITLE).first()))) {
      issues.push(`announcement: "${ANNOUNCEMENT_TITLE}" is not visible after creating it`);
    }
    const announcementRow = await db(() =>
      prisma.announcement.findFirst({
        where: { title: ANNOUNCEMENT_TITLE },
        select: { isPublished: true },
      })
    );
    if (announcementRow.ok) {
      const row = announcementRow.value as { isPublished?: boolean } | null;
      if (!row) issues.push('announcement: no Announcement row persisted');
      else if (!row.isPublished) {
        issues.push('announcement: created with "Publish immediately" ticked but stored unpublished');
      }
    }

    // --------------------------------------------------------------- survey
    await visitPage(page, '/engagement/surveys', issues, 'Employee Surveys');
    await auditControls(page, 'HR_ADMIN /engagement/surveys');
    await auditI18nKeys(page, 'HR_ADMIN /engagement/surveys');

    await clickGuarded(
      page.getByRole('button', { name: 'Create Survey', exact: true }),
      'survey: open modal',
      issues
    );
    const surveyModal = panelScope(page, 'Create Survey', 'Create Survey');
    await auditControls(page, 'HR_ADMIN /engagement/surveys (create survey modal)');

    await probeEmptySubmit(
      page,
      watcher,
      surveyModal.getByRole('button', { name: 'Create Survey', exact: true }),
      'survey: empty create',
      /\/surveys$/
    );

    await fillGuarded(
      surveyModal.getByPlaceholder('e.g., Q1 Employee Engagement Survey'),
      SURVEY_TITLE,
      'survey: title',
      issues
    );
    await fillGuarded(
      surveyModal.getByPlaceholder('Brief description of the survey purpose...'),
      SURVEY_DESCRIPTION,
      'survey: description',
      issues
    );
    await clickGuarded(
      surveyModal.getByRole('button', { name: 'Create Survey', exact: true }),
      'survey: submit create',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    const surveyRow = await db(() =>
      prisma.survey.findFirst({ where: { title: SURVEY_TITLE }, select: { id: true } })
    );
    if (surveyRow.ok && !surveyRow.value) {
      issues.push(`survey: no Survey row persisted for "${SURVEY_TITLE}"`);
    }
    const surveyId = surveyRow.ok ? ((surveyRow.value as { id?: string } | null)?.id ?? null) : null;

    const surveyCard = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: SURVEY_TITLE, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Manage', exact: true }) })
      .last();
    if (!(await isPresent(surveyCard))) {
      issues.push(`survey: "${SURVEY_TITLE}" never appeared in the survey list after creation`);
    } else {
      await clickGuarded(
        surveyCard.getByRole('button', { name: 'Manage', exact: true }),
        'survey: manage',
        issues
      );
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
      await auditControls(page, 'HR_ADMIN /engagement/surveys (survey setup)');

      await fillGuarded(
        page.getByPlaceholder('Question text'),
        SURVEY_QUESTION,
        'survey: question text',
        issues
      );
      await clickGuarded(
        page.getByRole('button', { name: 'Add', exact: true }),
        'survey: add question',
        issues
      );
      await page.waitForTimeout(3000);

      if (surveyId) {
        const questions = await db(() =>
          prisma.surveyQuestion.count({ where: { surveyId, questionText: SURVEY_QUESTION } })
        );
        if (questions.ok && Number(questions.value) === 0) {
          issues.push('survey: the question was not persisted');
        }
      }

      // DRAFT -> ACTIVE, the transition that opens the survey for responses.
      const setupScope = panelScope(page, 'Survey Setup', 'Add');
      const statusScope = (await isPresent(setupScope)) ? setupScope : page.locator('main');
      await selectOptionContaining(statusScope, 'Active', 'survey: status -> Active', issues);
      await page.waitForTimeout(3000);

      if (surveyId) {
        const activated = await db(() =>
          prisma.survey.findUnique({ where: { id: surveyId }, select: { status: true } })
        );
        const status = activated.ok
          ? ((activated.value as { status?: string } | null)?.status ?? '')
          : '';
        if (activated.ok && status !== 'ACTIVE') {
          issues.push(`survey: status is "${status}" after selecting Active`);
        }
      }
    }

    // ---------------------------------------------------------- recognition
    await visitPage(page, '/engagement/recognition', issues, 'Recognition & Rewards');
    await auditControls(page, 'HR_ADMIN /engagement/recognition');
    await auditI18nKeys(page, 'HR_ADMIN /engagement/recognition');

    await clickGuarded(
      page.getByRole('button', { name: 'Recognize', exact: true }),
      'recognition: open modal',
      issues
    );
    const recognitionModal = panelScope(page, 'Create Recognition', 'Send Recognition');
    await auditControls(page, 'HR_ADMIN /engagement/recognition (create modal)');

    await probeEmptySubmit(
      page,
      watcher,
      recognitionModal.getByRole('button', { name: 'Send Recognition', exact: true }),
      'recognition: empty create',
      /\/recognition$/
    );

    await selectOptionContaining(
      recognitionModal,
      LEARNER.employeeCode,
      `recognition: pick recipient ${LEARNER.employeeCode}`,
      issues
    );
    await fillGuarded(
      recognitionModal.getByLabel('Title'),
      RECOGNITION_TITLE,
      'recognition: title',
      issues
    );
    await fillGuarded(
      recognitionModal.getByLabel('Message'),
      RECOGNITION_MESSAGE,
      'recognition: message',
      issues
    );
    await fillGuarded(
      recognitionModal.getByPlaceholder('Optional'),
      '25',
      'recognition: points',
      issues
    );
    await clickGuarded(
      recognitionModal.getByRole('button', { name: 'Send Recognition', exact: true }),
      'recognition: submit',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    if (!(await isPresent(page.getByText(RECOGNITION_TITLE).first()))) {
      issues.push(`recognition: "${RECOGNITION_TITLE}" is not visible on the wall after sending it`);
    }
    const recognitionRow = await db(() =>
      prisma.recognition.findFirst({ where: { title: RECOGNITION_TITLE }, select: { id: true } })
    );
    if (recognitionRow.ok && !recognitionRow.value) {
      issues.push('recognition: no Recognition row persisted');
    }

    // ----------------------------------------------------------------- idea
    await visitPage(page, '/engagement/ideas', issues, 'Ideas & Innovation');
    await auditControls(page, 'HR_ADMIN /engagement/ideas');
    await auditI18nKeys(page, 'HR_ADMIN /engagement/ideas');

    await clickGuarded(
      page.getByRole('button', { name: 'Submit Idea', exact: true }),
      'idea: open modal',
      issues
    );
    const ideaModal = panelScope(page, 'Submit an Idea', 'Submit Idea');
    await auditControls(page, 'HR_ADMIN /engagement/ideas (submit modal)');

    await probeEmptySubmit(
      page,
      watcher,
      ideaModal.getByRole('button', { name: 'Submit Idea', exact: true }),
      'idea: empty create',
      /\/ideas$/
    );

    await fillGuarded(
      ideaModal.getByPlaceholder('e.g., AI-powered Customer Support Chatbot'),
      IDEA_TITLE,
      'idea: title',
      issues
    );
    await fillGuarded(
      ideaModal.getByPlaceholder(
        'Describe your idea in detail - what problem does it solve and what impact will it have?'
      ),
      IDEA_DESCRIPTION,
      'idea: description',
      issues
    );
    await fillGuarded(
      ideaModal.getByPlaceholder('e.g., automation, AI, customer-experience'),
      IDEA_TAGS,
      'idea: tags',
      issues
    );
    await clickGuarded(
      ideaModal.getByRole('button', { name: 'Submit Idea', exact: true }),
      'idea: submit',
      issues
    );
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

    if (!(await isPresent(page.getByText(IDEA_TITLE).first()))) {
      issues.push(`idea: "${IDEA_TITLE}" is not visible in the idea list after submitting it`);
    }
    const ideaRow = await db(() =>
      prisma.idea.findFirst({ where: { title: IDEA_TITLE }, select: { id: true, status: true } })
    );
    if (ideaRow.ok && !ideaRow.value) {
      issues.push('idea: no Idea row persisted');
    }

    await clearLiveUserSession(page).catch(() => undefined);

    // ------------------------------------------------ MANAGER answers survey
    await loginGuarded(page, RESPONDENT, issues);
    await visitPage(page, '/engagement/surveys', issues, 'Employee Surveys');
    await auditControls(page, 'MANAGER /engagement/surveys');

    const respondCard = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: SURVEY_TITLE, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Manage', exact: true }) })
      .last();
    if (!(await isPresent(respondCard))) {
      issues.push(`survey: the active survey "${SURVEY_TITLE}" is not visible to a MANAGER`);
    } else {
      await clickGuarded(
        respondCard.getByRole('button', { name: 'Manage', exact: true }),
        'survey: manager opens survey',
        issues
      );
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);

      const respondScope = panelScope(page, 'Respond to Survey', 'Submit Response');
      const answerField = (await isPresent(respondScope))
        ? respondScope.locator('textarea, input[type="text"]').first()
        : page.locator('main textarea').last();
      await fillGuarded(answerField, SURVEY_ANSWER, 'survey: answer', issues);
      await clickGuarded(
        page.getByRole('button', { name: 'Submit Response', exact: true }),
        'survey: submit response',
        issues
      );
      await page.waitForTimeout(3000);

      if (surveyId) {
        const responses = await db(() => prisma.surveyResponse.count({ where: { surveyId } }));
        if (responses.ok && Number(responses.value) === 0) {
          issues.push('survey: the MANAGER response was not persisted');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);

    // -------------------------------------------- admin sees the response
    await loginGuarded(page, HR, issues);
    await visitPage(page, '/engagement/surveys', issues, 'Employee Surveys');
    const resultsCard = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: SURVEY_TITLE, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Results', exact: true }) })
      .last();
    if (!(await isPresent(resultsCard))) {
      issues.push(`survey: "${SURVEY_TITLE}" is not listed for the admin after the response`);
    } else {
      const cardText = (await resultsCard.innerText().catch(() => '')).replace(/\s+/g, ' ');
      if (/\b0 responses\b/.test(cardText)) {
        issues.push(
          `survey: the survey card still reports "0 responses" after a response was submitted (${cardText.slice(0, 160)})`
        );
      }
      await clickGuarded(
        resultsCard.getByRole('button', { name: 'Results', exact: true }),
        'survey: open analytics',
        issues
      );
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
      await auditControls(page, 'HR_ADMIN /engagement/surveys (analytics)');
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.describe('learning + engagement: presentation', () => {
  // Reported separately so labelling / i18n findings cannot abort the serial
  // workflow chains above and hide the functional findings they exist to
  // surface.
  test('every visible control has an accessible name and no i18n key leaks to the UI', async () => {
    const issues = [...new Set(presentationIssues)];
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

test.afterAll(async () => {
  await db(() => prisma.$disconnect());
});
