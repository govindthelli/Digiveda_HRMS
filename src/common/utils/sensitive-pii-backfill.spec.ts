import { EncryptionService } from './encryption.util';
import {
  buildEmployeeContactSearchTokens,
  computeEmployeeContactSearchHash,
} from './employee-contact-search.util';
import { backfillSensitivePii, SensitivePiiBackfillClient } from './sensitive-pii-backfill';
import { ENCRYPTED_SENSITIVE_STRING_PREFIX } from './sensitive-pii.constants';

type InMemoryRow = {
  id: string;
} & Record<string, string | string[] | null>;

function createDelegate(rows: InMemoryRow[]) {
  return {
    findMany: jest.fn(
      async (args: {
        cursor?: { id: string };
        skip?: number;
        take: number;
        select: Record<string, true>;
      }) => {
        const startIndex = args.cursor
          ? rows.findIndex(row => row.id === args.cursor?.id) + (args.skip || 0)
          : 0;
        const slicedRows = rows.slice(startIndex, startIndex + args.take);
        return slicedRows.map(row => {
          const projected: InMemoryRow = { id: row.id };
          for (const key of Object.keys(args.select)) {
            if (key !== 'id') {
              projected[key] = row[key] ?? null;
            }
          }
          return projected;
        });
      }
    ),
    update: jest.fn(
      async (args: { where: { id: string }; data: Record<string, string | string[] | null> }) => {
        const row = rows.find(entry => entry.id === args.where.id);
        if (!row) {
          throw new Error(`Unknown row: ${args.where.id}`);
        }

        Object.assign(row, args.data);
        return row;
      }
    ),
  };
}

function createPrisma(rows: {
  company: InMemoryRow[];
  corporateCard: InMemoryRow[];
  employee: InMemoryRow[];
  employeeExperience: InMemoryRow[];
  employeeFamily: InMemoryRow[];
  employeeDocument: InMemoryRow[];
  employeeBankAccount: InMemoryRow[];
  employeeStatutoryProfile: InMemoryRow[];
  insuranceECard: InMemoryRow[];
  payslip: InMemoryRow[];
  taxDeclaration: InMemoryRow[];
  webhookEndpoint: InMemoryRow[];
}): SensitivePiiBackfillClient {
  return {
    company: createDelegate(rows.company),
    corporateCard: createDelegate(rows.corporateCard),
    employee: createDelegate(rows.employee),
    employeeExperience: createDelegate(rows.employeeExperience),
    employeeFamily: createDelegate(rows.employeeFamily),
    employeeDocument: createDelegate(rows.employeeDocument),
    employeeBankAccount: createDelegate(rows.employeeBankAccount),
    employeeStatutoryProfile: createDelegate(rows.employeeStatutoryProfile),
    insuranceECard: createDelegate(rows.insuranceECard),
    payslip: createDelegate(rows.payslip),
    taxDeclaration: createDelegate(rows.taxDeclaration),
    webhookEndpoint: createDelegate(rows.webhookEndpoint),
  };
}

