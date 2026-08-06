import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReferralStatus } from '@prisma/client';
import { EmployeeReferralsService } from './employee-referrals.service';

describe('EmployeeReferralsService', () => {
  let service: EmployeeReferralsService;
  let prisma: any;
  let notificationsService: any;

  beforeEach(() => {
    prisma = {
      employeeReferral: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
        aggregate: jest.fn(),
      },
      candidate: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      jobRequisition: {
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      referralPolicy: {
        findFirst: jest.fn(),
      },
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue(undefined),
    };
    service = new EmployeeReferralsService(prisma, notificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('updates candidate source and creates referral', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue(null);
    prisma.employeeReferral.findFirst.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'c1',
      firstName: 'Ref',
      lastName: 'Er',
      workEmail: 'ref@example.com',
    });
    prisma.referralPolicy.findFirst.mockResolvedValue(null);
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', companyId: 'c1' });
    prisma.jobRequisition.findUnique.mockResolvedValue({ id: 'req-1', companyId: 'c1' });
    prisma.candidate.update.mockResolvedValue({ id: 'cand-1' });
    prisma.employeeReferral.create.mockResolvedValue({
      id: 'ref-1',
      referralCode: 'REF-1',
      candidate: { firstName: 'Cap', lastName: 'D' },
    });

    const result = await service.create('emp-1', {
      candidateId: 'cand-1',
      requisitionId: 'req-1',
    } as any);

    expect(result.id).toBe('ref-1');
    expect(prisma.candidate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cand-1' },
      })
    );
    expect(prisma.employeeReferral.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          referrerId: 'emp-1',
          candidateId: 'cand-1',
        }),
      })
    );
  });

  it('rejects a candidate that belongs to another company (cross-tenant IDOR)', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue(null);
    prisma.employeeReferral.findFirst.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'c1',
      firstName: 'Ref',
      lastName: 'Er',
      workEmail: 'ref@example.com',
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', companyId: 'c2' });

    await expect(
      service.create('emp-1', { candidateId: 'cand-1' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.update).not.toHaveBeenCalled();
    expect(prisma.employeeReferral.create).not.toHaveBeenCalled();
  });

  it('rejects a requisition that belongs to another company (cross-tenant IDOR)', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue(null);
    prisma.employeeReferral.findFirst.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'c1',
      firstName: 'Ref',
      lastName: 'Er',
      workEmail: 'ref@example.com',
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', companyId: 'c1' });
    prisma.jobRequisition.findUnique.mockResolvedValue({ id: 'req-1', companyId: 'c2' });

    await expect(
      service.create('emp-1', { candidateId: 'cand-1', requisitionId: 'req-1' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.update).not.toHaveBeenCalled();
    expect(prisma.employeeReferral.create).not.toHaveBeenCalled();
  });

  it('throws conflict for duplicate referral by same referrer', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue({ id: 'ref-existing' });

    await expect(service.create('emp-1', { candidateId: 'cand-1' } as any)).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('throws conflict when candidate already in referral pipeline', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue(null);
    prisma.employeeReferral.findFirst.mockResolvedValue({ id: 'ref-existing' });

    await expect(service.create('emp-1', { candidateId: 'cand-1' } as any)).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('throws when referral is not found and updates status otherwise', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'ref-1',
      status: ReferralStatus.SUBMITTED,
      statusHistory: [],
    });
    prisma.employeeReferral.update.mockResolvedValue({
      id: 'ref-1',
      status: ReferralStatus.HIRED,
      referrer: { workEmail: 'ref@example.com' },
      candidate: { firstName: 'Cap', lastName: 'D' },
    });

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);

    const updated = await service.updateStatus('ref-1', { status: ReferralStatus.HIRED } as any);
    expect(updated.id).toBe('ref-1');
    expect(prisma.employeeReferral.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ref-1' },
        data: expect.objectContaining({
          status: ReferralStatus.HIRED,
        }),
      })
    );
  });

  it('forbids reading another company referral leaderboard', async () => {
    const actor = { id: 'u1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;

    await expect(service.getLeaderboard('company-2', actor)).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('forces the actor company scope on the leaderboard when none requested', async () => {
    prisma.employeeReferral.groupBy.mockResolvedValue([]);
    prisma.employee.findMany.mockResolvedValue([]);

    const actor = { id: 'u1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await service.getLeaderboard(undefined, actor);

    expect(prisma.employeeReferral.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ referrer: { companyId: 'company-1' } }),
      })
    );
  });

  it('hides cross-tenant referrals from a scoped actor on findOne', async () => {
    prisma.employeeReferral.findUnique.mockResolvedValue({
      id: 'ref-1',
      referrer: { id: 'emp-9', companyId: 'company-2' },
    });

    const actor = { id: 'u1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await expect(service.findOne('ref-1', actor)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('processes reward only for hired referrals', async () => {
    prisma.employeeReferral.findUnique
      .mockResolvedValueOnce({ id: 'ref-1', status: ReferralStatus.SUBMITTED })
      .mockResolvedValueOnce({
        id: 'ref-2',
        status: ReferralStatus.HIRED,
        rewardTier: null,
        policySnapshot: null,
        statusHistory: [],
      });
    prisma.employeeReferral.update.mockResolvedValue({
      id: 'ref-2',
      status: ReferralStatus.REWARDED,
      referrer: { workEmail: 'ref@example.com' },
    });

    await expect(
      service.processReward('ref-1', { bonusAmount: 5000 } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    const rewarded = await service.processReward('ref-2', { bonusAmount: 5000 } as any);
    expect(rewarded.id).toBe('ref-2');
    expect(prisma.employeeReferral.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ref-2' },
        data: expect.objectContaining({
          bonusAmount: 5000,
          bonusPaidAt: expect.any(Date),
          status: ReferralStatus.REWARDED,
        }),
      })
    );
  });
});
