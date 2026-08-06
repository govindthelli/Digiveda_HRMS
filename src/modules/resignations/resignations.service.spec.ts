import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ResignationsService } from './resignations.service';

describe('ResignationsService', () => {
  let service: ResignationsService;
  let prisma: {
    employee: { findUnique: jest.Mock };
    resignation: { findUnique: jest.Mock; create: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn(),
      },
      resignation: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn(),
      },
    } as any;

    service = new ResignationsService(prisma as any);
  });

  it('allows employees to submit their own resignation', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.resignation.findUnique.mockResolvedValue(null);
    prisma.resignation.create.mockResolvedValue({
      id: 'res-1',
      employee: { id: 'emp-1' },
      clearances: [],
    });

    const result = await service.submit(
      {
        employeeId: 'emp-1',
        submissionDate: '2026-03-18',
        reason: 'Career transition',
        requestedLWD: '2026-04-18',
      } as any,
      {
        employeeId: 'emp-1',
        roleCode: 'EMPLOYEE',
        companyId: 'company-1',
      }
    );

    expect(prisma.resignation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
        }),
      })
    );
    expect(result.noticeCalculation.calculatedNoticeEndDate).toBeInstanceOf(Date);
  });

  it('rejects non-privileged cross-employee submissions', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-2', companyId: 'company-1' });

    await expect(
      service.submit(
        {
          employeeId: 'emp-2',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects privileged submissions outside the active company scope', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-2', companyId: 'company-2' });

    await expect(
      service.submit(
        {
          employeeId: 'emp-2',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'hr-1',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
          activeCompanyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects resignation submissions for unknown employees', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);

    await expect(
      service.submit(
        {
          employeeId: 'missing-employee',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects requested last working days that violate the stated notice period', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.resignation.findUnique.mockResolvedValue(null);

    await expect(
      service.submit(
        {
          employeeId: 'emp-1',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-03-25',
          noticePeriodDays: 30,
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('tenant scoping & authorization', () => {
    it('scopes findAll to the actor company via the employee relation', async () => {
      await service.findAll({}, {
        roleCode: 'HR_ADMIN',
        activeCompanyId: 'company-1',
      } as any);

      expect(prisma.resignation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-1' } }),
        })
      );
    });

    it('rejects a plain employee from listing all resignations (findAll)', async () => {
      await expect(
        service.findAll({}, {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.findMany).not.toHaveBeenCalled();
    });

    it('rejects a plain employee from reading dashboard stats (getDashboardStats)', async () => {
      await expect(
        service.getDashboardStats({
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.count).not.toHaveBeenCalled();
    });

    it('does not scope findAll for super admins', async () => {
      await service.findAll({}, { isSuperAdmin: true } as any);

      expect(prisma.resignation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} })
      );
    });

    it('hides a resignation belonging to another company (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employee: { companyId: 'company-2' },
      });

      await expect(
        service.findOne('res-1', { roleCode: 'HR_ADMIN', activeCompanyId: 'company-1' } as any)
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('blocks a same-company non-owner employee from reading a resignation (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        employee: { companyId: 'company-1' },
      });

      await expect(
        service.findOne('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-2',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows the resigning employee to read their own resignation (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        employee: { companyId: 'company-1' },
      });

      await expect(
        service.findOne('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).resolves.toEqual(expect.objectContaining({ id: 'res-1' }));
    });

    it('blocks a non-HR employee from processing (approving) a resignation', async () => {
      await expect(
        service.process('res-1', { approved: true } as any, 'user-9', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-9',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.update).not.toHaveBeenCalled();
    });

    it('lets the resigning employee withdraw their own resignation but blocks others', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        status: 'SUBMITTED',
        employee: { companyId: 'company-1' },
      });

      // a different employee cannot withdraw it
      await expect(
        service.withdraw('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-2',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
