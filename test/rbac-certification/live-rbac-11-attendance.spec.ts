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
import { collectVisibleControls, protectedRoutes, reportDir } from './support/rbac';

/**
 * Module 3 (Attendance) certification sweep.
 *
 * Findings-style: nothing here asserts on a specific business record it did not create,
 * and an empty list is never treated as a failure. Every step accumulates human-readable
 * strings into `issues` and the test ends on `expect(issues).toEqual([])`, so selector
 * drift degrades into a described finding rather than a stack trace.
 *
 * Covered end to end, through the UI, verified in the database:
 *   - role matrix over every /attendance* route declared in App.tsx
 *   - employee check-in -> break start -> break end -> check-out, plus geo verification
 *   - HR_ADMIN attendance-policy rule editors (grace / penalty / impact / WFH eligibility /
 *     escalation) and export-template creation
 *   - regularization raised by a report and approved by their reporting manager
 *   - WFH request raised, approved by the reporting manager, then used for WFH check-in,
 *     periodic location verification, and WFH check-out
 *   - shift create / edit / assign / bulk-assign / calendar / swap + bid decisions by HR
 */

const RUN = Date.now().toString(36).toUpperCase().slice(-6);
const marker = (label: string) => `E2E RBAC ${label} ${RUN}`;

const FALLBACK_ROUTES = [
  '/attendance',
  '/attendance/biometric',
  '/attendance/client-visits',
  '/attendance/dashboard',
  '/attendance/late',
  '/attendance/overtime',
  '/attendance/policies',
  '/attendance/regularization',
  '/attendance/shifts',
  '/attendance/wfh',
];

/** Every concrete attendance route App.tsx declares (falls back if the parser changes). */
const ATTENDANCE_ROUTES = (() => {
  const discovered = protectedRoutes().filter(
    route => route === '/attendance' || route.startsWith('/attendance/')
  );
  return discovered.length ? discovered : FALLBACK_ROUTES;
})();

const MATRIX_ROLES: LocalSeedRoleCode[] = [
  'SUPER_ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'L&D_MANAGER',
  'ADMIN',
  'FINANCE_ADMIN',
];

const REQUESTER = accountByEmail('platform.lead@local.hrms'); // EMP-0009, MANAGER
const APPROVER = accountByEmail('eng.manager@local.hrms'); // EMP-0005, REQUESTER's manager
const HR = accountByEmail('hr.admin@local.hrms'); // EMP-0002, HR_ADMIN
const WORKER = accountByEmail('employee@local.hrms'); // EMP-0010, EMPLOYEE
const WORKER2 = accountByEmail('employee2@local.hrms'); // EMP-0011, EMPLOYEE
const WORKER3 = accountByEmail('qa.engineer@local.hrms'); // EMP-0012, EMPLOYEE

// ---------------------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------------------

type Diagnostics = {
  issues: string[];
  push: (message: string) => void;
  step: (label: string) => void;
};

const createDiagnostics = (page: Page): Diagnostics => {
  const issues: string[] = [];
  let step = 'setup';

  const push = (message: string) => {
    const entry = `${step} | ${message}`;
    if (!issues.includes(entry)) issues.push(entry);
  };

  page.on('pageerror', error => push(`pageerror: ${error.message.split('\n')[0]}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
    push(`console: ${text.slice(0, 300)}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    if (response.status() < 400) return;
    const { pathname } = new URL(url);
    if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) {
      return;
    }
    push(`api ${response.status()}: ${response.request().method()} ${pathname}`);
  });
  page.on('requestfailed', request => {
    if (!request.url().includes('/api/')) return;
    const errorText = request.failure()?.errorText || '';
    if (/net::ERR_ABORTED/i.test(errorText)) return;
    push(`requestfailed: ${request.method()} ${new URL(request.url()).pathname} ${errorText}`);
  });

  return {
    issues,
    push,
    step: (label: string) => {
      step = label;
    },
  };
};

// ---------------------------------------------------------------------------------------
// Small, always-guarded interaction helpers
// ---------------------------------------------------------------------------------------

const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
};

const isRestricted = (page: Page) =>
  page
    .getByRole('heading', { name: 'Access restricted' })
    .isVisible()
    .catch(() => false);

/**
 * Baseline every visited page must satisfy: <main> renders, a level-1 heading orients the
 * user, nothing pushes the page sideways at 1440px, and every visible control is labelled.
 */
const auditCurrentPage = async (page: Page, diag: Diagnostics) => {
  await page
    .locator('main')
    .waitFor({ state: 'visible', timeout: 20000 })
    .catch(() => diag.push('main never became visible'));
  await settle(page);

  const heading = (
    await page
      .locator('main h1')
      .first()
      .innerText({ timeout: 5000 })
      .catch(() => '')
  ).trim();
  if (!heading) diag.push('page renders no level-1 heading');

  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    .catch(() => false);
  if (overflow) diag.push('horizontal overflow at 1440px');

  const controls = await collectVisibleControls(page).catch(() => []);
  const unlabeled = controls.filter(control => !control.label);
  if (unlabeled.length) {
    const kinds = [
      ...new Set(unlabeled.map(c => `${c.tag}${c.type ? `[${c.type}]` : ''}`)),
    ];
    diag.push(
      `${unlabeled.length} visible control(s) have no accessible label (${kinds.join(', ')})`
    );
  }

  return { heading, controls, overflow };
};

const visible = (locator: Locator) => locator.isVisible().catch(() => false);

const clickControl = async (locator: Locator, diag: Diagnostics, label: string) => {
  const target = locator.first();
  if (!(await visible(target))) {
    diag.push(`${label}: control is not present`);
    return false;
  }
  if (await target.isDisabled().catch(() => false)) {
    diag.push(`${label}: control is disabled`);
    return false;
  }
  const clicked = await target
    .click({ timeout: 15000 })
    .then(() => true)
    .catch(error => {
      diag.push(`${label}: click failed (${String(error).split('\n')[0]})`);
      return false;
    });
  return clicked;
};

const fillField = async (locator: Locator, value: string, diag: Diagnostics, label: string) => {
  const target = locator.first();
  if (!(await visible(target))) {
    diag.push(`${label}: field is not present`);
    return false;
  }
  return target
    .fill(value, { timeout: 15000 })
    .then(() => true)
    .catch(error => {
      diag.push(`${label}: could not fill (${String(error).split('\n')[0]})`);
      return false;
    });
};

const checkBox = async (locator: Locator, diag: Diagnostics, label: string) => {
  const target = locator.first();
  if (!(await visible(target))) {
    diag.push(`${label}: checkbox is not present`);
    return false;
  }
  return target
    .check({ timeout: 15000 })
    .then(() => true)
    .catch(error => {
      diag.push(`${label}: could not check (${String(error).split('\n')[0]})`);
      return false;
    });
};

/** A <select> identified by one of the option labels it renders (most have no aria-label). */
const selectWithOption = (page: Page, optionText: string) =>
  page.locator('select').filter({ has: page.locator('option', { hasText: optionText }) });

/** Choose an option by its visible text and return the underlying value. */
const chooseOption = async (
  select: Locator,
  optionText: string | RegExp,
  diag: Diagnostics,
  label: string
): Promise<string> => {
  const target = select.first();
  if (!(await visible(target))) {
    diag.push(`${label}: select is not present`);
    return '';
  }
  const option = target.locator('option').filter({ hasText: optionText }).first();
  if ((await option.count().catch(() => 0)) === 0) {
    diag.push(`${label}: no option matching ${String(optionText)}`);
    return '';
  }
  // An option can legitimately carry value="" (every "All …" reset entry does) or no value
  // attribute at all (the browser then uses its text as the value). Treating either as
  // "option not found" would report a defect *and* skip the selection, so only a genuinely
  // absent option — handled above — is a finding.
  const value =
    (await option.getAttribute('value', { timeout: 10000 }).catch(() => null)) ??
    (await option.innerText().catch(() => '')).trim();
  const ok = await target
    .selectOption(value, { timeout: 15000 })
    .then(() => true)
    .catch(error => {
      diag.push(`${label}: could not select ${String(optionText)} (${String(error).split('\n')[0]})`);
      return false;
    });
  return ok ? value : '';
};

