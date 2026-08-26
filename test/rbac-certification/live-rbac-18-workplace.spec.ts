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
 * Module 18 - workplace services: expenses, assets, helpdesk, documents, projects.
 *
 * Drives every state transition these five modules own, across the roles that
 * own each step:
 *   - an employee files an expense claim -> submits it -> their reporting
 *     manager approves it -> finance verifies it and marks it paid;
 *   - HR adds an asset to inventory -> an employee raises an asset request ->
 *     HR approves it -> HR fulfils it by allocating the new asset;
 *   - an employee opens two helpdesk tickets -> HR comments on and assigns the
 *     first, resolves and closes the second;
 *   - an employee uploads a document into the vault and it survives a reload;
 *   - a manager creates a project and a task and assigns the task to an employee.
 *
 * Everything created is prefixed `E2E RBAC ` (or `E2E-<stamp>` where the field
 * is a code) so it is greppable in the dev database.
 *
 * The spec is a *findings collector*, not a regression gate on selectors:
 * every interaction is guarded and every problem is pushed onto an `issues`
 * array asserted at the end of the test. Empty data is never a finding; a
 * crash, a 5xx, a missing <h1>, an unreachable state transition or an
 * unlabelled control is.
 */

const STAMP = Date.now().toString(36).toUpperCase();

/* -------------------------------------------------------------------------- */
/* Records this spec creates                                                   */
/* -------------------------------------------------------------------------- */

const CLAIM_TITLE = `E2E RBAC Claim ${STAMP}`;
const CLAIM_DESCRIPTION = `E2E RBAC expense claim raised by live-rbac-18 (${STAMP})`;
const CLAIM_MERCHANT = `E2E RBAC Merchant ${STAMP}`;
const CLAIM_AMOUNT = '125.50';
const CLAIM_APPROVAL_COMMENT = `E2E RBAC approved by manager ${STAMP}`;

const ASSET_NAME = `E2E RBAC Laptop ${STAMP}`;
const ASSET_DESCRIPTION = `E2E RBAC inventory item created by live-rbac-18 (${STAMP})`;
const ASSET_TYPE = 'LAPTOP';
const REQUEST_JUSTIFICATION = `E2E RBAC asset request ${STAMP}`;
const REQUEST_SPECIFICATION = `E2E RBAC 16GB RAM ${STAMP}`;
const REQUEST_APPROVAL_COMMENT = `E2E RBAC asset approved ${STAMP}`;
const HANDOVER_NOTES = `E2E RBAC handover notes ${STAMP}`;

const TICKET_ASSIGN_SUBJECT = `E2E RBAC Ticket Assign ${STAMP}`;
const TICKET_RESOLVE_SUBJECT = `E2E RBAC Ticket Resolve ${STAMP}`;
const TICKET_DESCRIPTION = `E2E RBAC helpdesk ticket raised by live-rbac-18 (${STAMP})`;
const TICKET_COMMENT = `E2E RBAC ticket comment ${STAMP}`;
const TICKET_RESOLUTION = `E2E RBAC resolution note ${STAMP}`;

const DOCUMENT_TITLE = `E2E RBAC Vault Doc ${STAMP}`;
const DOCUMENT_DESCRIPTION = `E2E RBAC vault document uploaded by live-rbac-18 (${STAMP})`;
const DOCUMENT_TYPE = `E2E_RBAC_PROOF_${STAMP}`;
const DOCUMENT_TAGS = `e2e-rbac,${STAMP.toLowerCase()}`;

const PROJECT_CODE = `E2E-${STAMP}`;
const PROJECT_NAME = `E2E RBAC Project ${STAMP}`;
const PROJECT_DESCRIPTION = `E2E RBAC project created by live-rbac-18 (${STAMP})`;
const TASK_TITLE = `E2E RBAC Task ${STAMP}`;
const TASK_DESCRIPTION = `E2E RBAC task created by live-rbac-18 (${STAMP})`;

/* -------------------------------------------------------------------------- */
/* Actors                                                                      */
/* -------------------------------------------------------------------------- */

/** Raises the claim, the asset request, the tickets and the vault document. */
const EMPLOYEE = accountByEmail('employee@local.hrms');
/** EMPLOYEE's reporting manager - the approver `submitExpense` routes the claim to. */
const REPORTING_MANAGER = accountByEmail('platform.lead@local.hrms');
/** Owns asset inventory/approval and helpdesk management. */
const HR = accountByEmail('hr.admin@local.hrms');
/** Finance verification + payout of the approved claim. */
const FINANCE = accountByEmail('finance.admin@local.hrms');
/** Creates the project and the task (projects API: MANAGER/HR_ADMIN/SUPER_ADMIN). */
const PROJECT_MANAGER = accountByEmail('eng.manager@local.hrms');

/* -------------------------------------------------------------------------- */
/* Route matrix                                                                */
/* -------------------------------------------------------------------------- */

const MODULE_ROUTES: ReadonlyArray<{ path: string; heading: string }> = [
  { path: '/expenses', heading: 'Expense Claims' },
  { path: '/expenses/claims', heading: 'Expense Claims' },
  { path: '/expenses/advances', heading: 'Advances' },
  { path: '/expenses/travel', heading: 'Travel Requests' },
  { path: '/expenses/corporate-cards', heading: 'Corporate Cards' },
  { path: '/expenses/configuration', heading: 'Expense and Travel Configuration' },
  { path: '/assets', heading: 'Asset Inventory' },
  { path: '/assets/inventory', heading: 'Asset Inventory' },
  { path: '/assets/requests', heading: 'Asset Requests' },
  { path: '/assets/facilities', heading: 'Facilities Assets' },
  { path: '/helpdesk', heading: 'Helpdesk Tickets' },
  { path: '/helpdesk/tickets', heading: 'Helpdesk Tickets' },
  { path: '/helpdesk/services', heading: 'Service Catalog' },
  { path: '/helpdesk/knowledge-base', heading: 'Knowledge Base' },
  { path: '/documents', heading: 'Document Vault' },
  { path: '/documents/vault', heading: 'Document Vault' },
  { path: '/documents/policies', heading: 'Policy Management' },
  { path: '/documents/letters', heading: 'Letter Management' },
  { path: '/projects', heading: 'Projects & Timesheets' },
];

