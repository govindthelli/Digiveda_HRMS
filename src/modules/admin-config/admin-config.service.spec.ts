import { BadRequestException } from '@nestjs/common';
import { AdminConfigService } from './admin-config.service';

describe('AdminConfigService', () => {
  const prisma = {
    company: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const notificationsService = {
    sendSystemNotification: jest.fn(),
  };

  let service: AdminConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AdminConfigService(prisma as any, notificationsService as any);
  });

  it('rejects enabling IP whitelisting without at least one CIDR or IP entry', async () => {
    prisma.company.findUnique.mockResolvedValue({
      id: 'company-1',
      code: 'ACME',
      logo: null,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      language: 'en',
      settings: {
        module25: {
          systemAdministration: {
            securityPolicy: {
              allowLogin: true,
              minPasswordLength: 12,
              requireUppercase: true,
              requireLowercase: true,
              requireNumber: true,
              requireSpecial: true,
              passwordExpiryDays: 90,
              passwordHistoryCount: 5,
              mfaEnforced: false,
              ipWhitelistingEnabled: false,
              ipWhitelist: [],
              sessionTimeoutMinutes: 60,
              concurrentSessionLimit: 2,
              loginWindowEnabled: false,
              loginWindowStart: '09:00',
              loginWindowEnd: '18:00',
              loginTimezone: 'Asia/Kolkata',
            },
          },
        },
      },
    });

    await expect(
      service.updateSecurityPolicy('company-1', {
        ipWhitelistingEnabled: true,
        ipWhitelist: [],
      } as any)
    ).rejects.toThrow('At least one IP/CIDR is required when ipWhitelistingEnabled is true');

    expect(prisma.company.update).not.toHaveBeenCalled();
  });

  it('requires a custom series key before generating a custom number', async () => {
    prisma.company.findUnique.mockResolvedValue({
      id: 'company-1',
      code: 'ACME',
      logo: null,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      language: 'en',
      settings: {
        module25: {
          configurationManagement: {
            numberingSchemes: {
              employeeCodeFormat: {
                pattern: '{COMPANY}-{SEQ}',
                sequencePadding: 4,
                sequenceStart: 1,
                nextSequence: 1,
                resetFrequency: 'NEVER',
              },
              requisitionNumbering: {
                pattern: '{COMPANY}-{SEQ}',
                sequencePadding: 4,
                sequenceStart: 1,
                nextSequence: 1,
                resetFrequency: 'NEVER',
              },
              invoiceNumbering: {
                pattern: '{COMPANY}-{SEQ}',
                sequencePadding: 4,
                sequenceStart: 1,
                nextSequence: 1,
                resetFrequency: 'NEVER',
              },
              customSeries: {},
            },
          },
        },
      },
    });

    await expect(
      service.generateNumber('company-1', {
        scheme: 'CUSTOM',
      } as any)
    ).rejects.toThrow('customSeriesKey is required for CUSTOM scheme');

    expect(prisma.company.update).not.toHaveBeenCalled();
  });

  it('atomically generates the next EMPLOYEE number inside a row-locked transaction', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      jobRequisition: { findMany: jest.fn().mockResolvedValue([]) },
      company: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'company-1',
          code: 'ACME',
          settings: {
            module25: {
              configurationManagement: {
                numberingSchemes: {
                  employeeCodeFormat: {
                    pattern: '{COMPANY}-{YYYY}-{SEQ4}',
                    sequenceStart: 1,
                    nextSequence: 7,
                    sequencePadding: 4,
                    resetFrequency: 'NEVER',
                  },
                },
              },
            },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    (prisma as any).$transaction = jest.fn(async (cb: any) => cb(tx));

    const result = await service.generateNumber('company-1', { scheme: 'EMPLOYEE' } as any);

    // Row lock acquired, sequence rendered + incremented, and persisted within the same tx.
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(result.code).toContain('ACME-');
    expect(result.code).toContain('0007');
    expect(result.nextSequence).toBe(8);
    expect(tx.company.update).toHaveBeenCalledTimes(1);
  });

  it('locks the company row against the mapped "companies" table (not "Company")', async () => {
    // Reproduces BUG C: the UI Generate button posts a minimal body ({ scheme: 'EMPLOYEE' }).
    // The row-lock raw query previously targeted "Company", but the Company model is
    // @@map("companies"), so Postgres raised relation "Company" does not exist -> 500.
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      jobRequisition: { findMany: jest.fn().mockResolvedValue([]) },
      company: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'company-1',
          code: 'ACME',
          settings: {
            module25: {
              configurationManagement: {
                numberingSchemes: {
                  employeeCodeFormat: {
                    pattern: '{COMPANY}-{YYYY}-{SEQ4}',
                    sequenceStart: 1,
                    nextSequence: 1,
                    sequencePadding: 4,
                    resetFrequency: 'NEVER',
                  },
                },
              },
            },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    (prisma as any).$transaction = jest.fn(async (cb: any) => cb(tx));

    await service.generateNumber('company-1', { scheme: 'EMPLOYEE' } as any);

    // The tagged template passes the SQL fragments as the first arg; join them and assert the
    // lock targets the physical table and never the unmapped model name.
    const [sqlFragments] = tx.$queryRaw.mock.calls[0];
    const sql = Array.isArray(sqlFragments) ? sqlFragments.join('?') : String(sqlFragments);
    expect(sql).toContain('"companies"');
    expect(sql).not.toContain('"Company"');
    expect(sql).toContain('FOR UPDATE');
  });

  it('reconciles the generated EMPLOYEE number against higher codes already in the database', async () => {
    const year = new Date().getFullYear();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      employee: {
        findMany: jest.fn().mockResolvedValue([{ employeeCode: `ACME-${year}-0010` }]),
      },
      jobRequisition: { findMany: jest.fn().mockResolvedValue([]) },
      company: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'company-1',
          code: 'ACME',
          settings: {
            module25: {
              configurationManagement: {
                numberingSchemes: {
                  employeeCodeFormat: {
                    pattern: '{COMPANY}-{YYYY}-{SEQ4}',
                    sequenceStart: 1,
                    nextSequence: 7,
                    sequencePadding: 4,
                    resetFrequency: 'NEVER',
                  },
                },
              },
            },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    (prisma as any).$transaction = jest.fn(async (cb: any) => cb(tx));

    const result = await service.generateNumber('company-1', { scheme: 'EMPLOYEE' } as any);

    // Stored counter was 7 but the DB already has ...-0010, so the next number is 0011.
    expect(result.code).toContain('0011');
    expect(result.nextSequence).toBe(12);
  });

  it('reconciles the generated INVOICE number against expense_claims.invoiceNumber', async () => {
    const year = new Date().getFullYear();
    const expenseClaimFindMany = jest
      .fn()
      .mockResolvedValue([{ invoiceNumber: `INV-${year}-0042` }]);
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      jobRequisition: { findMany: jest.fn().mockResolvedValue([]) },
      expenseClaim: { findMany: expenseClaimFindMany },
      company: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'company-1',
          code: 'ACME',
          settings: {
            module25: {
              configurationManagement: {
                numberingSchemes: {
                  invoiceNumbering: {
                    pattern: 'INV-{YYYY}-{SEQ4}',
                    sequenceStart: 1,
                    nextSequence: 5,
                    sequencePadding: 4,
                    resetFrequency: 'NEVER',
                  },
                },
              },
            },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    (prisma as any).$transaction = jest.fn(async (cb: any) => cb(tx));

    const result = await service.generateNumber('company-1', { scheme: 'INVOICE' } as any);

    // Reconciliation scopes invoices through the employee relation (ExpenseClaim has no companyId).
    expect(expenseClaimFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-1' } }),
      })
    );
    // Stored counter was 5 but the DB already has ...-0042, so the next number is 0043.
    expect(result.code).toContain('0043');
    expect(result.nextSequence).toBe(44);
  });
});