describe('backfillSensitivePii', () => {
  const originalContactSearchKey = process.env.CONTACT_SEARCH_KEY;
  const encryptionService = {
    encrypt: jest.fn(async (value: string) => `cipher(${value})`),
    decrypt: jest.fn(async (value: string) => {
      const match = /^cipher\((.*)\)$/.exec(value);
      return match ? match[1] : value;
    }),
  } as unknown as EncryptionService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CONTACT_SEARCH_KEY = 'contact-search-key-32-characters-minimum';
  });

  afterAll(() => {
    process.env.CONTACT_SEARCH_KEY = originalContactSearchKey;
  });

  it('encrypts plaintext PII fields and skips already encrypted values', async () => {
    const prisma = createPrisma({
      company: [
        {
          id: 'company-1',
          gstin: ' 29ABCDE1234F1Z5 ',
          pan: ' AAAAA0000A ',
          cin: ' L12345KA2020PLC123456 ',
          tan: ' BLRA12345B ',
        },
        {
          id: 'company-2',
          gstin: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(existing-gstin)`,
          pan: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(existing-pan)`,
          cin: null,
          tan: null,
        },
      ],
      corporateCard: [{ id: 'card-1', cardToken: ' tok_live_12345 ' }],
      employee: [
        {
          id: 'employee-1',
          workEmail: ' john.work@example.com ',
          personalEmail: ' john.personal@example.com ',
          mobileWork: ' +91 9988776655 ',
          mobilePersonal: ' 9988665544 ',
          secondaryEmail: ' alt@example.com ',
          emergencyContactName: ' Jane Doe ',
          emergencyContactNumber: ' +911234567890 ',
          emergencyContactRelation: ' Sister ',
        },
        {
          id: 'employee-2',
          workEmail: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(exists@example.com)`,
          secondaryEmail: null,
          emergencyContactName: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(existing-contact)`,
          emergencyContactNumber: null,
          emergencyContactRelation: null,
        },
      ],
      employeeExperience: [
        {
          id: 'experience-1',
          referenceName: ' Jane Ref ',
          referenceContact: ' 9988776655 ',
          referenceEmail: ' ref@example.com ',
        },
      ],
      employeeFamily: [
        {
          id: 'family-1',
          name: ' Spouse Name ',
          mobileNumber: ' 9090909090 ',
          email: ' family@example.com ',
        },
      ],
      employeeDocument: [
        { id: 'doc-1', documentNumber: '  PAN1234  ' },
        { id: 'doc-2', documentNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(existing)` },
      ],
      employeeBankAccount: [
        {
          id: 'bank-1',
          accountNumber: ' 1234567890 ',
          iban: ' ',
        },
      ],
      employeeStatutoryProfile: [
        {
          id: 'statutory-1',
          pfNumber: ' PF-123 ',
          uanNumber: ' UAN-456 ',
          esiIpNumber: ' ESI-789 ',
          ptRegistrationNumber: ' PT-001 ',
          lwfRegistrationNumber: ' LWF-002 ',
        },
      ],
      insuranceECard: [{ id: 'ecard-1', cardNumber: ' CARD-1001 ' }],
      payslip: [
        {
          id: 'pay-1',
          accountNumber: ' 998877665544 ',
        },
      ],
      taxDeclaration: [
        {
          id: 'tax-1',
          hraLandlordPAN: 'ABCDE1234F',
          homeLoanLenderPAN: null,
        },
      ],
      webhookEndpoint: [
        { id: 'wh-1', secret: ' webhook-signing-secret ' },
        { id: 'wh-2', secret: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(existing-secret)` },
      ],
    });

    const summary = await backfillSensitivePii(prisma, encryptionService, { batchSize: 1 });

    expect(summary.totalScanned).toBe(16);
    expect(summary.totalUpdated).toBe(13);
    expect(summary.totalSkipped).toBe(3);
    expect(encryptionService.encrypt).toHaveBeenCalledTimes(30);

    expect(prisma.company.update).toHaveBeenCalledWith({
      where: { id: 'company-1' },
      data: {
        gstin: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(29ABCDE1234F1Z5)`,
        pan: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(AAAAA0000A)`,
        cin: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(L12345KA2020PLC123456)`,
        tan: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(BLRA12345B)`,
      },
    });
    expect(prisma.corporateCard.update).toHaveBeenCalledWith({
      where: { id: 'card-1' },
      data: {
        cardToken: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(tok_live_12345)`,
      },
    });
    expect(prisma.employee.update).toHaveBeenCalledWith({
      where: { id: 'employee-1' },
      data: expect.objectContaining({
        workEmail: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(john.work@example.com)`,
        personalEmail: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(john.personal@example.com)`,
        mobileWork: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(+91 9988776655)`,
        mobilePersonal: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(9988665544)`,
        secondaryEmail: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(alt@example.com)`,
        emergencyContactName: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(Jane Doe)`,
        emergencyContactNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(+911234567890)`,
        emergencyContactRelation: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(Sister)`,
        workEmailSearchHash: computeEmployeeContactSearchHash('john.work@example.com'),
        personalEmailSearchHash: computeEmployeeContactSearchHash('john.personal@example.com'),
        mobileWorkSearchHash: computeEmployeeContactSearchHash('919988776655'),
        mobilePersonalSearchHash: computeEmployeeContactSearchHash('9988665544'),
        workEmailSearchTokens: buildEmployeeContactSearchTokens('john.work@example.com'),
        personalEmailSearchTokens: buildEmployeeContactSearchTokens('john.personal@example.com'),
        mobileWorkSearchTokens: buildEmployeeContactSearchTokens('919988776655'),
        mobilePersonalSearchTokens: buildEmployeeContactSearchTokens('9988665544'),
      }),
    });
    expect(prisma.employeeExperience.update).toHaveBeenCalledWith({
      where: { id: 'experience-1' },
      data: {
        referenceName: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(Jane Ref)`,
        referenceContact: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(9988776655)`,
        referenceEmail: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(ref@example.com)`,
      },
    });
    expect(prisma.employeeFamily.update).toHaveBeenCalledWith({
      where: { id: 'family-1' },
      data: {
        name: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(Spouse Name)`,
        mobileNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(9090909090)`,
        email: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(family@example.com)`,
      },
    });
    expect(prisma.employee.update).toHaveBeenCalledWith({
      where: { id: 'employee-2' },
      data: {
        workEmailSearchHash: computeEmployeeContactSearchHash('exists@example.com'),
        workEmailSearchTokens: buildEmployeeContactSearchTokens('exists@example.com'),
      },
    });
    expect(prisma.employeeDocument.update).toHaveBeenCalledWith({
      where: { id: 'doc-1' },
      data: {
        documentNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(PAN1234)`,
      },
    });
    expect(prisma.employeeBankAccount.update).toHaveBeenCalledWith({
      where: { id: 'bank-1' },
      data: {
        accountNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(1234567890)`,
      },
    });
    expect(prisma.employeeStatutoryProfile.update).toHaveBeenCalledWith({
      where: { id: 'statutory-1' },
      data: {
        pfNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(PF-123)`,
        uanNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(UAN-456)`,
        esiIpNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(ESI-789)`,
        ptRegistrationNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(PT-001)`,
        lwfRegistrationNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(LWF-002)`,
      },
    });
    expect(prisma.insuranceECard.update).toHaveBeenCalledWith({
      where: { id: 'ecard-1' },
      data: {
        cardNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(CARD-1001)`,
      },
    });
    expect(prisma.payslip.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: {
        accountNumber: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(998877665544)`,
      },
    });
    expect(prisma.taxDeclaration.update).toHaveBeenCalledWith({
      where: { id: 'tax-1' },
      data: {
        hraLandlordPAN: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(ABCDE1234F)`,
      },
    });
    expect(prisma.webhookEndpoint.update).toHaveBeenCalledWith({
      where: { id: 'wh-1' },
      data: {
        secret: `${ENCRYPTED_SENSITIVE_STRING_PREFIX}cipher(webhook-signing-secret)`,
      },
    });
  });

  it('supports dry-run mode without updating rows', async () => {
    const prisma = createPrisma({
      company: [],
      corporateCard: [],
      employee: [],
      employeeExperience: [],
      employeeFamily: [],
      employeeDocument: [{ id: 'doc-1', documentNumber: 'PAN1234' }],
      employeeBankAccount: [],
      employeeStatutoryProfile: [],
      insuranceECard: [],
      payslip: [],
      taxDeclaration: [],
      webhookEndpoint: [],
    });

    const summary = await backfillSensitivePii(prisma, encryptionService, {
      dryRun: true,
      batchSize: 10,
    });

    expect(summary.totalScanned).toBe(1);
    expect(summary.totalUpdated).toBe(1);
    expect(summary.totalSkipped).toBe(0);
    expect(encryptionService.encrypt).toHaveBeenCalledWith('PAN1234');
    expect(prisma.employeeDocument.update).not.toHaveBeenCalled();
  });

  it('rejects invalid batch sizes', async () => {
    const prisma = createPrisma({
      company: [],
      corporateCard: [],
      employee: [],
      employeeExperience: [],
      employeeFamily: [],
      employeeDocument: [],
      employeeBankAccount: [],
      employeeStatutoryProfile: [],
      insuranceECard: [],
      payslip: [],
      taxDeclaration: [],
      webhookEndpoint: [],
    });

    await expect(backfillSensitivePii(prisma, encryptionService, { batchSize: 0 })).rejects.toThrow(
      'batchSize must be a positive integer'
    );
  });
});
