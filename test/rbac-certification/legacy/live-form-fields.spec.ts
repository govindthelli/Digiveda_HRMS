import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type Locator, type Page } from '@playwright/test';

/**
 * Form-field end-to-end exerciser (SUPER_ADMIN).
 *
 * For every create form, opens it, fills EVERY enabled field with valid, type-aware,
 * unique data, submits, and checks: (a) the create POST status, (b) that the unique
 * text value round-trips (appears on the page after save). Flags forms that 5xx, that
 * reject an all-fields-filled submit (4xx), that never fire a create POST, or where the
 * entered value does not appear. Field WRITES run serially for data integrity.
 */

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(currentDir, '../test-results/form-fields');

// Curated set of create forms across modules (master data + key entities).
const FORMS: { route: string; addRe: RegExp }[] = [
  { route: '/organization/departments', addRe: /add department|add|create|new/i },
  { route: '/organization/designations', addRe: /add designation|add|create|new/i },
  { route: '/organization/grades', addRe: /add grade|add|create|new/i },
  { route: '/organization/locations', addRe: /add location|add|create|new/i },
  { route: '/organization/divisions', addRe: /add division|add|create|new/i },
  { route: '/organization/business-units', addRe: /add business|add|create|new/i },
  { route: '/organization/cost-centers', addRe: /add cost|add|create|new/i },
  { route: '/organization/profit-centers', addRe: /add profit|add|create|new/i },
  { route: '/organization/teams', addRe: /add team|add|create|new/i },
  { route: '/organization/positions', addRe: /add position|add|create|new/i },
  { route: '/holidays', addRe: /add holiday|add|create|new/i },
  { route: '/attendance/policies', addRe: /add policy|add|create|new/i },
  { route: '/recruitment/requisitions', addRe: /add requisition|create requisition|add|create|new/i },
  { route: '/recruitment/job-postings', addRe: /add posting|create posting|add|create|new/i },
  { route: '/payroll/salary-structures', addRe: /add structure|create structure|add|create|new/i },
  { route: '/assets', addRe: /add asset|create asset|add|create|new/i },
  { route: '/enterprise/webhooks', addRe: /add webhook|create webhook|add|create|new/i },
  // Expanded coverage across more modules' create forms (every-field round-trip).
  { route: '/attendance/overtime', addRe: /add|create|new|request/i },
  { route: '/attendance/wfh', addRe: /add|create|new|request/i },
  { route: '/attendance/regularization', addRe: /add|create|new|request|regulari/i },
  { route: '/attendance/client-visits', addRe: /add|create|new|log|visit/i },
  { route: '/leaves/comp-off', addRe: /add|create|new|request/i },
  { route: '/payroll/loans', addRe: /add|create|new|loan|apply/i },
  { route: '/payroll/reimbursements', addRe: /add|create|new|claim|reimburse/i },
  { route: '/recruitment/candidates', addRe: /add candidate|add|create|new/i },
  { route: '/recruitment/offers', addRe: /add|create|new|offer/i },
  { route: '/offboarding/resignations', addRe: /add|create|new|resign|submit/i },
  { route: '/helpdesk', addRe: /add|create|new|ticket|raise/i },
  { route: '/projects', addRe: /add project|add|create|new/i },
];

async function fillEveryField(scope: Locator, marker: string): Promise<{ filled: number; firstText: string }> {
  const handles = await scope.locator('input:not([type="hidden"]), select, textarea').elementHandles();
  let filled = 0;
  let firstText = '';
  for (const el of handles) {
    const info = await el.evaluate((n: any) => ({ tag: n.tagName.toLowerCase(), type: (n.getAttribute('type') || '').toLowerCase(), disabled: n.disabled, readonly: !!n.readOnly, visible: !!(n.offsetWidth || n.offsetHeight) }));
    if (info.disabled || info.readonly || !info.visible) continue;
    try {
      if (info.tag === 'select') {
        const val = await el.evaluate((n: any) => { const o = [...n.options].find((o: any) => o.value && !/^\s*(select|choose)/i.test(o.textContent)); return o ? o.value : ''; });
        if (val) { await el.selectOption(val); filled++; }
      } else if (info.type === 'checkbox' || info.type === 'radio') {
        await (el as any).check({ timeout: 1500 }).catch(() => {}); filled++;
      } else {
        let v = `QA_${marker}`;
        if (info.type === 'email') v = `qa.${marker}@local.test`;
        else if (info.type === 'number') v = '3';
        else if (info.type === 'date') v = '2026-06-20';
        else if (info.type === 'datetime-local') v = '2026-06-20T10:00';
        else if (info.type === 'time') v = '10:00';
        else if (info.type === 'tel') v = '9876500000';
        else if (info.type === 'url') v = 'https://qa.example.com/hook';
        else if (info.type === 'password') v = 'QaPassw0rd!23';
        await (el as any).fill(v, { timeout: 2000 });
        if (!firstText && (info.type === '' || info.type === 'text')) firstText = v;
        filled++;
      }
    } catch { /* skip uncooperative field */ }
  }
  return { filled, firstText };
}

