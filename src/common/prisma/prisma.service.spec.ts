import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalContactSearchKey = process.env.CONTACT_SEARCH_KEY;
  const encryptionService = {
    encrypt: jest.fn(async (value: string) => value),
    decrypt: jest.fn(async (value: string) => value),
  };

  beforeEach(() => {
    process.env.CONTACT_SEARCH_KEY = 'contact-search-key-32-characters-minimum';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.CONTACT_SEARCH_KEY = originalContactSearchKey;
    jest.restoreAllMocks();
  });

  it('initializes module and registers middlewares', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isTenantScopedModel: jest.fn(() => false),
      getContext: jest.fn(() => ({})),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const connectSpy = jest.spyOn(service, '$connect').mockResolvedValue();
    const useSpy = jest.spyOn(service, '$use').mockImplementation(() => service as any);
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.onModuleInit();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(tenantMiddleware.createMiddleware).toHaveBeenCalledTimes(1);
    expect(useSpy).toHaveBeenCalledTimes(8);
    expect(logSpy).toHaveBeenCalledTimes(8);
  });

  it('disconnects on module destroy', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );
    const disconnectSpy = jest.spyOn(service, '$disconnect').mockResolvedValue();

    await service.onModuleDestroy();

    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('cleans database in non-production and skips unsupported keys', async () => {
    process.env.NODE_ENV = 'test';
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const deleteManyA = jest.fn().mockResolvedValue({ count: 1 });
    const deleteManyB = jest.fn().mockResolvedValue({ count: 1 });

    (service as any).modelA = { deleteMany: deleteManyA };
    (service as any).modelB = { deleteMany: deleteManyB };
    (service as any).ignoredFn = () => undefined;
    (service as any).ignoredObj = { notDeleteMany: true };
    jest
      .spyOn(Reflect, 'ownKeys')
      .mockReturnValue(['modelA', 'modelB', 'ignoredFn', 'ignoredObj'] as any);

    await expect(service.cleanDatabase()).resolves.toBeDefined();

    expect(deleteManyA).toHaveBeenCalledTimes(1);
    expect(deleteManyB).toHaveBeenCalledTimes(1);
  });

  it('does not clean database in production', async () => {
    process.env.NODE_ENV = 'production';
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    (service as any).modelA = { deleteMany };

    await expect(service.cleanDatabase()).resolves.toBeUndefined();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('preserves Date and Prisma.Decimal values when decrypting query results', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );
    const createdAt = new Date('2026-03-11T19:09:27.976Z');
    const totalAmount = new Prisma.Decimal('345.67');

    const result = await (service as any).decryptSensitiveResult({
      id: 'scan-1',
      createdAt,
      totalAmount,
      nested: {
        updatedAt: createdAt,
        confidence: new Prisma.Decimal('0.99'),
      },
    });

    expect(result.createdAt).toBe(createdAt);
    expect(result.totalAmount).toBe(totalAmount);
    expect(result.nested.updatedAt).toBe(createdAt);
    expect(result.nested.confidence.equals(new Prisma.Decimal('0.99'))).toBe(true);
  });

  it('encrypts and decrypts employee, payroll, tax, and webhook secrets transparently', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const params = {
      model: 'EmployeeBankAccount',
      action: 'create',
      args: {
        data: {
          accountNumber: '1234567890',
          iban: 'IN00TEST1234567890',
        },
      },
    } as Prisma.MiddlewareParams;

    await (service as any).encryptSensitiveFields(params);

    expect(params.args.data.accountNumber).toBe('enc::1234567890');
    expect(params.args.data.iban).toBe('enc::IN00TEST1234567890');

    const webhookParams = {
      model: 'WebhookEndpoint',
      action: 'create',
      args: {
        data: {
          secret: 'webhook-secret',
        },
      },
    } as Prisma.MiddlewareParams;

    await (service as any).encryptSensitiveFields(webhookParams);

    expect(webhookParams.args.data.secret).toBe('enc::webhook-secret');

    const decrypted = await (service as any).decryptSensitiveResult({
      pan: 'enc::AAAAA0000A',
      workEmail: 'enc::john.work@example.com',
      personalEmail: 'enc::john.personal@example.com',
      mobileWork: 'enc::+919988776655',
      mobilePersonal: 'enc::9988665544',
      secondaryEmail: 'enc::alt@example.com',
      accountNumber: 'enc::1234567890',
      iban: 'enc::IN00TEST1234567890',
      payslip: {
        accountNumber: 'enc::998877665544',
      },
      employee: {
        emergencyContactName: 'enc::Jane Doe',
        emergencyContactNumber: 'enc::+911234567890',
        emergencyContactRelation: 'enc::Sister',
      },
      documentNumber: 'enc::ABCDE1234F',
      hraLandlordPAN: 'enc::ABCDE1234F',
      homeLoanLenderPAN: 'enc::PQRSX9876Z',
      secret: 'enc::webhook-secret',
    });

    expect(decrypted).toEqual({
      pan: 'AAAAA0000A',
      workEmail: 'john.work@example.com',
      personalEmail: 'john.personal@example.com',
      mobileWork: '+919988776655',
      mobilePersonal: '9988665544',
      secondaryEmail: 'alt@example.com',
      accountNumber: '1234567890',
      iban: 'IN00TEST1234567890',
      payslip: {
        accountNumber: '998877665544',
      },
      employee: {
        emergencyContactName: 'Jane Doe',
        emergencyContactNumber: '+911234567890',
        emergencyContactRelation: 'Sister',
      },
      documentNumber: 'ABCDE1234F',
      hraLandlordPAN: 'ABCDE1234F',
      homeLoanLenderPAN: 'PQRSX9876Z',
      secret: 'webhook-secret',
    });
  });

  it('encrypts payslip account snapshots on mutation', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const params = {
      model: 'Payslip',
      action: 'create',
      args: {
        data: {
          accountNumber: '998877665544',
        },
      },
    } as Prisma.MiddlewareParams;

    await (service as any).encryptSensitiveFields(params);

    expect(params.args.data.accountNumber).toBe('enc::998877665544');
  });

  it('encrypts company PAN values on mutation', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const params = {
      model: 'Company',
      action: 'update',
      args: {
        data: {
          pan: 'AAAAA0000A',
        },
      },
    } as Prisma.MiddlewareParams;

    await (service as any).encryptSensitiveFields(params);

    expect(params.args.data.pan).toBe('enc::AAAAA0000A');
  });

  it('encrypts employee emergency-contact PII on mutation', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const params = {
      model: 'Employee',
      action: 'update',
      args: {
        data: {
          workEmail: 'john.work@example.com',
          personalEmail: 'john.personal@example.com',
          mobileWork: '+919988776655',
          mobilePersonal: '9988665544',
          secondaryEmail: 'alt@example.com',
          emergencyContactName: 'Jane Doe',
          emergencyContactNumber: '+911234567890',
          emergencyContactRelation: 'Sister',
        },
      },
    } as Prisma.MiddlewareParams;

    await (service as any).encryptSensitiveFields(params);

    expect(params.args.data.workEmail).toBe('enc::john.work@example.com');
    expect(params.args.data.personalEmail).toBe('enc::john.personal@example.com');
    expect(params.args.data.mobileWork).toBe('enc::+919988776655');
    expect(params.args.data.mobilePersonal).toBe('enc::9988665544');
    expect(params.args.data.secondaryEmail).toBe('enc::alt@example.com');
    expect(params.args.data.emergencyContactName).toBe('enc::Jane Doe');
    expect(params.args.data.emergencyContactNumber).toBe('enc::+911234567890');
    expect(params.args.data.emergencyContactRelation).toBe('enc::Sister');
    expect(params.args.data.workEmailSearchHash).toEqual(expect.any(String));
    expect(params.args.data.workEmailSearchTokens).toEqual(expect.any(Array));
    expect(params.args.data.mobileWorkSearchHash).toEqual(expect.any(String));
    expect(params.args.data.mobileWorkSearchTokens).toEqual(expect.any(Array));
  });

  it('stamps createdBy and updatedBy from the authenticated actor on audit-enabled models', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      getContext: jest.fn(() => ({ userId: 'user-1', employeeId: 'emp-1' })),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const middleware = (service as any).createAuditActorStampingMiddleware();
    const next = jest.fn(async (params: Prisma.MiddlewareParams) => params.args);

    const createArgs = await middleware(
      {
        model: 'Department',
        action: 'create',
        args: {
          data: {
            name: 'Engineering',
            createdBy: 'spoofed-user',
            updatedBy: 'spoofed-user',
          },
        },
      },
      next
    );

    expect(createArgs.data).toEqual({
      name: 'Engineering',
      createdBy: 'user-1',
      updatedBy: 'user-1',
    });

    const upsertArgs = await middleware(
      {
        model: 'LeaveRequest',
        action: 'upsert',
        args: {
          create: { reason: 'Vacation' },
          update: { status: 'APPROVED', updatedBy: 'spoofed-user' },
        },
      },
      next
    );

    expect(upsertArgs.create).toEqual({
      reason: 'Vacation',
      createdBy: 'user-1',
      updatedBy: 'user-1',
    });
    expect(upsertArgs.update).toEqual({
      status: 'APPROVED',
      updatedBy: 'user-1',
    });
  });

  it('privacy-minimizes mutation snapshots before storing them in audit logs', async () => {
    const service = new PrismaService(
      { createMiddleware: () => jest.fn() } as any,
      encryptionService as any
    );

    const snapshot = (service as any).toAuditJsonValue({
      id: 'entity-1',
      status: 'APPROVED',
      name: 'Kapil Singh',
      salary: '250000',
      metadata: {
        companyId: 'company-1',
        comment: 'Contains personal narrative that should not be stored verbatim',
      },
      entries: Array.from({ length: 12 }, (_, index) => ({
        id: `entry-${index + 1}`,
        code: `E-${index + 1}`,
      })),
    });

    expect(snapshot).toEqual({
      id: 'entity-1',
      status: 'APPROVED',
      name: '[REDACTED]',
      salary: '[REDACTED]',
      metadata: {
        companyId: 'company-1',
        comment: '[REDACTED]',
      },
      entries: [
        { id: 'entry-1', code: 'E-1' },
        { id: 'entry-2', code: 'E-2' },
        { id: 'entry-3', code: 'E-3' },
        { id: 'entry-4', code: 'E-4' },
        { id: 'entry-5', code: 'E-5' },
        { id: 'entry-6', code: 'E-6' },
        { id: 'entry-7', code: 'E-7' },
        { id: 'entry-8', code: 'E-8' },
        { id: 'entry-9', code: 'E-9' },
        { id: 'entry-10', code: 'E-10' },
        '[TRUNCATED 2 MORE ITEMS]',
      ],
    });
  });

  it('wraps tenant-scoped queries in a transaction that primes postgres RLS session state', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isAnonymousContext: jest.fn(() => false),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const transactionClient = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      employee: {
        findMany: jest.fn().mockResolvedValue([{ id: 'row-1' }]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const rootTransactionSpy = jest
      .spyOn(PrismaClient.prototype as any, '$transaction')
      .mockImplementation(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient as any)
      );

    const result = await service.runInDatabaseRlsScope({ companyId: 'company-1' }, async () => {
      const [rows, count] = await service.$transaction([
        (service as any).employee.findMany(),
        (service as any).employee.count(),
      ]);
      return { rows, count };
    });

    expect(rootTransactionSpy).toHaveBeenCalledTimes(1);
    expect(transactionClient.$executeRaw).toHaveBeenCalledTimes(1);
    expect(transactionClient.employee.findMany).toHaveBeenCalledTimes(1);
    expect(transactionClient.employee.count).toHaveBeenCalledTimes(1);
    expect(tenantMiddleware.runWithContext).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        dbRlsScopeActive: true,
      }),
      expect.any(Function)
    );
    expect(result).toEqual({
      rows: [{ id: 'row-1' }],
      count: 1,
    });
  });

  it('reconnects once when an RLS transaction hits a closed connection, then succeeds', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isAnonymousContext: jest.fn(() => false),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const transactionClient = {
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const closed = Object.assign(new Error('Server has closed the connection.'), { code: 'P1017' });
    const rootTransactionSpy = jest
      .spyOn(PrismaClient.prototype as any, '$transaction')
      .mockRejectedValueOnce(closed)
      .mockImplementation(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient as any)
      );
    const disconnectSpy = jest.spyOn(service, '$disconnect').mockResolvedValue(undefined as never);
    const connectSpy = jest.spyOn(service, '$connect').mockResolvedValue(undefined as never);

    const result = await service.runInDatabaseRlsScope({ companyId: 'company-1' }, async () => 'ok');

    expect(result).toBe('ok');
    expect(rootTransactionSpy).toHaveBeenCalledTimes(2);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(connectSpy).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect unique-constraint failures', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isAnonymousContext: jest.fn(() => false),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const conflict = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    jest.spyOn(PrismaClient.prototype as any, '$transaction').mockRejectedValue(conflict);
    const connectSpy = jest.spyOn(service, '$connect').mockResolvedValue(undefined as never);

    await expect(
      service.runInDatabaseRlsScope({ companyId: 'company-1' }, async () => 'ok')
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it('reuses an existing transaction client when a nested scoped callback transaction is requested', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isAnonymousContext: jest.fn(() => false),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const transactionClient = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
    };
    const rootTransactionSpy = jest
      .spyOn(PrismaClient.prototype as any, '$transaction')
      .mockImplementation(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient as any)
      );

    const result = await service.runInDatabaseRlsScope({ companyId: 'company-1' }, () =>
      service.$transaction(async tx => tx.user.findUnique({ where: { id: 'user-1' } }))
    );

    expect(rootTransactionSpy).toHaveBeenCalledTimes(1);
    expect(transactionClient.user.findUnique).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ id: 'user-1' });
  });

  it('fails closed when a tenant-scoped query escapes the request-level database RLS scope', async () => {
    const tenantMiddleware = {
      createMiddleware: jest.fn(() => jest.fn()),
      isTenantScopedModel: jest.fn(() => true),
      isAnonymousContext: jest.fn(() => false),
      getContext: jest.fn(() => ({ companyId: 'company-1' })),
      runWithContext: jest.fn((_context, callback) => callback()),
    };

    const service = new PrismaService(tenantMiddleware as any, encryptionService as any);
    const next = jest.fn().mockResolvedValue({ id: 'row-1' });

    await expect(
      (service as any).createDatabaseRlsMiddleware()(
        { model: 'Employee', action: 'findMany', args: { where: { isActive: true } } },
        next
      )
    ).rejects.toThrow(
      'Tenant-scoped Employee findMany operation executed outside request-level database RLS scope'
    );
    expect(next).not.toHaveBeenCalled();
  });
});