/** The record card that contains `text`, found by walking up to the nearest card <div>. */
const cardContaining = (page: Page, text: string, classFragment = 'rounded-lg') =>
  page
    .getByText(text, { exact: false })
    .first()
    .locator(`xpath=ancestor::div[contains(@class,"${classFragment}")][1]`);

/**
 * Submit a form with nothing filled in and report what happened. Required-field feedback
 * (native :invalid, or a submit that is disabled until the form is valid) is the pass;
 * a silent no-op, or a request that reaches the API, is the finding.
 */
const probeEmptySubmit = async (
  page: Page,
  scope: Locator,
  submitName: string,
  apiFragment: string,
  diag: Diagnostics,
  label: string
) => {
  const submit = scope.getByRole('button', { name: submitName, exact: true }).first();
  if (!(await visible(submit))) {
    diag.push(`${label}: no "${submitName}" control to submit`);
    return;
  }
  if (await submit.isDisabled().catch(() => false)) {
    // Disabled-until-valid is legitimate required-field feedback.
    return;
  }

  const responsePromise = page
    .waitForResponse(
      response =>
        response.url().includes(apiFragment) && response.request().method() !== 'GET',
      { timeout: 5000 }
    )
    .catch(() => null);
  await submit.click({ timeout: 15000 }).catch(() => undefined);
  const response = await responsePromise;
  const invalidControls = await scope
    .locator(':invalid')
    .count()
    .catch(() => 0);

  if (response) {
    diag.push(
      `${label}: empty submit reached the API (${response.request().method()} ${apiFragment} -> ${response.status()})`
    );
    return;
  }
  if (invalidControls === 0) {
    diag.push(`${label}: empty submit produced neither a request nor any field-level validation`);
  }
};

/** Click a control that drives a state transition and wait for the call it should make. */
const clickAndAwait = async (
  page: Page,
  locator: Locator,
  method: string,
  apiFragment: string,
  diag: Diagnostics,
  label: string
) => {
  const target = locator.first();
  await expect(target)
    .toBeEnabled({ timeout: 20000 })
    .catch(() => diag.push(`${label}: control never became enabled`));
  if (!(await visible(target))) {
    diag.push(`${label}: control is not present`);
    return null;
  }
  if (await target.isDisabled().catch(() => false)) {
    diag.push(`${label}: control stayed disabled`);
    return null;
  }

  const responsePromise = page
    .waitForResponse(
      response =>
        response.url().includes(apiFragment) && response.request().method() === method,
      { timeout: 45000 }
    )
    .catch(() => null);
  await target.click({ timeout: 15000 }).catch(error => {
    diag.push(`${label}: click failed (${String(error).split('\n')[0]})`);
  });
  const response = await responsePromise;
  if (!response) diag.push(`${label}: no ${method} ${apiFragment} request was observed`);
  await settle(page);
  return response;
};

// ---------------------------------------------------------------------------------------
// Date + seed lookups
// ---------------------------------------------------------------------------------------

const isoDate = (value: Date) => value.toISOString().slice(0, 10);
const dayOffset = (days: number) => isoDate(new Date(Date.now() + days * 86400000));
const today = () => isoDate(new Date());

const employeeByCode = async (employeeCode: string) =>
  prisma.employee.findFirst({
    where: { employeeCode },
    select: { id: true, companyId: true, departmentId: true },
  });

