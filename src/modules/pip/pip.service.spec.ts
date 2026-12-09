import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PIPStatus } from '@prisma/client';
import { PipService } from './pip.service';

describe('PipService', () => {
  let prisma: any;
  let service: PipService;

  beforeEach(() => {
    prisma = {
      pIP: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
        findMany: jest.fn(),
      },
      pIPCheckIn: {
        create: jest.fn(),
      },
      pIPMidReview: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      pIPEscalation: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      performanceReview: {
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
    };

    service = new PipService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates an active PIP with normalized dates and manager ownership', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.pIP.create.mockResolvedValue({ id: 'pip-1', status: PIPStatus.ACTIVE });

    const result = await service.create('manager-1', 'hr-1', {
      employeeId: 'emp-1',
      reason: 'Performance gap',
      improvementAreas: ['Delivery quality'],
      supportPlan: 'Weekly coaching',
      startDate: '2026-04-01',
      endDate: '2026-05-01',
    } as any);

    expect(result).toEqual({ id: 'pip-1', status: PIPStatus.ACTIVE });
    expect(prisma.pIP.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
          managerId: 'manager-1',
          hrPartnerId: 'hr-1',
          status: PIPStatus.ACTIVE,
          startDate: new Date('2026-04-01'),
          originalEndDate: new Date('2026-05-01'),
          currentEndDate: new Date('2026-05-01'),
        }),
      })
    );
  });

  it('rejects PIP creation when no improvement areas are provided', async () => {
    await expect(
      service.create('manager-1', null, {
        employeeId: 'emp-1',
        reason: 'Performance gap',
        improvementAreas: [],
        startDate: '2026-04-01',
        endDate: '2026-05-01',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.pIP.create).not.toHaveBeenCalled();
  });

  it('enforces PIP reviewId to belong to the same employee', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.performanceReview.findUnique.mockResolvedValue({
      id: 'review-1',
      employeeId: 'other-employee',
    });

    await expect(
      service.create('manager-1', 'hr-1', {
        employeeId: 'emp-1',
        reason: 'Performance gap',
        improvementAreas: ['Delivery quality'],
        startDate: '2026-04-01',
        endDate: '2026-05-01',
        reviewId: 'review-1',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('SEC-M27: rejects PIP creation for a cross-tenant target employee', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-b' });

    await expect(
      service.create(
        'manager-1',
        'hr-1',
        {
          employeeId: 'emp-1',
          reason: 'Performance gap',
          improvementAreas: ['Delivery quality'],
          startDate: '2026-04-01',
          endDate: '2026-05-01',
        } as any,
        'company-a'
      )
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.pIP.create).not.toHaveBeenCalled();
  });

  it('updates PIP outcome only for terminal statuses', async () => {
    prisma.pIP.findUnique.mockResolvedValue({
      id: 'pip-1',
      employee: { id: 'emp-1' },
      checkIns: [],
    });
    prisma.pIP.update.mockResolvedValue({ id: 'pip-1', status: PIPStatus.PASSED });

    await expect(
      service.updateOutcome('pip-1', {
        status: PIPStatus.PASSED,
        outcome: 'Improved performance',
        outcomeNotes: 'Closed successfully',
      } as any)
    ).resolves.toEqual({ id: 'pip-1', status: PIPStatus.PASSED });

    expect(prisma.pIP.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pip-1' },
        data: expect.objectContaining({
          status: PIPStatus.PASSED,
          outcome: 'Improved performance',
          outcomeNotes: 'Closed successfully',
          outcomeDate: expect.any(Date),
        }),
      })
    );
  });

  it('rejects non-terminal outcome statuses', async () => {
    prisma.pIP.findUnique.mockResolvedValue({
      id: 'pip-1',
      employee: { id: 'emp-1' },
      checkIns: [],
    });

    await expect(
      service.updateOutcome('pip-1', {
        status: PIPStatus.ACTIVE,
        outcome: 'Still ongoing',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.pIP.update).not.toHaveBeenCalled();
  });

  it('creates distinct mid-PIP review gates', async () => {
    prisma.pIP.findUnique.mockResolvedValue({
      id: 'pip-1',
      employee: { id: 'emp-1' },
      startDate: new Date('2026-04-01'),
      currentEndDate: new Date('2026-05-01'),
      checkIns: [],
      midReviews: [],
      escalations: [],
    });
    prisma.pIPMidReview.create.mockResolvedValue({ id: 'mid-1', status: 'SCHEDULED' });

    await expect(
      service.createMidReview('pip-1', 'manager-1', {
        reviewDate: '2026-04-15',
        progressSummary: 'Checkpoint',
      } as any)
    ).resolves.toEqual({ id: 'mid-1', status: 'SCHEDULED' });

    expect(prisma.pIPMidReview.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        pipId: 'pip-1',
        conductedById: 'manager-1',
        status: 'SCHEDULED',
      }),
    });
  });

  it('injects tenant scope through the employee relation in findAll', async () => {
    prisma.pIP.findMany.mockResolvedValue([]);
    prisma.pIP.count.mockResolvedValue(0);

    await service.findAll({ companyId: 'company-a' });

    expect(prisma.pIP.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('filters findAll by authorization TEAM scope', async () => {
    const authorization = {
      scopeWhere: jest.fn().mockResolvedValue({ companyId: 'company-a', employeeIds: ['emp-1'] }),
    };
    service = new PipService(prisma, undefined, undefined, authorization as any);
    prisma.pIP.findMany.mockResolvedValue([]);
    prisma.pIP.count.mockResolvedValue(0);

    await service.findAll({
      companyId: 'company-a',
      actor: { id: 'u1', permissions: ['performance.pip.read'] } as any,
    });

    expect(authorization.scopeWhere).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }),
      'performance.pip.read'
    );
    expect(prisma.pIP.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: { in: ['emp-1'] },
          employee: { companyId: 'company-a' },
        }),
      })
    );
  });

  it('hides cross-tenant PIPs in findOne (no existence leak)', async () => {
    prisma.pIP.findUnique.mockResolvedValue({
      id: 'pip-1',
      employee: { id: 'emp-1', companyId: 'company-b' },
    });

    await expect(service.findOne('pip-1', 'company-a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('completes a mid-review within the actor company scope', async () => {
    prisma.pIPMidReview.findUnique.mockResolvedValue({
      id: 'mid-1',
      pip: { id: 'pip-1', employee: { companyId: 'company-a' } },
    });
    prisma.pIPMidReview.update.mockResolvedValue({ id: 'mid-1', status: 'COMPLETED' });

    await expect(
      service.completeMidReview('mid-1', 'manager-1', { decision: 'On track' } as any, 'company-a')
    ).resolves.toEqual({ id: 'mid-1', status: 'COMPLETED' });

    expect(prisma.pIPMidReview.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'mid-1' } })
    );
  });

  it('hides cross-tenant mid-reviews in completeMidReview (no existence leak)', async () => {
    prisma.pIPMidReview.findUnique.mockResolvedValue({
      id: 'mid-1',
      pip: { id: 'pip-1', employee: { companyId: 'company-b' } },
    });

    await expect(
      service.completeMidReview('mid-1', 'manager-1', { decision: 'On track' } as any, 'company-a')
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.pIPMidReview.update).not.toHaveBeenCalled();
  });

  it('hides cross-tenant escalations in updateEscalation (no existence leak)', async () => {
    prisma.pIPEscalation.findUnique.mockResolvedValue({
      id: 'esc-1',
      pip: { id: 'pip-1', employee: { companyId: 'company-b' } },
    });

    await expect(
      service.updateEscalation('esc-1', { status: 'ACKNOWLEDGED' } as any, 'company-a')
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.pIPEscalation.update).not.toHaveBeenCalled();
  });

  it('updates an escalation within the actor company scope', async () => {
    prisma.pIPEscalation.findUnique.mockResolvedValue({
      id: 'esc-1',
      acknowledgedAt: null,
      pip: { id: 'pip-1', employee: { companyId: 'company-a' } },
    });
    prisma.pIPEscalation.update.mockResolvedValue({ id: 'esc-1', status: 'ACKNOWLEDGED' });

    await expect(
      service.updateEscalation('esc-1', { status: 'ACKNOWLEDGED' } as any, 'company-a')
    ).resolves.toEqual({ id: 'esc-1', status: 'ACKNOWLEDGED' });

    expect(prisma.pIPEscalation.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'esc-1' } })
    );
  });

  it('creates HR escalations for PIPs', async () => {
    prisma.pIP.findUnique.mockResolvedValue({
      id: 'pip-1',
      employeeId: 'emp-1',
      employee: { id: 'emp-1' },
      startDate: new Date('2026-04-01'),
      currentEndDate: new Date('2026-05-01'),
      checkIns: [],
      midReviews: [],
      escalations: [],
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'hr-1',
      workEmail: 'hr@example.test',
      personalEmail: null,
      companyId: 'company-1',
    });
    prisma.pIPEscalation.create.mockResolvedValue({ id: 'esc-1', status: 'OPEN' });

    await expect(
      service.escalateToHr('pip-1', 'manager-1', {
        escalatedToHrId: 'hr-1',
        reason: 'Mid-review is off track',
      } as any)
    ).resolves.toEqual({ id: 'esc-1', status: 'OPEN' });
  });
});
