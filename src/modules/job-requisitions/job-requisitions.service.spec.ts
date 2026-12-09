import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RequisitionStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JobRequisitionsService } from './job-requisitions.service';
import { ManpowerPlanningService } from '../manpower-planning/manpower-planning.service';
import { AdminConfigService } from '../admin-config/admin-config.service';

describe('JobRequisitionsService', () => {
  let service: JobRequisitionsService;

  const prisma = {
    company: {
      findUnique: jest.fn(),
    },
    jobRequisition: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  const manpowerPlanningService = {
    validateRequisitionAgainstPlan: jest.fn(),
  };

  const adminConfigService = {
    getNumberingSchemes: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    manpowerPlanningService.validateRequisitionAgainstPlan.mockResolvedValue({
      isValid: true,
      message: 'valid',
      planId: 'plan-1',
    });
    adminConfigService.getNumberingSchemes.mockResolvedValue({});
    prisma.company.findUnique.mockResolvedValue({ code: 'ACME' });
    prisma.jobRequisition.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JobRequisitionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ManpowerPlanningService, useValue: manpowerPlanningService },
        { provide: AdminConfigService, useValue: adminConfigService },
      ],
    }).compile();

    service = module.get<JobRequisitionsService>(JobRequisitionsService);
  });

  it('creates draft requisition with validation metadata', async () => {
    prisma.jobRequisition.create.mockResolvedValue({ id: 'req-1' });

    await expect(
      service.create('emp-1', {
        title: 'Senior Engineer',
        description: 'Build APIs',
        companyId: 'c1',
        departmentId: 'd1',
        locationId: 'l1',
        minSalary: 1000,
        maxSalary: 2000,
        requisitionType: 'NEW_POSITION',
      } as any)
    ).resolves.toEqual({ id: 'req-1' });

    const createData = prisma.jobRequisition.create.mock.calls[0][0].data;
    expect(createData.status).toBe(RequisitionStatus.DRAFT);
    expect(createData.budgetValidationStatus).toBe('VALID');
    expect(createData.manpowerPlanId).toBe('plan-1');
  });

  it('finds one requisition or throws not found', async () => {
    prisma.jobRequisition.findUnique
      .mockResolvedValueOnce({ id: 'req-1' })
      .mockResolvedValueOnce(null);

    await expect(service.findOne('req-1')).resolves.toEqual({ id: 'req-1' });
    await expect(service.findOne('missing')).rejects.toThrow(
      new NotFoundException('Job requisition not found')
    );
  });

  it('submits draft requisition for approval when validation passes', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.DRAFT,
      companyId: 'c1',
      departmentId: 'd1',
      positions: 2,
      maxSalary: 3000,
      targetJoinDate: null,
      manpowerPlanId: null,
    } as any);
    prisma.jobRequisition.update.mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
    });

    await expect(service.submitForApproval('req-1')).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
    });
  });

  it('blocks submit when validation fails', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.DRAFT,
      companyId: 'c1',
      departmentId: 'd1',
      positions: 2,
      maxSalary: 3000,
      targetJoinDate: null,
      manpowerPlanId: null,
    });
    manpowerPlanningService.validateRequisitionAgainstPlan.mockResolvedValue({
      isValid: false,
      message: 'no budget',
      planId: null,
    });

    await expect(service.submitForApproval('req-1')).rejects.toThrow(
      new BadRequestException('Manpower/budget validation failed: no budget')
    );
  });

  it('approves pending requisition step-by-step', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
      workflow: {
        currentStep: 'MANAGER',
        steps: [
          { type: 'MANAGER', status: 'PENDING' },
          { type: 'HR', status: 'PENDING' },
          { type: 'FINANCE', status: 'PENDING' },
          { type: 'FINAL', status: 'PENDING' },
        ],
      },
      approverId: null,
      approvedAt: null,
    } as any);
    prisma.jobRequisition.update.mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
    });

    await expect(service.approve('req-1', 'approver-1')).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
    });
  });

  it('forbids the requester from approving their own requisition', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
      requesterId: 'emp-1',
      workflow: {
        currentStep: 'MANAGER',
        steps: [{ type: 'MANAGER', status: 'PENDING' }],
      },
      approverId: null,
      approvedAt: null,
    } as any);

    await expect(
      service.approve('req-1', 'emp-1', undefined, undefined, {
        employee: { id: 'emp-1' },
        role: { code: 'MANAGER' },
      } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.jobRequisition.update).not.toHaveBeenCalled();
  });

  it('forbids a role that does not match the approval step', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
      requesterId: 'emp-9',
      workflow: {
        currentStep: 'FINANCE',
        steps: [
          { type: 'MANAGER', status: 'APPROVED' },
          { type: 'HR', status: 'APPROVED' },
          { type: 'FINANCE', status: 'PENDING' },
          { type: 'FINAL', status: 'PENDING' },
        ],
      },
      approverId: null,
      approvedAt: null,
    } as any);

    await expect(
      service.approve('req-1', 'emp-2', 'FINANCE', undefined, {
        employee: { id: 'emp-2' },
        role: { code: 'MANAGER' },
      } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.jobRequisition.update).not.toHaveBeenCalled();
  });

  it('rejects pending requisition', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
      workflow: {
        currentStep: 'MANAGER',
        steps: [
          { type: 'MANAGER', status: 'PENDING' },
          { type: 'HR', status: 'PENDING' },
          { type: 'FINANCE', status: 'PENDING' },
          { type: 'FINAL', status: 'PENDING' },
        ],
      },
    } as any);
    prisma.jobRequisition.update.mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.CANCELLED,
    });

    await expect(service.reject('req-1', 'No budget')).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.CANCELLED,
    });
  });

  it('closes and puts requisitions on hold', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'req-1' } as any);
    prisma.jobRequisition.update
      .mockResolvedValueOnce({ id: 'req-1', status: RequisitionStatus.CLOSED })
      .mockResolvedValueOnce({ id: 'req-1', status: RequisitionStatus.ON_HOLD });

    await expect(service.close('req-1')).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.CLOSED,
    });
    await expect(service.hold('req-1')).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.ON_HOLD,
    });
  });

  it('sends a pending requisition back to draft', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.PENDING_APPROVAL,
      requesterId: 'requester-1',
      workflow: {
        currentStep: 'HR',
        steps: [
          { type: 'MANAGER', status: 'APPROVED' },
          { type: 'HR', status: 'PENDING' },
        ],
      },
    } as any);
    prisma.jobRequisition.update.mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.DRAFT,
    });

    await expect(
      service.sendBack('req-1', 'Add the leaver name', 'approver-1', {
        role: { code: 'HR_ADMIN' },
      } as any)
    ).resolves.toEqual({
      id: 'req-1',
      status: RequisitionStatus.DRAFT,
    });
    expect(prisma.jobRequisition.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: RequisitionStatus.DRAFT }),
      })
    );
  });

  it('refuses to resume a requisition that is not on hold', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'req-1',
      status: RequisitionStatus.OPEN,
    } as any);

    await expect(service.resume('req-1')).rejects.toThrow(BadRequestException);
  });
});