test.describe('Attendance module certification', () => {
  /**
   * Deliberately NOT `mode: 'serial'`. This is a findings spec: every test is expected to
   * end on a list of defects, and serial mode skips the remainder of the group as soon as
   * one test fails — the role matrix alone would then silently skip the five workflow
   * tests. playwright.live.config.ts runs with `fullyParallel: false` and `workers: 1`, so
   * the tests below still execute in declaration order, which is all the one cross-test
   * dependency needs (the policy test clears the WFH department allow-list that the WFH
   * workflow test relies on).
   */

  test.afterAll(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });

  // -------------------------------------------------------------------------------------
  // 1. ROLE MATRIX + per-page audit
  // -------------------------------------------------------------------------------------
  test('attendance routes honour the role matrix and every allowed page renders cleanly', async ({
    page,
  }) => {
    test.setTimeout(30 * 60 * 1000);
    const diag = createDiagnostics(page);
    const rows: Array<Record<string, unknown>> = [];

    for (const role of MATRIX_ROLES) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        diag.push(`seed data has no account for role ${role}`);
        continue;
      }

      diag.step(`${role} login`);
      // A single unusable account must not abort the sweep for the other seven roles.
      const signedIn = await loginAsLiveUser(page, account.email, account.password)
        .then(() => true)
        .catch(error => {
          diag.push(`could not sign in: ${String(error).split('\n')[0]}`);
          return false;
        });
      if (!signedIn) continue;

      for (const route of ATTENDANCE_ROUTES) {
        diag.step(`${role} ${route}`);
        const expectedAllowed = canAccessPath({ role: { code: role } }, route);

        await page.goto(route, { waitUntil: 'domcontentloaded' }).catch(error => {
          diag.push(`navigation failed (${String(error).split('\n')[0]})`);
        });
        await page
          .locator('main')
          .waitFor({ state: 'visible', timeout: 20000 })
          .catch(() => diag.push('main never became visible'));
        await settle(page);

        const restricted = await isRestricted(page);
        const finalPath = new URL(page.url()).pathname;

        if (expectedAllowed && restricted) {
          diag.push('route is unexpectedly restricted for this role');
        }
        if (!expectedAllowed && !restricted) {
          diag.push(`route is unexpectedly accessible for this role (landed on ${finalPath})`);
        }

        let heading = '';
        let controlCount = 0;
        if (expectedAllowed && !restricted) {
          const audit = await auditCurrentPage(page, diag);
          heading = audit.heading;
          controlCount = audit.controls.length;
        }

        rows.push({
          role,
          route,
          expected: expectedAllowed ? 'allowed' : 'restricted',
          observed: restricted ? 'restricted' : finalPath === route ? 'allowed' : 'redirected',
          finalPath,
          heading,
          controlCount,
        });
      }

      diag.step(`${role} logout`);
      await clearLiveUserSession(page).catch(() => undefined);
    }

    try {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportDir, 'attendance-role-matrix.json'),
        JSON.stringify(rows, null, 2)
      );
    } catch {
      // The report is a convenience artifact; never fail the sweep on disk problems.
    }

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });

  // -------------------------------------------------------------------------------------
  // 2. EMPLOYEE check-in -> break -> check-out on the (rewritten) dashboard
  // -------------------------------------------------------------------------------------
  test('an employee checks in, takes a break, and checks out from the attendance dashboard', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const diag = createDiagnostics(page);

    const employee = await employeeByCode(WORKER.employeeCode);
    if (!employee) {
      diag.push(`seed employee ${WORKER.employeeCode} is missing from the database`);
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    // Check-in is geo-fenced server side (ATTENDANCE_REQUIRE_GEOFENCE_FOR_GPS), so park the
    // browser on a location that actually has coordinates configured.
    const geoLocation = await prisma.location.findFirst({
      where: { companyId: employee.companyId, latitude: { not: null }, longitude: { not: null } },
      select: { id: true, name: true, latitude: true, longitude: true },
    });
    if (!geoLocation) {
      diag.push(
        'no company location has latitude/longitude configured, so geo-fenced check-in cannot be performed at all'
      );
    } else {
      await page
        .context()
        .grantPermissions(['geolocation'])
        .catch(() => diag.push('could not grant the geolocation permission'));
      await page
        .context()
        .setGeolocation({
          latitude: Number(geoLocation.latitude),
          longitude: Number(geoLocation.longitude),
        })
        .catch(() => diag.push('could not override the browser geolocation'));
    }

    diag.step('employee login');
    await loginAsLiveUser(page, WORKER.email, WORKER.password);

    diag.step('employee /attendance/dashboard');
    await page.goto('/attendance/dashboard', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);

    // Scope to <main> so a same-named control in the app shell can never be clicked instead.
    const main = page.locator('main');
    const checkIn = main.getByRole('button', { name: 'Check In', exact: true });
    const checkOut = main.getByRole('button', { name: 'Check Out', exact: true });
    const startBreak = main.getByRole('button', { name: 'Start Break', exact: true });
    const endBreak = main.getByRole('button', { name: 'End Break', exact: true });

    if (geoLocation) {
      diag.step('employee check-in: office location');
      const chosen = await chooseOption(
        main.getByLabel('Office location'),
        geoLocation.name,
        diag,
        'office location select'
      );
      if (!chosen) {
        diag.push(
          `the geo-fenced location "${geoLocation.name}" is not offered in the check-in location picker`
        );
      }

      // A session left open by an earlier run would make the whole cycle untestable, so
      // close it first rather than skipping the transition.
      if (
        (await checkIn.isDisabled().catch(() => true)) &&
        !(await checkOut.isDisabled().catch(() => true))
      ) {
        diag.step('employee check-out: closing a session left open before the run');
        await clickAndAwait(page, checkOut, 'POST', '/attendance/check-out', diag, 'check out');
      }

      diag.step('employee check-in');
      await clickAndAwait(page, checkIn, 'POST', '/attendance/check-in', diag, 'check in');

      const afterCheckIn = await prisma.attendance
        .findFirst({ where: { employeeId: employee.id }, orderBy: { date: 'desc' } })
        .catch(() => null);
      if (!afterCheckIn) {
        diag.push('check-in did not persist any attendance row for the employee');
      } else {
        if (isoDate(afterCheckIn.date) !== today()) {
          diag.push(
            `newest attendance row is dated ${isoDate(afterCheckIn.date)}, expected today (${today()})`
          );
        }
        if (!afterCheckIn.checkInTime) {
          diag.push("check-in persisted an attendance row with no checkInTime");
        }
      }

      diag.step('employee break start');
      await clickAndAwait(page, startBreak, 'POST', '/attendance/break/start', diag, 'start break');
      const onBreak = await prisma.attendance
        .findFirst({ where: { employeeId: employee.id }, orderBy: { date: 'desc' } })
        .catch(() => null);
      if (onBreak && !onBreak.activeBreakStart) {
        diag.push('start break did not record activeBreakStart on the attendance row');
      }

      diag.step('employee break end');
      await clickAndAwait(page, endBreak, 'POST', '/attendance/break/end', diag, 'end break');
      const offBreak = await prisma.attendance
        .findFirst({ where: { employeeId: employee.id }, orderBy: { date: 'desc' } })
        .catch(() => null);
      if (offBreak && offBreak.activeBreakStart) {
        diag.push('end break left activeBreakStart set on the attendance row');
      }

      diag.step('employee check-out');
      await clickAndAwait(page, checkOut, 'POST', '/attendance/check-out', diag, 'check out');
      const afterCheckOut = await prisma.attendance
        .findFirst({ where: { employeeId: employee.id }, orderBy: { date: 'desc' } })
        .catch(() => null);
      if (afterCheckOut && !afterCheckOut.checkOutTime) {
        diag.push('check-out did not record checkOutTime on the attendance row');
      }

      diag.step('employee check-in card: reset');
      await clickControl(
        main.getByRole('button', { name: 'Reset', exact: true }),
        diag,
        'reset check-in form'
      );
    }

    // Geo verification panel.
    if (geoLocation) {
      diag.step('employee geo verification');
      await chooseOption(
        main.getByLabel('Location to verify'),
        geoLocation.name,
        diag,
        'verification location select'
      );
      await clickControl(
        main.getByRole('button', { name: 'Use Current Coordinates', exact: true }),
        diag,
        'use current coordinates'
      );
      await fillField(
        main.getByPlaceholder('Floor zone'),
        marker('zone'),
        diag,
        'floor zone input'
      );
      await clickAndAwait(
        page,
        main.getByRole('button', { name: 'Verify Location', exact: true }),
        'POST',
        '/attendance/verify-location',
        diag,
        'verify location'
      );
      const verificationVisible = await visible(
        main.getByRole('heading', { name: 'Verification Result' })
      );
      if (!verificationVisible) {
        diag.push('geo verification succeeded but no "Verification Result" panel was rendered');
      }
    }

    // Dashboard filters.
    diag.step('employee dashboard filters');
    await fillField(main.getByLabel('Report date'), today(), diag, 'report date filter');
    await fillField(main.getByLabel('History start date'), dayOffset(-30), diag, 'history start');
    await fillField(main.getByLabel('History end date'), today(), diag, 'history end');
    await clickControl(
      main.getByRole('button', { name: 'Refresh', exact: true }),
      diag,
      'dashboard refresh'
    );
    await settle(page);

    // The reports/analytics/export panel is rendered for every role, but the endpoints
    // behind it are MANAGER+/HR-only. Exercising them as an EMPLOYEE is exactly how an
    // over-exposed control surfaces: any 4xx here is captured by the response listener.
    diag.step('employee dashboard: company reports panel offered to a plain employee');
    await clickControl(
      main.getByRole('button', { name: 'Load Report', exact: true }),
      diag,
      'load standard report'
    );
    await settle(page);
    await clickControl(
      main.getByRole('button', { name: 'Load Analytics', exact: true }),
      diag,
      'load analytics'
    );
    await settle(page);
    await clickControl(main.getByRole('button', { name: 'Export', exact: true }), diag, 'export');
    await settle(page);

    diag.step('employee logout');
    await clearLiveUserSession(page).catch(() => undefined);

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });

  // -------------------------------------------------------------------------------------
  // 3. HR_ADMIN attendance policy CRUD (rule editors) + export template
  // -------------------------------------------------------------------------------------
  test('HR_ADMIN edits every attendance policy rule editor and creates an export template', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const diag = createDiagnostics(page);

    const hrEmployee = await employeeByCode(HR.employeeCode);
    if (!hrEmployee) {
      diag.push(`seed employee ${HR.employeeCode} is missing from the database`);
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }
    const companyId: string = hrEmployee.companyId;

    // Values that change between runs, so "it persisted" cannot pass by accident.
    const graceMinutes = String(5 + (Date.now() % 20));
    const penaltyAmount = String(2 + (Date.now() % 7));
    const highImpact = String(6 + (Date.now() % 5));
    const escalateAfterMinutes = String(15 + (Date.now() % 10));
    const customCategory = `E2E_RBAC_DELAY_${RUN}`;
    const templateName = marker('Export Template');
    const templateCode = `E2ERBAC${RUN}`;

    diag.step('hr admin login');
    await loginAsLiveUser(page, HR.email, HR.password);

    diag.step('hr admin /attendance/policies');
    await page.goto('/attendance/policies', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);
    const main = page.locator('main');

    // --- Grace periods (EntityAmountEditor) --------------------------------------------
    diag.step('policy: department grace rule');
    let departmentSelect = selectWithOption(page, 'Select Department').first();
    if ((await departmentSelect.count()) === 0) {
      await clickControl(
        main.getByRole('button', { name: 'Add grace rule' }).first(),
        diag,
        'add department grace rule'
      );
      departmentSelect = selectWithOption(page, 'Select Department').first();
    }

    let departmentId = '';
    if ((await departmentSelect.count()) === 0) {
      diag.push('the department grace-rule editor rendered no department picker at all');
    } else {
      departmentId = (await departmentSelect.inputValue().catch(() => '')) || '';
      if (!departmentId) {
        const options = await departmentSelect.locator('option').all();
        for (const option of options) {
          const value = await option.getAttribute('value').catch(() => null);
          if (value) {
            await departmentSelect.selectOption(value).catch(() => undefined);
            departmentId = value;
            break;
          }
        }
      }
      if (!departmentId) {
        diag.push('the department grace-rule picker offered no selectable department');
      } else {
        const amountInput = departmentSelect
          .locator('xpath=../..')
          .locator('input[type="number"]')
          .first();
        await fillField(amountInput, graceMinutes, diag, 'department grace minutes');
      }
    }

    // --- Late penalties + performance impact (NumberRuleField) --------------------------
    diag.step('policy: late penalty rules');
    await fillField(
      main.getByLabel('Penalty amount per late minute'),
      penaltyAmount,
      diag,
      'penalty amount per minute'
    );
    await fillField(
      main.getByLabel('Deduction per late minute'),
      '1',
      diag,
      'deduction per late minute'
    );
    await fillField(
      main.getByLabel('Repeat offender after (incidents)'),
      '3',
      diag,
      'repeat offender threshold'
    );

    diag.step('policy: performance impact of lateness');
    await fillField(
      main.getByLabel('Monthly incident threshold'),
      '4',
      diag,
      'monthly incident threshold'
    );
    await fillField(
      main.getByLabel('Monthly late-minutes threshold'),
      '90',
      diag,
      'monthly late-minutes threshold'
    );
    await fillField(main.getByLabel('Incident weight'), '2', diag, 'incident weight');
    await fillField(main.getByLabel('Late-minute weight'), '1', diag, 'late-minute weight');
    await fillField(main.getByLabel('Medium impact at (score)'), '3', diag, 'medium impact');
    await fillField(main.getByLabel('High impact at (score)'), highImpact, diag, 'high impact');

    // --- Late reason categories + mappings (CategoryMappingEditor) ----------------------
    // The "Allowed categories" <label> is not wired to its input, so target the placeholder.
    diag.step('policy: late reason categories');
    await fillField(
      main.getByPlaceholder('TRAFFIC, CLIENT_DELAY, MEDICAL'),
      `CLIENT_DELAY, ${customCategory}`,
      diag,
      'allowed reason categories'
    );
    await clickControl(
      main.getByRole('button', { name: 'Add mapping', exact: true }),
      diag,
      'add reason mapping'
    );
    const mappingInput = main.getByPlaceholder('CLIENT_DELAY', { exact: true }).last();
    await fillField(mappingInput, customCategory, diag, 'custom reason category');
    await chooseOption(
      mappingInput.locator('xpath=../..').locator('select'),
      'PERSONAL',
      diag,
      'system reason category'
    );

    // --- WFH eligibility (IdChecklist) --------------------------------------------------
    // Clearing the allow-list means "everyone", which is also what the WFH workflow test
    // below needs: with a stale single-department allow-list the API rejects the request.
    diag.step('policy: work from home eligibility');
    const wfhSection = main
      .getByRole('heading', { name: 'Work from home eligibility' })
      .locator('xpath=ancestor::section[1]');
    if (!(await visible(wfhSection))) {
      diag.push('the "Work from home eligibility" rule section did not render');
    } else {
      const wfhBoxes = wfhSection.locator('input[type="checkbox"]');
      const boxCount = await wfhBoxes.count().catch(() => 0);
      for (let index = 0; index < boxCount; index += 1) {
        const box = wfhBoxes.nth(index);
        if (await box.isChecked().catch(() => false)) {
          await box.uncheck({ timeout: 10000 }).catch(() => {
            diag.push(`could not clear WFH eligibility checkbox #${index}`);
          });
        }
      }
    }

    // --- Overtime + auto escalation -----------------------------------------------------
    diag.step('policy: auto escalation');
    await fillField(
      main.getByLabel('Escalate when late by (minutes)'),
      escalateAfterMinutes,
      diag,
      'escalation late-minutes threshold'
    );
    await fillField(
      main.getByLabel('Escalate after pending (hours)'),
      '24',
      diag,
      'escalation pending-hours threshold'
    );
    await fillField(
      main.getByLabel('Escalation level increment'),
      '1',
      diag,
      'escalation level increment'
    );

    diag.step('policy: numeric limits');
    await fillField(
      main.getByLabel('OT Max Hours / Day'),
      '4',
      diag,
      'overtime max hours per day'
    );

    // --- Save + verify persistence ------------------------------------------------------
    diag.step('policy: save');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Save Policy', exact: true }),
      'POST',
      '/attendance-policies',
      diag,
      'save attendance policy'
    );

    const savedPolicy = await prisma.attendancePolicy
      .findUnique({ where: { companyId } })
      .catch(() => null);
    if (!savedPolicy) {
      diag.push('saving the policy did not produce an attendance_policies row for the company');
    } else {
      const penaltyRules = (savedPolicy.latePenaltyRules || {}) as Record<string, unknown>;
      const impactRules = (penaltyRules.performanceImpactRules || {}) as Record<string, unknown>;
      const mappings = (penaltyRules.reasonCategoryMappings || {}) as Record<string, unknown>;
      const allowedCategories = Array.isArray(penaltyRules.allowedReasonCategories)
        ? (penaltyRules.allowedReasonCategories as string[])
        : [];
      const escalationRules = (savedPolicy.autoEscalationRules || {}) as Record<string, unknown>;
      const wfhRules = (savedPolicy.wfhEligibilityRules || {}) as Record<string, unknown>;
      const graceMap = (savedPolicy.departmentGraceMinutes || {}) as Record<string, unknown>;

      if (departmentId && Number(graceMap[departmentId]) !== Number(graceMinutes)) {
        diag.push(
          `department grace minutes did not persist (expected ${graceMinutes}, stored ${String(graceMap[departmentId])})`
        );
      }
      if (Number(penaltyRules.amountPerMinute) !== Number(penaltyAmount)) {
        diag.push(
          `late penalty amountPerMinute did not persist (expected ${penaltyAmount}, stored ${String(penaltyRules.amountPerMinute)})`
        );
      }
      if (Number(impactRules.highImpactThreshold) !== Number(highImpact)) {
        diag.push(
          `performance impact highImpactThreshold did not persist (expected ${highImpact}, stored ${String(impactRules.highImpactThreshold)})`
        );
      }
      if (mappings[customCategory] !== 'PERSONAL') {
        diag.push(
          `late reason mapping ${customCategory} did not persist as PERSONAL (stored ${String(mappings[customCategory])})`
        );
      }
      if (!allowedCategories.includes(customCategory)) {
        diag.push(`allowed reason categories did not persist ${customCategory}`);
      }
      if (Number(escalationRules.lateMinutesThreshold) !== Number(escalateAfterMinutes)) {
        diag.push(
          `auto escalation lateMinutesThreshold did not persist (expected ${escalateAfterMinutes}, stored ${String(escalationRules.lateMinutesThreshold)})`
        );
      }
      const allowedDepartments = Array.isArray(wfhRules.allowedDepartmentIds)
        ? (wfhRules.allowedDepartmentIds as string[])
        : [];
      if (allowedDepartments.length > 0) {
        diag.push(
          `clearing every WFH eligibility checkbox did not clear allowedDepartmentIds (stored ${allowedDepartments.length} entries)`
        );
      }
    }

    // --- Alerts panel filters ------------------------------------------------------------
    diag.step('policy: alert filters');
    await chooseOption(main.getByLabel('Alert Type'), 'REPEAT LATE', diag, 'alert type filter');
    await settle(page);
    await chooseOption(main.getByLabel('Alert Type'), 'All alert types', diag, 'alert type reset');
    await settle(page);
    await chooseOption(main.getByLabel('Resolved'), 'Open', diag, 'alert resolved filter');
    await settle(page);

    // --- Export template ------------------------------------------------------------------
    diag.step('policy: export template empty submit');
    await probeEmptySubmit(
      page,
      main,
      'Create Template',
      '/attendance-policies/export-templates',
      diag,
      'export template'
    );

    diag.step('policy: create export template');
    await fillField(main.getByLabel('Template name'), templateName, diag, 'template name');
    await fillField(main.getByLabel('Template code'), templateCode, diag, 'template code');
    await fillField(
      main.getByPlaceholder('Description', { exact: true }),
      marker('template description'),
      diag,
      'template description'
    );
    await checkBox(
      main.getByRole('checkbox', { name: 'Department', exact: true }),
      diag,
      'department column'
    );
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Create Template', exact: true }),
      'POST',
      '/attendance-policies/export-templates',
      diag,
      'create export template'
    );

    const templateVisible = await visible(main.getByText(templateName, { exact: false }));
    if (!templateVisible) {
      diag.push('the created export template did not appear in the template list');
    }
    const savedTemplate = await prisma.attendanceExportTemplate
      .findFirst({ where: { companyId, code: templateCode } })
      .catch(() => null);
    if (!savedTemplate) {
      diag.push(`export template ${templateCode} was not persisted`);
    } else {
      const config = (savedTemplate.templateConfig || {}) as Record<string, unknown>;
      const columns = Array.isArray(config.columns) ? (config.columns as string[]) : [];
      if (columns.length === 0) {
        diag.push('export template persisted with an empty column list');
      }
      if (!columns.includes('department')) {
        diag.push('the "Department" column that was ticked did not persist on the template');
      }
    }

    diag.step('hr admin logout');
    await clearLiveUserSession(page).catch(() => undefined);

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });

  // -------------------------------------------------------------------------------------
  // 4. Regularization: raised by a report, approved by their reporting manager
  // -------------------------------------------------------------------------------------
  test('a regularization request is raised by a report and approved by their reporting manager', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const diag = createDiagnostics(page);

    const requester = await employeeByCode(REQUESTER.employeeCode);
    const approver = await employeeByCode(APPROVER.employeeCode);
    if (!requester || !approver) {
      diag.push('seed employees for the regularization workflow are missing from the database');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    // One regularization per employee per date, so pick a past date this employee has not used.
    const used = new Set<string>(
      (
        await prisma.attendanceRegularization
          .findMany({
            where: { employeeId: requester.id, status: { not: 'CANCELLED' } },
            select: { date: true },
          })
          .catch(() => [])
      ).map((row: { date: Date }) => isoDate(row.date))
    );
    let requestDate = '';
    for (let back = 1; back <= 150; back += 1) {
      const candidate = dayOffset(-back);
      if (!used.has(candidate)) {
        requestDate = candidate;
        break;
      }
    }
    if (!requestDate) {
      diag.push('could not find a free past date to raise a regularization for');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    const reason = marker('regularization');
    const approvalComment = marker('regularization approval');

    diag.step('requester login (MANAGER, reports to the approver)');
    await loginAsLiveUser(page, REQUESTER.email, REQUESTER.password);

    diag.step('requester /attendance/regularization');
    await page.goto('/attendance/regularization', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);
    const main = page.locator('main');

    diag.step('regularization: open the create form');
    await clickControl(
      main.getByRole('button', { name: 'New Request', exact: true }),
      diag,
      'new regularization request'
    );
    const dialog = page.getByRole('dialog');
    if (!(await visible(dialog))) {
      diag.push('the regularization create dialog never opened');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    diag.step('regularization: empty submit');
    await probeEmptySubmit(page, dialog, 'Submit', '/regularizations', diag, 'regularization form');

    diag.step('regularization: fill every field');
    await fillField(dialog.locator('input[type="date"]'), requestDate, diag, 'regularization date');
    await chooseOption(dialog.locator('select').first(), 'Missed Both', diag, 'regularization type');
    await fillField(
      dialog.locator('input[type="time"]').first(),
      '09:30',
      diag,
      'requested check-in time'
    );
    await fillField(
      dialog.locator('input[type="time"]').nth(1),
      '18:30',
      diag,
      'requested check-out time'
    );
    await fillField(
      dialog.getByPlaceholder('Reason category'),
      'TRANSPORT_ISSUE',
      diag,
      'reason category'
    );
    await chooseOption(dialog.locator('select').nth(1), 'Other', diag, 'evidence type');
    await fillField(
      dialog.getByPlaceholder('Explain the regularization request'),
      reason,
      diag,
      'regularization reason'
    );

    diag.step('regularization: submit');
    await clickAndAwait(
      page,
      dialog.getByRole('button', { name: 'Submit', exact: true }),
      'POST',
      '/regularizations',
      diag,
      'submit regularization'
    );

    const created = await prisma.attendanceRegularization
      .findFirst({ where: { employeeId: requester.id, reason } })
      .catch(() => null);
    if (!created) {
      diag.push('the regularization request was not persisted');
    } else if (created.status !== 'PENDING') {
      diag.push(`a newly created regularization landed in status ${created.status}, expected PENDING`);
    }
    if (!(await visible(main.getByText(reason, { exact: false })))) {
      diag.push("the newly created regularization is not listed on the requester's page");
    }

    diag.step('requester logout');
    await clearLiveUserSession(page).catch(() => undefined);

    diag.step('approver login (reporting manager)');
    await loginAsLiveUser(page, APPROVER.email, APPROVER.password);

    diag.step('approver /attendance/regularization');
    await page.goto('/attendance/regularization', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);

    diag.step('approver: status filters');
    await clickControl(
      main.getByRole('button', { name: 'Pending', exact: true }),
      diag,
      'pending filter'
    );
    await settle(page);
    await clickControl(main.getByRole('button', { name: 'All', exact: true }), diag, 'all filter');
    await settle(page);

    diag.step('approver: approve the reportee request');
    if (!(await visible(main.getByText(reason, { exact: false })))) {
      diag.push(
        "the reportee's pending regularization is not visible to their reporting manager"
      );
    } else {
      const card = cardContaining(page, reason);
      await fillField(
        card.getByPlaceholder('Comments'),
        approvalComment,
        diag,
        'approver comments'
      );
      await clickAndAwait(
        page,
        card.getByRole('button', { name: 'Approve', exact: true }),
        'PATCH',
        '/regularizations/',
        diag,
        'approve regularization'
      );
    }

    const decided = created
      ? await prisma.attendanceRegularization.findUnique({ where: { id: created.id } }).catch(() => null)
      : null;
    if (created && !decided) {
      diag.push('the regularization row disappeared after approval');
    } else if (decided) {
      if (decided.status !== 'APPROVED') {
        diag.push(`regularization status is ${decided.status} after approval, expected APPROVED`);
      }
      if (decided.approverId !== approver.id) {
        diag.push(
          `regularization approverId is ${String(decided.approverId)}, expected the approving manager`
        );
      }
      if (decided.approverComments !== approvalComment) {
        diag.push('the approver comment typed in the UI was not stored on the regularization');
      }
    }

    diag.step('approver: reports panel');
    await fillField(
      main.locator('input[type="date"]').first(),
      dayOffset(-30),
      diag,
      'report range start'
    );
    await clickControl(
      main.getByRole('button', { name: 'Regularization Report', exact: true }),
      diag,
      'load regularization report'
    );
    await settle(page);
    if (!(await visible(main.getByRole('heading', { name: 'Report Output' })))) {
      diag.push('loading the regularization report produced no "Report Output" panel');
    }

    diag.step('approver logout');
    await clearLiveUserSession(page).catch(() => undefined);

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });

  // -------------------------------------------------------------------------------------
  // 5. WFH: raised, approved by the reporting manager, then used for WFH attendance
  // -------------------------------------------------------------------------------------
  test('a WFH request is raised, approved by the reporting manager, and drives WFH attendance', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const diag = createDiagnostics(page);

    const requester = await employeeByCode(REQUESTER.employeeCode);
    const approver = await employeeByCode(APPROVER.employeeCode);
    if (!requester || !approver) {
      diag.push('seed employees for the WFH workflow are missing from the database');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    // The API rejects overlapping requests, so find a date this employee is free on. Today
    // is preferred because it also unlocks the WFH check-in / verify / check-out chain.
    const existing = await prisma.wfhRequest
      .findMany({
        where: { employeeId: requester.id, status: { not: 'CANCELLED' } },
        select: { fromDate: true, toDate: true },
      })
      .catch(() => []);
    const overlaps = (date: string) =>
      existing.some(
        (row: { fromDate: Date; toDate: Date }) =>
          isoDate(row.fromDate) <= date && isoDate(row.toDate) >= date
      );

    let wfhDate = '';
    let canDriveWfhAttendance = false;
    if (!overlaps(today())) {
      wfhDate = today();
      canDriveWfhAttendance = true;
    } else {
      for (let ahead = 1; ahead <= 365; ahead += 1) {
        const candidate = dayOffset(ahead);
        if (!overlaps(candidate)) {
          wfhDate = candidate;
          break;
        }
      }
    }
    if (!wfhDate) {
      diag.push('could not find a free date to raise a WFH request for');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    const reason = marker('wfh');

    diag.step('requester login');
    await loginAsLiveUser(page, REQUESTER.email, REQUESTER.password);
    await page
      .context()
      .grantPermissions(['geolocation'])
      .catch(() => diag.push('could not grant the geolocation permission'));
    await page
      .context()
      .setGeolocation({ latitude: 12.9716, longitude: 77.5946 })
      .catch(() => diag.push('could not override the browser geolocation'));

    diag.step('requester /attendance/wfh');
    await page.goto('/attendance/wfh', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);
    const main = page.locator('main');

    diag.step('wfh: status filter chips');
    await clickControl(
      main.getByRole('button', { name: 'Pending', exact: true }),
      diag,
      'pending filter'
    );
    await settle(page);
    await clickControl(main.getByRole('button', { name: 'All', exact: true }), diag, 'all filter');
    await settle(page);

    diag.step('wfh: open the create form');
    await clickControl(
      main.getByRole('button', { name: 'New Request', exact: true }),
      diag,
      'new WFH request'
    );
    const dialog = page.getByRole('dialog');
    if (!(await visible(dialog))) {
      diag.push('the WFH create dialog never opened');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    diag.step('wfh: empty submit');
    await probeEmptySubmit(page, dialog, 'Submit', '/wfh-requests', diag, 'WFH form');

    // The WFH modal's <label>s are not wired to their inputs (no htmlFor / no wrapping), so
    // these are positional. The missing association is itself reported by the page audit.
    diag.step('wfh: fill every field');
    await chooseOption(dialog.locator('select').first(), 'Planned', diag, 'request type');
    await fillField(
      dialog.locator('input[type="number"]').first(),
      '30',
      diag,
      'verification interval'
    );
    await fillField(dialog.locator('input[type="date"]').first(), wfhDate, diag, 'from date');
    await fillField(dialog.locator('input[type="date"]').nth(1), wfhDate, diag, 'to date');
    await fillField(
      dialog.locator('input[type="text"]').nth(1),
      'Laptop, Monitor',
      diag,
      'equipment requests'
    );
    await fillField(dialog.locator('textarea').first(), reason, diag, 'reason');
    await checkBox(
      dialog.getByLabel('Activity Tracking Enabled'),
      diag,
      'activity tracking checkbox'
    );
    await checkBox(
      dialog.getByLabel('I accept WFH agreement and policy terms'),
      diag,
      'agreement checkbox'
    );

    diag.step('wfh: submit');
    await clickAndAwait(
      page,
      dialog.getByRole('button', { name: 'Submit', exact: true }),
      'POST',
      '/wfh-requests',
      diag,
      'submit WFH request'
    );

    const created = await prisma.wfhRequest
      .findFirst({ where: { employeeId: requester.id, reason } })
      .catch(() => null);
    if (!created) {
      diag.push('the WFH request was not persisted');
    } else {
      if (created.status !== 'PENDING') {
        diag.push(`a newly created WFH request landed in status ${created.status}, expected PENDING`);
      }
      if (!created.agreementAccepted) {
        diag.push('the ticked WFH agreement checkbox did not persist as agreementAccepted');
      }
      if (!created.activityTrackingEnabled) {
        diag.push('the ticked activity-tracking checkbox did not persist');
      }
      if (created.periodicVerificationIntervalMinutes !== 30) {
        diag.push(
          `verification interval persisted as ${String(created.periodicVerificationIntervalMinutes)}, expected 30`
        );
      }
      const equipment = Array.isArray(created.equipmentRequests)
        ? (created.equipmentRequests as string[])
        : [];
      if (equipment.length !== 2) {
        diag.push(
          `equipment requests persisted as ${JSON.stringify(created.equipmentRequests)}, expected two entries`
        );
      }
    }
    if (!(await visible(main.getByText(reason, { exact: false })))) {
      diag.push("the newly created WFH request is not listed on the requester's page");
    }

    diag.step('requester logout');
    await clearLiveUserSession(page).catch(() => undefined);

    diag.step('approver login (reporting manager)');
    await loginAsLiveUser(page, APPROVER.email, APPROVER.password);

    diag.step('approver /attendance/wfh');
    await page.goto('/attendance/wfh', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);

    diag.step('approver: approve the reportee WFH request');
    if (!(await visible(main.getByText(reason, { exact: false })))) {
      diag.push("the reportee's pending WFH request is not visible to their reporting manager");
    } else {
      const card = cardContaining(page, reason, 'hover:bg-gray-50');
      await fillField(
        card.getByPlaceholder('Approval or rejection comments'),
        marker('wfh approval'),
        diag,
        'approval comments'
      );
      await clickAndAwait(
        page,
        card.getByRole('button', { name: 'Approve', exact: true }),
        'PATCH',
        '/wfh-requests/',
        diag,
        'approve WFH request'
      );
    }

    const decided = created
      ? await prisma.wfhRequest.findUnique({ where: { id: created.id } }).catch(() => null)
      : null;
    if (created && !decided) {
      diag.push('the WFH request row disappeared after approval');
    } else if (decided) {
      if (decided.status !== 'APPROVED') {
        diag.push(`WFH request status is ${decided.status} after approval, expected APPROVED`);
      }
      if (decided.approverId !== approver.id) {
        diag.push(
          `WFH approverId is ${String(decided.approverId)}, expected the approving manager`
        );
      }
    }

    diag.step('approver logout');
    await clearLiveUserSession(page).catch(() => undefined);

    if (!canDriveWfhAttendance || !decided || decided.status !== 'APPROVED') {
      // Nothing left to drive; a pre-existing request already covered today, or the
      // approval never landed (already reported above).
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }

    diag.step('requester login for WFH attendance');
    await loginAsLiveUser(page, REQUESTER.email, REQUESTER.password);
    await page
      .context()
      .setGeolocation({ latitude: 12.9716, longitude: 77.5946 })
      .catch(() => undefined);
    await page.goto('/attendance/wfh', { waitUntil: 'domcontentloaded' });
    await settle(page);

    diag.step('wfh check-in');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'WFH Check-In', exact: true }),
      'POST',
      '/wfh-requests/check-in',
      diag,
      'WFH check-in'
    );
    const wfhAttendance = await prisma.attendance
      .findFirst({ where: { employeeId: requester.id }, orderBy: { date: 'desc' } })
      .catch(() => null);
    if (!wfhAttendance || !wfhAttendance.checkInTime) {
      diag.push('WFH check-in did not record an attendance row with a check-in time');
    } else if (wfhAttendance.status !== 'WFH') {
      diag.push(`WFH check-in produced attendance status ${wfhAttendance.status}, expected WFH`);
    }

    diag.step('wfh periodic location verification');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Verify Location', exact: true }),
      'POST',
      '/wfh-requests/verify-location',
      diag,
      'WFH verify location'
    );
    const verified = await prisma.attendance
      .findFirst({ where: { employeeId: requester.id }, orderBy: { date: 'desc' } })
      .catch(() => null);
    const logs = verified && Array.isArray(verified.locationVerificationLogs)
      ? (verified.locationVerificationLogs as unknown[])
      : [];
    if (logs.length === 0) {
      diag.push('WFH location verification stored no entry in locationVerificationLogs');
    }

    diag.step('wfh check-out');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'WFH Check-Out', exact: true }),
      'POST',
      '/wfh-requests/check-out',
      diag,
      'WFH check-out'
    );
    const closed = await prisma.attendance
      .findFirst({ where: { employeeId: requester.id }, orderBy: { date: 'desc' } })
      .catch(() => null);
    if (closed && !closed.checkOutTime) {
      diag.push('WFH check-out did not record a check-out time on the attendance row');
    }

    diag.step('requester logout');
    await clearLiveUserSession(page).catch(() => undefined);

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });

  // -------------------------------------------------------------------------------------
  // 6. Shifts: create, edit, assign, bulk assign, calendar, swap + bid decisions
  // -------------------------------------------------------------------------------------
  test('HR_ADMIN creates shifts, assigns them, and decides swap and bid requests', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);
    const diag = createDiagnostics(page);

    const hrEmployee = await employeeByCode(HR.employeeCode);
    const target = await employeeByCode(WORKER.employeeCode);
    const target2 = await employeeByCode(WORKER2.employeeCode);
    const target3 = await employeeByCode(WORKER3.employeeCode);
    if (!hrEmployee || !target || !target2 || !target3) {
      diag.push('seed employees for the shift workflow are missing from the database');
      expect(diag.issues, diag.issues.join('\n')).toEqual([]);
      return;
    }
    const companyId: string = hrEmployee.companyId;

    const dayShiftName = marker('Day Shift');
    const nightShiftName = marker('Night Shift');
    const dayShiftCode = `E2ED${RUN}`;
    const nightShiftCode = `E2EN${RUN}`;
    const swapReason = marker('swap');
    const bidReason = marker('bid');

    diag.step('hr admin login');
    await loginAsLiveUser(page, HR.email, HR.password);

    diag.step('hr admin /attendance/shifts');
    await page.goto('/attendance/shifts', { waitUntil: 'domcontentloaded' });
    await auditCurrentPage(page, diag);

    const main = page.locator('main');

    // Shift names also appear as <option>s in the assignment/swap/bid pickers, which sit
    // earlier in the DOM than the catalog, so scope the record cards to their own panels.
    const shiftCard = (name: string) =>
      main
        .getByRole('heading', { name: 'Shift Catalog' })
        .locator('xpath=ancestor::section[1]')
        .locator('div.rounded-lg')
        .filter({ hasText: name })
        .first();
    const decisionCard = (requestId: string) =>
      main
        .getByRole('heading', { name: 'Pending Swap / Bid Decisions' })
        .locator('xpath=ancestor::div[1]')
        .locator('div.rounded-lg')
        .filter({ hasText: requestId })
        .first();

    diag.step('shift form: empty submit');
    await probeEmptySubmit(page, main, 'Create Shift', '/shifts', diag, 'shift form');

    const fillShiftForm = async (name: string, code: string, start: string, end: string) => {
      await fillField(main.getByPlaceholder('Shift name'), name, diag, 'shift name');
      await fillField(main.getByPlaceholder('Code', { exact: true }), code, diag, 'shift code');
      await fillField(main.getByLabel('Shift start time'), start, diag, 'shift start time');
      await fillField(main.getByLabel('Shift end time'), end, diag, 'shift end time');
      await fillField(main.getByPlaceholder('Grace minutes'), '10', diag, 'grace minutes');
      await fillField(main.getByPlaceholder('Break minutes'), '45', diag, 'break minutes');
      await fillField(main.getByPlaceholder('Minimum hours'), '8', diag, 'minimum hours');
      await fillField(main.getByPlaceholder('OT multiplier'), '1.5', diag, 'OT multiplier');
      await checkBox(main.getByLabel('OT eligible'), diag, 'OT eligible checkbox');
    };

    diag.step('shift: create the day shift');
    await fillShiftForm(dayShiftName, dayShiftCode, '09:00', '18:00');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Create Shift', exact: true }),
      'POST',
      '/shifts',
      diag,
      'create day shift'
    );

    const dayShift = await prisma.shift
      .findFirst({ where: { companyId, code: dayShiftCode } })
      .catch(() => null);
    if (!dayShift) {
      diag.push(`shift ${dayShiftCode} was not persisted`);
    } else if (!dayShift.isOvertimeEligible) {
      diag.push('the ticked "OT eligible" checkbox did not persist on the created shift');
    }
    if (!(await visible(shiftCard(dayShiftName)))) {
      diag.push('the newly created shift did not appear in the shift catalog');
    }

    diag.step('shift: create the night shift');
    await fillShiftForm(nightShiftName, nightShiftCode, '22:00', '06:00');
    await checkBox(main.getByLabel('Night shift'), diag, 'night shift checkbox');
    await checkBox(main.getByLabel('Cross-day'), diag, 'cross-day checkbox');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Create Shift', exact: true }),
      'POST',
      '/shifts',
      diag,
      'create night shift'
    );
    const nightShift = await prisma.shift
      .findFirst({ where: { companyId, code: nightShiftCode } })
      .catch(() => null);
    if (!nightShift) {
      diag.push(`shift ${nightShiftCode} was not persisted`);
    } else if (!nightShift.isNightShift || !nightShift.isCrossDayShift) {
      diag.push('the night-shift / cross-day flags did not persist on the created shift');
    }

    diag.step('shift: edit the day shift');
    if (dayShift) {
      const catalogCard = shiftCard(dayShiftName);
      await clickControl(
        catalogCard.getByRole('button', { name: 'Edit', exact: true }),
        diag,
        'edit day shift'
      );
      const nameValue = await main
        .getByPlaceholder('Shift name')
        .inputValue()
        .catch(() => '');
      if (nameValue !== dayShiftName) {
        diag.push(
          `clicking Edit did not load the shift into the form (name field holds "${nameValue}")`
        );
      }
      await fillField(main.getByPlaceholder('Grace minutes'), '25', diag, 'grace minutes (edit)');
      await clickAndAwait(
        page,
        main.getByRole('button', { name: 'Update Shift', exact: true }),
        'PATCH',
        '/shifts/',
        diag,
        'update day shift'
      );
      const updated = await prisma.shift.findUnique({ where: { id: dayShift.id } }).catch(() => null);
      if (updated && updated.gracePeriodMinutes !== 25) {
        diag.push(
          `the edited grace period did not persist (stored ${String(updated?.gracePeriodMinutes)}, expected 25)`
        );
      }
    }

    diag.step('shift: assign to an employee');
    const shiftSelect = selectWithOption(page, 'Select shift').first();
    const employeeSelect = selectWithOption(page, 'Select employee').first();
    await chooseOption(shiftSelect, dayShiftName, diag, 'assignment shift select');
    await chooseOption(
      employeeSelect,
      `${WORKER.firstName} ${WORKER.lastName}`,
      diag,
      'assignment employee select'
    );
    await fillField(
      main.getByLabel('Assignment effective from'),
      today(),
      diag,
      'assignment effective from'
    );
    await fillField(
      main.getByPlaceholder('Assignment rotation pattern JSON'),
      '{"week1":"MORNING"}',
      diag,
      'assignment rotation pattern'
    );
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Assign Shift', exact: true }),
      'POST',
      '/shifts/assign',
      diag,
      'assign shift'
    );

    if (dayShift) {
      const assignment = await prisma.employeeShift
        .findFirst({
          where: { employeeId: target.id, shiftId: dayShift.id },
          orderBy: { createdAt: 'desc' },
        })
        .catch(() => null);
      if (!assignment) {
        diag.push('assigning the shift did not create an employee_shifts row');
      } else if (!assignment.rotationPattern) {
        diag.push('the assignment rotation pattern JSON was not stored on the assignment');
      }
    }

    // Assign and Bulk Assign share assignForm.shiftId, and a successful assign resets it.
    // If Bulk Assign stays clickable with no shift selected it posts to /shifts//bulk-assign.
    diag.step('shift: bulk assign guard');
    const shiftValueAfterAssign = await shiftSelect.inputValue().catch(() => '');
    const bulkEnabled = !(await main
      .getByRole('button', { name: 'Bulk Assign', exact: true })
      .first()
      .isDisabled()
      .catch(() => true));
    if (!shiftValueAfterAssign && bulkEnabled) {
      diag.push(
        'Assign Shift clears the shared shift selection while Bulk Assign stays enabled, so a follow-up bulk assign would post to /shifts//bulk-assign'
      );
    }

    diag.step('shift: bulk assign');
    await chooseOption(shiftSelect, dayShiftName, diag, 'bulk assign shift select');
    await fillField(
      main.getByLabel('Assignment effective from'),
      today(),
      diag,
      'bulk effective from'
    );
    await fillField(
      main.getByPlaceholder('Bulk employee IDs CSV'),
      target2.id,
      diag,
      'bulk employee ids'
    );
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Bulk Assign', exact: true }),
      'POST',
      '/bulk-assign',
      diag,
      'bulk assign shift'
    );
    if (dayShift) {
      const bulkAssignment = await prisma.employeeShift
        .findFirst({ where: { employeeId: target2.id, shiftId: dayShift.id } })
        .catch(() => null);
      if (!bulkAssignment) {
        diag.push('bulk assign did not create an employee_shifts row for the listed employee');
      }
    }

    diag.step('shift: calendar');
    await fillField(main.getByLabel('Calendar start date'), dayOffset(-7), diag, 'calendar start');
    await fillField(main.getByLabel('Calendar end date'), today(), diag, 'calendar end');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Load Calendar', exact: true }),
      'GET',
      '/shifts/calendar/view',
      diag,
      'load shift calendar'
    );
    if (!(await visible(main.getByRole('heading', { name: 'Calendar Output' })))) {
      diag.push('loading the shift calendar produced no "Calendar Output" panel');
    }

    diag.step('shift: create a swap request');
    await chooseOption(
      selectWithOption(page, 'Requester').first(),
      `${WORKER.firstName} ${WORKER.lastName}`,
      diag,
      'swap requester'
    );
    await chooseOption(
      selectWithOption(page, 'Target employee').first(),
      `${WORKER2.firstName} ${WORKER2.lastName}`,
      diag,
      'swap target'
    );
    await chooseOption(selectWithOption(page, 'From shift').first(), dayShiftName, diag, 'swap from shift');
    await chooseOption(selectWithOption(page, 'To shift').first(), nightShiftName, diag, 'swap to shift');
    await fillField(main.getByLabel('Shift swap date'), today(), diag, 'swap date');
    await fillField(main.getByPlaceholder('Swap reason'), swapReason, diag, 'swap reason');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Create Swap Request', exact: true }),
      'POST',
      '/shifts/swap-requests',
      diag,
      'create swap request'
    );

    const swapRequest = await prisma.shiftSwapRequest
      .findFirst({ where: { reason: swapReason } })
      .catch(() => null);
    if (!swapRequest) {
      diag.push('the shift swap request was not persisted');
    } else {
      diag.step('shift: approve the swap request');
      const swapCard = decisionCard(swapRequest.id);
      if (!(await visible(swapCard))) {
        diag.push('the new swap request is not listed in the pending swap/bid decisions panel');
      } else {
        await fillField(
          swapCard.getByPlaceholder('Decision comments'),
          marker('swap decision'),
          diag,
          'swap decision comments'
        );
        await clickAndAwait(
          page,
          swapCard.getByRole('button', { name: 'Approve', exact: true }),
          'PATCH',
          '/shifts/swap-requests/',
          diag,
          'approve swap request'
        );
        const decidedSwap = await prisma.shiftSwapRequest
          .findUnique({ where: { id: swapRequest.id } })
          .catch(() => null);
        if (decidedSwap && decidedSwap.status !== 'APPROVED') {
          diag.push(
            `swap request status is ${decidedSwap.status} after approval, expected APPROVED`
          );
        }
      }
    }

    diag.step('shift: create a bid request');
    await chooseOption(
      selectWithOption(page, 'Select employee').last(),
      `${WORKER3.firstName} ${WORKER3.lastName}`,
      diag,
      'bid employee'
    );
    await chooseOption(selectWithOption(page, 'Select shift').last(), nightShiftName, diag, 'bid shift');
    await fillField(main.getByLabel('Shift bid date'), today(), diag, 'bid date');
    await fillField(main.getByPlaceholder('Bid priority'), '1', diag, 'bid priority');
    await fillField(main.getByPlaceholder('Bid reason'), bidReason, diag, 'bid reason');
    await clickAndAwait(
      page,
      main.getByRole('button', { name: 'Create Bid Request', exact: true }),
      'POST',
      '/shifts/bid-requests',
      diag,
      'create bid request'
    );

    const bidRequest = await prisma.shiftBidRequest
      .findFirst({ where: { reason: bidReason } })
      .catch(() => null);
    if (!bidRequest) {
      diag.push('the shift bid request was not persisted');
    } else {
      diag.step('shift: approve the bid request');
      const bidCard = decisionCard(bidRequest.id);
      if (!(await visible(bidCard))) {
        diag.push('the new bid request is not listed in the pending swap/bid decisions panel');
      } else {
        await clickAndAwait(
          page,
          bidCard.getByRole('button', { name: 'Approve', exact: true }),
          'PATCH',
          '/shifts/bid-requests/',
          diag,
          'approve bid request'
        );
        const decidedBid = await prisma.shiftBidRequest
          .findUnique({ where: { id: bidRequest.id } })
          .catch(() => null);
        if (decidedBid && decidedBid.status !== 'APPROVED') {
          diag.push(`bid request status is ${decidedBid.status} after approval, expected APPROVED`);
        }
      }
    }

    // Only ever deletes the shift this test created; /shifts/:id is a soft delete.
    diag.step('shift: delete the night shift this test created');
    if (nightShift) {
      const nightCard = shiftCard(nightShiftName);
      if (await visible(nightCard)) {
        await clickAndAwait(
          page,
          nightCard.getByRole('button', { name: 'Delete', exact: true }),
          'DELETE',
          '/shifts/',
          diag,
          'delete night shift'
        );
        const removed = await prisma.shift
          .findUnique({ where: { id: nightShift.id } })
          .catch(() => null);
        if (removed && removed.isActive) {
          diag.push('deleting the shift left it active in the database');
        }
      }
    }

    diag.step('hr admin logout');
    await clearLiveUserSession(page).catch(() => undefined);

    expect(diag.issues, diag.issues.join('\n')).toEqual([]);
  });
});
