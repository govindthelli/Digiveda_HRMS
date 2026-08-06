import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../src/common/utils/encryption.util';
import {
  backfillSensitivePii,
  SensitivePiiBackfillClient,
} from '../src/common/utils/sensitive-pii-backfill';

type CliOptions = {
  batchSize?: number;
  dryRun: boolean;
  help: boolean;
};

const HELP_TEXT = `
Usage: pnpm --filter @hrms/api pii:backfill [--dry-run] [--batch-size=<number>]

Options:
  --dry-run             Scan and report rows that require encryption without updating them.
  --batch-size=<number> Number of rows to process per batch. Must be a positive integer.
  --help                Show this help output.

This command backfills legacy encrypted-at-rest fields, including PII fields and webhook
signing secrets that predate the Prisma encryption middleware.
`.trim();

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP_TEXT);
    return;
  }

  // Admin maintenance across all tenants → elevated (RLS-bypassing) connection.
  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
  });
  const encryptionService = new EncryptionService(new ConfigService(process.env));

  try {
    await prisma.$connect();
    const summary = await backfillSensitivePii(
      prisma as unknown as SensitivePiiBackfillClient,
      encryptionService,
      {
        dryRun: options.dryRun,
        batchSize: options.batchSize,
      }
    );

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = {
    dryRun: false,
    help: false,
  };

  for (const arg of args) {
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg.startsWith('--batch-size=')) {
      const batchSize = Number(arg.slice('--batch-size='.length));
      if (!Number.isInteger(batchSize) || batchSize <= 0) {
        throw new Error('Invalid --batch-size value. Expected a positive integer.');
      }
      options.batchSize = batchSize;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
