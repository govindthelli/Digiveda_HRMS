import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ClearanceStatus } from '@prisma/client';
import { AdvancesController } from './advances/advances.controller';
import { AlumniService } from './alumni/alumni.service';
import { AuditLogsService } from './audit-logs/audit-logs.service';
import { CompaniesService } from './companies/companies.service';
import { ExitClearancesService } from './exit-clearances/exit-clearances.service';
import { HolidaysService } from './holidays/holidays.service';
import { InterviewsService } from './interviews/interviews.service';
import { JobApplicationsService } from './job-applications/job-applications.service';
import { OnboardingTemplatesService } from './onboarding-templates/onboarding-templates.service';
import { PipService } from './pip/pip.service';
import { RegularizationsService } from './regularizations/regularizations.service';

describe('service behavior coverage', () => {
  it('AlumniService rejects alumni creation unless the resignation is accepted', async () => {
    const prisma = {
      resignation: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'res-1',
          employeeId: 'emp-1',
          status: 'PENDING',
          employee: { workEmail: 'work@example.com', personalEmail: null },
          exitInterview: null,
        }),
      },
    };
    const service = new AlumniService(prisma as any, {} as any);

    await expect(service.create({ resignationId: 'res-1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('AuditLogsService persists audit entries through the transaction-scope bypass', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'log-1' });
    const prisma = {
      runOutsideTransactionScope: jest.fn((callback: () => Promise<unknown>) => callback()),
      auditLog: {
        create,
      },
    };
    const service = new AuditLogsService(prisma as any);

    await service.create({
      action: 'PASSWORD_CHANGE',
      module: 'users',
      userId: 'user-1',
      companyId: 'company-1',
    });

    expect(prisma.runOutsideTransactionScope).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PASSWORD_CHANGE',
          module: 'users',
          userId: 'user-1',
        }),
      })
    );
  });

  it('CompaniesService returns an empty result when tenant enforcement yields no accessible companies', async () => {
    const prisma = {
      company: {
        findMany: jest.fn(),
      },
    };
    const tenantMiddleware = {
      getContext: jest.fn().mockReturnValue({
        isSuperAdmin: false,
        accessibleCompanyIds: [],
      }),
    };
    const service = new CompaniesService(prisma as any, tenantMiddleware as any);

    await expect(service.findAll()).resolves.toEqual([]);
    expect(prisma.company.findMany).not.toHaveBeenCalled();
  });

  it('HolidaysService rejects optional-holiday selection for non-optional holidays', async () => {
    const prisma = {
      holiday: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'holiday-1',
          isOptional: false,
          date: new Date('2026-01-26'),
          companyId: 'company-1',
        }),
      },
    };
    const service = new HolidaysService(prisma as any);

    await expect(service.selectOptionalHoliday('holiday-1', 'employee-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('InterviewsService rejects creation when the application does not exist', async () => {
    const prisma = {
      jobApplication: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const service = new InterviewsService(prisma as any, {} as any);

    await expect(
      service.create(
        {
          applicationId: 'application-1',
          interviewerId: 'employee-2',
          round: 1,
          scheduledAt: '2026-05-01T10:00:00.000Z',
        } as any,
        { role: { code: 'SUPER_ADMIN' } } as any
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('JobApplicationsService rejects duplicate applications for the same candidate and requisition', async () => {
    const prisma = {
      jobRequisition: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'req-1',
          title: 'Software Engineer',
          requisitionCode: 'REQ-1',
          status: 'OPEN',
          postingData: null,
        }),
      },
      jobApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'existing-application' }),
      },
    };
    const service = new JobApplicationsService(prisma as any, {} as any);

    await expect(
      service.create({ requisitionId: 'req-1', candidateId: 'candidate-1' } as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('OnboardingTemplatesService resets existing defaults when a new default template is created', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const create = jest.fn();
    const createdTemplate = { id: 'template-1', isDefault: true, tasks: [] };
    const prisma = {
      onboardingTemplate: {
        updateMany,
        create,
      },
      $transaction: jest.fn().mockImplementation(async (operations: Array<Promise<unknown>>) => {
        await Promise.allSettled(operations);
        return [{ count: 1 }, createdTemplate];
      }),
    };
    const service = new OnboardingTemplatesService(prisma as any);

    await expect(
      service.create({ name: 'Default Template', companyId: 'company-1', isDefault: true } as any)
    ).resolves.toEqual(createdTemplate);
    expect(updateMany).toHaveBeenCalledWith({
      where: { isDefault: true },
      data: { isDefault: false },
    });
  });

  it('RegularizationsService rejects duplicate regularization requests for the same employee and date', async () => {
    const prisma = {
      attendanceRegularization: {
        findFirst: jest.fn().mockResolvedValue({ id: 'existing-regularization' }),
      },
    };
    const service = new RegularizationsService(prisma as any);

    await expect(
      service.create({ employeeId: 'employee-1', date: '2026-03-01' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ExitClearancesService summarizes clearance progress across statuses', async () => {
    const prisma = {
      resignation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'resignation-1', employee: { companyId: 'company-1' } }),
      },
      exitClearance: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { status: ClearanceStatus.CLEARED },
            { status: ClearanceStatus.PENDING },
            { status: ClearanceStatus.IN_PROGRESS },
            { status: ClearanceStatus.CLEARED },
          ]),
      },
    };
    const service = new ExitClearancesService(prisma as any);

    await expect(service.getClearanceSummary('resignation-1')).resolves.toEqual({
      total: 4,
      cleared: 2,
      pending: 1,
      inProgress: 1,
      isComplete: false,
      percentage: 50,
    });
  });

  it('PipService rejects plans whose end date is not after the start date', async () => {
    const service = new PipService({} as any);

    await expect(
      service.create('manager-1', null, {
        employeeId: 'employee-1',
        reason: 'Performance gap',
        improvementAreas: ['Delivery'],
        supportPlan: 'Weekly coaching',
        checkInFrequency: 'WEEKLY',
        startDate: '2026-03-10',
        endDate: '2026-03-10',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
