import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { canAccessPath } from './support/expected-access';
import {
  LOCAL_SEED_BY_ROLE,
  LOCAL_SEED_ROLE_CODES,
  accountByEmail,
  prisma,
  type LocalSeedAccount,
} from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Live certification sweep for the recruitment module.
 *
 * Three findings-style tests, each in its own serial describe so a failure in
 * one area does not skip the others:
 *   1. route access matrix + per-page audit for every seeded role
 *   2. every create form: empty submit, plus the read-only filter controls
 *   3. the real hiring workflow -- manpower plan -> requisition -> posting ->
 *      candidate -> application -> interview -> referral -> offer -- driven
 *      across the roles that own each approval step
 *
 * Nothing here asserts on pre-existing business data: an empty list is fine, a
 * crash / 5xx / missing heading / unlabeled control / silently failing form is
 * not. Everything this spec creates is prefixed `E2E RBAC `.
 */

const API_BASE = process.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const RECRUITMENT_ROUTES = [
  '/recruitment',
  '/recruitment/requisitions',
  '/recruitment/job-postings',
  '/recruitment/candidates',
  '/recruitment/applications',
  '/recruitment/interviews',
  '/recruitment/offers',
  '/recruitment/assessments',
  '/recruitment/referrals',
  '/recruitment/manpower-planning',
  '/recruitment/analytics',
  '/recruitment/background-verification',
] as const;

/** Routes probed for roles that should not reach the module at all. */
const DENIED_SPOT_CHECK = [
  '/recruitment',
  '/recruitment/candidates',
  '/recruitment/offers',
  '/recruitment/background-verification',
] as const;

const HR_MANAGER = accountByEmail('hr.manager@local.hrms');
const HR_ADMIN = accountByEmail('hr.admin@local.hrms');
const SUPER_ADMIN = accountByEmail('admin@local.hrms');
const ENG_MANAGER = accountByEmail('eng.manager@local.hrms');
const FINANCE_ADMIN = accountByEmail('finance.admin@local.hrms');

/** Unique, greppable marker for every record this spec creates. */
const RUN = Date.now().toString(36).toUpperCase();
const TAG = `E2E RBAC ${RUN}`;

/**
 * Raw i18n keys leak into the UI when a translation is missing (react-i18next
 * echoes the key). Anchored on the recruitment namespace's own sections so
 * ordinary product copy can never match.
 */
const I18N_KEY_PATTERN =
  /\b(?:requisitions|postings|candidates|applications|interviews|offers|assessments|referrals|manpowerPlanning|backgroundVerification|analytics|common)(?:\.[a-zA-Z][A-Za-z0-9]*){2,}\b/g;

type PageWatcher = {
  issues: string[];
  /** Non-GET /api/ calls seen since the last snapshot, as "METHOD /path". */
  apiCalls: string[];
  /** 4xx swallowed while `expectApiErrors` is on (deliberate probes). */
  softApiErrors: string[];
  expectApiErrors: boolean;
};

function watchPage(page: Page): PageWatcher {
  const watcher: PageWatcher = {
    issues: [],
    apiCalls: [],
    softApiErrors: [],
    expectApiErrors: false,
  };

  page.on('pageerror', error => {
    watcher.issues.push(`pageerror: ${String(error.message).split('\n')[0].slice(0, 300)}`);
  });

  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // "Failed to load resource" is Chromium echoing an HTTP error that the
    // response listener below already reports with far more detail.
    if (
      /frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource/i.test(text)
    ) {
      return;
    }
    watcher.issues.push(`console: ${text.slice(0, 300)}`);
  });

  page.on('request', request => {
    const url = request.url();
    if (!url.includes('/api/')) return;
    if (request.method() === 'GET') return;
    watcher.apiCalls.push(`${request.method()} ${new URL(url).pathname}`);
  });

  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    const status = response.status();
    if (status < 400) return;
    const { pathname } = new URL(url);
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && status === 401) return;
    const entry = `api ${status}: ${response.request().method()} ${pathname}`;
    if (watcher.expectApiErrors && status < 500) {
      watcher.softApiErrors.push(entry);
      return;
    }
    watcher.issues.push(entry);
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

const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The <section> a SectionCard renders, addressed by its visible <h2>. */
function sectionByTitle(page: Page, title: string): Locator {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) })
    .first();
}

/**
 * The control inside a `<Field label="...">`, which renders
 * `<label><span>LABEL</span><control/></label>`. Matching the span exactly is
 * safer than getByLabel here, because a <label> wrapping a <select> folds the
 * option text into the accessible name.
 */
function fieldControls(page: Page, scope: Locator, label: string): Locator {
  return scope
    .locator('label')
    .filter({ has: page.locator(`span:text-is(${JSON.stringify(label)})`) })
    .locator('input, select, textarea');
}

function fieldControl(page: Page, scope: Locator, label: string): Locator {
  return fieldControls(page, scope, label).first();
}

async function fillField(
  page: Page,
  scope: Locator,
  label: string,
  value: string,
  issues: string[],
  where: string
): Promise<boolean> {
  const control = fieldControl(page, scope, label);
  if ((await control.count()) === 0) {
    issues.push(`${where}: field "${label}" is not present`);
    return false;
  }
  const filled = await control
    .fill(value, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!filled) issues.push(`${where}: could not type into field "${label}"`);
  return filled;
}

/** Reads a <select>'s options so a test can pick one deterministically. */
async function readOptions(select: Locator): Promise<Array<{ value: string; label: string }>> {
  if ((await select.count()) === 0) return [];
  return select
    .evaluate((element: HTMLSelectElement) =>
      Array.from(element.options).map(option => ({
        value: option.value,
        label: (option.textContent || '').replace(/\s+/g, ' ').trim(),
      }))
    )
    .catch(() => []);
}

/** Selects the first option whose visible text contains `needle`. */
async function selectOptionContaining(select: Locator, needle: string): Promise<string> {
  const options = await readOptions(select);
  const match = options.find(
    option => option.value && option.label.toLowerCase().includes(needle.toLowerCase())
  );
  if (!match) return '';
  const selected = await select
    .selectOption(match.value, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  return selected ? match.value : '';
}

async function visibleToasts(page: Page): Promise<string[]> {
  return page
    .locator('[role="status"], [role="alert"]')
    .allInnerTexts()
    .then(texts => texts.map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean))
    .catch(() => []);
}

async function waitForRecruitmentPage(page: Page, route: string, issues: string[]) {
  await page
    .locator('main')
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => issues.push(`${route}: main never became visible`));
  // Every recruitment page renders a spinner until its lookups resolve, so wait
  // for the PageHeader <h1> rather than racing the loading branch.
  await page
    .locator('main h1')
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
}

async function gotoRecruitment(page: Page, route: string, issues: string[]) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await waitForRecruitmentPage(page, route, issues);
}

type PageAudit = {
  heading: string;
  controlCount: number;
  unlabeledControls: string[];
  disabledControls: number;
  overflow: boolean;
  leakedI18nKeys: string[];
};

