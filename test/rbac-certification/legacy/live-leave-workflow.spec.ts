import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_COMPANY_ID,
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_ID,
  cleanupLiveCoverageData,
  clearLiveUserSession,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  prisma,
  seedLiveCoverageData,
} from '../support/live-coverage';

/**
 * Live Leave Workflow — the canonical approval transition end to end through the UI.
 *
 * Employee applies for leave (balance auto-initialised from the leave type's annual
 * quota) -> the request lands in their reporting manager's approvals queue -> the
 * manager approves through the modal -> the request flips to APPROVED, the balance is
 * deducted, and the employee sees the approved status. Each transition is verified in
 * the database so the test fails on a real product regression, not a cosmetic one.
 */

const MANAGER_EMAIL = 'e2e.manager@local.hrms.test';
const LEAVE_TYPE_CODE = 'QACL';
const LEAVE_TYPE_NAME = 'QA Casual Leave';
const reason = 'Live E2E leave workflow verification';
const approverComment = 'Live E2E manager approval through the UI';

test.describe('Live Leave Workflow', () => {
  test.describe.configure({ mode: 'serial' });

  let leaveTypeId = '';

  test.beforeAll(async () => {
    await seedLiveCoverageData();
    // Clean any residue from a previous run, then provision a single-level
    // (manager-approval) leave type with a usable annual quota.
    await prisma.leaveRequest.deleteMany({
      where: { leaveType: { code: LEAVE_TYPE_CODE, companyId: LIVE_COVERAGE_COMPANY_ID } },
    });
    await prisma.leaveBalance.deleteMany({
      where: { leaveType: { code: LEAVE_TYPE_CODE, companyId: LIVE_COVERAGE_COMPANY_ID } },
    });
    await prisma.leaveType.deleteMany({
      where: { code: LEAVE_TYPE_CODE, companyId: LIVE_COVERAGE_COMPANY_ID },
    });
    const leaveType = await prisma.leaveType.create({
      data: {
        companyId: LIVE_COVERAGE_COMPANY_ID,
        name: LEAVE_TYPE_NAME,
        code: LEAVE_TYPE_CODE,
        annualQuota: 12,
        isPaid: true,
        managerApprovalRequired: true,
        hrApprovalRequired: false,
        isActive: true,
      },
    });
    leaveTypeId = leaveType.id;
  });

  test.afterAll(async () => {
    if (leaveTypeId) {
      await prisma.leaveApprovalStep.deleteMany({
        where: { leaveRequest: { leaveTypeId } },
      });
      await prisma.leaveRequest.deleteMany({ where: { leaveTypeId } });
      await prisma.leaveBalanceLedger.deleteMany({
        where: { leaveBalance: { leaveTypeId } },
      });
      await prisma.leaveBalance.deleteMany({ where: { leaveTypeId } });
      await prisma.leaveType.deleteMany({ where: { id: leaveTypeId } });
    }
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('employee applies and the manager approves a leave end to end through the UI', async ({
    page,
  }) => {
    test.setTimeout(180000);

    // ---- Employee applies for leave ----
    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);
    await page.goto('/leaves/dashboard', { waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Apply Leave' }).first().click();
    const applyDialog = page.getByRole('dialog');
    await expect(applyDialog).toBeVisible();

    // The leave-type <select> is populated asynchronously after the dialog opens,
    // so poll until some select in the dialog exposes our leave type, then choose it.
    const trySelectLeaveType = async () => {
      const selects = applyDialog.locator('select');
      const selectCount = await selects.count();
      for (let index = 0; index < selectCount; index += 1) {
        const optionEls = selects.nth(index).locator('option');
        const optionCount = await optionEls.count();
        for (let optionIndex = 0; optionIndex < optionCount; optionIndex += 1) {
          const text = (await optionEls.nth(optionIndex).textContent()) || '';
          if (text.includes(LEAVE_TYPE_NAME)) {
            const value = await optionEls.nth(optionIndex).getAttribute('value');
            if (value) {
              await selects.nth(index).selectOption(value);
              return true;
            }
          }
        }
      }
      return false;
    };
    try {
      await expect(async () => {
        expect(await trySelectLeaveType()).toBe(true);
      }).toPass({ timeout: 15000 });
    } catch (error) {
      const dump = await applyDialog.locator('select').evaluateAll(nodes =>
        nodes.map(node => [...(node as HTMLSelectElement).options].map(option => option.textContent))
      );
      throw new Error(`Leave type "${LEAVE_TYPE_NAME}" not found in apply dialog. Selects=${JSON.stringify(dump)}`);
    }

    const dateInputs = applyDialog.locator('input[type="date"]');
    await dateInputs.nth(0).fill('2026-06-16');
    await dateInputs.nth(1).fill('2026-06-16');
    await applyDialog.getByPlaceholder('Reason').fill(reason);
    await applyDialog.getByRole('button', { name: 'Submit Leave' }).click();

    await expect
      .poll(
        async () => {
          const request = await prisma.leaveRequest.findFirst({
            where: { leaveTypeId, employeeId: LIVE_COVERAGE_EMPLOYEE_ID },
            select: { status: true },
          });
          return request?.status ?? 'NONE';
        },
        { timeout: 25000 }
      )
      .toBe('PENDING');

    // ---- Manager approves the request ----
    await clearLiveUserSession(page);
    await loginAsLiveUser(page, MANAGER_EMAIL);
    await page.goto('/leaves/dashboard', { waitUntil: 'domcontentloaded' });

    // Leave sub-views render as role="tab" buttons (not plain buttons).
    await page.getByRole('tab', { name: 'Approvals' }).click();
    await page
      .getByRole('button', { name: `Approve ${LEAVE_TYPE_CODE}` })
      .first()
      .click();

    const approveDialog = page.getByRole('dialog');
    await expect(approveDialog.getByText('Approve Leave Request')).toBeVisible();
    await approveDialog.getByPlaceholder('Approver comments').fill(approverComment);
    await approveDialog.getByRole('button', { name: 'Approve Leave', exact: true }).click();

    await expect
      .poll(
        async () => {
          const request = await prisma.leaveRequest.findFirst({
            where: { leaveTypeId, employeeId: LIVE_COVERAGE_EMPLOYEE_ID },
            select: { status: true },
          });
          return request?.status ?? 'NONE';
        },
        { timeout: 25000 }
      )
      .toBe('APPROVED');

    // ---- Balance was consumed by the approval ----
    const balance = await prisma.leaveBalance.findFirst({
      where: { leaveTypeId, employeeId: LIVE_COVERAGE_EMPLOYEE_ID },
      select: { used: true, currentBalance: true },
    });
    expect(balance).not.toBeNull();
    const consumed =
      Number(balance?.used ?? 0) + (12 - Number(balance?.currentBalance ?? 12));
    expect(consumed).toBeGreaterThan(0);

    // ---- Employee sees the approved request ----
    await clearLiveUserSession(page);
    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);
    await page.goto('/leaves/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('APPROVED').first()).toBeVisible();
  });
});
