import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ApplicationStage, ClearanceStatus, PIPStatus } from '@prisma/client';
import { AlumniService } from '../../modules/alumni/alumni.service';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';
import { CompaniesService } from '../../modules/companies/companies.service';
import { ExitClearancesService } from '../../modules/exit-clearances/exit-clearances.service';
import { HolidaysService } from '../../modules/holidays/holidays.service';
import { InterviewsService } from '../../modules/interviews/interviews.service';
import { JobApplicationsService } from '../../modules/job-applications/job-applications.service';
import { OnboardingTemplatesService } from '../../modules/onboarding-templates/onboarding-templates.service';
import { PipService } from '../../modules/pip/pip.service';
import { RegularizationsService } from '../../modules/regularizations/regularizations.service';

describe('Phase 2 Service Contracts', () => {
  describe('AlumniService', () => {
    let prisma: any;
    let notificationsService: any;
    let service: AlumniService;

    beforeEach(() => {
      prisma = {
        resignation: { findUnique: jest.fn() },
        alumniProfile: { upsert: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        alumniCommunication: { create: jest.fn(), findMany: jest.fn() },
      };
      notificationsService = {
        sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 1, smsSent: 0 }),
      };
      service = new AlumniService(prisma, notificationsService);
    });

    it('creates alumni profiles from accepted resignations with resolved defaults', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        status: 'ACCEPTED',
        employeeId: 'emp-1',
        employee: {
          id: 'emp-1',
          workEmail: 'work@example.com',
          personalEmail: 'personal@example.com',
        },
        exitInterview: { isRehireEligible: false },
      });
      prisma.alumniProfile.upsert.mockResolvedValue({ id: 'alumni-1' });

      await expect(service.create({ resignationId: 'res-1' } as any)).resolves.toEqual({
        id: 'alumni-1',
      });
      expect(prisma.alumniProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { resignationId: 'res-1' },
          create: expect.objectContaining({
            employeeId: 'emp-1',
            communicationEmail: 'work@example.com',
            networkOptIn: true,
            rehireEligible: false,
          }),
        })
      );
    });

    it('rejects alumni creation when the resignation is not accepted', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        status: 'PENDING',
        employee: { workEmail: 'work@example.com', personalEmail: 'personal@example.com' },
      });

      await expect(service.create({ resignationId: 'res-1' } as any)).rejects.toBeInstanceOf(
        BadRequestException
      );
    });

    it('blocks outbound communications when alumni members opted out', async () => {
      prisma.alumniProfile.findUnique.mockResolvedValue({
        id: 'alumni-1',
        networkOptIn: false,
        resignation: {
          employee: {
            workEmail: 'work@example.com',
            personalEmail: null,
            mobileWork: '+911234567890',
            mobilePersonal: null,
          },
        },
      });

      await expect(
        service.sendCommunication('alumni-1', { subject: 'Hello', message: 'Welcome back' } as any)
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(notificationsService.sendSystemNotification).not.toHaveBeenCalled();
    });
  });

  describe('AuditLogsService', () => {
    let prisma: any;
    let service: AuditLogsService;

    beforeEach(() => {
      prisma = {
        runOutsideTransactionScope: jest.fn(async (callback: () => Promise<unknown>) => callback()),
        auditLog: {
          create: jest.fn(),
          count: jest.fn(),
          findFirst: jest.fn(),
          groupBy: jest.fn(),
        },
        $queryRaw: jest.fn(),
      };
      service = new AuditLogsService(prisma);
    });

    it('creates immutable audit log rows outside active transactions', async () => {
      prisma.auditLog.create.mockResolvedValue({ id: 'log-1' });

      await expect(
        service.create({
          companyId: 'company-1',
          userId: 'user-1',
          action: 'UPDATED',
          module: 'EMPLOYEES',
        })
      ).resolves.toEqual({ id: 'log-1' });
      expect(prisma.runOutsideTransactionScope).toHaveBeenCalledTimes(1);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            companyId: 'company-1',
            userId: 'user-1',
            action: 'UPDATED',
            module: 'EMPLOYEES',
          }),
        })
      );
    });

    it('builds grouped audit reports with a day-level timeline', async () => {
      prisma.auditLog.count.mockResolvedValue(3);
      prisma.auditLog.groupBy
        .mockResolvedValueOnce([{ module: 'EMPLOYEES', _count: { id: 2 } }])
        .mockResolvedValueOnce([{ action: 'UPDATED', _count: { id: 2 } }])
        .mockResolvedValueOnce([{ userId: 'user-1', _count: { id: 2 } }]);
      // Daily timeline is now a bounded, parameterized $queryRaw (DATE_TRUNC by day).
      prisma.$queryRaw.mockResolvedValue([
        { date: new Date('2026-03-01T00:00:00.000Z'), count: BigInt(3) },
      ]);

      const report = await service.getAuditReport({ companyId: 'company-1' });

      expect(report.totalEvents).toBe(3);
      expect(report.byModule).toEqual([{ module: 'EMPLOYEES', count: 2 }]);
      expect(report.timeline).toEqual([{ date: '2026-03-01', count: 3 }]);
    });

    it('keeps retention execution in dry-run mode and clamps unsafe retention periods', async () => {
      prisma.auditLog.count.mockResolvedValue(4);

      const result = await service.applyRetentionPolicy({
        companyId: 'company-1',
        retentionDays: 10,
      });

      expect(result).toEqual(
        expect.objectContaining({
          companyId: 'company-1',
          retentionDays: 2555,
          dryRun: true,
          action: 'dry-run',
          purgeCandidateCount: 4,
          deletedCount: 0,
          immutableAuditLog: true,
        })
      );
    });
  });

  describe('CompaniesService', () => {
    let prisma: any;
    let tenantMiddleware: any;
    let service: CompaniesService;

    beforeEach(() => {
      prisma = {
        company: {
          findUnique: jest.fn(),
          create: jest.fn(),
        },
      };
      tenantMiddleware = {
        getContext: jest.fn(),
      };
      service = new CompaniesService(prisma, tenantMiddleware);
    });

    it('creates companies with normalized business identifiers', async () => {
      tenantMiddleware.getContext.mockReturnValue(undefined);
      prisma.company.findUnique.mockResolvedValueOnce(null);
      prisma.company.create.mockResolvedValue({ id: 'company-1' });

      await expect(
        service.create({
          name: ' Acme India ',
          code: ' acm ',
          legalName: ' Acme Legal ',
          email: 'Info@Example.com ',
          currency: 'usd',
          timezone: 'Asia/Kolkata',
          fiscalYearStart: 4,
          dateFormat: 'DD/MM/YYYY',
        } as any)
      ).resolves.toEqual({ id: 'company-1' });
      expect(prisma.company.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Acme India',
            code: 'ACM',
            legalName: 'Acme Legal',
            email: 'info@example.com',
            currency: 'USD',
          }),
        })
      );
    });

    it('rejects duplicate company codes', async () => {
      prisma.company.findUnique.mockResolvedValue({ id: 'existing-company' });

      await expect(
        service.create({
          name: 'Acme India',
          code: 'ACM',
          currency: 'USD',
          timezone: 'Asia/Kolkata',
          fiscalYearStart: 4,
          dateFormat: 'DD/MM/YYYY',
        } as any)
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('blocks tenant access to companies outside the accessible company scope', async () => {
      tenantMiddleware.getContext.mockReturnValue({
        accessibleCompanyIds: ['company-1'],
        homeCompanyId: 'company-1',
      });

      await expect(service.findOne('company-2')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.company.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('ExitClearancesService', () => {
    let prisma: any;
    let service: ExitClearancesService;

    beforeEach(() => {
      prisma = {
        exitClearance: {
          findMany: jest.fn(),
          count: jest.fn(),
          findUnique: jest.fn(),
          update: jest.fn(),
        },
      };
      service = new ExitClearancesService(prisma);
    });

    it('updates clearance completion with resolver metadata for cleared items', async () => {
      prisma.exitClearance.findUnique.mockResolvedValue({
        id: 'clearance-1',
        status: ClearanceStatus.PENDING,
        resignation: { employee: { id: 'emp-1' } },
      });
      prisma.exitClearance.update.mockResolvedValue({ id: 'clearance-1', status: 'CLEARED' });

      await expect(
        service.updateStatus(
          'clearance-1',
          { status: ClearanceStatus.CLEARED, remarks: 'Recovered asset' } as any,
          'manager-1'
        )
      ).resolves.toEqual({ id: 'clearance-1', status: 'CLEARED' });
      expect(prisma.exitClearance.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'clearance-1' },
          data: expect.objectContaining({
            status: ClearanceStatus.CLEARED,
            clearedById: 'manager-1',
            clearedAt: expect.any(Date),
          }),
        })
      );
    });

    it('throws when the target clearance record does not exist', async () => {
      prisma.exitClearance.findUnique.mockResolvedValue(null);

      await expect(service.findOne('missing-clearance')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('applies list filters when querying exit clearances', async () => {
      prisma.exitClearance.findMany.mockResolvedValue([{ id: 'clearance-1' }]);
      prisma.exitClearance.count.mockResolvedValue(1);

      const result = await service.findAll({
        status: ClearanceStatus.PENDING,
        department: 'IT' as any,
        resignationId: 'res-1',
        skip: 10,
        take: 5,
      });

      expect(result.total).toBe(1);
      expect(prisma.exitClearance.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: ClearanceStatus.PENDING,
            department: 'IT',
            resignationId: 'res-1',
          }),
          skip: 10,
          take: 5,
        })
      );
    });
  });

  describe('HolidaysService', () => {
    let prisma: any;
    let service: HolidaysService;

    beforeEach(() => {
      prisma = {
        holiday: {
          findMany: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
        },
        optionalHolidaySelection: {
          findUnique: jest.fn(),
          count: jest.fn(),
          create: jest.fn(),
        },
      };
      service = new HolidaysService(prisma);
    });

    it('returns company holidays filtered by year and location scope', async () => {
      prisma.holiday.findMany.mockResolvedValue([{ id: 'holiday-1' }]);

      await expect(service.findAll('company-1', 2026, 'loc-1')).resolves.toEqual([
        { id: 'holiday-1' },
      ]);
      expect(prisma.holiday.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            isActive: true,
            date: expect.objectContaining({
              gte: new Date('2026-01-01'),
              lte: new Date('2026-12-31'),
            }),
            OR: [
              { locationId: 'loc-1' },
              { locationHolidays: { some: { locationId: 'loc-1' } } },
              { locationId: null, locationHolidays: { none: {} } },
            ],
          }),
        })
      );
    });

    it('creates optional holiday selections when the yearly quota allows it', async () => {
      prisma.holiday.findUnique.mockResolvedValue({
        id: 'holiday-1',
        companyId: 'company-1',
        isOptional: true,
        date: new Date('2026-08-15T00:00:00.000Z'),
        maxOptionalSelectionsPerEmployee: 2,
        optionalLimit: null,
      });
      prisma.optionalHolidaySelection.findUnique.mockResolvedValue(null);
      prisma.optionalHolidaySelection.count.mockResolvedValue(1);
      prisma.optionalHolidaySelection.create.mockResolvedValue({ id: 'selection-1' });

      await expect(service.selectOptionalHoliday('holiday-1', 'emp-1')).resolves.toEqual({
        id: 'selection-1',
      });
      expect(prisma.optionalHolidaySelection.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            holidayId: 'holiday-1',
            employeeId: 'emp-1',
            year: 2026,
          },
        })
      );
    });

    it('rejects optional holiday selections once the yearly quota is exhausted', async () => {
      prisma.holiday.findUnique.mockResolvedValue({
        id: 'holiday-1',
        companyId: 'company-1',
        isOptional: true,
        date: new Date('2026-08-15T00:00:00.000Z'),
        maxOptionalSelectionsPerEmployee: 1,
        optionalLimit: null,
      });
      prisma.optionalHolidaySelection.findUnique.mockResolvedValue(null);
      prisma.optionalHolidaySelection.count.mockResolvedValue(1);

      await expect(service.selectOptionalHoliday('holiday-1', 'emp-1')).rejects.toBeInstanceOf(
        BadRequestException
      );
    });
  });

  describe('JobApplicationsService', () => {
    let prisma: any;
    let notificationsService: any;
    let service: JobApplicationsService;

    beforeEach(() => {
      prisma = {
        jobRequisition: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        jobApplication: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
        },
        recruitmentStageConfig: {
          findMany: jest.fn(),
          deleteMany: jest.fn(),
          createMany: jest.fn(),
        },
        interview: {
          findMany: jest.fn(),
        },
        $transaction: jest.fn(async (callbackOrQueries: unknown) => {
          if (typeof callbackOrQueries === 'function') {
            return (callbackOrQueries as (tx: any) => Promise<unknown>)(prisma);
          }
          return Promise.all(callbackOrQueries as Promise<unknown>[]);
        }),
      };
      notificationsService = {
        sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 1 }),
      };
      service = new JobApplicationsService(prisma, notificationsService);
    });

    it('creates new applications and sends candidate acknowledgements', async () => {
      prisma.jobRequisition.findUnique.mockResolvedValue({
        id: 'req-1',
        title: 'Engineer',
        requisitionCode: 'REQ-1',
        status: 'OPEN',
        postingData: {},
      });
      prisma.jobApplication.findUnique.mockResolvedValue(null);
      prisma.jobApplication.create.mockResolvedValue({
        id: 'app-1',
        stage: 'APPLIED',
        status: 'ACTIVE',
        candidate: {
          id: 'cand-1',
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'jane@example.com',
        },
        requisition: {
          id: 'req-1',
          title: 'Engineer',
          requisitionCode: 'REQ-1',
          companyId: 'company-1',
        },
      });

      const result = await service.create({
        candidateId: 'cand-1',
        requisitionId: 'req-1',
      } as any);

      expect(result.id).toBe('app-1');
      expect(prisma.jobApplication.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            candidateId: 'cand-1',
            requisitionId: 'req-1',
            stage: 'APPLIED',
            status: 'ACTIVE',
          }),
        })
      );
      expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'company-1',
          emailRecipients: ['jane@example.com'],
        })
      );
    });

    it('rejects duplicate applications for the same candidate and requisition', async () => {
      prisma.jobRequisition.findUnique.mockResolvedValue({
        id: 'req-1',
        title: 'Engineer',
        requisitionCode: 'REQ-1',
        status: 'OPEN',
        postingData: {},
      });
      prisma.jobApplication.findUnique.mockResolvedValue({ id: 'app-existing' });

      await expect(
        service.create({
          candidateId: 'cand-1',
          requisitionId: 'req-1',
        } as any)
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('enforces configured recruitment stages before advancing applications', async () => {
      prisma.jobApplication.findUnique.mockResolvedValue({
        id: 'app-1',
        status: 'ACTIVE',
        stage: 'APPLIED',
        remarks: null,
        stageHistory: [],
        hiredAt: null,
        rejectedAt: null,
        candidate: {},
        requisition: { companyId: 'company-1' },
        interviews: [],
        assessments: [],
        offer: null,
      });
      prisma.recruitmentStageConfig.findMany.mockResolvedValue([{ stageCode: 'SCREENING' }]);

      await expect(
        service.updateStage('app-1', { stage: ApplicationStage.HIRED } as any)
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('InterviewsService', () => {
    let prisma: any;
    let notificationsService: any;
    let service: InterviewsService;
    const selfActor = {
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-1', companyId: 'company-1' },
      companyId: 'company-1',
    } as any;

    beforeEach(() => {
      prisma = {
        employee: { findUnique: jest.fn(), findMany: jest.fn() },
        interview: {
          findMany: jest.fn(),
          findUnique: jest.fn(),
          update: jest.fn(),
          groupBy: jest.fn(),
          create: jest.fn(),
          findFirst: jest.fn(),
        },
        integrationConfig: { findFirst: jest.fn() },
      };
      notificationsService = {
        sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 1 }),
      };
      service = new InterviewsService(prisma, notificationsService);
    });

    it('returns busy slots for the requesting interviewer within the allowed company scope', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
      prisma.interview.findMany.mockResolvedValue([
        {
          id: 'int-1',
          scheduledAt: new Date('2026-04-10T10:00:00.000Z'),
          durationMinutes: 60,
          round: 'TECHNICAL',
        },
      ]);

      const result = await service.getInterviewerAvailability(
        'emp-1',
        '2026-04-10',
        '2026-04-11',
        selfActor
      );

      expect(result.interviewerId).toBe('emp-1');
      expect(result.busySlots).toHaveLength(1);
      expect(prisma.interview.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            interviewerId: 'emp-1',
          }),
        })
      );
    });

    it('rejects invalid interviewer availability windows', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

      await expect(
        service.getInterviewerAvailability('emp-1', '2026-04-11', '2026-04-10', selfActor)
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('blocks non-manager employees from viewing another interviewer availability', async () => {
      await expect(
        service.getInterviewerAvailability('emp-2', '2026-04-10', '2026-04-11', selfActor)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.employee.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('RegularizationsService', () => {
    let prisma: any;
    let service: RegularizationsService;

    beforeEach(() => {
      prisma = {
        attendanceRegularization: {
          findFirst: jest.fn(),
          count: jest.fn(),
          create: jest.fn(),
          findUnique: jest.fn(),
          update: jest.fn(),
          findMany: jest.fn(),
        },
        attendancePolicy: { findUnique: jest.fn() },
        attendanceAlert: { create: jest.fn() },
        employee: { findUnique: jest.fn(), findMany: jest.fn() },
        auditLog: { create: jest.fn() },
        attendance: { findMany: jest.fn(), upsert: jest.fn() },
        $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) => callback(prisma)),
      };
      service = new RegularizationsService(prisma);
    });

    it('auto-rejects regularizations when monthly limits are exhausted and policy requires it', async () => {
      prisma.attendanceRegularization.findFirst.mockResolvedValue(null);
      prisma.employee.findUnique
        .mockResolvedValueOnce({
          id: 'emp-1',
          companyId: 'company-1',
          firstName: 'Jane',
          lastName: 'Doe',
        })
        .mockResolvedValueOnce({
          userId: 'user-1',
          companyId: 'company-1',
        });
      prisma.attendancePolicy.findUnique.mockResolvedValue({
        regularizationMonthlyLimit: 1,
        regularizationAutoRejectBeyondLimit: true,
      });
      prisma.attendanceRegularization.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      prisma.attendanceRegularization.create.mockResolvedValue({
        id: 'reg-1',
        status: 'REJECTED',
        type: 'MISSED_PUNCH',
        date: new Date('2026-04-10T00:00:00.000Z'),
        autoRejected: true,
      });

      const result = await service.create({
        employeeId: 'emp-1',
        date: '2026-04-10',
        type: 'MISSED_PUNCH',
        reasonCategory: 'FORGOT',
        reason: 'Forgot to check in',
      } as any);

      expect(result.status).toBe('REJECTED');
      expect(result.autoRejected).toBe(true);
      expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            companyId: 'company-1',
            employeeId: 'emp-1',
            alertType: 'LIMIT_EXHAUSTED',
          }),
        })
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            module: 'attendance_regularizations',
            entityId: 'reg-1',
          }),
        })
      );
    });

    it('rejects duplicate regularization requests for the same employee and day', async () => {
      prisma.attendanceRegularization.findFirst.mockResolvedValue({
        id: 'existing-regularization',
      });

      await expect(
        service.create({
          employeeId: 'emp-1',
          date: '2026-04-10',
          type: 'MISSED_PUNCH',
          reasonCategory: 'FORGOT',
          reason: 'Forgot to check in',
        } as any)
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('prevents employees from cancelling someone else regularization request', async () => {
      prisma.attendanceRegularization.findUnique.mockResolvedValue({
        id: 'reg-1',
        employeeId: 'emp-1',
        status: 'PENDING',
        employee: { id: 'emp-1' },
        approver: null,
      });

      await expect(service.cancel('reg-1', 'emp-2')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('OnboardingTemplatesService', () => {
    let prisma: any;
    let service: OnboardingTemplatesService;

    beforeEach(() => {
      prisma = {
        onboardingTemplate: {
          updateMany: jest.fn(),
          create: jest.fn(),
          findUnique: jest.fn(),
          update: jest.fn(),
          delete: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          findFirst: jest.fn(),
        },
        onboardingTemplateTask: {
          findFirst: jest.fn(),
          delete: jest.fn(),
          deleteMany: jest.fn(),
          create: jest.fn(),
        },
        $transaction: jest.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
      };
      service = new OnboardingTemplatesService(prisma);
    });

    it('creates default templates while clearing the previous default flag and preserving task order', async () => {
      prisma.onboardingTemplate.updateMany.mockResolvedValue({ count: 1 });
      prisma.onboardingTemplate.create.mockResolvedValue({
        id: 'template-1',
        tasks: [{ title: 'Account setup', displayOrder: 0 }],
      });

      const result = await service.create({
        name: 'Default Engineering Template',
        isDefault: true,
        tasks: [{ title: 'Account setup' }],
      } as any);

      expect(result.id).toBe('template-1');
      expect(prisma.onboardingTemplate.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isDefault: true },
          data: { isDefault: false },
        })
      );
      expect(prisma.onboardingTemplate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isDefault: true,
            tasks: {
              create: [expect.objectContaining({ title: 'Account setup', displayOrder: 0 })],
            },
          }),
        })
      );
    });

    it('rejects deleting tasks that do not belong to the template', async () => {
      prisma.onboardingTemplateTask.findFirst.mockResolvedValue(null);

      await expect(service.removeTask('template-1', 'task-1')).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('selects the most specific template match before using fallbacks', async () => {
      prisma.onboardingTemplate.findFirst.mockResolvedValue({
        id: 'template-exact',
        tasks: [],
      });

      const result = await service.findBestMatch('dept-1', 'designation-1');

      expect(result).toEqual({ id: 'template-exact', tasks: [] });
      expect(prisma.onboardingTemplate.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            departmentId: 'dept-1',
            designationId: 'designation-1',
          }),
        })
      );
    });
  });

  describe('PipService', () => {
    let prisma: any;
    let service: PipService;

    beforeEach(() => {
      prisma = {
        pIP: {
          create: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          findUnique: jest.fn(),
          update: jest.fn(),
          groupBy: jest.fn(),
        },
        pIPCheckIn: {
          create: jest.fn(),
        },
        // SEC-M27: PipService.create now validates the target employee exists (and
        // belongs to the actor's company) before opening a plan.
        employee: {
          findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', companyId: 'company-1' }),
        },
        performanceReview: {
          findUnique: jest.fn(),
        },
      };
      service = new PipService(prisma);
    });

    it('creates active PIPs with normalized timelines and linked manager ownership', async () => {
      prisma.pIP.create.mockResolvedValue({ id: 'pip-1', status: PIPStatus.ACTIVE });

      await expect(
        service.create('manager-1', 'hr-1', {
          employeeId: 'emp-1',
          reason: 'Performance gap',
          improvementAreas: ['Delivery'],
          startDate: '2026-04-01',
          endDate: '2026-05-01',
        } as any)
      ).resolves.toEqual({ id: 'pip-1', status: PIPStatus.ACTIVE });
      expect(prisma.pIP.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'emp-1',
            managerId: 'manager-1',
            hrPartnerId: 'hr-1',
            status: PIPStatus.ACTIVE,
            startDate: new Date('2026-04-01'),
            currentEndDate: new Date('2026-05-01'),
          }),
        })
      );
    });

    it('rejects PIPs that have no improvement areas', async () => {
      await expect(
        service.create('manager-1', null, {
          employeeId: 'emp-1',
          reason: 'Performance gap',
          improvementAreas: [],
          startDate: '2026-04-01',
          endDate: '2026-05-01',
        } as any)
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('aggregates dashboard totals and completion rate by status', async () => {
      prisma.pIP.count.mockResolvedValue(5);
      prisma.pIP.groupBy.mockResolvedValue([
        { status: PIPStatus.ACTIVE, _count: 2 },
        { status: PIPStatus.PASSED, _count: 2 },
        { status: PIPStatus.FAILED, _count: 1 },
      ]);

      const dashboard = await service.getDashboardStats();

      expect(dashboard).toEqual({
        total: 5,
        byStatus: {
          [PIPStatus.ACTIVE]: 2,
          [PIPStatus.PASSED]: 2,
          [PIPStatus.FAILED]: 1,
        },
        totalPIPs: 5,
        activePIPs: 2,
        completionRate: 60,
      });
    });
  });
});
