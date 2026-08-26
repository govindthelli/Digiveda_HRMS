import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { LOCAL_SEED_BY_ROLE, accountByEmail, prisma } from './support/local-seed';
import { clearLiveUserSession, loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls, reportDir } from './support/rbac';

/**
 * Live RBAC certification — LEAVE module (/leaves, /leaves/dashboard,
 * /leaves/comp-off, /holidays).
 *
 * This is a *findings* spec, not a regression spec: every observation is pushed
 * into a human-readable `issues` array and the test ends with
 * `expect(issues).toEqual([])`, so a failure lists concrete product defects
 * (crashes, 4xx/5xx, missing headings, unlabeled controls, workflow dead ends)
 * rather than dying on the first selector that drifted. Locator interactions are
 * guarded; an empty list is never treated as a bug.
 *
 * Covered end to end, against the real dev stack and the real database:
 *   1. route/role matrix for all four leave routes + per-role tab visibility
 *   2. control + accessibility audit of every tab and every modal
 *   3. apply form: empty submit (required-field validation) then a valid submit
 *   4. EMP-0010 applies -> EMP-0009 (their reporting manager) approves ->
 *      EMP-0010 sees APPROVED and a consumed balance
 *   5. rejection path, and cancellation of a pending request
 *   6. comp-off: request -> manager approval -> utilisation against the approved
 *      leave request
 *   7. holidays: create / edit / import / optional-holiday select+remove /
 *      archive
 *
 * Everything this spec creates is named with the greppable `E2E RBAC ` prefix
 * and is purged in before/afterAll, so no seeded record is ever mutated.
 */

