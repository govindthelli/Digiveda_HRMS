import { EncryptionService } from './encryption.util';
import { buildEmployeeContactSearchIndex } from './employee-contact-search.util';
import {
  ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL,
  ENCRYPTED_SENSITIVE_STRING_PREFIX,
  isEncryptedSensitiveString,
} from './sensitive-pii.constants';

type SupportedModelName = keyof typeof ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL;
type SupportedDelegateKey =
  | 'company'
  | 'corporateCard'
  | 'employee'
  | 'employeeExperience'
  | 'employeeFamily'
  | 'employeeDocument'
  | 'employeeBankAccount'
  | 'employeeStatutoryProfile'
  | 'insuranceECard'
  | 'payslip'
  | 'taxDeclaration'
  | 'webhookEndpoint';

type SensitivePiiRecord = {
  id: string;
} & Record<string, unknown>;

type SensitivePiiFindManyArgs = {
  cursor?: { id: string };
  skip?: number;
  orderBy: { id: 'asc' };
  take: number;
  select: Record<string, true>;
};

type SensitivePiiDelegate = {
  findMany(args: SensitivePiiFindManyArgs): Promise<SensitivePiiRecord[]>;
  update(args: {
    where: { id: string };
    data: Record<string, string | string[] | null>;
  }): Promise<unknown>;
};

export type SensitivePiiBackfillClient = Record<SupportedDelegateKey, SensitivePiiDelegate>;

export type SensitivePiiBackfillOptions = {
  batchSize?: number;
  dryRun?: boolean;
};

export type SensitivePiiModelBackfillSummary = {
  scanned: number;
  updated: number;
  skipped: number;
};

export type SensitivePiiBackfillSummary = {
  batchSize: number;
  dryRun: boolean;
  totalScanned: number;
  totalUpdated: number;
  totalSkipped: number;
  models: Record<SupportedModelName, SensitivePiiModelBackfillSummary>;
};

const DEFAULT_BATCH_SIZE = 100;

const MODEL_CONFIG: Record<
  SupportedModelName,
  {
    delegateKey: SupportedDelegateKey;
  }
> = {
  Company: {
    delegateKey: 'company',
  },
  CorporateCard: {
    delegateKey: 'corporateCard',
  },
  Employee: {
    delegateKey: 'employee',
  },
  EmployeeExperience: {
    delegateKey: 'employeeExperience',
  },
  EmployeeFamily: {
    delegateKey: 'employeeFamily',
  },
  EmployeeDocument: {
    delegateKey: 'employeeDocument',
  },
  EmployeeBankAccount: {
    delegateKey: 'employeeBankAccount',
  },
  EmployeeStatutoryProfile: {
    delegateKey: 'employeeStatutoryProfile',
  },
  InsuranceECard: {
    delegateKey: 'insuranceECard',
  },
  Payslip: {
    delegateKey: 'payslip',
  },
  TaxDeclaration: {
    delegateKey: 'taxDeclaration',
  },
  WebhookEndpoint: {
    delegateKey: 'webhookEndpoint',
  },
};

export async function backfillSensitivePii(
  prisma: SensitivePiiBackfillClient,
  encryptionService: EncryptionService,
  options: SensitivePiiBackfillOptions = {}
): Promise<SensitivePiiBackfillSummary> {
  const batchSize = resolveBatchSize(options.batchSize);
  const dryRun = Boolean(options.dryRun);
  const modelEntries = await Promise.all(
    (Object.keys(MODEL_CONFIG) as SupportedModelName[]).map(async modelName => {
      const summary = await processModel({
        prisma,
        encryptionService,
        modelName,
        batchSize,
        dryRun,
      });
      return [modelName, summary] as const;
    })
  );

  const models = Object.fromEntries(modelEntries) as SensitivePiiBackfillSummary['models'];
  const totals = Object.values(models).reduce(
    (aggregate, summary) => ({
      scanned: aggregate.scanned + summary.scanned,
      updated: aggregate.updated + summary.updated,
      skipped: aggregate.skipped + summary.skipped,
    }),
    { scanned: 0, updated: 0, skipped: 0 }
  );

  return {
    batchSize,
    dryRun,
    totalScanned: totals.scanned,
    totalUpdated: totals.updated,
    totalSkipped: totals.skipped,
    models,
  };
}