async function auditPage(page: Page, label: string, issues: string[]): Promise<PageAudit> {
  const heading = await page
    .locator('main h1')
    .first()
    .innerText({ timeout: 5000 })
    .catch(() => '');
  if (!heading.trim()) issues.push(`${label}: page renders no level-1 heading`);

  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    .catch(() => false);
  if (overflow) issues.push(`${label}: horizontal overflow at 1440px`);

  const controls = await collectVisibleControls(page).catch(() => []);
  const unlabeledCount = controls.filter(control => !control.label).length;
  const unlabeled = [
    ...new Set(
      controls
        .filter(control => !control.label)
        .map(control => `${control.tag}${control.type ? `[${control.type}]` : ''}`)
    ),
  ];
  if (unlabeled.length) {
    issues.push(
      `${label}: ${unlabeledCount} visible controls have no accessible label (${unlabeled.join(', ')})`
    );
  }

  const mainText = await page
    .locator('main')
    .innerText()
    .catch(() => '');
  const leaked = [...new Set(mainText.match(I18N_KEY_PATTERN) || [])];
  if (leaked.length) {
    issues.push(`${label}: untranslated i18n key rendered as UI copy: ${leaked.join(', ')}`);
  }

  return {
    heading: heading.trim(),
    controlCount: controls.length,
    unlabeledControls: unlabeled,
    disabledControls: controls.filter(control => control.disabled).length,
    overflow,
    leakedI18nKeys: leaked,
  };
}

/**
 * Logs out, then logs the account in. Never throws: `loginAsLiveUser` asserts on
 * the post-login URL, and letting that assertion escape would abort the run
 * before the accumulated issues are reported. A failed login is recorded as an
 * issue instead; every downstream interaction in this file is individually
 * guarded, so the sweep degrades into findings rather than a stack trace.
 */
async function loginAs(page: Page, account: LocalSeedAccount, issues: string[]): Promise<boolean> {
  await clearLiveUserSession(page).catch(() => undefined);
  try {
    await loginAsLiveUser(page, account.email, account.password);
    return true;
  } catch (error) {
    issues.push(
      `login: ${account.role} (${account.email}) could not sign in (${String(
        error instanceof Error ? error.message : error
      )
        .split('\n')[0]
        .slice(0, 200)})`
    );
    return false;
  }
}

function writeReport(name: string, payload: unknown) {
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, name), JSON.stringify(payload, null, 2));
  } catch {
    // A report is a convenience; never fail the sweep over a disk write.
  }
}

/* ------------------------------------------------------------------ *
 * 1. Route access matrix + per-page audit
 * ------------------------------------------------------------------ */

type RouteResult = {
  role: string;
  route: string;
  expected: 'allowed' | 'restricted';
  observed: 'allowed' | 'restricted' | 'redirected' | 'login-failed';
  finalPath: string;
  audit: PageAudit | null;
  issues: string[];
};

