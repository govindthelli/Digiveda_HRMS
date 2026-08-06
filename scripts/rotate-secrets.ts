import { PrismaClient, Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../src/common/utils/encryption.util';

// Admin maintenance: re-encrypts across all tenants, so it must use the elevated
// (RLS-bypassing) migration/owner connection, not the runtime app role.
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});
const encryptedPrefix = 'enc::';

type RotationSummary = {
  checked: number;
  rotated: number;
};

function createEncryptionService() {
  const configService = {
    get: (name: string) => process.env[name],
  } as ConfigService;
  return new EncryptionService(configService);
}

async function maybeRotateString(
  encryptionService: EncryptionService,
  value: string | null | undefined
) {
  if (!value || !value.startsWith(encryptedPrefix)) {
    return { rotated: false, value };
  }

  const ciphertext = value.slice(encryptedPrefix.length);
  if (!encryptionService.needsReencryption(ciphertext)) {
    return { rotated: false, value };
  }

  return {
    rotated: true,
    value: `${encryptedPrefix}${await encryptionService.reencrypt(ciphertext)}`,
  };
}

async function maybeRotateJsonEnvelope(
  encryptionService: EncryptionService,
  value: Prisma.JsonValue | null
) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { rotated: false, value };
  }

  const record = value as Record<string, unknown>;
  if (record.__hrmsEncrypted !== true || typeof record.payload !== 'string') {
    return { rotated: false, value };
  }
  if (!record.payload.startsWith(encryptedPrefix)) {
    return { rotated: false, value };
  }

  const ciphertext = record.payload.slice(encryptedPrefix.length);
  if (!encryptionService.needsReencryption(ciphertext)) {
    return { rotated: false, value };
  }

  return {
    rotated: true,
    value: {
      ...record,
      payload: `${encryptedPrefix}${await encryptionService.reencrypt(ciphertext)}`,
    } as Prisma.InputJsonValue,
  };
}

async function rotateIntegrationConfigs(encryptionService: EncryptionService, dryRun: boolean) {
  const summary: RotationSummary = { checked: 0, rotated: 0 };
  const records = await prisma.integrationConfig.findMany({
    select: {
      id: true,
      config: true,
    },
  });

  for (const record of records) {
    summary.checked += 1;
    const result = await maybeRotateJsonEnvelope(
      encryptionService,
      record.config as Prisma.JsonValue
    );
    if (!result.rotated) {
      continue;
    }

    summary.rotated += 1;
    if (!dryRun) {
      await prisma.integrationConfig.update({
        where: { id: record.id },
        data: { config: result.value as Prisma.InputJsonValue },
      });
    }
  }

  return summary;
}

async function rotateSsoSessions(encryptionService: EncryptionService, dryRun: boolean) {
  const summary: RotationSummary = { checked: 0, rotated: 0 };
  const records = await prisma.ssoSession.findMany({
    select: {
      id: true,
      accessToken: true,
      refreshToken: true,
    },
  });

  for (const record of records) {
    summary.checked += 1;
    const accessToken = await maybeRotateString(encryptionService, record.accessToken);
    const refreshToken = await maybeRotateString(encryptionService, record.refreshToken);
    if (!accessToken.rotated && !refreshToken.rotated) {
      continue;
    }

    summary.rotated += 1;
    if (!dryRun) {
      await prisma.ssoSession.update({
        where: { id: record.id },
        data: {
          ...(accessToken.rotated ? { accessToken: accessToken.value } : {}),
          ...(refreshToken.rotated ? { refreshToken: refreshToken.value } : {}),
        },
      });
    }
  }

  return summary;
}

async function rotateWebhookSecrets(encryptionService: EncryptionService, dryRun: boolean) {
  const summary: RotationSummary = { checked: 0, rotated: 0 };
  const records = await prisma.webhookEndpoint.findMany({
    select: {
      id: true,
      secret: true,
    },
  });

  for (const record of records) {
    summary.checked += 1;
    const secret = await maybeRotateString(encryptionService, record.secret);
    if (!secret.rotated) {
      continue;
    }

    summary.rotated += 1;
    if (!dryRun) {
      await prisma.webhookEndpoint.update({
        where: { id: record.id },
        data: {
          secret: secret.value,
        },
      });
    }
  }

  return summary;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const encryptionService = createEncryptionService();

  const [integrationConfigs, ssoSessions, webhooks] = await Promise.all([
    rotateIntegrationConfigs(encryptionService, dryRun),
    rotateSsoSessions(encryptionService, dryRun),
    rotateWebhookSecrets(encryptionService, dryRun),
  ]);

  const totalChecked = integrationConfigs.checked + ssoSessions.checked + webhooks.checked;
  const totalRotated = integrationConfigs.rotated + ssoSessions.rotated + webhooks.rotated;

  console.log(
    JSON.stringify(
      {
        dryRun,
        totalChecked,
        totalRotated,
        integrationConfigs,
        ssoSessions,
        webhooks,
      },
      null,
      2
    )
  );
}

main()
  .catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
