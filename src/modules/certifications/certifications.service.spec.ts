import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma';
import { NotificationsService } from '../notifications/notifications.service';
import { CertificationsService } from './certifications.service';

describe('CertificationsService', () => {
  let service: CertificationsService;

  const prisma = {
    certification: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    employeeCertification: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
  };

  const configService = {
    get: jest.fn(),
  };

  const notificationsService = {
    sendSystemNotification: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CertificationsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: ConfigService,
          useValue: configService,
        },
        {
          provide: NotificationsService,
          useValue: notificationsService,
        },
      ],
    }).compile();

    service = module.get<CertificationsService>(CertificationsService);
  });

  it('creates certification program', async () => {
    prisma.certification.create.mockResolvedValue({ id: 'cert1' });

    await expect(
      service.create({
        name: 'Security Fundamentals',
        code: 'CERT-SEC-01',
        isInternal: true,
      } as any)
    ).resolves.toEqual({ id: 'cert1' });

    expect(prisma.certification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Security Fundamentals',
          code: 'CERT-SEC-01',
          isInternal: true,
        }),
      })
    );
  });

  it('assigns internal certification with computed expiry and generated certificate url', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'APP_BASE_URL') return 'http://localhost:3000';
      return undefined;
    });

    prisma.certification.findUnique.mockResolvedValue({
      id: 'cert1',
      code: 'CERT-SEC-01',
      isInternal: true,
      validityMonths: 12,
    });
    prisma.employeeCertification.create.mockResolvedValue({
      id: 'ec1',
      certification: {
        id: 'cert1',
        name: 'Security Fundamentals',
        code: 'CERT-SEC-01',
        isInternal: true,
      },
      employee: { id: 'emp1', firstName: 'Jane', lastName: 'Doe' },
    });
    prisma.employeeCertification.findUnique.mockResolvedValue({
      id: 'ec1',
      certification: { id: 'cert1', name: 'Security Fundamentals', code: 'CERT-SEC-01' },
      employee: { id: 'emp1', firstName: 'Jane', lastName: 'Doe' },
    });
    prisma.employeeCertification.update.mockResolvedValue({
      id: 'ec1',
      certificateUrl: 'http://localhost:3000/api/v1/certifications/certificate-files/ec1.pdf',
    });

    const result = await service.assignToEmployee({
      employeeId: 'emp1',
      certificationId: 'cert1',
      issueDate: '2026-01-10',
    } as any);

    expect(result).toEqual(expect.objectContaining({ id: 'ec1' }));
    const createArgs = prisma.employeeCertification.create.mock.calls[0][0];
    expect(createArgs.data.expiryDate).toBeInstanceOf(Date);
    expect(createArgs.data.certificationNumber).toContain('CERT-SEC-01');

    expect(prisma.employeeCertification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ec1' },
        data: expect.objectContaining({
          certificateUrl: 'http://localhost:3000/api/v1/certifications/certificate-files/ec1.pdf',
        }),
      })
    );
  });

  it('rejects assigning a certification to an employee outside the callers company', async () => {
    prisma.certification.findUnique.mockResolvedValue({
      id: 'cert1',
      code: 'CERT-SEC-01',
      isInternal: true,
      validityMonths: 12,
    });
    prisma.employee.findUnique.mockResolvedValue({ id: 'foreign', companyId: 'other-co' });

    await expect(
      service.assignToEmployee(
        { employeeId: 'foreign', certificationId: 'cert1', issueDate: '2026-01-10' } as any,
        {
          role: { code: 'HR_ADMIN' },
          employee: { id: 'hr', companyId: 'c1' },
          companyId: 'c1',
        } as any
      )
    ).rejects.toThrow('Employee not found');
    expect(prisma.employeeCertification.create).not.toHaveBeenCalled();
  });

  it('sends renewal reminders and marks reminder flag for successful notifications', async () => {
    prisma.employeeCertification.findMany.mockResolvedValue([
      {
        id: 'ec1',
        expiryDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        certification: { name: 'Security Fundamentals', code: 'CERT-SEC-01' },
        employee: {
          firstName: 'Jane',
          lastName: 'Doe',
          workEmail: 'jane@company.com',
          personalEmail: null,
          mobileWork: null,
          mobilePersonal: null,
        },
      },
      {
        id: 'ec2',
        expiryDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        certification: { name: 'Cloud Practitioner', code: 'CERT-CLD-01' },
        employee: {
          firstName: 'John',
          lastName: 'Doe',
          workEmail: 'john@company.com',
          personalEmail: null,
          mobileWork: null,
          mobilePersonal: null,
        },
      },
    ]);
    notificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 1,
      smsSent: 0,
      errors: [],
    });
    prisma.employeeCertification.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.sendRenewalReminders(30);

    expect(result).toEqual({
      totalEligible: 2,
      remindersSent: 2,
      remindersFailed: 0,
    });
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(2);
    expect(prisma.employeeCertification.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ec1', 'ec2'] } },
      data: { renewalReminderSent: true },
    });
  });

  describe('cross-tenant scoping (learner-PII)', () => {
    const tenantUser = { role: { code: 'HR_ADMIN' }, companyId: 'c1' } as any;

    it('rejects updating an employee certification belonging to another company', async () => {
      prisma.employeeCertification.findUnique.mockResolvedValue({
        id: 'ec1',
        employee: { companyId: 'other-co' },
      });

      await expect(
        service.updateEmployeeCertification('ec1', { status: 'EXPIRED' } as any, tenantUser)
      ).rejects.toThrow('Employee certification not found');
      expect(prisma.employeeCertification.update).not.toHaveBeenCalled();
    });

    it('allows updating an in-tenant employee certification', async () => {
      prisma.employeeCertification.findUnique.mockResolvedValue({
        id: 'ec1',
        employee: { companyId: 'c1' },
      });
      prisma.employeeCertification.update.mockResolvedValue({ id: 'ec1' });

      await expect(
        service.updateEmployeeCertification('ec1', { status: 'EXPIRED' } as any, tenantUser)
      ).resolves.toEqual({ id: 'ec1' });
    });

    it('scopes expiring-certification queries to the caller company', async () => {
      prisma.employeeCertification.findMany.mockResolvedValue([]);
      await service.getExpiringCertifications(30, tenantUser);
      expect(prisma.employeeCertification.findMany.mock.calls[0][0].where.employee).toEqual({
        companyId: 'c1',
      });
    });

    it('scopes the certifications dashboard learner counts to the caller company', async () => {
      prisma.certification.count.mockResolvedValue(0);
      prisma.employeeCertification.count.mockResolvedValue(0);
      await service.getDashboardStats(tenantUser);
      for (const call of prisma.employeeCertification.count.mock.calls) {
        expect(call[0].where.employee).toEqual({ companyId: 'c1' });
      }
    });
  });
});