test.describe('recruitment: route access matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test('every seeded role reaches exactly its permitted recruitment routes', async ({ page }) => {
    test.setTimeout(35 * 60 * 1000);
    const watcher = watchPage(page);
    const results: RouteResult[] = [];

    for (const role of LOCAL_SEED_ROLE_CODES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) continue;

      const allowedRoutes = RECRUITMENT_ROUTES.filter(route =>
        canAccessPath({ role: { code: role } }, route)
      );
      const routes: readonly string[] =
        allowedRoutes.length > 0 ? RECRUITMENT_ROUTES : DENIED_SPOT_CHECK;

      watcher.issues = [];
      if (!(await loginAs(page, account, watcher.issues))) {
        results.push({
          role,
          route: '(login)',
          expected: 'allowed',
          observed: 'login-failed',
          finalPath: new URL(page.url()).pathname,
          audit: null,
          issues: [...new Set(watcher.issues)],
        });
        continue;
      }

      for (const route of routes) {
        watcher.issues = [];
        const expectedAllowed = canAccessPath({ role: { code: role } }, route);
        const label = `${role} ${route}`;

        await gotoRecruitment(page, route, watcher.issues);

        const finalPath = new URL(page.url()).pathname;
        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);

        if (expectedAllowed && restricted) {
          watcher.issues.push(`${label}: route unexpectedly restricted`);
        }
        if (!expectedAllowed && !restricted) {
          watcher.issues.push(`${label}: route unexpectedly accessible (landed ${finalPath})`);
        }

        let audit: PageAudit | null = null;
        if (expectedAllowed && !restricted) {
          audit = await auditPage(page, label, watcher.issues);
        }

        results.push({
          role,
          route,
          expected: expectedAllowed ? 'allowed' : 'restricted',
          observed: restricted ? 'restricted' : finalPath === route ? 'allowed' : 'redirected',
          finalPath,
          audit,
          issues: [...new Set(watcher.issues)],
        });
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    writeReport('recruitment-route-matrix.json', results);

    const issues = results.flatMap(entry =>
      entry.issues.map(issue =>
        issue.startsWith(entry.role) ? issue : `${entry.role} ${entry.route}: ${issue}`
      )
    );
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * 2. Create forms: empty submit + read-only filter controls
 * ------------------------------------------------------------------ */

type FormProbe = {
  route: string;
  form: string;
  submitLabel: string;
  /** Controls left unsatisfied by HTML constraint validation. */
  invalidControls: number;
  mutationsFired: string[];
  serverRejections: string[];
  toastAfter: string[];
  verdict: string;
};

type EmptyFormSpec = {
  route: string;
  section: string;
  submitLabel: string;
  /** Button that opens a modal-hosted form before probing. */
  open?: string;
  /** Button that closes it again afterwards. */
  close?: string;
};

const EMPTY_FORM_SPECS: EmptyFormSpec[] = [
  {
    route: '/recruitment/requisitions',
    section: 'Create requisition',
    submitLabel: 'Create requisition',
    open: 'New requisition',
    close: 'Cancel',
  },
  { route: '/recruitment/manpower-planning', section: 'Create plan', submitLabel: 'Create plan' },
  {
    route: '/recruitment/job-postings',
    section: 'Create or update posting',
    submitLabel: 'Create posting',
  },
  {
    route: '/recruitment/candidates',
    section: 'Candidate profile',
    submitLabel: 'Create candidate',
  },
  {
    route: '/recruitment/applications',
    section: 'Create application',
    submitLabel: 'Create application',
  },
  {
    route: '/recruitment/interviews',
    section: 'Schedule interview',
    submitLabel: 'Schedule interview',
  },
  { route: '/recruitment/offers', section: 'Create or update offer', submitLabel: 'Create offer' },
  {
    route: '/recruitment/assessments',
    section: 'Create assessment',
    submitLabel: 'Create assessment',
  },
  { route: '/recruitment/referrals', section: 'Create referral', submitLabel: 'Submit referral' },
  {
    route: '/recruitment/background-verification',
    section: 'Create verification',
    submitLabel: 'Create verification',
  },
];

/** Search boxes that must filter without breaking the page or firing writes. */
const FILTER_SPECS: Array<{ route: string; placeholder: string }> = [
  {
    route: '/recruitment/requisitions',
    placeholder: 'Search title, code, department, or location',
  },
  { route: '/recruitment/candidates', placeholder: 'Search name, email, or skills' },
  { route: '/recruitment/applications', placeholder: 'Search candidate or requisition' },
  { route: '/recruitment/offers', placeholder: 'Search candidate or designation' },
  { route: '/recruitment/assessments', placeholder: 'Search assessment list' },
];

test.describe('recruitment: create-form validation', () => {
  test.describe.configure({ mode: 'serial' });

  test('every recruitment create form rejects an empty submit with visible feedback', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const watcher = watchPage(page);
    const issues: string[] = [];
    const probes: FormProbe[] = [];

    if (!(await loginAs(page, HR_MANAGER, issues))) {
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    for (const spec of EMPTY_FORM_SPECS) {
      await gotoRecruitment(page, spec.route, issues);

      const restricted = await page
        .getByRole('heading', { name: 'Access restricted' })
        .isVisible()
        .catch(() => false);
      if (restricted) {
        issues.push(`${spec.route}: HR_MANAGER is denied a route the recruitment module owns`);
        continue;
      }

      // Let any toast from the previous probe expire (react-hot-toast: 4s).
      await page.waitForTimeout(4500);

      let scope: Locator = sectionByTitle(page, spec.section);
      if (spec.open) {
        const opener = page.getByRole('button', { name: spec.open, exact: true });
        if ((await opener.count()) === 0) {
          issues.push(`${spec.route}: no "${spec.open}" button to open the ${spec.section} form`);
          continue;
        }
        await opener
          .first()
          .click({ timeout: 15000 })
          .catch(() => undefined);
        scope = page.getByRole('dialog');
        await scope
          .waitFor({ state: 'visible', timeout: 15000 })
          .catch(() => issues.push(`${spec.route}: "${spec.open}" did not open a dialog`));
      }

      if ((await scope.count()) === 0) {
        issues.push(`${spec.route}: form section "${spec.section}" is not rendered`);
        continue;
      }

      const submit = scope.getByRole('button', { name: spec.submitLabel, exact: true }).first();
      if ((await submit.count()) === 0) {
        issues.push(
          `${spec.route}: form "${spec.section}" has no "${spec.submitLabel}" submit button`
        );
        continue;
      }

      const toastsBefore = await visibleToasts(page);
      watcher.apiCalls = [];
      watcher.softApiErrors = [];
      watcher.expectApiErrors = true;
      await submit.click({ timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(2500);
      watcher.expectApiErrors = false;

      // Scoped to this form, so an unrelated form's empty required field on the
      // same page cannot be mistaken for this form validating itself.
      const invalidControls = await scope
        .evaluate(
          element =>
            element.querySelectorAll('input:invalid, select:invalid, textarea:invalid').length
        )
        .catch(() => 0);
      const toastsAfter = (await visibleToasts(page)).filter(text => !toastsBefore.includes(text));
      const mutations = [...watcher.apiCalls];
      const rejections = [...watcher.softApiErrors];

      let verdict: string;
      if (mutations.length === 0 && invalidControls > 0) {
        verdict = 'blocked by required-field validation';
      } else if (mutations.length === 0 && toastsAfter.length > 0) {
        verdict = 'blocked with an inline error message';
      } else if (mutations.length === 0) {
        verdict = 'silent no-op';
        issues.push(
          `${spec.route} "${spec.section}": empty submit did nothing -- no required-field validation, no request, no message`
        );
      } else if (rejections.some(entry => /^api 5\d\d/.test(entry))) {
        verdict = 'server error';
        issues.push(
          `${spec.route} "${spec.section}": empty submit produced a server error (${rejections.join(', ')})`
        );
      } else if (rejections.length > 0 && toastsAfter.length === 0) {
        verdict = 'server rejection, no user feedback';
        issues.push(
          `${spec.route} "${spec.section}": empty submit was sent to the server and rejected (${rejections.join(', ')}) but the UI showed no error -- the form fails silently`
        );
      } else if (rejections.length > 0) {
        verdict = 'server rejection surfaced to the user';
      } else {
        verdict = 'empty submit accepted';
        issues.push(
          `${spec.route} "${spec.section}": empty submit was accepted by the API (${mutations.join(', ')}) -- a blank record may have been created`
        );
      }

      probes.push({
        route: spec.route,
        form: spec.section,
        submitLabel: spec.submitLabel,
        invalidControls,
        mutationsFired: mutations,
        serverRejections: rejections,
        toastAfter: toastsAfter,
        verdict,
      });

      if (spec.close) {
        await scope
          .getByRole('button', { name: spec.close, exact: true })
          .first()
          .click({ timeout: 10000 })
          .catch(() => undefined);
      }
    }

    // Read-only filters must never blank a page or fire a write.
    for (const filter of FILTER_SPECS) {
      await gotoRecruitment(page, filter.route, issues);
      const input = page.getByPlaceholder(filter.placeholder).first();
      if ((await input.count()) === 0) {
        issues.push(`${filter.route}: search box "${filter.placeholder}" is missing`);
        continue;
      }
      watcher.apiCalls = [];
      await input.fill(`${TAG} no-such-record`, { timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1000);
      const stillRendered = await page
        .locator('main')
        .innerText()
        .then(text => text.trim().length > 0)
        .catch(() => false);
      if (!stillRendered) {
        issues.push(`${filter.route}: filtering to zero results left the page blank`);
      }
      if (watcher.apiCalls.length > 0) {
        issues.push(
          `${filter.route}: typing in a search box fired writes (${watcher.apiCalls.join(', ')})`
        );
      }
      await input.fill('', { timeout: 10000 }).catch(() => undefined);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    writeReport('recruitment-form-validation.json', probes);

    const all = [...new Set([...issues, ...watcher.issues])];
    expect(all, all.join('\n')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * 3. End-to-end hiring workflow
 * ------------------------------------------------------------------ */

const PLAN_TITLE = `${TAG} Manpower Plan`;
const REQ_TITLE = `${TAG} Platform Engineer`;
const POSTING_TITLE = `${TAG} Posting`;
const CANDIDATE_FIRST = 'E2E RBAC';
const CANDIDATE_LAST = `Candidate ${RUN}`;
const CANDIDATE_NAME = `${CANDIDATE_FIRST} ${CANDIDATE_LAST}`;
const CANDIDATE_EMAIL = `e2e.rbac.${RUN.toLowerCase()}@example.invalid`;
const OFFER_DESIGNATION = `${TAG} Engineer`;

/** Mirrors ManpowerPlanningService.resolveFiscalYear (April-start fiscal year). */
function fiscalYearNow(): number {
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

function isoDate(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

/** `YYYY-MM-DDTHH:mm` in local time, which is what datetime-local expects. */
function localDateTime(hoursFromNow: number): string {
  const date = new Date(Date.now() + hoursFromNow * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

/**
 * `page.request` shares the browser context's cookie jar, so every POST it sends
 * carries the session cookies -- which means the backend's CSRF middleware
 * (backend/src/common/security/csrf-protection.ts) requires a matching
 * `x-csrf-token` header. Without it the fallback would 403 instead of creating.
 */
async function csrfToken(page: Page): Promise<string> {
  const response = await page.request
    .get(`${API_BASE}/auth/csrf-token`, { timeout: 15000 })
    .catch(() => null);
  if (!response || !response.ok()) return '';
  const payload = (await response
    .json()
    .catch(() => ({}))) as { csrfToken?: string; data?: { csrfToken?: string } };
  return payload.data?.csrfToken || payload.csrfToken || '';
}

/** Direct API create, used only to unblock the chain when a UI form fails. */
async function apiCreate(
  page: Page,
  endpoint: string,
  body: Record<string, unknown>,
  issues: string[],
  label: string
): Promise<boolean> {
  const token = await csrfToken(page);
  if (!token) issues.push(`${label}: could not obtain a CSRF token for the API fallback`);
  const response = await page.request
    .post(`${API_BASE}${endpoint}`, {
      data: body,
      headers: token ? { 'x-csrf-token': token } : undefined,
      timeout: 30000,
    })
    .catch(() => null);
  if (!response) {
    issues.push(`${label}: API fallback request could not be sent`);
    return false;
  }
  if (!response.ok()) {
    const detail = await response.text().catch(() => '');
    issues.push(
      `${label}: API fallback create failed (${response.status()} ${detail.slice(0, 300)})`
    );
    return false;
  }
  return true;
}

/** The card <div> a list item renders, reached from the button carrying its title. */
function cardFor(page: Page, title: string): Locator {
  return page
    .getByRole('button', { name: new RegExp(escapeRe(title)) })
    .first()
    .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
}

async function clickIfPresent(target: Locator, issues: string[], label: string): Promise<boolean> {
  if ((await target.count()) === 0) {
    issues.push(`${label}: control not present`);
    return false;
  }
  const clicked = await target
    .first()
    .click({ timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  if (!clicked) issues.push(`${label}: control present but not clickable`);
  return clicked;
}

/**
 * True when the status badge inside a list card reads exactly `status`.
 * `exact: true` matters: the default substring match is case-insensitive, so a
 * loose "OPEN" would also match the row's "Open" action button.
 */
async function cardShowsStatus(page: Page, title: string, status: string): Promise<boolean> {
  return cardFor(page, title)
    .getByText(status, { exact: true })
    .first()
    .isVisible()
    .catch(() => false);
}

/** True when the requisition's pipeline row shows exactly the given status. */
async function requisitionRowShows(page: Page, status: string): Promise<boolean> {
  return page
    .getByRole('row')
    .filter({ hasText: REQ_TITLE })
    .first()
    .getByText(status, { exact: true })
    .first()
    .isVisible()
    .catch(() => false);
}

test.describe('recruitment: hiring workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test('manpower plan through to a sent offer, across the roles that own each step', async ({
    page,
  }) => {
    test.setTimeout(35 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;
    const timeline: string[] = [];
    const note = (step: string) => timeline.push(step);

    // ---------------------------------------------------------------- //
    // HR_MANAGER raises a manpower plan. The requisition approval workflow
    // validates every requisition against an APPROVED plan, so this is the
    // real first step of the hiring chain, not scaffolding.
    // ---------------------------------------------------------------- //
    await loginAs(page, HR_MANAGER, issues);
    await gotoRecruitment(page, '/recruitment/manpower-planning', issues);

    const planForm = sectionByTitle(page, 'Create plan');
    const departmentOptions = (
      await readOptions(fieldControl(page, planForm, 'Department'))
    ).filter(option => option.value);
    if (departmentOptions.length === 0) {
      issues.push('manpower planning: the department selector offers nothing to plan against');
    }
    const targetDepartment =
      departmentOptions.find(option => /quality assurance/i.test(option.label)) ||
      departmentOptions.find(option => /engineering/i.test(option.label)) ||
      departmentOptions[0];

    let planCreated = false;
    if (targetDepartment) {
      await fillField(page, planForm, 'Title', PLAN_TITLE, issues, 'manpower plan');
      await fillField(
        page,
        planForm,
        'Fiscal year',
        String(fiscalYearNow()),
        issues,
        'manpower plan'
      );
      await fillField(
        page,
        planForm,
        'Description',
        `${TAG} headcount plan created by the live recruitment certification sweep.`,
        issues,
        'manpower plan'
      );
      await fillField(page, planForm, 'Total budget', '1000000000', issues, 'manpower plan');

      // One generous row per real department, so this plan never narrows what
      // any other department is allowed to raise.
      const rows = departmentOptions.slice(0, 8);
      for (let index = 1; index < rows.length; index += 1) {
        await clickIfPresent(
          planForm.getByRole('button', { name: 'Add department row', exact: true }),
          issues,
          'manpower plan: add department row'
        );
      }
      for (let index = 0; index < rows.length; index += 1) {
        await fieldControls(page, planForm, 'Department')
          .nth(index)
          .selectOption(rows[index].value, { timeout: 15000 })
          .catch(() =>
            issues.push(`manpower plan: could not select the department on row ${index + 1}`)
          );
        await fieldControls(page, planForm, 'Planned headcount')
          .nth(index)
          .fill('500', { timeout: 15000 })
          .catch(() => undefined);
        await fieldControls(page, planForm, 'Approved headcount')
          .nth(index)
          .fill('500', { timeout: 15000 })
          .catch(() => undefined);
        await fieldControls(page, planForm, 'Allocated budget')
          .nth(index)
          .fill('100000000', { timeout: 15000 })
          .catch(() => undefined);
        await fieldControls(page, planForm, 'Attrition forecast')
          .nth(index)
          .fill('0', { timeout: 15000 })
          .catch(() => undefined);
        await fieldControls(page, planForm, 'Notes')
          .nth(index)
          .fill(TAG, { timeout: 15000 })
          .catch(() => undefined);
      }

      await clickIfPresent(
        planForm.getByRole('button', { name: 'Create plan', exact: true }),
        issues,
        'manpower plan: create'
      );
      await page.waitForTimeout(2500);

      planCreated = await page
        .getByText(PLAN_TITLE, { exact: false })
        .first()
        .isVisible()
        .catch(() => false);
      if (!planCreated) {
        issues.push(`manpower plan: "${PLAN_TITLE}" did not appear in the plan list after create`);
      } else {
        note('manpower plan created (DRAFT)');
      }
    }

    if (planCreated) {
      await clickIfPresent(
        cardFor(page, PLAN_TITLE).getByRole('button', { name: 'Submit', exact: true }),
        issues,
        'manpower plan: submit for approval'
      );
      await page.waitForTimeout(2500);
      if (!(await cardShowsStatus(page, PLAN_TITLE, 'SUBMITTED'))) {
        issues.push('manpower plan: status did not become SUBMITTED after Submit');
      } else {
        note('manpower plan SUBMITTED by HR_MANAGER');
      }

      // HR_ADMIN approves the plan.
      await loginAs(page, HR_ADMIN, issues);
      await gotoRecruitment(page, '/recruitment/manpower-planning', issues);
      await clickIfPresent(
        cardFor(page, PLAN_TITLE).getByRole('button', { name: 'Approve', exact: true }),
        issues,
        'manpower plan: approve'
      );
      await page.waitForTimeout(2500);
      if (!(await cardShowsStatus(page, PLAN_TITLE, 'APPROVED'))) {
        issues.push('manpower plan: status did not become APPROVED after HR_ADMIN approval');
      } else {
        note('manpower plan APPROVED by HR_ADMIN');
      }
    }

    // ---------------------------------------------------------------- //
    // HR_MANAGER raises the requisition.
    // ---------------------------------------------------------------- //
    await loginAs(page, HR_MANAGER, issues);
    await gotoRecruitment(page, '/recruitment/requisitions', issues);

    await clickIfPresent(
      page.getByRole('button', { name: 'New requisition', exact: true }),
      issues,
      'requisition: open the create modal'
    );
    const requisitionDialog = page.getByRole('dialog');
    await requisitionDialog
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => issues.push('requisition: the create modal never opened'));

    const locationOptions = (
      await readOptions(fieldControl(page, requisitionDialog, 'Location'))
    ).filter(option => option.value);
    if (locationOptions.length === 0) {
      issues.push('requisition: the location selector has no options');
    }

    if (targetDepartment && locationOptions.length > 0) {
      await fillField(page, requisitionDialog, 'Title', REQ_TITLE, issues, 'requisition');
      await fillField(
        page,
        requisitionDialog,
        'Description',
        `${TAG} requisition raised by the live recruitment certification sweep.`,
        issues,
        'requisition'
      );
      await fillField(page, requisitionDialog, 'Hiring reason', 'EXPANSION', issues, 'requisition');
      await fieldControl(page, requisitionDialog, 'Department')
        .selectOption(targetDepartment.value, { timeout: 15000 })
        .catch(() => issues.push('requisition: could not select a department'));
      await fieldControl(page, requisitionDialog, 'Location')
        .selectOption(locationOptions[0].value, { timeout: 15000 })
        .catch(() => issues.push('requisition: could not select a location'));
      await fillField(
        page,
        requisitionDialog,
        'Requisition type',
        'NEW_POSITION',
        issues,
        'requisition'
      );
      await fillField(page, requisitionDialog, 'Priority', 'MEDIUM', issues, 'requisition');
      await fillField(page, requisitionDialog, 'Positions', '1', issues, 'requisition');
      await fillField(page, requisitionDialog, 'Min experience', '0', issues, 'requisition');
      await fillField(page, requisitionDialog, 'Max experience', '5', issues, 'requisition');
      await fillField(page, requisitionDialog, 'Min salary', '50000', issues, 'requisition');
      await fillField(page, requisitionDialog, 'Max salary', '100000', issues, 'requisition');
      await fillField(
        page,
        requisitionDialog,
        'Required skills',
        'TypeScript, Playwright',
        issues,
        'requisition'
      );

      await clickIfPresent(
        requisitionDialog.getByRole('button', { name: 'Create requisition', exact: true }),
        issues,
        'requisition: submit the create form'
      );
      await page.waitForTimeout(3000);
    }

    let requisitionVisible = await page
      .getByText(REQ_TITLE, { exact: false })
      .first()
      .isVisible()
      .catch(() => false);

    if (!requisitionVisible) {
      issues.push(
        `requisition: "${REQ_TITLE}" was not created from the UI form -- falling back to the API so the rest of the hiring chain can still be exercised`
      );
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Cancel', exact: true })
        .first()
        .click({ timeout: 10000 })
        .catch(() => undefined);

      const me = (await page.request
        .get(`${API_BASE}/auth/me`, { timeout: 20000 })
        .then(response => (response.ok() ? response.json() : null))
        .catch(() => null)) as Record<string, any> | null;
      const profile = (me?.data ?? me ?? {}) as Record<string, any>;
      const companyId: string =
        profile?.employee?.companyId || profile?.user?.employee?.companyId || '';

      if (companyId && targetDepartment && locationOptions.length > 0) {
        await apiCreate(
          page,
          '/job-requisitions',
          {
            title: REQ_TITLE,
            description: `${TAG} requisition created through the API fallback.`,
            companyId,
            departmentId: targetDepartment.value,
            locationId: locationOptions[0].value,
            requiredSkills: ['TypeScript', 'Playwright'],
            minExperience: 0,
            maxExperience: 5,
            minSalary: 50000,
            maxSalary: 100000,
            positions: 1,
            requisitionType: 'NEW_POSITION',
            priority: 'MEDIUM',
          },
          issues,
          'requisition'
        );
      } else {
        issues.push('requisition: could not resolve the company context for the API fallback');
      }

      await gotoRecruitment(page, '/recruitment/requisitions', issues);
      requisitionVisible = await page
        .getByText(REQ_TITLE, { exact: false })
        .first()
        .isVisible()
        .catch(() => false);
    } else {
      note('requisition created (DRAFT) by HR_MANAGER');
    }

    if (!requisitionVisible) {
      issues.push('requisition: no requisition exists, so the hiring workflow cannot continue');
      await clearLiveUserSession(page).catch(() => undefined);
      writeReport('recruitment-workflow.json', {
        run: RUN,
        tag: TAG,
        timeline,
        issues: [...new Set(issues)],
      });
      const blocked = [...new Set(issues)];
      expect(blocked, blocked.join('\n')).toEqual([]);
      return;
    }

    // DRAFT -> PENDING_APPROVAL
    await clickIfPresent(
      page
        .getByRole('row')
        .filter({ hasText: REQ_TITLE })
        .first()
        .getByRole('button', { name: 'Submit', exact: true }),
      issues,
      'requisition: submit for approval'
    );
    await page.waitForTimeout(2500);
    if (!(await requisitionRowShows(page, 'PENDING_APPROVAL'))) {
      issues.push('requisition: status did not become PENDING_APPROVAL after Submit');
    } else {
      note('requisition PENDING_APPROVAL');
    }

    // ---------------------------------------------------------------- //
    // HR_ADMIN clears the four-step approval workflow.
    // ---------------------------------------------------------------- //
    await loginAs(page, HR_ADMIN, issues);
    await gotoRecruitment(page, '/recruitment/requisitions', issues);

    for (let step = 1; step <= 4; step += 1) {
      const approveButton = page
        .getByRole('row')
        .filter({ hasText: REQ_TITLE })
        .first()
        .getByRole('button', { name: 'Approve', exact: true });
      if ((await approveButton.count()) === 0) break;
      await approveButton
        .first()
        .click({ timeout: 20000 })
        .catch(() => undefined);

      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
      await fillField(
        page,
        dialog,
        'Approval remarks',
        `${TAG} approval step ${step}`,
        issues,
        'requisition approval'
      );
      await clickIfPresent(
        dialog.getByRole('button', { name: 'Approve requisition', exact: true }),
        issues,
        `requisition: confirm approval step ${step}`
      );
      await page.waitForTimeout(2500);
    }

    if (!(await requisitionRowShows(page, 'APPROVED'))) {
      issues.push('requisition: did not reach APPROVED after the four workflow approval steps');
    } else {
      note('requisition APPROVED after 4 workflow steps (HR_ADMIN)');
    }

    // ---------------------------------------------------------------- //
    // HR_MANAGER opens the requisition and runs the hiring pipeline.
    // ---------------------------------------------------------------- //
    await loginAs(page, HR_MANAGER, issues);
    await gotoRecruitment(page, '/recruitment/requisitions', issues);

    await clickIfPresent(
      page
        .getByRole('row')
        .filter({ hasText: REQ_TITLE })
        .first()
        .getByRole('button', { name: 'Open', exact: true }),
      issues,
      'requisition: open for applications'
    );
    await page.waitForTimeout(2500);
    if (!(await requisitionRowShows(page, 'OPEN'))) {
      issues.push('requisition: did not reach OPEN after the Open action');
    } else {
      note('requisition OPEN');
    }

    // --- job posting -------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/job-postings', issues);
    const postingForm = sectionByTitle(page, 'Create or update posting');
    const postingRequisition = await selectOptionContaining(
      fieldControl(page, postingForm, 'Requisition'),
      REQ_TITLE
    );
    if (!postingRequisition) {
      issues.push('job posting: the new requisition is not offered in the requisition selector');
    } else {
      await fillField(page, postingForm, 'Title', POSTING_TITLE, issues, 'job posting');
      await fillField(
        page,
        postingForm,
        'Description',
        `${TAG} posting published by the certification sweep.`,
        issues,
        'job posting'
      );
      await fillField(
        page,
        postingForm,
        'Source channels',
        'CAREER_PORTAL, REFERRAL',
        issues,
        'job posting'
      );
      await fillField(page, postingForm, 'SEO title', POSTING_TITLE, issues, 'job posting');
      await clickIfPresent(
        postingForm.getByRole('button', { name: 'Create posting', exact: true }),
        issues,
        'job posting: create'
      );
      await page.waitForTimeout(3000);

      const postingVisible = await page
        .getByText(POSTING_TITLE, { exact: false })
        .first()
        .isVisible()
        .catch(() => false);
      if (!postingVisible) {
        issues.push(`job posting: "${POSTING_TITLE}" did not appear in the posting inventory`);
      } else {
        note('job posting created (DRAFT)');
        await clickIfPresent(
          cardFor(page, POSTING_TITLE).getByRole('button', { name: 'Publish', exact: true }),
          issues,
          'job posting: publish'
        );
        await page.waitForTimeout(2500);
        if (!(await cardShowsStatus(page, POSTING_TITLE, 'PUBLISHED'))) {
          issues.push('job posting: status did not become PUBLISHED after Publish');
        } else {
          note('job posting PUBLISHED');
        }
      }
    }

    // --- candidate ---------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/candidates', issues);
    const candidateForm = sectionByTitle(page, 'Candidate profile');
    await fillField(page, candidateForm, 'First name', CANDIDATE_FIRST, issues, 'candidate');
    await fillField(page, candidateForm, 'Last name', CANDIDATE_LAST, issues, 'candidate');
    await fillField(page, candidateForm, 'Email', CANDIDATE_EMAIL, issues, 'candidate');
    await fillField(page, candidateForm, 'Phone', '9000000001', issues, 'candidate');
    await fillField(page, candidateForm, 'Skills', 'TypeScript, Playwright', issues, 'candidate');
    await fillField(page, candidateForm, 'Current company', `${TAG} Ltd`, issues, 'candidate');
    await fillField(page, candidateForm, 'Total experience', '4', issues, 'candidate');
    await fillField(page, candidateForm, 'Notes', `${TAG} candidate`, issues, 'candidate');
    await clickIfPresent(
      candidateForm.getByRole('button', { name: 'Create candidate', exact: true }),
      issues,
      'candidate: create'
    );
    await page.waitForTimeout(3000);

    const candidateVisible = await page
      .getByText(CANDIDATE_LAST, { exact: false })
      .first()
      .isVisible()
      .catch(() => false);
    if (!candidateVisible) {
      issues.push(
        `candidate: "${CANDIDATE_NAME}" did not appear in the candidate list after create`
      );
    } else {
      note('candidate created');
    }

    // --- application -------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/applications', issues);
    const applicationForm = sectionByTitle(page, 'Create application');
    const pickedCandidate = await selectOptionContaining(
      fieldControl(page, applicationForm, 'Candidate'),
      CANDIDATE_LAST
    );
    const pickedRequisition = await selectOptionContaining(
      fieldControl(page, applicationForm, 'Requisition'),
      REQ_TITLE
    );
    if (!pickedCandidate) {
      issues.push('application: the new candidate is not offered in the candidate selector');
    }
    if (!pickedRequisition) {
      issues.push('application: the open requisition is not offered in the requisition selector');
    }

    let applicationCreated = false;
    if (pickedCandidate && pickedRequisition) {
      await fillField(page, applicationForm, 'Remarks', `${TAG} application`, issues, 'application');
      await clickIfPresent(
        applicationForm.getByRole('button', { name: 'Create application', exact: true }),
        issues,
        'application: create'
      );
      await page.waitForTimeout(3000);
      applicationCreated = await page
        .getByRole('row')
        .filter({ hasText: CANDIDATE_LAST })
        .first()
        .isVisible()
        .catch(() => false);
      if (!applicationCreated) {
        issues.push('application: the new application did not appear in the pipeline table');
      } else {
        note('application created (APPLIED)');
      }
    }

    if (applicationCreated) {
      // APPLIED -> SCREENING via the per-row stage selector.
      const stageSelect = page
        .getByRole('combobox', {
          name: new RegExp(`Pipeline stage for .*${escapeRe(CANDIDATE_LAST)}`),
        })
        .first();
      if ((await stageSelect.count()) === 0) {
        issues.push('application: the pipeline row has no labelled stage selector');
      } else {
        const stageOptions = (await readOptions(stageSelect)).filter(option => option.value);
        const screening =
          stageOptions.find(option => /screening/i.test(option.value)) ||
          stageOptions.find(option => /screening/i.test(option.label));
        if (!screening) {
          // Without a saved stage configuration the page derives the stage list
          // from the stages already present in the pipeline, so a brand new
          // application can only ever be "moved" to the stage it is already in.
          issues.push(
            `application: the pipeline stage selector offers no SCREENING stage (only ${
              stageOptions.map(option => option.value).join(', ') || 'nothing'
            }), so a new application cannot be advanced from the pipeline table`
          );
        } else {
          await stageSelect
            .selectOption(screening.value, { timeout: 15000 })
            .catch(() => undefined);
          await page.waitForTimeout(2500);
          note(`application moved to ${screening.value}`);
        }
      }
    }

    // --- interview ---------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/interviews', issues);
    const interviewForm = sectionByTitle(page, 'Schedule interview');
    const interviewApplication = await selectOptionContaining(
      fieldControl(page, interviewForm, 'Application'),
      CANDIDATE_LAST
    );
    const interviewerOptions = (
      await readOptions(fieldControl(page, interviewForm, 'Interviewer'))
    ).filter(option => option.value);
    const interviewer =
      interviewerOptions.find(option =>
        option.label
          .toLowerCase()
          .includes(`${ENG_MANAGER.firstName} ${ENG_MANAGER.lastName}`.toLowerCase())
      ) || interviewerOptions[0];

    let interviewCreated = false;
    if (!interviewApplication) {
      issues.push('interview: the new application is not offered in the application selector');
    } else if (!interviewer) {
      issues.push('interview: the interviewer selector has no options');
    } else {
      await fieldControl(page, interviewForm, 'Interviewer')
        .selectOption(interviewer.value, { timeout: 15000 })
        .catch(() => issues.push('interview: could not select an interviewer'));
      await fillField(page, interviewForm, 'Round', 'TECHNICAL', issues, 'interview');
      await fillField(page, interviewForm, 'Scheduled at', localDateTime(26), issues, 'interview');
      await fillField(page, interviewForm, 'Duration minutes', '60', issues, 'interview');
      await fillField(page, interviewForm, 'Location', `${TAG} Room`, issues, 'interview');
      await clickIfPresent(
        interviewForm.getByRole('button', { name: 'Schedule interview', exact: true }),
        issues,
        'interview: schedule'
      );
      await page.waitForTimeout(3000);

      interviewCreated = await page
        .getByRole('button', { name: new RegExp(escapeRe(CANDIDATE_LAST)) })
        .first()
        .isVisible()
        .catch(() => false);
      if (!interviewCreated) {
        issues.push('interview: the scheduled interview did not appear in the interview list');
      } else {
        note('interview SCHEDULED');
      }
    }

    // --- referral ----------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/referrals', issues);
    const referralForm = sectionByTitle(page, 'Create referral');
    const referralCandidate = await selectOptionContaining(
      fieldControl(page, referralForm, 'Candidate'),
      CANDIDATE_LAST
    );
    const referralRequisition = await selectOptionContaining(
      fieldControl(page, referralForm, 'Requisition'),
      REQ_TITLE
    );
    if (!referralCandidate) {
      issues.push('referral: the new candidate is not offered in the referral candidate selector');
    } else {
      if (!referralRequisition) {
        issues.push(
          'referral: the open requisition is not offered in the referral requisition selector'
        );
      }
      await clickIfPresent(
        referralForm.getByRole('button', { name: 'Submit referral', exact: true }),
        issues,
        'referral: submit'
      );
      await page.waitForTimeout(3000);

      const referralCard = page
        .getByRole('button', { name: new RegExp(escapeRe(CANDIDATE_LAST)) })
        .first();
      const referralVisible = await referralCard.isVisible().catch(() => false);
      if (!referralVisible) {
        issues.push('referral: the new referral did not appear in the referral list');
      } else {
        note('referral SUBMITTED');
        await referralCard.click({ timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(1500);
        const statusSection = sectionByTitle(page, 'Status');
        if ((await statusSection.count()) === 0) {
          issues.push('referral: selecting a referral did not reveal the status panel');
        } else {
          await fillField(page, statusSection, 'Status', 'SCREENING', issues, 'referral status');
          await fillField(
            page,
            statusSection,
            'Remarks',
            `${TAG} screening`,
            issues,
            'referral status'
          );
          await clickIfPresent(
            statusSection.getByRole('button', { name: 'Update status', exact: true }),
            issues,
            'referral: update status'
          );
          await page.waitForTimeout(2500);
          note('referral moved to SCREENING');
        }
      }
    }

    // --- offer -------------------------------------------------------- //
    await gotoRecruitment(page, '/recruitment/offers', issues);
    const offerForm = sectionByTitle(page, 'Create or update offer');
    const offerApplication = await selectOptionContaining(
      fieldControl(page, offerForm, 'Application'),
      CANDIDATE_LAST
    );
    const offerDepartments = (
      await readOptions(fieldControl(page, offerForm, 'Department'))
    ).filter(option => option.value);
    const offerLocations = (await readOptions(fieldControl(page, offerForm, 'Location'))).filter(
      option => option.value
    );

    let offerCreated = false;
    if (!offerApplication) {
      issues.push('offer: the new application is not offered in the offer application selector');
    } else if (offerDepartments.length === 0 || offerLocations.length === 0) {
      issues.push('offer: the department or location selector has no options');
    } else {
      const offerDepartment =
        offerDepartments.find(option => option.value === targetDepartment?.value) ||
        offerDepartments[0];
      await fieldControl(page, offerForm, 'Department')
        .selectOption(offerDepartment.value, { timeout: 15000 })
        .catch(() => undefined);
      await fieldControl(page, offerForm, 'Location')
        .selectOption(offerLocations[0].value, { timeout: 15000 })
        .catch(() => undefined);
      await fillField(page, offerForm, 'Designation', OFFER_DESIGNATION, issues, 'offer');
      await fillField(page, offerForm, 'Joining date', isoDate(60), issues, 'offer');
      await fillField(page, offerForm, 'Valid until', isoDate(30), issues, 'offer');
      // Inside the requisition's 50k-100k band, which the API enforces.
      await fillField(page, offerForm, 'CTC', '80000', issues, 'offer');
      await fillField(page, offerForm, 'Basic salary', '40000', issues, 'offer');
      await fillField(page, offerForm, 'Variable pay', '0', issues, 'offer');
      await fillField(page, offerForm, 'Bonus', '0', issues, 'offer');
      await clickIfPresent(
        offerForm.getByRole('button', { name: 'Create offer', exact: true }),
        issues,
        'offer: create'
      );
      await page.waitForTimeout(3000);

      offerCreated = await page
        .getByText(OFFER_DESIGNATION, { exact: false })
        .first()
        .isVisible()
        .catch(() => false);
      if (!offerCreated) {
        issues.push(
          `offer: "${OFFER_DESIGNATION}" did not appear in the offer pipeline after create`
        );
      } else {
        note('offer created (DRAFT)');
      }
    }

    const selectOffer = async (label: string): Promise<boolean> => {
      const offerCard = page
        .getByRole('button', { name: new RegExp(escapeRe(OFFER_DESIGNATION)) })
        .first();
      if ((await offerCard.count()) === 0) {
        issues.push(`${label}: the offer is not selectable in the offer pipeline`);
        return false;
      }
      await offerCard.click({ timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      return true;
    };

    const approveOfferStep = async (step: string, label: string) => {
      if (!(await selectOffer(label))) return;
      const workflow = sectionByTitle(page, 'Workflow actions');
      if ((await workflow.count()) === 0) {
        issues.push(`${label}: the workflow actions panel did not appear for the selected offer`);
        return;
      }
      await fillField(page, workflow, 'Approval step', step, issues, label);
      await fillField(
        page,
        workflow,
        'Approval remarks',
        `${TAG} ${step.toLowerCase()} approval`,
        issues,
        label
      );
      await clickIfPresent(
        workflow.getByRole('button', { name: 'Approve', exact: true }),
        issues,
        label
      );
      await page.waitForTimeout(2500);
      note(`offer ${step} step approved`);
    };

    if (offerCreated) {
      if (await selectOffer('offer: submit for approval')) {
        await clickIfPresent(
          sectionByTitle(page, 'Workflow actions').getByRole('button', {
            name: 'Submit for approval',
            exact: true,
          }),
          issues,
          'offer: submit for approval'
        );
        await page.waitForTimeout(2500);
        note('offer PENDING_APPROVAL');
      }

      // MANAGER step -- a line manager, never the requester.
      await loginAs(page, ENG_MANAGER, issues);
      await gotoRecruitment(page, '/recruitment/offers', issues);
      await approveOfferStep('MANAGER', 'offer: MANAGER approval (MANAGER)');

      // HR step.
      await loginAs(page, HR_ADMIN, issues);
      await gotoRecruitment(page, '/recruitment/offers', issues);
      await approveOfferStep('HR', 'offer: HR approval (HR_ADMIN)');

      // FINANCE step: the backend restricts it to FINANCE_ADMIN / SUPER_ADMIN,
      // so check whether a finance approver can reach the offers screen at all.
      await loginAs(page, FINANCE_ADMIN, issues);
      await page.goto('/recruitment/offers', { waitUntil: 'domcontentloaded' });
      await waitForRecruitmentPage(page, '/recruitment/offers', issues);
      const financeRestricted = await page
        .getByRole('heading', { name: 'Access restricted' })
        .isVisible()
        .catch(() => false);
      if (financeRestricted) {
        issues.push(
          'offer approval deadlock: the FINANCE approval step is restricted to FINANCE_ADMIN/SUPER_ADMIN on the server, but route access blocks FINANCE_ADMIN from /recruitment/offers, so a finance approver can never clear that step in the web app'
        );
      }
      note(`FINANCE_ADMIN offers page ${financeRestricted ? 'restricted' : 'accessible'}`);

      // SUPER_ADMIN is the only UI-reachable role permitted for both remaining
      // steps (and is exempt from the one-step-per-person rule).
      await loginAs(page, SUPER_ADMIN, issues);
      await gotoRecruitment(page, '/recruitment/offers', issues);
      await approveOfferStep('FINANCE', 'offer: FINANCE approval (SUPER_ADMIN)');
      await approveOfferStep('FINAL', 'offer: FINAL approval (SUPER_ADMIN)');

      // HR_MANAGER extends the approved offer to the candidate.
      await loginAs(page, HR_MANAGER, issues);
      await gotoRecruitment(page, '/recruitment/offers', issues);
      if (await selectOffer('offer: send')) {
        await clickIfPresent(
          sectionByTitle(page, 'Workflow actions').getByRole('button', {
            name: 'Send offer',
            exact: true,
          }),
          issues,
          'offer: send'
        );
        await page.waitForTimeout(3000);
        note('offer SENT');
      }
    }

    // ---------------------------------------------------------------- //
    // Persistence: what the UI claimed must be what the database holds.
    // ---------------------------------------------------------------- //
    const persisted: Record<string, unknown> = {};
    try {
      const plan = await prisma.manpowerPlan.findFirst({ where: { title: PLAN_TITLE } });
      persisted.manpowerPlan = plan ? { id: plan.id, status: plan.status } : null;
      if (planCreated && !plan) issues.push('persistence: the manpower plan was not stored');
      if (plan && plan.status !== 'APPROVED') {
        issues.push(`persistence: manpower plan is ${plan.status}, expected APPROVED`);
      }

      const requisition = await prisma.jobRequisition.findFirst({ where: { title: REQ_TITLE } });
      persisted.requisition = requisition
        ? { id: requisition.id, code: requisition.requisitionCode, status: requisition.status }
        : null;
      if (!requisition) issues.push('persistence: the requisition was not stored');
      if (requisition && requisition.status !== 'OPEN') {
        issues.push(`persistence: requisition is ${requisition.status}, expected OPEN`);
      }

      const posting = await prisma.jobPosting.findFirst({ where: { title: POSTING_TITLE } });
      persisted.jobPosting = posting ? { id: posting.id, status: posting.status } : null;
      if (posting && posting.status !== 'PUBLISHED') {
        issues.push(`persistence: job posting is ${posting.status}, expected PUBLISHED`);
      }

      const candidate = await prisma.candidate.findFirst({ where: { email: CANDIDATE_EMAIL } });
      persisted.candidate = candidate ? { id: candidate.id } : null;
      if (candidateVisible && !candidate) issues.push('persistence: the candidate was not stored');

      if (requisition && candidate) {
        const application = await prisma.jobApplication.findFirst({
          where: { requisitionId: requisition.id, candidateId: candidate.id },
        });
        persisted.application = application
          ? { id: application.id, stage: application.stage, status: application.status }
          : null;
        if (applicationCreated && !application) {
          issues.push('persistence: the application was not stored');
        }

        if (application) {
          const interview = await prisma.interview.findFirst({
            where: { applicationId: application.id },
          });
          persisted.interview = interview
            ? { id: interview.id, status: interview.status, round: interview.round }
            : null;
          if (interviewCreated && !interview) {
            issues.push('persistence: the interview was not stored');
          }

          const offer = await prisma.offer.findFirst({ where: { applicationId: application.id } });
          persisted.offer = offer ? { id: offer.id, status: offer.status } : null;
          if (offerCreated && !offer) issues.push('persistence: the offer was not stored');
          if (offer && offer.status !== 'SENT') {
            issues.push(
              `persistence: offer is ${offer.status}, expected SENT after the full approval chain`
            );
          }
        }

        const referral = await prisma.employeeReferral.findFirst({
          where: { candidateId: candidate.id },
        });
        persisted.referral = referral ? { id: referral.id, status: referral.status } : null;
      }
    } catch (error) {
      issues.push(`persistence: database verification failed (${String(error).slice(0, 200)})`);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    writeReport('recruitment-workflow.json', {
      run: RUN,
      tag: TAG,
      timeline,
      persisted,
      issues: [...new Set(issues)],
    });

    const all = [...new Set(issues)];
    expect(all, all.join('\n')).toEqual([]);
  });
});