test('form-fields:SUPER_ADMIN', async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);
  await page.setViewportSize({ width: 1440, height: 1700 });
  // login
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  // Use the fully-seeded live-coverage super admin so dependent create forms
  // (which need a location/department/grade/etc.) have valid related data.
  await page.getByRole('textbox', { name: 'Email address' }).fill('e2e.super.admin@local.hrms.test');
  await page.getByRole('textbox', { name: 'Password' }).fill('LiveE2ePassword123!');
  await page.getByRole('button', { name: 'Sign in to your account' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 15000 });

  const results: any[] = [];
  for (const form of FORMS) {
    const marker = `f${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    let createStatus: number | null = null;
    const onResp = (r: any) => {
      const m = r.request().method();
      if ((m === 'POST' || m === 'PUT') && r.url().includes('/api/v1/') && !/auth\/(login|csrf|me|refresh|logout)/.test(r.url())) createStatus = r.status();
    };
    page.on('response', onResp);
    const rec: any = { route: form.route, marker };
    try {
      await page.goto(form.route, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(1200);
      const addBtn = page.locator('main button').filter({ hasText: form.addRe }).first();
      if (!(await addBtn.count())) { rec.status = 'no-add-button'; results.push(rec); page.off('response', onResp); continue; }
      await addBtn.click().catch(() => {});
      await page.waitForTimeout(900);
      const dlg = page.getByRole('dialog').first();
      const hasDialog = (await dlg.count()) > 0;
      const scope = hasDialog ? dlg : page.locator('main');
      const { filled, firstText } = await fillEveryField(scope, marker);
      rec.fieldsFilled = filled;
      const save = scope.getByRole('button', { name: /^(save|create|add|submit)\b/i }).last();
      if (await save.count()) { await save.scrollIntoViewIfNeeded().catch(() => {}); await save.click({ force: true }).catch(() => {}); }
      await page.waitForTimeout(2800);
      rec.createStatus = createStatus;
      rec.dialogClosed = (await page.getByRole('dialog').count()) === 0;
      // round-trip: the unique text value should now appear somewhere on the page
      rec.valueRoundTrips = firstText ? (await page.getByText(firstText, { exact: false }).count().catch(() => 0)) > 0 : null;
      rec.status = createStatus && createStatus >= 200 && createStatus < 300 ? 'CREATED' : createStatus && createStatus >= 500 ? 'SERVER_ERROR' : createStatus && createStatus >= 400 ? 'REJECTED_4xx' : 'NO_CREATE_POST';
    } catch (e: any) {
      rec.status = 'EXCEPTION'; rec.error = String(e?.message).slice(0, 100);
    }
    page.off('response', onResp);
    results.push(rec);
    console.log(`[FORM ${form.route}] fields=${rec.fieldsFilled ?? '-'} create=${rec.createStatus ?? '-'} status=${rec.status} roundTrip=${rec.valueRoundTrips}`);
    // close any leftover dialog
    await page.keyboard.press('Escape').catch(() => {});
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'super-admin.json'), JSON.stringify(results, null, 2));
  const problems = results.filter(r => ['SERVER_ERROR', 'EXCEPTION'].includes(r.status) || (r.status === 'CREATED' && r.valueRoundTrips === false));
  console.log(`\n[FORM-FIELDS] forms=${results.length} created=${results.filter(r => r.status === 'CREATED').length} serverErrors=${results.filter(r => r.status === 'SERVER_ERROR').length} rejected4xx=${results.filter(r => r.status === 'REJECTED_4xx').length} noAddBtn=${results.filter(r => r.status === 'no-add-button').length}`);
  if (problems.length) console.log('[FORM-FIELDS] PROBLEMS:\n' + problems.map(p => `  ${p.route} :: ${p.status} :: create=${p.createStatus} roundTrip=${p.valueRoundTrips}`).join('\n'));
});