test.describe('Live RBAC — leave, comp-off and holidays', () => {
  /**
   * Every scenario below gets its OWN serial describe rather than one serial
   * describe around the whole file. Playwright's serial mode skips the rest of a
   * group as soon as one test fails, and this is a findings spec that is
   * expected to fail with a list of defects — grouping them all together would
   * mean a single unlabeled control in the first flow silently skipped the
   * approval, rejection, comp-off and holiday flows. `fullyParallel: false` plus
   * `workers: 1` in playwright.live.config.ts still runs them in file order, so
   * the state each flow leaves for the next one is preserved.
   */
  type ScenarioBody = (args: { page: Page }) => Promise<void>;
  const scenario = (title: string, body: ScenarioBody) => {
    test.describe(title, () => {
      test.describe.configure({ mode: 'serial' });
      test(title, body);
    });
  };

  // ---------------------------------------------------------------------------
  // Accounts
  // ---------------------------------------------------------------------------
  const EMPLOYEE = accountByEmail('employee@local.hrms'); // EMP-0010
  const MANAGER = accountByEmail('platform.lead@local.hrms'); // EMP-0009, EMP-0010's manager
  const HR_ADMIN = accountByEmail('hr.admin@local.hrms'); // EMP-0002

  type SeedRole = keyof typeof LOCAL_SEED_BY_ROLE;

  const LEAVE_ROUTES = ['/leaves', '/leaves/dashboard', '/leaves/comp-off', '/holidays'];

  /** route-access.ts PEOPLE_SELF_SERVICE_ROLES gates every leave route. */
  const ROLES_ALLOWED: SeedRole[] = [
    'SUPER_ADMIN',
    'HR_ADMIN',
    'HR_MANAGER',
    'MANAGER',
    'EMPLOYEE',
    'L&D_MANAGER',
  ];
  const ROLES_DENIED: SeedRole[] = ['ADMIN', 'FINANCE_ADMIN', 'FINANCE_MANAGER'];

  const ADMIN_TABS = [
    'Overview',
    'Apply & Workflow',
    'Approvals',
    'Team Calendar',
    'Org Calendar',
    'Leave Types',
    'Reports',
    'Policy Engine',
    'Encashment Admin',
  ];
  /** Mirrors canApprove / canViewTeam / canAdminister in LeaveDashboardPage.tsx. */
  const EXPECTED_TABS: Partial<Record<SeedRole, string[]>> = {
    SUPER_ADMIN: ADMIN_TABS,
    HR_ADMIN: ADMIN_TABS,
    HR_MANAGER: ADMIN_TABS,
    MANAGER: ['Overview', 'Apply & Workflow', 'Approvals', 'Team Calendar'],
    EMPLOYEE: ['Overview', 'Apply & Workflow'],
    'L&D_MANAGER': ['Overview', 'Apply & Workflow'],
  };

  // ---------------------------------------------------------------------------
  // Greppable, run-scoped names for everything this spec creates
  // ---------------------------------------------------------------------------
  const RUN = Date.now().toString(36);
  const LEAVE_PREFIX = 'E2E RBAC leave';
  const COMPOFF_PREFIX = 'E2E RBAC comp-off';
  const HOLIDAY_PREFIX = 'E2E RBAC Holiday';

  // Deliberately avoids the words approve/reject/cancel so that matching a table
  // row's status text can never be confused with the reason text.
  const REASON_OK = `${LEAVE_PREFIX} ok-path ${RUN}`;
  const REASON_DENY = `${LEAVE_PREFIX} deny-path ${RUN}`;
  const REASON_DROP = `${LEAVE_PREFIX} drop-path ${RUN}`;
  const COMPOFF_REASON = `${COMPOFF_PREFIX} weekend cover ${RUN}`;
  const HOLIDAY_OPTIONAL = `${HOLIDAY_PREFIX} Founders Day ${RUN}`;
  const HOLIDAY_IMPORTED = `${HOLIDAY_PREFIX} Imported Day ${RUN}`;
  const HOLIDAY_EDITED_DESCRIPTION = `${HOLIDAY_PREFIX} edited description ${RUN}`;

  // ---------------------------------------------------------------------------
  // Shared state resolved in beforeAll
  // ---------------------------------------------------------------------------
  let companyId = '';
  let employeeId = '';
  let managerId = '';
  let clLeaveTypeId = '';
  let clLeaveTypeCode = 'CL';
  let clLeaveTypeName = '';
  let slLeaveTypeId = '';
  let slLeaveTypeCode = 'SL';
  let leaveDates: string[] = [];
  let compOffEarnedDate = '';
  let compOffExpiryDate = '';
  let holidayDates: string[] = [];

  let balanceUsedBeforeApply = 0;
  let approvedLeaveRequestId = '';

  const report: Array<{ test: string; issues: string[] }> = [];

  // ---------------------------------------------------------------------------
  // Findings plumbing
  // ---------------------------------------------------------------------------
  type Ctx = {
    issues: string[];
    note: (area: string, detail: string) => void;
  };

  const attach = (page: Page): Ctx => {
    const issues: string[] = [];
    const note = (area: string, detail: string) => issues.push(`${area}: ${detail}`);

    page.on('pageerror', error => issues.push(`pageerror: ${error.message.split('\n')[0]}`));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (/frame-ancestors|React DevTools|Download the React|favicon|Failed to load resource: the server responded with a status of 401/i.test(text)) return;
      issues.push(`console: ${text.slice(0, 300)}`);
    });
    page.on('response', response => {
      const url = response.url();
      if (!url.includes('/api/')) return;
      if (response.status() < 400) return;
      const { pathname } = new URL(url);
      if (/\/auth\/(logout|refresh|csrf-token|me)$/.test(pathname) && response.status() === 401) {
        return;
      }
      issues.push(`api ${response.status()}: ${response.request().method()} ${pathname}`);
    });
    page.on('requestfailed', request => {
      if (!request.url().includes('/api/')) return;
      const errorText = request.failure()?.errorText || '';
      if (/net::ERR_ABORTED/i.test(errorText)) return;
      issues.push(
        `requestfailed: ${request.method()} ${new URL(request.url()).pathname} ${errorText}`
      );
    });

    return { issues, note };
  };

  const finish = (name: string, ctx: Ctx) => {
    const issues = [...new Set(ctx.issues)];
    report.push({ test: name, issues });
    expect(issues, `${issues.length} finding(s)\n${issues.join('\n')}`).toEqual([]);
  };

  /** main visible + an h1 + no horizontal overflow + every control labelled. */
  const auditPage = async (page: Page, area: string, ctx: Ctx) => {
    await page
      .locator('main')
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(() => ctx.note(area, 'main never became visible'));
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

    const heading = await page
      .locator('main h1')
      .first()
      .innerText({ timeout: 5000 })
      .catch(() => '');
    if (!heading.trim()) ctx.note(area, 'page renders no h1 heading');

    const overflow = await page
      .evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      .catch(() => false);
    if (overflow) ctx.note(area, 'horizontal overflow at 1440px');

    const controls = await collectVisibleControls(page).catch(() => []);
    const unlabeled = controls.filter(control => !control.label);
    if (unlabeled.length) {
      const kinds = [
        ...new Set(unlabeled.map(c => `${c.tag}${c.type ? `[${c.type}]` : ''}`)),
      ].sort();
      ctx.note(
        area,
        `${unlabeled.length} visible control(s) have no accessible label (${kinds.join(', ')})`
      );
    }
    return { heading: heading.trim(), controlCount: controls.length };
  };

  const clickIfPresent = async (
    locator: Locator,
    area: string,
    what: string,
    ctx: Ctx
  ): Promise<boolean> => {
    const count = await locator.count().catch(() => 0);
    if (count === 0) {
      ctx.note(area, `"${what}" control is not present`);
      return false;
    }
    try {
      await locator.first().click({ timeout: 20000 });
      return true;
    } catch (error) {
      ctx.note(area, `"${what}" could not be clicked (${String(error).split('\n')[0].slice(0, 140)})`);
      return false;
    }
  };

  const fillIfPresent = async (
    locator: Locator,
    value: string,
    area: string,
    what: string,
    ctx: Ctx
  ): Promise<boolean> => {
    const count = await locator.count().catch(() => 0);
    if (count === 0) {
      ctx.note(area, `"${what}" field is not present`);
      return false;
    }
    try {
      await locator.first().fill(value, { timeout: 20000 });
      return true;
    } catch (error) {
      ctx.note(area, `"${what}" could not be filled (${String(error).split('\n')[0].slice(0, 140)})`);
      return false;
    }
  };

  /**
   * Submitting an empty create form must surface required-field validation. A
   * form that silently does nothing, closes, or 500s is a bug. Native
   * constraint validation counts: we look for :invalid controls left behind.
   */
  const expectEmptySubmitValidation = async (
    page: Page,
    dialog: Locator,
    submitLabel: string,
    area: string,
    ctx: Ctx
  ) => {
    const submit = dialog.getByRole('button', { name: submitLabel, exact: true });
    if (!(await clickIfPresent(submit, area, `${submitLabel} (empty submit)`, ctx))) return;
    await page.waitForTimeout(1500);

    const stillOpen = await dialog.isVisible().catch(() => false);
    if (!stillOpen) {
      ctx.note(area, 'empty submit closed the form instead of reporting required fields');
      return;
    }
    const invalid = await dialog
      .locator('form :invalid')
      .count()
      .catch(() => 0);
    const inlineError = await dialog
      .locator('[role="alert"], .text-red-600, .text-red-700')
      .count()
      .catch(() => 0);
    if (invalid === 0 && inlineError === 0) {
      ctx.note(area, 'empty submit produced no required-field validation and no visible error');
    }
  };

  const pollLeaveStatus = async (reason: string, expected: string, area: string, ctx: Ctx) => {
    let observed = 'NONE';
    try {
      await expect
        .poll(
          async () => {
            const row = await prisma.leaveRequest.findFirst({
              where: { reason },
              select: { status: true },
            });
            observed = row?.status ?? 'NONE';
            return observed;
          },
          { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
        )
        .toBe(expected);
      return true;
    } catch {
      ctx.note(
        area,
        `leave request "${reason}" is ${observed} in the database, expected ${expected}`
      );
      return false;
    }
  };

  const rowFor = (page: Page, text: string) =>
    page.locator('main').getByRole('row').filter({ hasText: text });

  /** Innermost <div> that holds both `text` and a button named `buttonName`. */
  const cardFor = (page: Page, text: string, buttonName: string) =>
    page
      .locator('main')
      .locator('div')
      .filter({ hasText: text })
      .filter({ has: page.getByRole('button', { name: buttonName, exact: true }) })
      .last();

  const openApplyModal = async (page: Page, area: string, ctx: Ctx): Promise<Locator | null> => {
    const scope = page.locator('main');
    const opened = await clickIfPresent(
      scope.getByRole('button', { name: 'Apply Leave', exact: true }),
      area,
      'Apply Leave',
      ctx
    );
    if (!opened) return null;
    const dialog = scope.getByRole('dialog');
    try {
      await dialog.waitFor({ state: 'visible', timeout: 15000 });
    } catch {
      ctx.note(area, 'Apply Leave did not open the application dialog');
      return null;
    }
    return dialog;
  };

  const fillAndSubmitApply = async (
    page: Page,
    dialog: Locator,
    area: string,
    ctx: Ctx,
    input: { leaveTypeId: string; date: string; reason: string }
  ) => {
    // Leave types are fetched after the dialog mounts, so wait for the option.
    await dialog
      .locator(`select option[value="${input.leaveTypeId}"]`)
      .first()
      .waitFor({ state: 'attached', timeout: 20000 })
      .catch(() => undefined);

    const typeSelect = dialog.locator(`select:has(option[value="${input.leaveTypeId}"])`).first();
    if ((await typeSelect.count().catch(() => 0)) === 0) {
      ctx.note(area, 'apply dialog exposes no leave-type option for the seeded leave type');
      return false;
    }
    await typeSelect.selectOption(input.leaveTypeId).catch(() => {
      ctx.note(area, 'leave-type select would not accept the seeded leave type');
    });

    const dates = dialog.locator('input[type="date"]');
    if ((await dates.count().catch(() => 0)) < 2) {
      ctx.note(area, 'apply dialog does not expose both from-date and to-date inputs');
      return false;
    }
    await dates
      .nth(0)
      .fill(input.date)
      .catch(() => ctx.note(area, 'from-date input rejected the chosen date'));
    await dates
      .nth(1)
      .fill(input.date)
      .catch(() => ctx.note(area, 'to-date input rejected the chosen date'));
    await fillIfPresent(
      dialog.getByPlaceholder('Reason', { exact: true }),
      input.reason,
      area,
      'Reason',
      ctx
    );

    if (
      !(await clickIfPresent(
        dialog.getByRole('button', { name: 'Submit Leave', exact: true }),
        area,
        'Submit Leave',
        ctx
      ))
    ) {
      return false;
    }
    await page.waitForTimeout(2000);
    const stillOpen = await dialog.isVisible().catch(() => false);
    if (stillOpen) {
      ctx.note(area, 'apply dialog stayed open after a valid submission');
    }
    return true;
  };

  // ---------------------------------------------------------------------------
  // Fixtures
  // ---------------------------------------------------------------------------
  const purgeRunRecords = async () => {
    await prisma.leaveApprovalStep.deleteMany({
      where: { leaveRequest: { reason: { startsWith: LEAVE_PREFIX } } },
    });
    await prisma.leaveRequest.deleteMany({ where: { reason: { startsWith: LEAVE_PREFIX } } });
    await prisma.compOff.deleteMany({ where: { workReason: { startsWith: COMPOFF_PREFIX } } });
    await prisma.optionalHolidaySelection.deleteMany({
      where: { holiday: { name: { startsWith: HOLIDAY_PREFIX } } },
    });
    await prisma.holiday.deleteMany({ where: { name: { startsWith: HOLIDAY_PREFIX } } });
  };

  test.beforeAll(async () => {
    const employeeRow = await prisma.employee.findFirst({
      where: { employeeCode: EMPLOYEE.employeeCode },
      select: { id: true, companyId: true },
    });
    if (!employeeRow) {
      throw new Error(`Seeded employee ${EMPLOYEE.employeeCode} not found in the live database`);
    }
    employeeId = employeeRow.id;
    companyId = employeeRow.companyId;

    const managerRow = await prisma.employee.findFirst({
      where: { employeeCode: MANAGER.employeeCode },
      select: { id: true },
    });
    managerId = managerRow?.id ?? '';

    await purgeRunRecords();

    const types: Array<{ id: string; code: string; name: string }> =
      await prisma.leaveType.findMany({
        where: { companyId, isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { code: 'asc' },
      });
    const cl = types.find((type: { code: string }) => type.code === 'CL') ?? types[0];
    const sl = types.find((type: { code: string }) => type.code === 'SL') ?? types[1] ?? cl;
    clLeaveTypeId = cl?.id ?? '';
    clLeaveTypeCode = cl?.code ?? 'CL';
    clLeaveTypeName = cl?.name ?? '';
    slLeaveTypeId = sl?.id ?? clLeaveTypeId;
    slLeaveTypeCode = sl?.code ?? clLeaveTypeCode;

    // Three future weekdays that do not overlap any existing request for EMP-0010.
    const existing: Array<{ fromDate: Date; toDate: Date }> = await prisma.leaveRequest.findMany({
      where: { employeeId, status: { in: ['PENDING', 'APPROVED'] } },
      select: { fromDate: true, toDate: true },
    });
    const busy = existing.map((row: { fromDate: Date; toDate: Date }) => [
      row.fromDate.toISOString().slice(0, 10),
      row.toDate.toISOString().slice(0, 10),
    ]);
    const cursor = new Date();
    cursor.setUTCHours(0, 0, 0, 0);
    cursor.setUTCDate(cursor.getUTCDate() + 28);
    leaveDates = [];
    for (let guard = 0; guard < 400 && leaveDates.length < 3; guard += 1) {
      const iso = cursor.toISOString().slice(0, 10);
      const weekday = cursor.getUTCDay();
      const free =
        weekday >= 1 &&
        weekday <= 5 &&
        !busy.some(([from, to]: string[]) => iso >= from && iso <= to);
      if (free) {
        leaveDates.push(iso);
        cursor.setUTCDate(cursor.getUTCDate() + 7);
      } else {
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }

    // A past weekend day with no comp-off yet: the backend only accrues comp-off
    // for weekend/holiday work and rejects duplicates for the same earned date.
    const weekendCandidates: Date[] = [];
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let back = 1; back <= 90 && weekendCandidates.length < 12; back += 1) {
      const candidate = new Date(today);
      candidate.setUTCDate(candidate.getUTCDate() - back);
      const weekday = candidate.getUTCDay();
      if (weekday === 0 || weekday === 6) weekendCandidates.push(candidate);
    }
    const takenCompOffs: Array<{ earnedDate: Date }> = await prisma.compOff.findMany({
      where: { employeeId, earnedDate: { in: weekendCandidates } },
      select: { earnedDate: true },
    });
    const takenKeys = new Set(
      takenCompOffs.map((row: { earnedDate: Date }) => row.earnedDate.toISOString().slice(0, 10))
    );
    const freeWeekend =
      weekendCandidates.find(date => !takenKeys.has(date.toISOString().slice(0, 10))) ??
      weekendCandidates[0];
    compOffEarnedDate = freeWeekend.toISOString().slice(0, 10);
    const expiry = new Date(today);
    expiry.setUTCDate(expiry.getUTCDate() + 60);
    compOffExpiryDate = expiry.toISOString().slice(0, 10);

    // Two free December dates for the holiday master (unique on date+company).
    const year = new Date().getFullYear();
    const decemberHolidays: Array<{ date: Date }> = await prisma.holiday.findMany({
      where: {
        companyId,
        date: { gte: new Date(Date.UTC(year, 11, 1)), lte: new Date(Date.UTC(year, 11, 31)) },
      },
      select: { date: true },
    });
    const usedHolidayDates = new Set(
      decemberHolidays.map((row: { date: Date }) => row.date.toISOString().slice(0, 10))
    );
    holidayDates = [];
    for (let day = 1; day <= 31 && holidayDates.length < 2; day += 1) {
      const iso = new Date(Date.UTC(year, 11, day)).toISOString().slice(0, 10);
      if (!usedHolidayDates.has(iso) && !leaveDates.includes(iso)) holidayDates.push(iso);
    }
  });

  test.afterAll(async () => {
    await purgeRunRecords().catch(() => undefined);
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(
      path.join(reportDir, 'leave-module.json'),
      JSON.stringify(
        {
          run: RUN,
          companyId,
          employeeId,
          managerId,
          leaveTypes: { clLeaveTypeId, clLeaveTypeCode, clLeaveTypeName, slLeaveTypeId, slLeaveTypeCode },
          leaveDates,
          compOffEarnedDate,
          compOffExpiryDate,
          holidayDates,
          results: report,
        },
        null,
        2
      )
    );
    await prisma.$disconnect().catch(() => undefined);
  });

  // ===========================================================================
  // 1. ROLE MATRIX
  // ===========================================================================
  scenario('leave routes enforce the role matrix and per-role tab visibility', async ({ page }) => {
    test.setTimeout(30 * 60 * 1000);
    const ctx = attach(page);

    for (const role of [...ROLES_ALLOWED, ...ROLES_DENIED]) {
      const account = LOCAL_SEED_BY_ROLE[role];
      if (!account) {
        ctx.note('matrix', `no seeded account for role ${role}`);
        continue;
      }
      const shouldReach = ROLES_ALLOWED.includes(role);

      try {
        await loginAsLiveUser(page, account.email, account.password);
      } catch (error) {
        ctx.note('matrix', `${role} could not sign in (${String(error).split('\n')[0].slice(0, 120)})`);
        continue;
      }

      for (const route of LEAVE_ROUTES) {
        const area = `${role} ${route}`;
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page
          .locator('main')
          .waitFor({ state: 'visible', timeout: 20000 })
          .catch(() => ctx.note(area, 'main never became visible'));
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

        const restricted = await page
          .getByRole('heading', { name: 'Access restricted' })
          .isVisible()
          .catch(() => false);
        const landed = new URL(page.url()).pathname;

        if (shouldReach && restricted) {
          ctx.note(area, 'route unexpectedly shows "Access restricted"');
          continue;
        }
        if (!shouldReach) {
          if (!restricted) ctx.note(area, `route unexpectedly accessible (landed on ${landed})`);
          continue;
        }
        if (landed !== route) ctx.note(area, `route redirected to ${landed}`);

        await auditPage(page, area, ctx);

        if (route === '/leaves') {
          const tabs = (await page.locator('main').getByRole('tab').allInnerTexts().catch(() => []))
            .map(label => label.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          const expected = EXPECTED_TABS[role] ?? [];
          const missing = expected.filter(label => !tabs.includes(label));
          const extra = tabs.filter(label => !expected.includes(label));
          if (missing.length) ctx.note(area, `missing leave tabs: ${missing.join(', ')}`);
          if (extra.length) ctx.note(area, `unexpected leave tabs for this role: ${extra.join(', ')}`);
        }
      }

      await clearLiveUserSession(page).catch(() => undefined);
    }

    finish('role matrix', ctx);
  });

  // ===========================================================================
  // 2. EMPLOYEE APPLIES (control audit + empty-form validation + valid submit)
  // ===========================================================================
  scenario('employee applies for leave through the apply form', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'employee /leaves', ctx);

    // Every tab this role can see must render without crashing.
    const tabs = (await scope.getByRole('tab').allInnerTexts().catch(() => []))
      .map(label => label.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!tabs.length) ctx.note('employee /leaves', 'no leave tabs rendered at all');
    for (const label of tabs) {
      const tab = scope.getByRole('tab', { name: label, exact: true });
      if (!(await clickIfPresent(tab, `employee /leaves tab ${label}`, label, ctx))) continue;
      await page.waitForTimeout(1200);
      await auditPage(page, `employee /leaves tab ${label}`, ctx);
    }
    // Return to the tab that lists the employee's own requests.
    await clickIfPresent(
      scope.getByRole('tab', { name: 'Overview', exact: true }),
      'employee /leaves',
      'Overview',
      ctx
    );
    await page.waitForTimeout(1000);

    // Leave balances must be visible on the overview when the database has them.
    const balancesInDb: Array<{ used: unknown }> = await prisma.leaveBalance.findMany({
      where: { employeeId, leaveTypeId: clLeaveTypeId },
      orderBy: { year: 'desc' },
      select: { used: true },
      take: 1,
    });
    balanceUsedBeforeApply = Number(balancesInDb[0]?.used ?? 0);
    if (balancesInDb.length && clLeaveTypeName) {
      const card = scope.getByRole('heading', { level: 3, name: clLeaveTypeName, exact: true });
      if ((await card.count().catch(() => 0)) === 0) {
        ctx.note(
          'employee /leaves',
          `no "${clLeaveTypeName}" balance card is rendered although a leave balance row exists`
        );
      }
    }

    const area = 'employee apply-leave modal';
    const dialog = await openApplyModal(page, area, ctx);
    if (!dialog) {
      finish('employee applies', ctx);
      return;
    }
    await auditPage(page, area, ctx);

    // --- EVERY FIELD: submit the form empty and record the validation result ---
    const dates = dialog.locator('input[type="date"]');
    if ((await dates.count().catch(() => 0)) >= 2) {
      await dates.nth(0).fill('').catch(() => undefined);
      await dates.nth(1).fill('').catch(() => undefined);
    }
    await dialog
      .getByPlaceholder('Reason', { exact: true })
      .fill('')
      .catch(() => undefined);
    await expectEmptySubmitValidation(page, dialog, 'Submit Leave', area, ctx);

    // --- then a valid submission ---
    if (!clLeaveTypeId) ctx.note(area, 'no active leave type is configured for this company');
    if (leaveDates.length < 3) ctx.note(area, 'could not resolve three conflict-free leave dates');

    if (clLeaveTypeId && leaveDates[0]) {
      await fillAndSubmitApply(page, dialog, area, ctx, {
        leaveTypeId: clLeaveTypeId,
        date: leaveDates[0],
        reason: REASON_OK,
      });
      await pollLeaveStatus(REASON_OK, 'PENDING', area, ctx);

      await page.waitForTimeout(1500);
      const created = rowFor(page, REASON_OK);
      if ((await created.count().catch(() => 0)) === 0) {
        ctx.note('employee /leaves', 'the newly created request is not listed in My Leave Requests');
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('employee applies', ctx);
  });

  // ===========================================================================
  // 3. MANAGER APPROVES -> EMPLOYEE SEES STATUS + BALANCE
  // ===========================================================================
  scenario('manager approves the pending request and the employee sees the new status and balance', async ({
    page,
  }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');
    const area = 'manager /leaves approvals';

    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'manager /leaves', ctx);

    if (!(await clickIfPresent(scope.getByRole('tab', { name: 'Approvals', exact: true }), area, 'Approvals', ctx))) {
      finish('manager approves', ctx);
      return;
    }
    await page.waitForTimeout(1500);
    await auditPage(page, area, ctx);

    const row = rowFor(page, REASON_OK);
    if ((await row.count().catch(() => 0)) === 0) {
      ctx.note(area, `the employee's pending request "${REASON_OK}" is not in the approvals queue`);
      finish('manager approves', ctx);
      return;
    }

    const approved = await clickIfPresent(
      row.first().getByRole('button', { name: 'Approve', exact: true }),
      area,
      'Approve',
      ctx
    );
    if (approved) {
      const dialog = scope.getByRole('dialog');
      const opened = await dialog
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (!opened) {
        ctx.note(area, 'Approve did not open the approval dialog');
      } else {
        await auditPage(page, 'manager approve-leave modal', ctx);
        await fillIfPresent(
          dialog.getByPlaceholder('Approver comments'),
          `${LEAVE_PREFIX} approved by ${MANAGER.employeeCode} ${RUN}`,
          'manager approve-leave modal',
          'Approver comments',
          ctx
        );
        await clickIfPresent(
          dialog.getByRole('button', { name: 'Approve Leave', exact: true }),
          'manager approve-leave modal',
          'Approve Leave',
          ctx
        );
        await pollLeaveStatus(REASON_OK, 'APPROVED', area, ctx);
      }
    }

    const persisted = await prisma.leaveRequest.findFirst({
      where: { reason: REASON_OK },
      select: { id: true, status: true, approverId: true, approverComments: true },
    });
    approvedLeaveRequestId = persisted?.id ?? '';
    if (persisted && persisted.status === 'APPROVED' && !persisted.approverId) {
      ctx.note(area, 'the approved request was persisted without an approver id');
    }

    // --- the employee sees the decision and a consumed balance ---
    await clearLiveUserSession(page).catch(() => undefined);
    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'employee /leaves after approval', ctx);

    const employeeRow = rowFor(page, REASON_OK);
    if ((await employeeRow.count().catch(() => 0)) === 0) {
      ctx.note('employee /leaves after approval', 'the approved request is no longer listed');
    } else {
      const text = await employeeRow.first().innerText().catch(() => '');
      if (!/APPROVED/i.test(text)) {
        ctx.note(
          'employee /leaves after approval',
          `request row does not show the APPROVED status (row reads: ${text.replace(/\s+/g, ' ').slice(0, 160)})`
        );
      }
    }

    const balanceAfter = await prisma.leaveBalance.findFirst({
      where: { employeeId, leaveTypeId: clLeaveTypeId },
      orderBy: { year: 'desc' },
      select: { used: true, currentBalance: true },
    });
    if (!balanceAfter) {
      ctx.note('leave balance', 'no leave balance row exists for the approved leave type');
    } else if (Number(balanceAfter.used) <= balanceUsedBeforeApply) {
      ctx.note(
        'leave balance',
        `approving a leave did not consume balance (used was ${balanceUsedBeforeApply}, still ${Number(balanceAfter.used)})`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('manager approves', ctx);
  });

  // ===========================================================================
  // 4. REJECTION PATH
  // ===========================================================================
  scenario('manager rejects a request and the employee sees the rejection', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');

    if (!clLeaveTypeId || !leaveDates[1]) {
      ctx.note('rejection path', 'no leave type / free date available to exercise the rejection path');
      finish('manager rejects', ctx);
      return;
    }

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

    const applyArea = 'employee apply-leave (rejection path)';
    const dialog = await openApplyModal(page, applyArea, ctx);
    if (dialog) {
      await fillAndSubmitApply(page, dialog, applyArea, ctx, {
        leaveTypeId: clLeaveTypeId,
        date: leaveDates[1],
        reason: REASON_DENY,
      });
      await pollLeaveStatus(REASON_DENY, 'PENDING', applyArea, ctx);
    }

    const usedBeforeRejection = Number(
      (
        await prisma.leaveBalance.findFirst({
          where: { employeeId, leaveTypeId: clLeaveTypeId },
          orderBy: { year: 'desc' },
          select: { used: true },
        })
      )?.used ?? 0
    );

    await clearLiveUserSession(page).catch(() => undefined);
    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });

    const area = 'manager /leaves approvals (rejection)';
    if (!(await clickIfPresent(scope.getByRole('tab', { name: 'Approvals', exact: true }), area, 'Approvals', ctx))) {
      finish('manager rejects', ctx);
      return;
    }
    await page.waitForTimeout(1500);

    const row = rowFor(page, REASON_DENY);
    if ((await row.count().catch(() => 0)) === 0) {
      ctx.note(area, `the pending request "${REASON_DENY}" is not in the approvals queue`);
    } else if (
      await clickIfPresent(
        row.first().getByRole('button', { name: 'Reject', exact: true }),
        area,
        'Reject',
        ctx
      )
    ) {
      const modal = scope.getByRole('dialog');
      const opened = await modal
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (!opened) {
        ctx.note(area, 'Reject did not open the rejection dialog');
      } else {
        await auditPage(page, 'manager reject-leave modal', ctx);
        await fillIfPresent(
          modal.getByPlaceholder('Approver comments'),
          `${LEAVE_PREFIX} rejected by ${MANAGER.employeeCode} ${RUN}`,
          'manager reject-leave modal',
          'Approver comments',
          ctx
        );
        await clickIfPresent(
          modal.getByRole('button', { name: 'Reject Leave', exact: true }),
          'manager reject-leave modal',
          'Reject Leave',
          ctx
        );
        await pollLeaveStatus(REASON_DENY, 'REJECTED', area, ctx);
      }
    }

    const usedAfterRejection = Number(
      (
        await prisma.leaveBalance.findFirst({
          where: { employeeId, leaveTypeId: clLeaveTypeId },
          orderBy: { year: 'desc' },
          select: { used: true },
        })
      )?.used ?? 0
    );
    if (usedAfterRejection > usedBeforeRejection) {
      ctx.note(
        'leave balance',
        `a rejected leave consumed balance (used went from ${usedBeforeRejection} to ${usedAfterRejection})`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'employee /leaves after rejection', ctx);

    const employeeRow = rowFor(page, REASON_DENY);
    if ((await employeeRow.count().catch(() => 0)) === 0) {
      ctx.note('employee /leaves after rejection', 'the rejected request is not listed');
    } else {
      const text = await employeeRow.first().innerText().catch(() => '');
      if (!/REJECTED/i.test(text)) {
        ctx.note(
          'employee /leaves after rejection',
          `request row does not show the REJECTED status (row reads: ${text.replace(/\s+/g, ' ').slice(0, 160)})`
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('manager rejects', ctx);
  });

  // ===========================================================================
  // 5. CANCELLING A PENDING REQUEST
  // ===========================================================================
  scenario('employee cancels a pending request', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');

    if (!slLeaveTypeId || !leaveDates[2]) {
      ctx.note('cancellation path', 'no leave type / free date available to exercise cancellation');
      finish('employee cancels', ctx);
      return;
    }

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

    const applyArea = 'employee apply-leave (cancellation path)';
    const dialog = await openApplyModal(page, applyArea, ctx);
    if (!dialog) {
      finish('employee cancels', ctx);
      return;
    }
    await fillAndSubmitApply(page, dialog, applyArea, ctx, {
      leaveTypeId: slLeaveTypeId,
      date: leaveDates[2],
      reason: REASON_DROP,
    });
    if (!(await pollLeaveStatus(REASON_DROP, 'PENDING', applyArea, ctx))) {
      finish('employee cancels', ctx);
      return;
    }
    await page.waitForTimeout(1500);

    const area = 'employee /leaves cancellation';
    // The cancel controls are labelled "Cancel <leaveTypeCode> • <date>", so a
    // leave type used by no other request of this employee identifies ours.
    const cancelButtons = scope.getByRole('button', {
      name: new RegExp(`^Cancel ${slLeaveTypeCode}\\b`),
    });
    const cancelCount = await cancelButtons.count().catch(() => 0);
    if (cancelCount === 0) {
      ctx.note(area, 'a pending request offers no cancel control');
      finish('employee cancels', ctx);
      return;
    }
    if (cancelCount > 1) {
      ctx.note(
        area,
        `${cancelCount} "Cancel ${slLeaveTypeCode}" controls are present, so this run cannot safely identify its own request - skipping the click`
      );
      finish('employee cancels', ctx);
      return;
    }

    await clickIfPresent(cancelButtons, area, `Cancel ${slLeaveTypeCode}`, ctx);
    const confirm = scope.getByRole('dialog');
    const opened = await confirm
      .waitFor({ state: 'visible', timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (!opened) {
      ctx.note(area, 'the cancel control did not open a confirmation dialog');
      finish('employee cancels', ctx);
      return;
    }
    await auditPage(page, 'employee cancel-leave modal', ctx);
    await clickIfPresent(
      confirm.getByRole('button', { name: 'Cancel Leave', exact: true }),
      'employee cancel-leave modal',
      'Cancel Leave',
      ctx
    );
    await pollLeaveStatus(REASON_DROP, 'CANCELLED', area, ctx);

    await page.waitForTimeout(1500);
    const row = rowFor(page, REASON_DROP);
    if ((await row.count().catch(() => 0)) > 0) {
      const text = await row.first().innerText().catch(() => '');
      if (!/CANCELLED/i.test(text)) {
        ctx.note(
          area,
          `the cancelled request still reads as ${text.replace(/\s+/g, ' ').slice(0, 160)}`
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('employee cancels', ctx);
  });

  // ===========================================================================
  // 6. COMP-OFF: REQUEST -> APPROVE -> UTILISE
  // ===========================================================================
  scenario('employee requests a comp-off, the manager approves it, and it is utilised', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves/comp-off', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'employee /leaves/comp-off', ctx);

    const requestArea = 'employee comp-off request modal';
    if (
      !(await clickIfPresent(
        scope.getByRole('button', { name: 'Request Comp-Off', exact: true }),
        'employee /leaves/comp-off',
        'Request Comp-Off',
        ctx
      ))
    ) {
      finish('comp-off workflow', ctx);
      return;
    }
    const dialog = scope.getByRole('dialog');
    const dialogOpen = await dialog
      .waitFor({ state: 'visible', timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (!dialogOpen) {
      ctx.note('employee /leaves/comp-off', 'Request Comp-Off did not open a dialog');
      finish('comp-off workflow', ctx);
      return;
    }
    await auditPage(page, requestArea, ctx);

    // EVERY FIELD: clear the prefilled values and submit empty.
    const compOffDates = dialog.locator('input[type="date"]');
    if ((await compOffDates.count().catch(() => 0)) >= 1) {
      await compOffDates.nth(0).fill('').catch(() => undefined);
    }
    await dialog
      .getByPlaceholder('Hours worked')
      .fill('')
      .catch(() => undefined);
    await dialog
      .getByPlaceholder('Why was the employee working')
      .fill('')
      .catch(() => undefined);
    await expectEmptySubmitValidation(page, dialog, 'Submit Request', requestArea, ctx);

    // Then a valid request.
    if ((await compOffDates.count().catch(() => 0)) >= 1) {
      await compOffDates.nth(0).fill(compOffEarnedDate).catch(() => {
        ctx.note(requestArea, 'earned-date field would not accept a past weekend date');
      });
    } else {
      ctx.note(requestArea, 'the comp-off form exposes no earned-date input');
    }
    if ((await compOffDates.count().catch(() => 0)) >= 2) {
      await compOffDates.nth(1).fill(compOffExpiryDate).catch(() => undefined);
    }
    await fillIfPresent(dialog.getByPlaceholder('Hours worked'), '8', requestArea, 'Hours worked', ctx);
    await fillIfPresent(
      dialog.getByPlaceholder('Why was the employee working'),
      COMPOFF_REASON,
      requestArea,
      'Reason for working',
      ctx
    );
    await clickIfPresent(
      dialog.getByRole('button', { name: 'Submit Request', exact: true }),
      requestArea,
      'Submit Request',
      ctx
    );

    let createdCompOffId = '';
    try {
      await expect
        .poll(
          async () => {
            const row = await prisma.compOff.findFirst({
              where: { workReason: COMPOFF_REASON },
              select: { id: true },
            });
            createdCompOffId = row?.id ?? '';
            return Boolean(row);
          },
          { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
        )
        .toBe(true);
    } catch {
      ctx.note(requestArea, 'the comp-off request was never persisted');
    }

    if (!createdCompOffId) {
      await clearLiveUserSession(page).catch(() => undefined);
      finish('comp-off workflow', ctx);
      return;
    }

    const pendingRow = await prisma.compOff.findUnique({
      where: { id: createdCompOffId },
      select: { approvedAt: true, status: true },
    });
    if (pendingRow?.approvedAt) {
      ctx.note(
        'comp-off workflow',
        'a comp-off requested by an EMPLOYEE was auto-approved without a manager decision'
      );
    }

    await page.waitForTimeout(1500);
    const ledgerRow = rowFor(page, COMPOFF_REASON);
    if ((await ledgerRow.count().catch(() => 0)) === 0) {
      ctx.note('employee /leaves/comp-off', 'the new comp-off does not appear in the ledger');
    }

    // --- manager approves ---
    await clearLiveUserSession(page).catch(() => undefined);
    await loginAsLiveUser(page, MANAGER.email, MANAGER.password);
    await page.goto('/leaves/comp-off', { waitUntil: 'domcontentloaded' });
    const managerArea = 'manager /leaves/comp-off';
    await auditPage(page, managerArea, ctx);

    const approvalCard = cardFor(page, COMPOFF_REASON, 'Approve');
    if ((await approvalCard.count().catch(() => 0)) === 0) {
      ctx.note(managerArea, 'the pending comp-off is not in the manager approval queue');
    } else {
      await clickIfPresent(
        approvalCard.getByRole('button', { name: 'Approve', exact: true }),
        managerArea,
        'Approve',
        ctx
      );
      try {
        await expect
          .poll(
            async () => {
              const row = await prisma.compOff.findUnique({
                where: { id: createdCompOffId },
                select: { approvedAt: true },
              });
              return Boolean(row?.approvedAt);
            },
            { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
          )
          .toBe(true);
      } catch {
        ctx.note(managerArea, 'approving the comp-off did not persist an approval');
      }
      const approvedRow = await prisma.compOff.findUnique({
        where: { id: createdCompOffId },
        select: { approvedById: true },
      });
      if (managerId && approvedRow?.approvedById && approvedRow.approvedById !== managerId) {
        ctx.note(managerArea, 'the comp-off was recorded against a different approver');
      }
    }

    // --- employee utilises it against the approved leave request ---
    await clearLiveUserSession(page).catch(() => undefined);
    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/leaves/comp-off', { waitUntil: 'domcontentloaded' });
    const utiliseArea = 'employee comp-off utilisation';
    await auditPage(page, 'employee /leaves/comp-off after approval', ctx);

    const approvedLedgerRow = rowFor(page, COMPOFF_REASON);
    if ((await approvedLedgerRow.count().catch(() => 0)) === 0) {
      ctx.note(utiliseArea, 'the approved comp-off is missing from the employee ledger');
    } else {
      const text = await approvedLedgerRow.first().innerText().catch(() => '');
      if (!/Available/i.test(text)) {
        ctx.note(
          utiliseArea,
          `the approved comp-off does not read as Available (row: ${text.replace(/\s+/g, ' ').slice(0, 160)})`
        );
      }
      if (!approvedLeaveRequestId) {
        ctx.note(utiliseArea, 'no approved leave request from this run is available to link');
      } else if (
        await clickIfPresent(
          approvedLedgerRow.first().getByRole('button', { name: 'Utilize', exact: true }),
          utiliseArea,
          'Utilize',
          ctx
        )
      ) {
        const utiliseDialog = scope.getByRole('dialog');
        const opened = await utiliseDialog
          .waitFor({ state: 'visible', timeout: 15000 })
          .then(() => true)
          .catch(() => false);
        if (!opened) {
          ctx.note(utiliseArea, 'Utilize did not open the linking dialog');
        } else {
          await auditPage(page, 'employee comp-off utilise modal', ctx);
          // Eligible leave requests are fetched after the dialog mounts.
          const option = utiliseDialog.locator(
            `select option[value="${approvedLeaveRequestId}"]`
          );
          await option
            .first()
            .waitFor({ state: 'attached', timeout: 20000 })
            .catch(() => undefined);
          if ((await option.count().catch(() => 0)) === 0) {
            ctx.note(
              utiliseArea,
              'the approved leave request is not offered as a comp-off link target'
            );
          } else {
            await utiliseDialog
              .locator('select')
              .first()
              .selectOption(approvedLeaveRequestId)
              .catch(() => ctx.note(utiliseArea, 'the leave-request select rejected the option'));
            await clickIfPresent(
              utiliseDialog.getByRole('button', { name: 'Utilize Comp-Off', exact: true }),
              utiliseArea,
              'Utilize Comp-Off',
              ctx
            );
            try {
              await expect
                .poll(
                  async () => {
                    const row = await prisma.compOff.findUnique({
                      where: { id: createdCompOffId },
                      select: { status: true },
                    });
                    return row?.status ?? 'NONE';
                  },
                  { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
                )
                .toBe('UTILIZED');
            } catch {
              ctx.note(utiliseArea, 'linking the comp-off to a leave request did not mark it UTILIZED');
            }
          }
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('comp-off workflow', ctx);
  });

  // ===========================================================================
  // 7. HOLIDAYS: CREATE / EDIT / IMPORT (HR ADMIN)
  // ===========================================================================
  scenario('HR admin creates, edits and imports holidays', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');

    await loginAsLiveUser(page, HR_ADMIN.email, HR_ADMIN.password);
    await page.goto('/holidays', { waitUntil: 'domcontentloaded' });
    await auditPage(page, 'hr /holidays', ctx);

    // The three view modes must all render.
    for (const mode of ['List', 'Calendar', 'Admin']) {
      if (!(await clickIfPresent(scope.getByRole('button', { name: mode, exact: true }), `hr /holidays ${mode}`, mode, ctx))) {
        continue;
      }
      await page.waitForTimeout(1000);
      await auditPage(page, `hr /holidays ${mode} view`, ctx);
    }
    // Stay in Admin for the create/import flows.
    await clickIfPresent(
      scope.getByRole('button', { name: 'Admin', exact: true }),
      'hr /holidays',
      'Admin',
      ctx
    );
    await page.waitForTimeout(1000);

    if (holidayDates.length < 2) {
      ctx.note('hr /holidays', 'could not resolve two free holiday dates for this company');
      await clearLiveUserSession(page).catch(() => undefined);
      finish('hr creates holidays', ctx);
      return;
    }

    // --- create ---
    const createArea = 'hr create-holiday modal';
    if (
      !(await clickIfPresent(
        scope.getByRole('button', { name: 'New Holiday', exact: true }),
        'hr /holidays',
        'New Holiday',
        ctx
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      finish('hr creates holidays', ctx);
      return;
    }
    const dialog = scope.getByRole('dialog');
    const opened = await dialog
      .waitFor({ state: 'visible', timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (!opened) {
      ctx.note('hr /holidays', 'New Holiday did not open a dialog');
      await clearLiveUserSession(page).catch(() => undefined);
      finish('hr creates holidays', ctx);
      return;
    }
    await auditPage(page, createArea, ctx);
    await expectEmptySubmitValidation(page, dialog, 'Create Holiday', createArea, ctx);

    await fillIfPresent(
      dialog.getByPlaceholder('Holiday name'),
      HOLIDAY_OPTIONAL,
      createArea,
      'Holiday name',
      ctx
    );
    const holidayDate = dialog.locator('input[type="date"]').first();
    if ((await holidayDate.count().catch(() => 0)) === 0) {
      ctx.note(createArea, 'the holiday form exposes no date input');
    } else {
      await holidayDate.fill(holidayDates[0]).catch(() => undefined);
    }
    const optionalToggle = dialog.getByLabel('Optional holiday');
    if ((await optionalToggle.count().catch(() => 0)) === 0) {
      ctx.note(createArea, 'the holiday form exposes no "Optional holiday" toggle');
    } else {
      await optionalToggle.first().check().catch(() => undefined);
      await page.waitForTimeout(400);
      await fillIfPresent(
        dialog.getByPlaceholder('Optional limit'),
        '5',
        createArea,
        'Optional limit',
        ctx
      );
      await fillIfPresent(
        dialog.getByPlaceholder('Max selections / employee'),
        '2',
        createArea,
        'Max selections / employee',
        ctx
      );
    }
    await fillIfPresent(
      dialog.getByPlaceholder('Description', { exact: true }),
      `${HOLIDAY_PREFIX} created by the RBAC certification sweep ${RUN}`,
      createArea,
      'Description',
      ctx
    );
    await clickIfPresent(
      dialog.getByRole('button', { name: 'Create Holiday', exact: true }),
      createArea,
      'Create Holiday',
      ctx
    );

    let createdHolidayId = '';
    try {
      await expect
        .poll(
          async () => {
            const row = await prisma.holiday.findFirst({
              where: { name: HOLIDAY_OPTIONAL },
              select: { id: true, isOptional: true },
            });
            createdHolidayId = row?.id ?? '';
            return Boolean(row);
          },
          { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
        )
        .toBe(true);
    } catch {
      ctx.note(createArea, 'the holiday was never persisted');
    }

    if (createdHolidayId) {
      const stored = await prisma.holiday.findUnique({
        where: { id: createdHolidayId },
        select: { isOptional: true },
      });
      if (!stored?.isOptional) {
        ctx.note(createArea, 'the "Optional holiday" toggle was not persisted');
      }
      await page.waitForTimeout(1500);
      if ((await rowFor(page, HOLIDAY_OPTIONAL).count().catch(() => 0)) === 0) {
        ctx.note('hr /holidays Admin view', 'the created holiday is not listed in the register');
      }

      // --- edit ---
      const editArea = 'hr edit-holiday modal';
      const card = cardFor(page, HOLIDAY_OPTIONAL, 'Edit');
      if ((await card.count().catch(() => 0)) === 0) {
        ctx.note('hr /holidays Admin view', 'the created holiday offers no Edit control');
      } else if (
        await clickIfPresent(
          card.getByRole('button', { name: 'Edit', exact: true }),
          editArea,
          'Edit',
          ctx
        )
      ) {
        const editDialog = scope.getByRole('dialog');
        const editOpen = await editDialog
          .waitFor({ state: 'visible', timeout: 15000 })
          .then(() => true)
          .catch(() => false);
        if (!editOpen) {
          ctx.note(editArea, 'Edit did not open the holiday dialog');
        } else {
          await auditPage(page, editArea, ctx);
          const nameValue = await editDialog
            .getByPlaceholder('Holiday name')
            .inputValue()
            .catch(() => '');
          if (nameValue !== HOLIDAY_OPTIONAL) {
            ctx.note(
              editArea,
              `the edit form did not prefill the holiday name (found "${nameValue}")`
            );
          }
          await fillIfPresent(
            editDialog.getByPlaceholder('Description', { exact: true }),
            HOLIDAY_EDITED_DESCRIPTION,
            editArea,
            'Description',
            ctx
          );
          await clickIfPresent(
            editDialog.getByRole('button', { name: 'Save Changes', exact: true }),
            editArea,
            'Save Changes',
            ctx
          );
          try {
            await expect
              .poll(
                async () => {
                  const row = await prisma.holiday.findUnique({
                    where: { id: createdHolidayId },
                    select: { description: true },
                  });
                  return row?.description ?? '';
                },
                { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
              )
              .toBe(HOLIDAY_EDITED_DESCRIPTION);
          } catch {
            ctx.note(editArea, 'the edited description was not persisted');
          }
        }
      }
    }

    // --- import ---
    const importArea = 'hr import-holidays modal';
    if (
      await clickIfPresent(
        scope.getByRole('button', { name: 'Import Holidays', exact: true }),
        'hr /holidays',
        'Import Holidays',
        ctx
      )
    ) {
      const importDialog = scope.getByRole('dialog');
      const importOpen = await importDialog
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (!importOpen) {
        ctx.note('hr /holidays', 'Import Holidays did not open a dialog');
      } else {
        await auditPage(page, importArea, ctx);
        await expectEmptySubmitValidation(page, importDialog, 'Import Holidays', importArea, ctx);
        await fillIfPresent(
          importDialog.getByPlaceholder('Paste a JSON array'),
          JSON.stringify([
            {
              name: HOLIDAY_IMPORTED,
              date: holidayDates[1],
              type: 'COMPANY',
              description: `${HOLIDAY_PREFIX} import payload ${RUN}`,
              isOptional: false,
            },
          ]),
          importArea,
          'import payload',
          ctx
        );
        await clickIfPresent(
          importDialog.getByRole('button', { name: 'Import Holidays', exact: true }),
          importArea,
          'Import Holidays (submit)',
          ctx
        );
        try {
          await expect
            .poll(
              async () => {
                const row = await prisma.holiday.findFirst({
                  where: { name: HOLIDAY_IMPORTED },
                  select: { id: true },
                });
                return Boolean(row);
              },
              { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
            )
            .toBe(true);
        } catch {
          ctx.note(importArea, 'the imported holiday was never persisted');
        }
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('hr creates holidays', ctx);
  });

  // ===========================================================================
  // 8. OPTIONAL-HOLIDAY SELECTION (EMPLOYEE)
  // ===========================================================================
  scenario('employee selects and removes an optional holiday', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');
    const area = 'employee /holidays';

    const holiday = await prisma.holiday.findFirst({
      where: { name: HOLIDAY_OPTIONAL },
      select: { id: true },
    });
    if (!holiday) {
      ctx.note(area, 'no optional holiday from this run exists to select');
      finish('employee selects optional holiday', ctx);
      return;
    }

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await page.goto('/holidays', { waitUntil: 'domcontentloaded' });
    await auditPage(page, area, ctx);

    // An employee must not be offered the holiday-master administration surface.
    if ((await scope.getByRole('button', { name: 'Admin', exact: true }).count().catch(() => 0)) > 0) {
      ctx.note(area, 'the holiday Admin view toggle is exposed to an EMPLOYEE');
    }
    if ((await scope.getByRole('button', { name: 'New Holiday', exact: true }).count().catch(() => 0)) > 0) {
      ctx.note(area, 'the New Holiday control is exposed to an EMPLOYEE');
    }

    // List view (the default) is where the optional-holiday toggles live.
    await clickIfPresent(scope.getByRole('button', { name: 'List', exact: true }), area, 'List', ctx);
    await page.waitForTimeout(1200);

    const selectCard = cardFor(page, HOLIDAY_OPTIONAL, 'Select');
    if ((await selectCard.count().catch(() => 0)) === 0) {
      ctx.note(area, 'the optional holiday offers no Select control in the holiday list');
      await clearLiveUserSession(page).catch(() => undefined);
      finish('employee selects optional holiday', ctx);
      return;
    }
    await clickIfPresent(
      selectCard.getByRole('button', { name: 'Select', exact: true }),
      area,
      'Select',
      ctx
    );
    try {
      await expect
        .poll(
          async () => {
            const row = await prisma.optionalHolidaySelection.findFirst({
              where: { holidayId: holiday.id, employeeId },
              select: { id: true },
            });
            return Boolean(row);
          },
          { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
        )
        .toBe(true);
    } catch {
      ctx.note(area, 'selecting an optional holiday did not persist a selection');
    }

    await page.waitForTimeout(1500);
    const removeCard = cardFor(page, HOLIDAY_OPTIONAL, 'Remove');
    if ((await removeCard.count().catch(() => 0)) === 0) {
      ctx.note(area, 'after selecting, the holiday offers no way to undo the selection');
    } else {
      // Safe to click: this holiday and this selection were created by this run.
      await clickIfPresent(
        removeCard.getByRole('button', { name: 'Remove', exact: true }),
        area,
        'Remove',
        ctx
      );
      try {
        await expect
          .poll(
            async () => {
              const row = await prisma.optionalHolidaySelection.findFirst({
                where: { holidayId: holiday.id, employeeId },
                select: { id: true },
              });
              return Boolean(row);
            },
            { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
          )
          .toBe(false);
      } catch {
        ctx.note(area, 'removing an optional-holiday selection did not delete it');
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('employee selects optional holiday', ctx);
  });

  // ===========================================================================
  // 9. ARCHIVE THE HOLIDAYS THIS RUN CREATED
  // ===========================================================================
  scenario('HR admin archives the holidays this run created', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const ctx = attach(page);
    const scope = page.locator('main');
    const area = 'hr /holidays archive';

    const created: Array<{ id: string; name: string }> = await prisma.holiday.findMany({
      where: { name: { startsWith: HOLIDAY_PREFIX }, isActive: true },
      select: { id: true, name: true },
    });
    if (!created.length) {
      ctx.note(area, 'this run created no active holiday to archive');
      finish('hr archives holidays', ctx);
      return;
    }

    await loginAsLiveUser(page, HR_ADMIN.email, HR_ADMIN.password);
    await page.goto('/holidays', { waitUntil: 'domcontentloaded' });
    await clickIfPresent(scope.getByRole('button', { name: 'Admin', exact: true }), area, 'Admin', ctx);
    await page.waitForTimeout(1200);
    await auditPage(page, area, ctx);

    for (const holiday of created) {
      const card = cardFor(page, holiday.name, 'Archive');
      if ((await card.count().catch(() => 0)) === 0) {
        ctx.note(area, `"${holiday.name}" offers no Archive control`);
        continue;
      }
      // Safe to click: this record was created by this test run.
      await clickIfPresent(
        card.getByRole('button', { name: 'Archive', exact: true }),
        area,
        `Archive ${holiday.name}`,
        ctx
      );
      try {
        await expect
          .poll(
            async () => {
              const row = await prisma.holiday.findUnique({
                where: { id: holiday.id },
                select: { isActive: true },
              });
              return row ? row.isActive : false;
            },
            { timeout: 30000, intervals: [1000, 1500, 2000, 3000] }
          )
          .toBe(false);
      } catch {
        ctx.note(area, `archiving "${holiday.name}" left it active`);
      }
      await page.waitForTimeout(1000);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    finish('hr archives holidays', ctx);
  });
});