/**
 * One role from each side of every rule these routes hit:
 *   /expenses + /assets  allow all but ADMIN and L&D_MANAGER
 *   /documents           allow SUPER_ADMIN, HR_ADMIN, HR_MANAGER, EMPLOYEE only
 *   /helpdesk            allow all but the finance roles and L&D_MANAGER
 *   /projects            allow all but ADMIN and the finance roles
 */
const MATRIX_ROLES: ReadonlyArray<LocalSeedRoleCode> = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'L&D_MANAGER',
];

/**
 * Accessible-label findings are collected across every test and asserted in a
 * separate describe at the end. They are real findings, but failing the serial
 * workflow chain on them would hide the functional findings the later steps
 * exist to surface.
 */
const presentationIssues: string[] = [];

/* -------------------------------------------------------------------------- */
/* Harness                                                                     */
/* -------------------------------------------------------------------------- */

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
    // Every branch of these pages (loading / empty / error) must keep its page
    // title: an untitled workspace reads as a broken page.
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

async function selectGuarded(
  locator: Locator,
  value: string,
  label: string,
  issues: string[]
): Promise<boolean> {
  if (!(await isPresent(locator))) {
    issues.push(`${label}: dropdown not present`);
    return false;
  }
  return locator
    .first()
    .selectOption(value, { timeout: 20000 })
    .then(() => true)
    .catch(error => {
      issues.push(`${label}: selectOption failed - ${String(error).split('\n')[0]}`);
      return false;
    });
}

/**
 * Find the first <select> inside `scope` offering an option whose text contains
 * `needle`, and select it by value. Scanning by option text (rather than by
 * select index) keeps the step working when field order or label formatting
 * changes, which is exactly the drift that must not fail this spec.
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

/** Any inline error banner these modules render (all use a red-tinted block). */
async function inlineErrorText(page: Page): Promise<string> {
  const candidates = [
    'main p.text-red-600',
    'main .text-red-600',
    'main [style*="rgb(153, 27, 27)"]',
    'main [style*="rgb(185, 28, 28)"]',
  ];
  for (const selector of candidates) {
    const text = await page
      .locator(selector)
      .first()
      .innerText({ timeout: 1200 })
      .catch(() => '');
    if (text.trim()) return text.trim();
  }
  return '';
}

/**
 * Submit a create form with its required fields blank and report what the
 * product did. A form that silently does nothing, or that reaches the API and
 * 5xxs, or that is accepted with no validation at all, is a bug; native
 * validation, an inline error or a toast is correct. A submit control that is
 * *disabled* while the form is empty is also correct - the probe reports that
 * and returns, because clicking a disabled control only ever times out.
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
  if (
    await submit
      .first()
      .isDisabled()
      .catch(() => false)
  ) {
    // Disabled-while-incomplete is valid required-field feedback for these forms.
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
  const inlineError = await inlineErrorText(page);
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
 * Assert a record this test created reached the database, without ever turning
 * "the owner connection is unavailable" into a false negative.
 */
function reportPersisted(
  result: { ok: true; value: unknown } | { ok: false },
  label: string,
  issues: string[]
): Record<string, unknown> | null {
  if (!result.ok) return null;
  if (!result.value) {
    issues.push(`${label}: no matching row persisted`);
    return null;
  }
  return result.value as Record<string, unknown>;
}

/**
 * The expense and helpdesk modals are inline-styled overlays with no dialog
 * role, so scope them by the deepest element containing their heading.
 * `.last()` is the innermost ancestor because `page.locator('div')` yields
 * document order, outermost first.
 */
function overlayWithHeading(page: Page, heading: string): Locator {
  return page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: heading, exact: false }) })
    .last();
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/* -------------------------------------------------------------------------- */
/* 1. Role matrix                                                              */
/* -------------------------------------------------------------------------- */

test.describe('workplace services: role matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test('every workplace route is reachable exactly by the roles that own it', async ({ page }) => {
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

      await loginAsLiveUser(page, account.email, account.password);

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
        if (!expectedAllowed && !restricted) {
          routeIssues.push(
            `${route.path}: ${role} reached a route it should not (landed ${finalPath})`
          );
        }
        if (expectedAllowed && !restricted) {
          await auditControls(page, `${role} ${route.path}`);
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
        path.join(reportDir, 'workplace-matrix.json'),
        JSON.stringify(results, null, 2)
      );
    } catch {
      // The report is a convenience artifact; never fail the run over it.
    }

    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Expense claim lifecycle                                                  */
/* -------------------------------------------------------------------------- */