async function processModel({
  prisma,
  encryptionService,
  modelName,
  batchSize,
  dryRun,
}: {
  prisma: SensitivePiiBackfillClient;
  encryptionService: EncryptionService;
  modelName: SupportedModelName;
  batchSize: number;
  dryRun: boolean;
}): Promise<SensitivePiiModelBackfillSummary> {
  const { delegateKey } = MODEL_CONFIG[modelName];
  const delegate = prisma[delegateKey];
  const fields = [...ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL[modelName]];
  const companionFields =
    modelName === 'Employee'
      ? [
          'workEmailSearchHash',
          'workEmailSearchTokens',
          'personalEmailSearchHash',
          'personalEmailSearchTokens',
          'mobileWorkSearchHash',
          'mobileWorkSearchTokens',
          'mobilePersonalSearchHash',
          'mobilePersonalSearchTokens',
        ]
      : [];
  const select = fields.reduce<Record<string, true>>(
    (current, field) => {
      current[field] = true;
      return current;
    },
    { id: true }
  );
  for (const companionField of companionFields) {
    select[companionField] = true;
  }

  let cursorId: string | undefined;
  let scanned = 0;
  let updated = 0;
  let skipped = 0;

  for (;;) {
    const rows = await delegate.findMany({
      ...(cursorId
        ? {
            cursor: { id: cursorId },
            skip: 1,
          }
        : {}),
      orderBy: { id: 'asc' },
      take: batchSize,
      select,
    });

    if (rows.length === 0) {
      break;
    }

    for (const row of rows) {
      scanned += 1;
      const encryptedFields = await encryptPendingFields(modelName, row, fields, encryptionService);
      if (encryptedFields === null) {
        skipped += 1;
        continue;
      }

      updated += 1;
      if (!dryRun) {
        await delegate.update({
          where: { id: row.id },
          data: encryptedFields,
        });
      }
    }

    cursorId = rows[rows.length - 1]?.id;
  }

  return {
    scanned,
    updated,
    skipped,
  };
}

async function encryptPendingFields(
  modelName: SupportedModelName,
  row: SensitivePiiRecord,
  fields: readonly string[],
  encryptionService: EncryptionService
): Promise<Record<string, string | string[] | null> | null> {
  const updates: Record<string, string | string[] | null> = {};

  for (const field of fields) {
    const encryptedValue = await encryptPlaintextFieldValue(row[field], encryptionService);
    if (encryptedValue !== null) {
      updates[field] = encryptedValue;
    }
  }

  if (modelName === 'Employee') {
    const searchIndexUpdates = buildEmployeeContactSearchIndex(
      await buildEmployeeSearchIndexSource(row, encryptionService)
    );
    for (const [key, value] of Object.entries(searchIndexUpdates)) {
      if (Array.isArray(value)) {
        const current = Array.isArray(row[key]) ? (row[key] as string[]) : [];
        if (
          current.length !== value.length ||
          current.some((entry, index) => entry !== value[index])
        ) {
          updates[key] = value;
        }
        continue;
      }

      if ((row[key] ?? null) !== value) {
        updates[key] = value;
      }
    }
  }

  return Object.keys(updates).length > 0 ? updates : null;
}

async function buildEmployeeSearchIndexSource(
  row: SensitivePiiRecord,
  encryptionService: EncryptionService
) {
  const source: Record<string, unknown> = {};

  for (const field of ['workEmail', 'personalEmail', 'mobileWork', 'mobilePersonal']) {
    const rawValue = row[field];
    if (typeof rawValue !== 'string') {
      source[field] = rawValue ?? null;
      continue;
    }

    if (isEncryptedSensitiveString(rawValue)) {
      source[field] = await encryptionService.decrypt(
        rawValue.slice(ENCRYPTED_SENSITIVE_STRING_PREFIX.length)
      );
      continue;
    }

    source[field] = rawValue;
  }

  return source;
}

async function encryptPlaintextFieldValue(
  value: unknown,
  encryptionService: EncryptionService
): Promise<string | null> {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmedValue = value.trim();
  if (!trimmedValue || isEncryptedSensitiveString(trimmedValue)) {
    return null;
  }

  return `${ENCRYPTED_SENSITIVE_STRING_PREFIX}${await encryptionService.encrypt(trimmedValue)}`;
}

function resolveBatchSize(batchSize: number | undefined): number {
  if (batchSize === undefined) {
    return DEFAULT_BATCH_SIZE;
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error('batchSize must be a positive integer');
  }

  return batchSize;
}
