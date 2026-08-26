import { expect, test } from '@playwright/test';
import {
  LIVE_COVERAGE_ADMIN_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_EMAIL,
  LIVE_COVERAGE_EMPLOYEE_NAME,
  LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID,
  LIVE_COVERAGE_ONBOARDING_FORM_ID,
  LIVE_COVERAGE_ONBOARDING_ID,
  LIVE_COVERAGE_ONBOARDING_TASK_ID,
  cleanupLiveCoverageData,
  clearLiveUserSession,
  disconnectLiveCoverageData,
  loginAsLiveUser,
  prisma,
  seedLiveCoverageData,
} from '../support/live-coverage';

const milestoneNote = 'Browser E2E completed the day-30 check-in.';
const feedbackComment = 'Browser E2E confirmed the onboarding journey works live.';
const verificationRemarks = 'Browser E2E verified the submitted government ID.';
const approvalRemarks = 'Browser E2E approved the submitted tax declaration.';

test.describe('Live Onboarding Workflow', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('employee and admin can complete a live onboarding lifecycle through the UI', async ({
    page,
  }) => {
    test.setTimeout(180000);

    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);
    await page.goto('/onboarding/my-onboarding', { waitUntil: 'domcontentloaded' });

    await page.getByRole('tab', { name: /^Tasks \(/ }).click();
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect
      .poll(async () => {
        const task = await prisma.onboardingTask.findUnique({
          where: { id: LIVE_COVERAGE_ONBOARDING_TASK_ID },
          select: { status: true, completedAt: true },
        });
        return `${task?.status}:${Boolean(task?.completedAt)}`;
      })
      .toBe('COMPLETED:true');

    await page.getByRole('tab', { name: '30-60-90 Plan' }).click();
    await page.getByPlaceholder('Check-in notes / progress review').fill(milestoneNote);
    await page.getByRole('button', { name: 'Complete Check-in' }).click();
    await expect
      .poll(async () => {
        const milestone = await prisma.onboardingMilestone.findFirst({
          where: { onboardingId: LIVE_COVERAGE_ONBOARDING_ID, milestoneType: 'DAY_30' },
          select: { status: true, checkInNotes: true },
        });
        return `${milestone?.status}:${milestone?.checkInNotes}`;
      })
      .toBe(`COMPLETED:${milestoneNote}`);

    await page.getByRole('tab', { name: 'Feedback' }).click();
    await page
      .getByPlaceholder('Share your onboarding experience, concerns and suggestions.')
      .fill(feedbackComment);
    await page.getByRole('button', { name: 'Submit Feedback' }).click();
    await expect(page.locator('p').filter({ hasText: feedbackComment })).toBeVisible();
    await expect
      .poll(async () => {
        return prisma.onboardingFeedback.count({
          where: {
            onboardingId: LIVE_COVERAGE_ONBOARDING_ID,
            comments: feedbackComment,
          },
        });
      })
      .toBe(1);

    await clearLiveUserSession(page);
    await loginAsLiveUser(page, LIVE_COVERAGE_ADMIN_EMAIL);
    await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });

    const employeeRow = page
      .getByRole('row')
      .filter({ hasText: LIVE_COVERAGE_EMPLOYEE_NAME })
      .first();
    await employeeRow.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { name: 'Onboarding Workspace' })).toBeVisible();
    await expect(page.locator('p').filter({ hasText: feedbackComment })).toBeVisible();

    const documentSection = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Document Verification' }),
    });
    const documentCard = documentSection
      .locator('div.rounded-lg.border.border-white.bg-white.p-3.shadow-sm')
      .filter({ hasText: 'Government ID' })
      .first();
    await documentCard.getByPlaceholder('Verification remarks').fill(verificationRemarks);
    await documentCard.getByRole('button', { name: 'Verify' }).click();
    await expect
      .poll(async () => {
        const document = await prisma.onboardingDocument.findUnique({
          where: { id: LIVE_COVERAGE_ONBOARDING_DOCUMENT_ID },
          select: { isVerified: true, remarks: true },
        });
        return `${document?.isVerified}:${document?.remarks}`;
      })
      .toBe(`true:${verificationRemarks}`);

    const formsSection = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Submitted Forms' }),
    });
    const formCard = formsSection
      .locator('div.rounded-lg.border.border-white.bg-white.p-3.shadow-sm')
      .filter({ hasText: 'Tax Declaration' })
      .first();
    await formCard.getByPlaceholder('Approval remarks').fill(approvalRemarks);
    await formCard.getByRole('button', { name: 'Approve' }).click();
    await expect
      .poll(async () => {
        const form = await prisma.onboardingFormSubmission.findUnique({
          where: { id: LIVE_COVERAGE_ONBOARDING_FORM_ID },
          select: { isApproved: true, remarks: true },
        });
        return `${form?.isApproved}:${form?.remarks}`;
      })
      .toBe(`true:${approvalRemarks}`);

    await page.getByRole('button', { name: 'Complete Onboarding' }).click();
    await expect
      .poll(async () => {
        const onboarding = await prisma.onboarding.findUnique({
          where: { id: LIVE_COVERAGE_ONBOARDING_ID },
          select: { status: true, completionPercentage: true },
        });
        return `${onboarding?.status}:${Number(onboarding?.completionPercentage ?? 0)}`;
      })
      .toBe('COMPLETED:100');

    await clearLiveUserSession(page);
    await loginAsLiveUser(page, LIVE_COVERAGE_EMPLOYEE_EMAIL);
    await page.goto('/onboarding/my-onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Current status: Completed')).toBeVisible();
    await expect(page.getByText('100%')).toBeVisible();
  });
});