test.describe('expenses: claim lifecycle', () => {
  test.describe.configure({ mode: 'serial' });

  test('EMPLOYEE files an expense claim and submits it for approval', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await visitPage(page, '/expenses/claims', issues, 'Expense Claims');
    await auditControls(page, 'EMPLOYEE /expenses/claims');

    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'New Expense Claim' }),
        'claims: New Expense Claim',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const modal = overlayWithHeading(page, 'New Expense Claim');
    await modal.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('claims: create modal never rendered');
    });
    await auditControls(page, 'EMPLOYEE /expenses/claims (create modal open)');

    const submit = modal.getByRole('button', { name: 'Create Claim', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'claims: create', /\/expenses$/);

    await fillGuarded(
      modal.getByPlaceholder('Title', { exact: true }),
      CLAIM_TITLE,
      'claims: title',
      issues
    );
    await fillGuarded(
      modal.getByPlaceholder('Description', { exact: true }),
      CLAIM_DESCRIPTION,
      'claims: description',
      issues
    );
    await selectGuarded(
      modal.locator('select').first(),
      'MISCELLANEOUS',
      'claims: category',
      issues
    );
    await fillGuarded(
      modal.locator('input[type="date"]').first(),
      todayIso(),
      'claims: expense date',
      issues
    );
    await fillGuarded(
      modal.getByPlaceholder('Amount', { exact: true }),
      CLAIM_AMOUNT,
      'claims: amount',
      issues
    );
    await fillGuarded(
      modal.getByPlaceholder('Merchant Name', { exact: true }),
      CLAIM_MERCHANT,
      'claims: merchant',
      issues
    );

    // The form is only complete now, so a still-disabled submit is a real bug.
    if (
      await submit
        .first()
        .isDisabled()
        .catch(() => true)
    ) {
      issues.push('claims: "Create Claim" stayed disabled with every required field filled');
    }
    await clickGuarded(submit, 'claims: Create Claim', issues);

    const claimRow = page.locator('main tbody tr').filter({ hasText: CLAIM_TITLE }).first();
    await expect(claimRow, 'created claim never appeared in the claims table')
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`claims: ${String(error).split('\n')[0]}`);
      });

    const created = reportPersisted(
      await db(() =>
        prisma.expenseClaim.findFirst({
          where: { title: CLAIM_TITLE },
          select: { id: true, status: true, claimNumber: true, budgetCheckStatus: true },
        })
      ),
      'claims: created claim',
      issues
    );
    if (created && String(created.status) !== 'DRAFT') {
      issues.push(
        `claims: a newly created claim persisted as ${String(created.status)}, not DRAFT`
      );
    }
    if (created && String(created.budgetCheckStatus) === 'FAILED') {
      issues.push(
        'claims: a 125.50 miscellaneous claim failed the budget check, so it can never be submitted'
      );
    }

    // DRAFT -> PENDING_APPROVAL. The row exposes the transition as an icon
    // button whose accessible name comes from its title attribute.
    await clickGuarded(
      claimRow.getByRole('button', { name: 'Submit', exact: true }),
      'claims: Submit (row action)',
      issues
    );
    await page.waitForTimeout(3000);

    const submitted = reportPersisted(
      await db(() =>
        prisma.expenseClaim.findFirst({
          where: { title: CLAIM_TITLE },
          select: { status: true, approverId: true },
        })
      ),
      'claims: submitted claim',
      issues
    );
    if (submitted && !['SUBMITTED', 'PENDING_APPROVAL'].includes(String(submitted.status))) {
      issues.push(
        `claims: after clicking Submit the claim is ${String(submitted.status)}, expected SUBMITTED/PENDING_APPROVAL`
      );
    }
    if (submitted && !submitted.approverId) {
      issues.push(
        'claims: submitted claim has no approverId, so no manager can ever action it from their queue'
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('the reporting MANAGER approves the submitted claim', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, REPORTING_MANAGER.email, REPORTING_MANAGER.password);
    await visitPage(page, '/expenses/claims', issues, 'Expense Claims');
    await auditControls(page, 'MANAGER /expenses/claims');

    const claimRow = page.locator('main tbody tr').filter({ hasText: CLAIM_TITLE }).first();
    if (!(await isPresent(claimRow))) {
      issues.push(
        `claims: ${REPORTING_MANAGER.email} is the approver on the submitted claim but it is not in their /expenses/claims list`
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    if (
      !(await clickGuarded(
        claimRow.getByRole('button', { name: 'Approve', exact: true }),
        'claims: Approve (row action)',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const approvalModal = overlayWithHeading(page, 'Approve Claim');
    await approvalModal.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('claims: approval modal never rendered');
    });
    await auditControls(page, 'MANAGER /expenses/claims (approval modal open)');

    await fillGuarded(
      approvalModal.locator('textarea').first(),
      CLAIM_APPROVAL_COMMENT,
      'claims: approver comments',
      issues
    );
    await clickGuarded(
      approvalModal.getByRole('button', { name: 'Approve', exact: true }),
      'claims: confirm approval',
      issues
    );
    await page.waitForTimeout(3000);

    const approved = reportPersisted(
      await db(() =>
        prisma.expenseClaim.findFirst({
          where: { title: CLAIM_TITLE },
          select: { status: true, approvedAmount: true, approverComments: true },
        })
      ),
      'claims: approved claim',
      issues
    );
    if (approved && String(approved.status) !== 'APPROVED') {
      issues.push(
        `claims: after manager approval the claim is ${String(approved.status)}, expected APPROVED`
      );
    }
    if (approved && String(approved.approverComments) !== CLAIM_APPROVAL_COMMENT) {
      issues.push('claims: approver comments were not persisted with the approval');
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('FINANCE_ADMIN verifies the approved claim and marks it paid', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, FINANCE.email, FINANCE.password);
    await visitPage(page, '/expenses/claims', issues, 'Expense Claims');
    await auditControls(page, 'FINANCE_ADMIN /expenses/claims');

    const claimRow = page.locator('main tbody tr').filter({ hasText: CLAIM_TITLE }).first();
    if (!(await isPresent(claimRow))) {
      issues.push(
        'claims: an APPROVED claim in the same company is not visible to FINANCE_ADMIN, so it can never be verified or paid'
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    await clickGuarded(
      claimRow.getByRole('button', { name: 'Verify', exact: true }),
      'claims: Verify (row action)',
      issues
    );
    await page.waitForTimeout(3000);

    const verified = reportPersisted(
      await db(() =>
        prisma.expenseClaim.findFirst({
          where: { title: CLAIM_TITLE },
          select: { status: true, financeVerifiedAt: true },
        })
      ),
      'claims: verified claim',
      issues
    );
    if (verified && String(verified.status) !== 'PROCESSING') {
      issues.push(
        `claims: after finance verification the claim is ${String(verified.status)}, expected PROCESSING`
      );
    }

    const paidRow = page.locator('main tbody tr').filter({ hasText: CLAIM_TITLE }).first();
    await clickGuarded(
      paidRow.getByRole('button', { name: 'Mark Paid', exact: true }),
      'claims: Mark Paid (row action)',
      issues
    );
    await page.waitForTimeout(3000);

    const paid = reportPersisted(
      await db(() =>
        prisma.expenseClaim.findFirst({
          where: { title: CLAIM_TITLE },
          select: { status: true, paidAt: true },
        })
      ),
      'claims: paid claim',
      issues
    );
    if (paid && String(paid.status) !== 'PAID') {
      issues.push(`claims: after Mark Paid the claim is ${String(paid.status)}, expected PAID`);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. Asset request lifecycle                                                  */
/* -------------------------------------------------------------------------- */

test.describe('assets: request and allocation lifecycle', () => {
  test.describe.configure({ mode: 'serial' });

  test('HR_ADMIN adds an allocatable asset to inventory', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/assets/inventory', issues, 'Asset Inventory');
    await auditControls(page, 'HR_ADMIN /assets/inventory');

    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'Add Asset', exact: true }),
        'inventory: Add Asset',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('inventory: Add Asset dialog never rendered');
    });
    await auditControls(page, 'HR_ADMIN /assets/inventory (add-asset dialog open)');

    const submit = dialog.getByRole('button', { name: 'Add Asset', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'inventory: add asset', /\/assets$/);

    await fillGuarded(dialog.locator('#asset-form-name'), ASSET_NAME, 'inventory: name', issues);
    await selectGuarded(
      dialog.locator('select[name="assetType"]'),
      ASSET_TYPE,
      'inventory: asset type',
      issues
    );
    await selectGuarded(
      dialog.locator('select[name="status"]'),
      'AVAILABLE',
      'inventory: status',
      issues
    );
    await fillGuarded(
      dialog.locator('textarea').first(),
      ASSET_DESCRIPTION,
      'inventory: description',
      issues
    );
    await clickGuarded(submit, 'inventory: submit Add Asset', issues);
    await page.waitForTimeout(3000);

    const asset = reportPersisted(
      await db(() =>
        prisma.asset.findFirst({
          where: { name: ASSET_NAME },
          select: { id: true, assetCode: true, assetType: true, status: true },
        })
      ),
      'inventory: created asset',
      issues
    );
    if (asset && String(asset.status) !== 'AVAILABLE') {
      issues.push(
        `inventory: new asset persisted as ${String(asset.status)}, so it cannot fulfil a request`
      );
    }
    if (asset && String(asset.assetType) !== ASSET_TYPE) {
      issues.push(
        `inventory: new asset persisted with assetType ${String(asset.assetType)}, expected ${ASSET_TYPE}`
      );
    }

    await expect(
      page.locator('main').getByText(ASSET_NAME, { exact: false }).first(),
      'created asset never appeared in the asset register'
    )
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`inventory: ${String(error).split('\n')[0]}`);
      });

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('EMPLOYEE raises an asset request', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await visitPage(page, '/assets/requests', issues, 'Asset Requests');
    await auditControls(page, 'EMPLOYEE /assets/requests');

    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'New Request', exact: true }),
        'requests: New Request',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('requests: New Asset Request dialog never rendered');
    });
    await auditControls(page, 'EMPLOYEE /assets/requests (create dialog open)');

    const submit = dialog.getByRole('button', { name: 'Submit Request', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'requests: create', /\/assets\/requests$/);

    await selectGuarded(
      dialog.locator('select[name="assetType"]'),
      ASSET_TYPE,
      'requests: asset type',
      issues
    );
    await fillGuarded(
      dialog.locator('textarea[name="justification"]'),
      REQUEST_JUSTIFICATION,
      'requests: justification',
      issues
    );
    await fillGuarded(
      dialog.locator('textarea[name="specifications"]'),
      REQUEST_SPECIFICATION,
      'requests: specifications',
      issues
    );
    await clickGuarded(submit, 'requests: submit request', issues);

    const requestRow = page
      .locator('main tbody tr')
      .filter({ hasText: REQUEST_JUSTIFICATION })
      .first();
    await expect(requestRow, 'raised asset request never appeared in the request queue')
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`requests: ${String(error).split('\n')[0]}`);
      });

    const created = reportPersisted(
      await db(() =>
        prisma.assetRequest.findFirst({
          where: { justification: REQUEST_JUSTIFICATION },
          select: { id: true, status: true, assetType: true },
        })
      ),
      'requests: created request',
      issues
    );
    if (created && String(created.status) !== 'PENDING') {
      issues.push(
        `requests: a newly raised request persisted as ${String(created.status)}, expected PENDING`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN approves the request and allocates the asset', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/assets/requests', issues, 'Asset Requests');
    await auditControls(page, 'HR_ADMIN /assets/requests');

    const requestRow = page
      .locator('main tbody tr')
      .filter({ hasText: REQUEST_JUSTIFICATION })
      .first();
    if (!(await isPresent(requestRow))) {
      issues.push(
        'requests: a PENDING request from a company employee is not in the HR_ADMIN request queue, so it can never be approved'
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    if (
      await clickGuarded(
        requestRow.getByRole('button', { name: 'Approve', exact: true }),
        'requests: Approve (row action)',
        issues
      )
    ) {
      const approveDialog = page.getByRole('dialog').last();
      await approveDialog.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('requests: Approve Request dialog never rendered');
      });
      await auditControls(page, 'HR_ADMIN /assets/requests (approve dialog open)');
      await fillGuarded(
        approveDialog.locator('textarea').first(),
        REQUEST_APPROVAL_COMMENT,
        'requests: approver comments',
        issues
      );
      await clickGuarded(
        approveDialog.getByRole('button', { name: 'Approve', exact: true }),
        'requests: confirm approval',
        issues
      );
      await page.waitForTimeout(3000);
    }

    const approved = reportPersisted(
      await db(() =>
        prisma.assetRequest.findFirst({
          where: { justification: REQUEST_JUSTIFICATION },
          select: { status: true, approverComments: true },
        })
      ),
      'requests: approved request',
      issues
    );
    if (approved && String(approved.status) !== 'APPROVED') {
      issues.push(
        `requests: after HR approval the request is ${String(approved.status)}, expected APPROVED`
      );
    }

    // APPROVED -> FULFILLED, allocating the asset created in the first test.
    const approvedRow = page
      .locator('main tbody tr')
      .filter({ hasText: REQUEST_JUSTIFICATION })
      .first();
    if (
      await clickGuarded(
        approvedRow.getByRole('button', { name: 'Fulfill', exact: true }),
        'requests: Fulfill (row action)',
        issues
      )
    ) {
      const fulfilDialog = page.getByRole('dialog').last();
      await fulfilDialog.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('requests: Fulfill Request dialog never rendered');
      });
      await auditControls(page, 'HR_ADMIN /assets/requests (fulfil dialog open)');

      await selectOptionContaining(fulfilDialog, ASSET_NAME, 'requests: available asset', issues);
      await fillGuarded(
        fulfilDialog.locator('input[type="date"]').first(),
        todayIso(),
        'requests: expected return',
        issues
      );
      await fillGuarded(
        fulfilDialog.locator('textarea').first(),
        HANDOVER_NOTES,
        'requests: handover notes',
        issues
      );
      await clickGuarded(
        fulfilDialog.getByRole('button', { name: 'Fulfill', exact: true }),
        'requests: confirm fulfilment',
        issues
      );
      await page.waitForTimeout(3000);
    }

    const fulfilled = reportPersisted(
      await db(() =>
        prisma.assetRequest.findFirst({
          where: { justification: REQUEST_JUSTIFICATION },
          select: { status: true, fulfilledAssetId: true },
        })
      ),
      'requests: fulfilled request',
      issues
    );
    if (fulfilled && String(fulfilled.status) !== 'FULFILLED') {
      issues.push(
        `requests: after fulfilment the request is ${String(fulfilled.status)}, expected FULFILLED`
      );
    }
    if (fulfilled && !fulfilled.fulfilledAssetId) {
      issues.push('requests: fulfilled request records no fulfilledAssetId');
    }

    const allocatedAsset = reportPersisted(
      await db(() =>
        prisma.asset.findFirst({ where: { name: ASSET_NAME }, select: { status: true } })
      ),
      'requests: allocated asset',
      issues
    );
    if (allocatedAsset && String(allocatedAsset.status) !== 'ALLOCATED') {
      issues.push(
        `requests: the fulfilled asset is still ${String(allocatedAsset.status)}, expected ALLOCATED`
      );
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. Helpdesk ticket lifecycle                                                */
/* -------------------------------------------------------------------------- */

test.describe('helpdesk: ticket lifecycle', () => {
  test.describe.configure({ mode: 'serial' });

  /** Open one ticket per branch: one is assigned, one is resolved and closed. */
  const openTicket = async (
    page: Page,
    watcher: Watcher,
    subject: string,
    probe: boolean
  ): Promise<void> => {
    const issues = watcher.issues;
    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'New Ticket', exact: true }),
        `tickets: New Ticket (${subject})`,
        issues
      ))
    ) {
      return;
    }

    const modal = overlayWithHeading(page, 'Create New Ticket');
    await modal.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push(`tickets: create modal never rendered (${subject})`);
    });

    const submit = modal.getByRole('button', { name: 'Create Ticket', exact: true });
    if (probe) {
      await auditControls(page, 'EMPLOYEE /helpdesk/tickets (create modal open)');
      await probeEmptySubmit(page, watcher, submit, 'tickets: create', /\/helpdesk\/tickets$/);
    }

    await fillGuarded(
      modal.getByPlaceholder('Brief description of the issue'),
      subject,
      `tickets: subject (${subject})`,
      issues
    );
    await fillGuarded(
      modal.getByPlaceholder('Provide detailed information about the issue...'),
      `${TICKET_DESCRIPTION} - ${subject}`,
      `tickets: description (${subject})`,
      issues
    );
    await selectGuarded(
      modal.locator('select').first(),
      'IT_SUPPORT',
      `tickets: category (${subject})`,
      issues
    );
    await selectGuarded(
      modal.locator('select').nth(1),
      'HIGH',
      `tickets: priority (${subject})`,
      issues
    );
    await clickGuarded(submit, `tickets: Create Ticket (${subject})`, issues);
    await expect(
      page.locator('main tbody tr').filter({ hasText: subject }).first(),
      `created ticket "${subject}" never appeared in the ticket list`
    )
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`tickets: ${String(error).split('\n')[0]}`);
      });
  };

  test('EMPLOYEE opens two helpdesk tickets', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await visitPage(page, '/helpdesk/tickets', issues, 'Helpdesk Tickets');
    await auditControls(page, 'EMPLOYEE /helpdesk/tickets');

    await openTicket(page, watcher, TICKET_ASSIGN_SUBJECT, true);
    await openTicket(page, watcher, TICKET_RESOLVE_SUBJECT, false);

    for (const subject of [TICKET_ASSIGN_SUBJECT, TICKET_RESOLVE_SUBJECT]) {
      const ticket = reportPersisted(
        await db(() =>
          prisma.ticket.findFirst({
            where: { subject },
            select: { id: true, status: true, ticketNumber: true },
          })
        ),
        `tickets: "${subject}"`,
        issues
      );
      if (ticket && String(ticket.status) !== 'OPEN') {
        issues.push(
          `tickets: "${subject}" persisted as ${String(ticket.status)}, expected OPEN on creation`
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN comments on and assigns the first ticket', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/helpdesk/tickets', issues, 'Helpdesk Tickets');
    await auditControls(page, 'HR_ADMIN /helpdesk/tickets');

    await fillGuarded(
      page.getByPlaceholder('Search tickets...'),
      TICKET_ASSIGN_SUBJECT,
      'tickets: search',
      issues
    );
    await page.waitForTimeout(2500);

    const ticketRow = page
      .locator('main tbody tr')
      .filter({ hasText: TICKET_ASSIGN_SUBJECT })
      .first();
    if (!(await isPresent(ticketRow))) {
      issues.push(
        'tickets: an OPEN ticket from a company employee is not visible to HR_ADMIN, so it can never be assigned'
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    // Detail modal: comment thread, then close it before assigning.
    if (
      await clickGuarded(
        ticketRow.getByRole('button', { name: 'View', exact: true }),
        'tickets: View (row action)',
        issues
      )
    ) {
      await page.waitForTimeout(2000);
      await auditControls(page, 'HR_ADMIN /helpdesk/tickets (detail modal open)');
      const commentBox = page.getByPlaceholder('Add a comment...');
      if (await fillGuarded(commentBox, TICKET_COMMENT, 'tickets: comment body', issues)) {
        await clickGuarded(
          page.getByRole('button', { name: 'Add Comment', exact: true }),
          'tickets: Add Comment',
          issues
        );
        await expect(
          page.getByText(TICKET_COMMENT, { exact: false }).first(),
          'posted comment never appeared in the ticket thread'
        )
          .toBeVisible({ timeout: 30000 })
          .catch(error => {
            issues.push(`tickets: ${String(error).split('\n')[0]}`);
          });
      }
      // The detail overlay has no labelled dismiss control, so reset it by
      // re-entering the page rather than guessing at the unnamed X button.
      await visitPage(page, '/helpdesk/tickets', issues, 'Helpdesk Tickets');
      await fillGuarded(
        page.getByPlaceholder('Search tickets...'),
        TICKET_ASSIGN_SUBJECT,
        'tickets: search',
        issues
      );
      await page.waitForTimeout(2500);
    }

    const rowForAssign = page
      .locator('main tbody tr')
      .filter({ hasText: TICKET_ASSIGN_SUBJECT })
      .first();
    if (
      await clickGuarded(
        rowForAssign.getByRole('button', { name: 'Assign', exact: true }),
        'tickets: Assign (row action)',
        issues
      )
    ) {
      const assignModal = overlayWithHeading(page, 'Assign Ticket');
      await assignModal.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('tickets: assign modal never rendered');
      });
      await auditControls(page, 'HR_ADMIN /helpdesk/tickets (assign modal open)');
      await selectOptionContaining(assignModal, HR.employeeCode, 'tickets: assignee', issues);
      await clickGuarded(
        assignModal.getByRole('button', { name: 'Assign', exact: true }),
        'tickets: confirm assignment',
        issues
      );
      await page.waitForTimeout(3000);
    }

    const assigned = reportPersisted(
      await db(() =>
        prisma.ticket.findFirst({
          where: { subject: TICKET_ASSIGN_SUBJECT },
          select: { status: true, assigneeId: true },
        })
      ),
      'tickets: assigned ticket',
      issues
    );
    if (assigned && String(assigned.status) !== 'ASSIGNED') {
      issues.push(
        `tickets: after assignment the ticket is ${String(assigned.status)}, expected ASSIGNED`
      );
    }
    if (assigned && !assigned.assigneeId) {
      issues.push('tickets: assigned ticket has no assigneeId');
    }

    // The backend happily resolves an ASSIGNED ticket. If the UI hides every
    // resolve affordance once a ticket is ASSIGNED, the state is a dead end.
    if (assigned && String(assigned.status) === 'ASSIGNED') {
      const assignedRow = page
        .locator('main tbody tr')
        .filter({ hasText: TICKET_ASSIGN_SUBJECT })
        .first();
      const rowResolve = await isPresent(
        assignedRow.getByRole('button', { name: 'Resolve', exact: true })
      );
      let detailResolve = false;
      if (
        !rowResolve &&
        (await clickGuarded(
          assignedRow.getByRole('button', { name: 'View', exact: true }),
          'tickets: View assigned ticket',
          issues
        ))
      ) {
        await page.waitForTimeout(2000);
        detailResolve = await isPresent(page.getByRole('button', { name: 'Resolve', exact: true }));
        await page.keyboard.press('Escape').catch(() => undefined);
      }
      if (!rowResolve && !detailResolve) {
        issues.push(
          'tickets: an ASSIGNED ticket exposes no Resolve action in the row or the detail modal, so ASSIGNED is a dead-end state in the UI'
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('HR_ADMIN resolves and closes the second ticket', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, HR.email, HR.password);
    await visitPage(page, '/helpdesk/tickets', issues, 'Helpdesk Tickets');
    await fillGuarded(
      page.getByPlaceholder('Search tickets...'),
      TICKET_RESOLVE_SUBJECT,
      'tickets: search',
      issues
    );
    await page.waitForTimeout(2500);

    const ticketRow = page
      .locator('main tbody tr')
      .filter({ hasText: TICKET_RESOLVE_SUBJECT })
      .first();
    if (!(await isPresent(ticketRow))) {
      issues.push('tickets: the second OPEN ticket is not visible to HR_ADMIN');
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    if (
      await clickGuarded(
        ticketRow.getByRole('button', { name: 'Resolve', exact: true }),
        'tickets: Resolve (row action)',
        issues
      )
    ) {
      const resolveModal = overlayWithHeading(page, 'Resolve Ticket');
      await resolveModal.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
        issues.push('tickets: resolve modal never rendered');
      });
      await auditControls(page, 'HR_ADMIN /helpdesk/tickets (resolve modal open)');

      const confirmResolve = resolveModal.getByRole('button', { name: 'Resolve', exact: true });
      await probeEmptySubmit(
        page,
        watcher,
        confirmResolve,
        'tickets: resolve',
        /\/helpdesk\/tickets\/[^/]+\/resolve$/
      );
      await fillGuarded(
        resolveModal.getByPlaceholder('Describe how the issue was resolved...'),
        TICKET_RESOLUTION,
        'tickets: resolution note',
        issues
      );
      await clickGuarded(confirmResolve, 'tickets: confirm resolution', issues);
      await page.waitForTimeout(3000);
    }

    const resolved = reportPersisted(
      await db(() =>
        prisma.ticket.findFirst({
          where: { subject: TICKET_RESOLVE_SUBJECT },
          select: { status: true, resolutionNote: true },
        })
      ),
      'tickets: resolved ticket',
      issues
    );
    if (resolved && String(resolved.status) !== 'RESOLVED') {
      issues.push(
        `tickets: after resolution the ticket is ${String(resolved.status)}, expected RESOLVED`
      );
    }
    if (resolved && String(resolved.resolutionNote) !== TICKET_RESOLUTION) {
      issues.push('tickets: the resolution note was not persisted');
    }

    // RESOLVED -> CLOSED. The row exposes it as an icon button titled "Close".
    const resolvedRow = page
      .locator('main tbody tr')
      .filter({ hasText: TICKET_RESOLVE_SUBJECT })
      .first();
    await clickGuarded(
      resolvedRow.getByRole('button', { name: 'Close', exact: true }),
      'tickets: Close (row action)',
      issues
    );
    await page.waitForTimeout(3000);

    const closed = reportPersisted(
      await db(() =>
        prisma.ticket.findFirst({
          where: { subject: TICKET_RESOLVE_SUBJECT },
          select: { status: true },
        })
      ),
      'tickets: closed ticket',
      issues
    );
    if (closed && String(closed.status) !== 'CLOSED') {
      issues.push(`tickets: after Close the ticket is ${String(closed.status)}, expected CLOSED`);
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Document vault upload                                                    */
/* -------------------------------------------------------------------------- */

test.describe('documents: vault upload', () => {
  test.describe.configure({ mode: 'serial' });

  test('EMPLOYEE uploads a secure document and it survives a reload', async ({ page }) => {
    test.setTimeout(12 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await visitPage(page, '/documents/vault', issues, 'Document Vault');
    await auditControls(page, 'EMPLOYEE /documents/vault');

    if (
      !(await clickGuarded(
        page.getByRole('button', { name: 'Upload Document', exact: true }),
        'vault: Upload Document',
        issues
      ))
    ) {
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }

    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      issues.push('vault: upload dialog never rendered');
    });
    await auditControls(page, 'EMPLOYEE /documents/vault (upload dialog open)');

    const submit = dialog.getByRole('button', { name: 'Upload Document', exact: true });
    await probeEmptySubmit(page, watcher, submit, 'vault: upload', /\/documents$/);

    await selectGuarded(
      dialog.locator('#document-create-category'),
      'PERSONAL',
      'vault: category',
      issues
    );
    await fillGuarded(
      dialog.locator('#document-create-title'),
      DOCUMENT_TITLE,
      'vault: title',
      issues
    );
    await fillGuarded(
      dialog.locator('#document-create-document-type'),
      DOCUMENT_TYPE,
      'vault: document type',
      issues
    );
    await selectGuarded(
      dialog.locator('#document-create-access-level'),
      'PRIVATE',
      'vault: access level',
      issues
    );
    await fillGuarded(
      dialog.locator('#document-create-tags'),
      DOCUMENT_TAGS,
      'vault: tags',
      issues
    );
    await fillGuarded(
      dialog.locator('#document-create-description'),
      DOCUMENT_DESCRIPTION,
      'vault: description',
      issues
    );

    const fileInput = dialog.locator('#document-create-secure-file');
    // Attached, not visible: setInputFiles works on a visually hidden file input,
    // and a visibility test would report a working upload control as missing.
    if ((await fileInput.count().catch(() => 0)) === 0) {
      issues.push('vault: upload dialog rendered no secure-file input');
    } else {
      await fileInput
        .setInputFiles({
          name: `e2e-rbac-vault-${STAMP}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from(`${DOCUMENT_DESCRIPTION}\n`),
        })
        .catch(error => {
          issues.push(`vault: setInputFiles failed - ${String(error).split('\n')[0]}`);
        });
    }

    if (
      await submit
        .first()
        .isDisabled()
        .catch(() => true)
    ) {
      issues.push('vault: "Upload Document" stayed disabled with every required field filled');
    }
    await clickGuarded(submit, 'vault: submit upload', issues);
    await page.waitForTimeout(5000);

    const vaultDoc = reportPersisted(
      await db(() =>
        prisma.document.findFirst({
          where: { title: DOCUMENT_TITLE },
          select: { id: true, documentType: true, fileUrl: true, accessLevel: true, version: true },
        })
      ),
      'vault: uploaded document',
      issues
    );
    const vaultFileUrl = vaultDoc ? String(vaultDoc.fileUrl ?? '') : '';
    if (vaultDoc && !vaultFileUrl) {
      issues.push('vault: uploaded document persisted with no fileUrl');
    }
    if (vaultFileUrl && /^https?:\/\//i.test(vaultFileUrl)) {
      issues.push(
        'vault: uploaded document stored a raw external URL instead of the internal secure path'
      );
    }
    if (vaultDoc && String(vaultDoc.documentType) !== DOCUMENT_TYPE) {
      issues.push(
        `vault: uploaded document persisted documentType ${String(vaultDoc.documentType)}, expected ${DOCUMENT_TYPE}`
      );
    }

    // The point of the reload is that the record is server-side, not local state.
    await visitPage(page, '/documents/vault', issues, 'Document Vault');
    await fillGuarded(
      page.getByPlaceholder('Search documents...'),
      DOCUMENT_TITLE,
      'vault: search',
      issues
    );
    await page.waitForTimeout(2500);
    await expect(
      page.locator('main').getByText(DOCUMENT_TITLE, { exact: false }).first(),
      'uploaded document is not in the vault list after a reload'
    )
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`vault: ${String(error).split('\n')[0]}`);
      });

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. Projects: project, task, assignment                                      */
/* -------------------------------------------------------------------------- */

test.describe('projects: setup and task assignment', () => {
  test.describe.configure({ mode: 'serial' });

  test('MANAGER creates a project, a task, and assigns the task to an employee', async ({
    page,
  }) => {
    test.setTimeout(15 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    const assigneeId = await employeeIdFor(EMPLOYEE.email);

    await loginAsLiveUser(page, PROJECT_MANAGER.email, PROJECT_MANAGER.password);
    await visitPage(page, '/projects', issues, 'Projects & Timesheets');
    await auditControls(page, 'MANAGER /projects');

    const createProject = page.getByRole('button', { name: 'Create Project', exact: true });
    await probeEmptySubmit(page, watcher, createProject, 'projects: create project', /\/projects$/);

    await fillGuarded(
      page.getByPlaceholder('Project code', { exact: true }),
      PROJECT_CODE,
      'projects: code',
      issues
    );
    await fillGuarded(
      page.getByPlaceholder('Project name', { exact: true }),
      PROJECT_NAME,
      'projects: name',
      issues
    );
    await fillGuarded(
      page.getByPlaceholder('Project description', { exact: true }),
      PROJECT_DESCRIPTION,
      'projects: description',
      issues
    );
    await fillGuarded(
      page.getByLabel('Project start date'),
      todayIso(),
      'projects: start date',
      issues
    );
    await clickGuarded(createProject, 'projects: Create Project', issues);
    await page.waitForTimeout(4000);

    const project = reportPersisted(
      await db(() =>
        prisma.project.findFirst({
          where: { name: PROJECT_NAME },
          select: { id: true, code: true, status: true },
        })
      ),
      'projects: created project',
      issues
    );
    await expect(
      page.locator('main').getByText(PROJECT_NAME, { exact: false }).first(),
      'created project never appeared in the projects workspace'
    )
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`projects: ${String(error).split('\n')[0]}`);
      });

    // Task creation is scoped to the project selected in "Project Tracking".
    const trackingSelect = page.locator('main select').filter({ hasText: PROJECT_CODE }).first();
    if (!(await isPresent(trackingSelect))) {
      issues.push(
        'projects: the newly created project is not offered in the project-tracking selector, so no task can be added to it'
      );
      await clearLiveUserSession(page).catch(() => undefined);
      expect(issues, issues.join('\n')).toEqual([]);
      return;
    }
    await selectOptionContaining(
      page.locator('main'),
      PROJECT_CODE,
      'projects: select tracked project',
      issues
    );
    await page.waitForTimeout(3000);

    const createTask = page.getByRole('button', { name: 'Create Task', exact: true });
    await probeEmptySubmit(
      page,
      watcher,
      createTask,
      'projects: create task',
      /\/projects\/[^/]+\/tasks$/
    );

    await fillGuarded(
      page.getByPlaceholder('Task title', { exact: true }),
      TASK_TITLE,
      'projects: task title',
      issues
    );
    await fillGuarded(
      page.getByPlaceholder('Task description', { exact: true }),
      TASK_DESCRIPTION,
      'projects: task description',
      issues
    );
    await fillGuarded(
      page.getByPlaceholder('Estimated hours', { exact: true }),
      '8',
      'projects: estimated hours',
      issues
    );
    await fillGuarded(page.getByLabel('Task due date'), todayIso(), 'projects: due date', issues);

    if (assigneeId) {
      await fillGuarded(
        page.getByPlaceholder('Assignee employee UUID', { exact: true }),
        assigneeId,
        'projects: assignee',
        issues
      );
    } else {
      issues.push(
        'projects: could not resolve the employee id for the assignee (owner DB connection unavailable), task assignment not exercised'
      );
    }

    await clickGuarded(createTask, 'projects: Create Task', issues);
    await page.waitForTimeout(4000);

    const task = reportPersisted(
      await db(() =>
        prisma.projectTask.findFirst({
          where: { title: TASK_TITLE },
          select: { id: true, projectId: true, assigneeEmployeeId: true, status: true },
        })
      ),
      'projects: created task',
      issues
    );
    if (task && project && String(task.projectId) !== String(project.id)) {
      issues.push('projects: the created task was attached to a different project');
    }
    if (task && assigneeId && String(task.assigneeEmployeeId) !== assigneeId) {
      issues.push(
        `projects: task assignee persisted as ${String(task.assigneeEmployeeId)}, expected the employee selected in the form`
      );
    }
    await expect(
      page.locator('main').getByText(TASK_TITLE, { exact: false }).first(),
      'created task never appeared in the task breakdown'
    )
      .toBeVisible({ timeout: 40000 })
      .catch(error => {
        issues.push(`projects: ${String(error).split('\n')[0]}`);
      });

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });

  test('the assigned EMPLOYEE can see the project workspace', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    const watcher = watchPage(page);
    const issues = watcher.issues;

    await loginAsLiveUser(page, EMPLOYEE.email, EMPLOYEE.password);
    await visitPage(page, '/projects', issues, 'Projects & Timesheets');
    await auditControls(page, 'EMPLOYEE /projects');

    // An employee must not be able to author projects or tasks.
    for (const label of ['Create Project', 'Create Task']) {
      const button = page.getByRole('button', { name: label, exact: true });
      if (!(await isPresent(button))) continue;
      const disabled = await button
        .first()
        .isDisabled()
        .catch(() => false);
      if (!disabled) {
        issues.push(
          `projects: "${label}" is enabled for an EMPLOYEE, but the projects API only allows MANAGER/HR_ADMIN/SUPER_ADMIN`
        );
      }
    }

    await clearLiveUserSession(page).catch(() => undefined);
    expect(issues, issues.join('\n')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 7. Accessible labelling                                                     */
/* -------------------------------------------------------------------------- */

test.describe('workplace services: accessible labelling', () => {
  // Reported separately so a11y findings cannot abort the serial workflow chains
  // above and hide the functional findings the later steps exist to surface.
  test('every visible control on the workplace pages exposes an accessible name', async () => {
    const findings = [...new Set(presentationIssues)];
    expect(findings, findings.join('\n')).toEqual([]);
  });
});
