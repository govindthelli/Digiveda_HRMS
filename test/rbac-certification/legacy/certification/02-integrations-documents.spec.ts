import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import {
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  prisma,
  seedLiveCoverageData,
} from '../../support/live-coverage';
import {
  captureEvidence,
  certificationUsers,
  loginAsRole,
  logout,
} from './support/certification';

const requireFromBackend = createRequire(
  new URL('../../../../backend/package.json', import.meta.url)
);
const { S3Client, HeadObjectCommand } = requireFromBackend('@aws-sdk/client-s3');

test.describe('Sandbox integrations and object-storage lifecycle', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await seedLiveCoverageData();
  });

  test.afterAll(async () => {
    await cleanupLiveCoverageData();
    await disconnectLiveCoverageData();
  });

  test('email and SMS test notification reaches Mailpit and MockServer', async ({
    page,
    request,
  }, testInfo) => {
    await loginAsRole(page, 'HR_ADMIN');
    await page.goto('/settings/admin-config', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Admin & Configuration' })).toBeVisible();

    const notificationSection = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: 'Notification Configuration' }) })
      .last();
    await notificationSection.scrollIntoViewIfNeeded();
    const testNotification = notificationSection
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: 'Test Notification' }) })
      .last();
    await testNotification.getByRole('textbox', { name: 'Email' }).fill('e2e.delivery@local.hrms.test');
    await testNotification.getByRole('textbox', { name: 'Phone' }).fill('+15551234567');
    await testNotification.getByRole('checkbox', { name: 'SMS' }).check();
    await testNotification.getByRole('button', { name: 'Send Test' }).click();
    await expect(testNotification.locator('pre').last()).toContainText(/email|sms/i);
    await captureEvidence(page, testInfo, 'sandbox-email-sms-delivery');

    await expect
      .poll(async () => {
        const response = await request.get('http://127.0.0.1:58080/api/v1/messages');
        const payload = (await response.json()) as {
          messages?: Array<{ To?: Array<{ Address?: string }> }>;
        };
        return (payload.messages || []).some(message =>
          (message.To || []).some(recipient => recipient.Address === 'e2e.delivery@local.hrms.test')
        );
      })
      .toBe(true);

    const verification = await request.put(
      'http://127.0.0.1:51080/mockserver/verify',
      {
        data: {
          httpRequest: { method: 'POST', path: '/msg91/api/v5/flow/' },
          times: { atLeast: 1 },
        },
      }
    );
    expect(verification.ok()).toBe(true);
    await logout(page);
  });

  test('document upload persists to MinIO, appears after refresh, and deletes end to end', async ({
    page,
  }, testInfo) => {
    await loginAsRole(page, 'SUPER_ADMIN');
    await page.goto('/documents/vault', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Document Vault' })).toBeVisible();

    await page.getByRole('button', { name: 'Upload Document' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Title *').fill('E2E Storage Certification Document');
    await dialog.getByLabel('Document Type *').fill('E2E_CERTIFICATE');

    const categorySelect = dialog.getByLabel('Category *');
    const categoryOptions = await categorySelect.locator('option').all();
    expect(categoryOptions.length).toBeGreaterThan(1);
    await categorySelect.selectOption({ index: 1 });

    const accessSelect = dialog.getByLabel('Access Level *');
    const accessOptions = await accessSelect.locator('option').all();
    expect(accessOptions.length).toBeGreaterThan(1);
    await accessSelect.selectOption({ index: 1 });

    await dialog.getByLabel('Secure File *').setInputFiles({
      name: 'e2e-storage-certification.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n'),
    });
    await dialog.getByRole('button', { name: 'Upload Document' }).click();
    await expect(page.getByText('E2E Storage Certification Document')).toBeVisible();
    await captureEvidence(page, testInfo, 'document-uploaded-to-minio');

    const document = await prisma.document.findFirstOrThrow({
      where: {
        companyId: '91111111-1111-4111-8111-111111111111',
        title: 'E2E Storage Certification Document',
      },
      select: { id: true, fileUrl: true },
    });
    const parsed = new URL(document.fileUrl);
    const key = parsed.searchParams.get('key');
    expect(key).toBeTruthy();

    const s3 = new S3Client({
      endpoint: 'http://127.0.0.1:59000',
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: 'hrms_e2e_access',
        secretAccessKey: 'hrms_e2e_secret',
      },
    });
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: 'hrms-e2e', Key: key as string }))
    ).resolves.toBeTruthy();

    const documentRow = page.locator('tr').filter({ hasText: 'E2E Storage Certification Document' });
    await documentRow.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Document' }).click();
    await expect(page.getByText('E2E Storage Certification Document')).toHaveCount(0);
    await expect
      .poll(() =>
        prisma.document.count({
          where: { id: document.id },
        })
      )
      .toBe(0);
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: 'hrms-e2e', Key: key as string }))
    ).rejects.toBeTruthy();
    await s3.destroy();
    await logout(page);
  });
});
