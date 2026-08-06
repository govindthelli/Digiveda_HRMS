import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BiometricService } from './biometric.service';

describe('BiometricService', () => {
  let service: BiometricService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      biometricDevice: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      biometricSyncLog: {
        create: jest.fn(),
      },
      biometricEnrollment: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
    };

    service = new BiometricService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates devices and sync logs with enum-backed provider and status values', async () => {
    prisma.biometricDevice.create.mockResolvedValue({ id: 'device-1' });
    prisma.biometricDevice.findUnique.mockResolvedValue({ id: 'device-1' });
    prisma.biometricSyncLog.create.mockResolvedValue({ id: 'log-1' });
    prisma.biometricDevice.update.mockResolvedValue({ id: 'device-1', lastSyncAt: new Date() });

    await expect(
      service.createDevice({
        companyId: 'company-1',
        name: 'North Gate Device',
        code: 'BIO-001',
        deviceType: 'FINGERPRINT',
        provider: 'ZKTECO',
      } as any)
    ).resolves.toEqual({ id: 'device-1' });

    expect(prisma.biometricDevice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: 'ZKTECO',
        }),
      })
    );

    await expect(
      service.createSyncLog('device-1', {
        syncType: 'REAL_TIME',
        status: 'COMPLETED',
        recordsTotal: 10,
        recordsSuccess: 10,
      } as any)
    ).resolves.toEqual({ id: 'log-1' });

    expect(prisma.biometricSyncLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'COMPLETED',
        }),
      })
    );
  });

  it('lists enrollments due for retention cleanup', async () => {
    prisma.biometricEnrollment.findMany.mockResolvedValue([
      { id: 'enr-1', retentionUntil: new Date('2026-01-01') },
    ]);

    const result = await service.getRetentionDueEnrollments('company-1', '2026-03-01T00:00:00Z');
    expect(result.totalDue).toBe(1);
    expect(prisma.biometricEnrollment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          employee: { companyId: 'company-1' },
        }),
      })
    );
  });

  it('enforces retention with dry-run and hard cleanup modes', async () => {
    prisma.biometricEnrollment.findMany.mockResolvedValue([
      {
        id: 'enr-1',
        isActive: true,
        templateReference: 'tpl-1',
        retentionUntil: new Date('2026-01-01'),
        privacyConsent: { consent: true },
      },
    ]);

    const dryRun = await service.enforceRetentionPolicy({
      companyId: 'company-1',
      dryRun: true,
    });
    expect(dryRun.processed).toBe(0);

    prisma.employee.findUnique.mockResolvedValue({ userId: 'user-1' });
    prisma.biometricEnrollment.update.mockResolvedValue({ id: 'enr-1', isActive: false });
    prisma.auditLog.create.mockResolvedValue({ id: 'audit-1' });

    const result = await service.enforceRetentionPolicy({
      companyId: 'company-1',
      dryRun: false,
      processedByEmployeeId: 'emp-1',
    });

    expect(result.processed).toBe(1);
    expect(prisma.biometricEnrollment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'enr-1' },
        data: expect.objectContaining({
          isActive: false,
          templateReference: null,
        }),
      })
    );
    expect(prisma.auditLog.create).toHaveBeenCalled();
  });

  it('rejects non-dry-run retention enforcement without processor id', async () => {
    await expect(
      service.enforceRetentionPolicy({
        companyId: 'company-1',
        dryRun: false,
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates/deactivates enrollment and throws for missing enrollment', async () => {
    prisma.biometricEnrollment.findUnique.mockResolvedValueOnce({
      id: 'enr-1',
    });
    prisma.biometricEnrollment.update.mockResolvedValueOnce({
      id: 'enr-1',
      templateReference: 'tpl-2',
    });

    await expect(
      service.updateEnrollment('enr-1', { templateReference: 'tpl-2' })
    ).resolves.toEqual({ id: 'enr-1', templateReference: 'tpl-2' });

    prisma.biometricEnrollment.findUnique.mockResolvedValueOnce({
      id: 'enr-1',
    });
    prisma.biometricEnrollment.update.mockResolvedValueOnce({
      id: 'enr-1',
      isActive: false,
      templateReference: null,
    });
    await expect(service.deactivateEnrollment('enr-1')).resolves.toEqual({
      id: 'enr-1',
      isActive: false,
      templateReference: null,
    });

    prisma.biometricEnrollment.findUnique.mockResolvedValueOnce(null);
    await expect(service.updateEnrollment('missing', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('security: tenant scoping of enrollments', () => {
    const hrUser = {
      role: { code: 'HR_ADMIN' },
      employee: { id: 'hr-1', companyId: 'company-1' },
    } as any;

    it('hides cross-tenant enrollments on update/deactivate (NotFound, no leak)', async () => {
      prisma.biometricEnrollment.findUnique.mockResolvedValue({
        id: 'enr-x',
        employee: { companyId: 'company-2' },
      });
      await expect(
        service.updateEnrollment('enr-x', { isActive: false }, hrUser)
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.deactivateEnrollment('enr-x', hrUser)).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(prisma.biometricEnrollment.update).not.toHaveBeenCalled();
    });

    it('always constrains getEnrollments to the actor company, ignoring a foreign companyId', async () => {
      prisma.biometricEnrollment.findMany.mockResolvedValue([]);
      await service.getEnrollments(undefined, 'company-2', hrUser);
      expect(prisma.biometricEnrollment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-1' } }),
        })
      );
    });

    it('blocks enrolling an employee outside the actor company', async () => {
      prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-2' });
      await expect(
        service.enrollEmployee(
          { employeeId: 'emp-x', deviceId: 'dev-1', enrollmentType: 'FINGERPRINT' } as any,
          hrUser
        )
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('forces retention-due listing to the actor company, ignoring a foreign companyId (SEC-009)', async () => {
      prisma.biometricEnrollment.findMany.mockResolvedValue([]);
      await service.getRetentionDueEnrollments('company-2', '2026-03-01T00:00:00Z', hrUser);
      expect(prisma.biometricEnrollment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            employee: { companyId: 'company-1' },
          }),
        })
      );
    });

    it('refuses to purge using a processor employee outside the actor company (SEC-009)', async () => {
      prisma.biometricEnrollment.findMany.mockResolvedValue([
        {
          id: 'enr-1',
          isActive: true,
          templateReference: 'tpl-1',
          retentionUntil: new Date('2026-01-01'),
          privacyConsent: {},
          employee: { companyId: 'company-1' },
        },
      ]);
      prisma.employee.findUnique.mockResolvedValue({ userId: 'user-9', companyId: 'company-2' });

      await expect(
        service.enforceRetentionPolicy(
          { dryRun: false, processedByEmployeeId: 'emp-foreign' },
          hrUser
        )
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.biometricEnrollment.update).not.toHaveBeenCalled();
    });

    it('purges only the actor-company enrollments with an in-company processor (SEC-009)', async () => {
      prisma.biometricEnrollment.findMany.mockResolvedValue([
        {
          id: 'enr-1',
          isActive: true,
          templateReference: 'tpl-1',
          retentionUntil: new Date('2026-01-01'),
          privacyConsent: {},
          employee: { companyId: 'company-1' },
        },
      ]);
      prisma.employee.findUnique.mockResolvedValue({ userId: 'user-1', companyId: 'company-1' });
      prisma.biometricEnrollment.update.mockResolvedValue({ id: 'enr-1', isActive: false });
      prisma.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.enforceRetentionPolicy(
        { companyId: 'company-2', dryRun: false, processedByEmployeeId: 'emp-1' },
        hrUser
      );

      expect(result.processed).toBe(1);
      // The retention scan must have been constrained to the actor company,
      // never the foreign companyId supplied in the request body.
      expect(prisma.biometricEnrollment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-1' } }),
        })
      );
    });
  });
});
