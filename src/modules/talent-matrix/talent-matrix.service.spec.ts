import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TalentCategory } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { TalentMatrixService } from './talent-matrix.service';

describe('TalentMatrixService', () => {
  let service: TalentMatrixService;

  const prisma = {
    talentMatrixEntry: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
    },
    talentCalibrationSession: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    talentExitPlan: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    performanceReview: {
      findMany: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.talentCalibrationSession.findFirst.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'company-a' });
    prisma.employee.findMany.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TalentMatrixService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<TalentMatrixService>(TalentMatrixService);
  });

  it('upserts matrix entry with defaults', async () => {
    prisma.talentMatrixEntry.upsert.mockResolvedValue({ id: 't1' });

    await expect(
      service.create('assessor-1', {
        employeeId: 'e1',
        assessmentYear: 2026,
        assessmentQuarter: 1,
        performanceScore: 3,
        potentialScore: 2,
        category: TalentCategory.HIGH_PERFORMER,
        performanceRating: 'EXCEEDS',
      } as any)
    ).resolves.toEqual({ id: 't1' });

    expect(prisma.talentMatrixEntry.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          employeeId_assessmentYear_assessmentQuarter: {
            employeeId: 'e1',
            assessmentYear: 2026,
            assessmentQuarter: 1,
          },
        },
        create: expect.objectContaining({
          assessedById: 'assessor-1',
          developmentPlan: [],
        }),
      })
    );
  });

  it('SEC-020/SEC-M27: rejects a cross-tenant target employee in create', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'company-b' });

    await expect(
      service.create(
        'assessor-1',
        {
          employeeId: 'e1',
          assessmentYear: 2026,
          assessmentQuarter: 1,
          performanceScore: 3,
          potentialScore: 2,
          category: TalentCategory.HIGH_POTENTIAL,
        } as any,
        'company-a'
      )
    ).rejects.toThrow(new NotFoundException('Employee not found'));

    expect(prisma.talentMatrixEntry.upsert).not.toHaveBeenCalled();
  });

  it('SEC-020: scopes autoPopulate review query by employee company', async () => {
    prisma.performanceReview.findMany.mockResolvedValue([]);

    await service.autoPopulate(
      'assessor-1',
      { assessmentYear: 2026, assessmentQuarter: 1 } as any,
      'company-a'
    );

    expect(prisma.performanceReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('finds entries with optional filters', async () => {
    prisma.talentMatrixEntry.findMany.mockResolvedValue([{ id: 't1' }]);

    await expect(
      service.findAll({
        year: 2026,
        quarter: 2,
        category: TalentCategory.HIGH_POTENTIAL,
        departmentId: 'd1',
      })
    ).resolves.toEqual([{ id: 't1' }]);

    expect(prisma.talentMatrixEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assessmentYear: 2026,
          assessmentQuarter: 2,
          category: TalentCategory.HIGH_POTENTIAL,
          employee: { departmentId: 'd1' },
        },
      })
    );
  });

  it('injects tenant scope through the employee relation in findAll', async () => {
    prisma.talentMatrixEntry.findMany.mockResolvedValue([]);

    await service.findAll({ companyId: 'company-a' });

    expect(prisma.talentMatrixEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('hides cross-tenant talent matrix entries in findOne (no existence leak)', async () => {
    prisma.talentMatrixEntry.findUnique.mockResolvedValue({
      id: 't1',
      employee: { id: 'e1', companyId: 'company-b' },
    });

    await expect(service.findOne('t1', 'company-a')).rejects.toThrow(
      new NotFoundException('Talent matrix entry not found')
    );
  });

  it('finds one or throws when missing', async () => {
    prisma.talentMatrixEntry.findUnique
      .mockResolvedValueOnce({ id: 't1' })
      .mockResolvedValueOnce(null);

    await expect(service.findOne('t1')).resolves.toEqual({ id: 't1' });
    await expect(service.findOne('missing')).rejects.toThrow(
      new NotFoundException('Talent matrix entry not found')
    );
  });

  it('updates entry after existence check', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 't1',
      assessmentYear: 2026,
      assessmentQuarter: 1,
      reviewCycleId: null,
    } as any);
    prisma.talentMatrixEntry.update.mockResolvedValue({
      id: 't1',
      category: TalentCategory.AT_RISK,
    });

    await expect(
      service.update('t1', {
        performanceScore: 1,
        potentialScore: 1,
        category: TalentCategory.AT_RISK,
      } as any)
    ).resolves.toEqual({ id: 't1', category: TalentCategory.AT_RISK });
  });

  it('returns 9-box grid data and category aggregation', async () => {
    prisma.talentMatrixEntry.findMany.mockResolvedValue([
      {
        id: 't1',
        performanceScore: 1,
        potentialScore: 1,
        category: TalentCategory.AT_RISK,
      },
      {
        id: 't2',
        performanceScore: 3,
        potentialScore: 3,
        category: TalentCategory.HIGH_POTENTIAL,
      },
    ]);

    await expect(service.getGridData(2026, 1)).resolves.toEqual({
      grid: expect.objectContaining({
        '1-1': [expect.objectContaining({ id: 't1' })],
        '3-3': [expect.objectContaining({ id: 't2' })],
      }),
      totalEntries: 2,
      byCategory: {
        [TalentCategory.AT_RISK]: 1,
        [TalentCategory.HIGH_POTENTIAL]: 1,
      },
      calibrationView: [],
    });
  });

  it('returns analytics by category and retention risk', async () => {
    prisma.talentMatrixEntry.findMany.mockResolvedValue([
      {
        category: TalentCategory.HIGH_POTENTIAL,
        retentionRisk: 'HIGH',
      },
      {
        category: TalentCategory.HIGH_POTENTIAL,
        retentionRisk: 'LOW',
      },
      {
        category: TalentCategory.AT_RISK,
        retentionRisk: null,
      },
    ]);

    await expect(service.getAnalytics(2026)).resolves.toEqual({
      total: 3,
      byCategory: {
        [TalentCategory.HIGH_POTENTIAL]: 2,
        [TalentCategory.AT_RISK]: 1,
      },
      byRetentionRisk: {
        HIGH: 1,
        LOW: 1,
      },
      highPotentialCount: 2,
      atRiskCount: 1,
    });
  });

  it('blocks matrix writes when calibration is locked', async () => {
    prisma.talentCalibrationSession.findFirst.mockResolvedValue({
      id: 'session-1',
      status: 'LOCKED',
    });

    await expect(
      service.create('assessor-1', {
        employeeId: 'e1',
        assessmentYear: 2026,
        assessmentQuarter: 1,
        performanceScore: 3,
        potentialScore: 3,
        category: TalentCategory.HIGH_POTENTIAL,
      } as any)
    ).rejects.toThrow('Talent calibration session is locked for this period');
  });

  it('locks calibration sessions and pins entries to the session', async () => {
    prisma.talentCalibrationSession.findUnique.mockResolvedValue({
      id: 'session-1',
      assessmentYear: 2026,
      assessmentQuarter: 1,
      reviewCycleId: null,
      notes: null,
    });
    prisma.talentMatrixEntry.updateMany.mockResolvedValue({ count: 2 });
    prisma.talentCalibrationSession.update.mockResolvedValue({
      id: 'session-1',
      status: 'LOCKED',
    });

    await expect(
      service.lockCalibrationSession('session-1', 'hr-1', { notes: 'Final calibration' })
    ).resolves.toEqual({ id: 'session-1', status: 'LOCKED' });

    expect(prisma.talentMatrixEntry.updateMany).toHaveBeenCalledWith({
      where: {
        assessmentYear: 2026,
        assessmentQuarter: 1,
        reviewCycleId: null,
      },
      data: { calibrationSessionId: 'session-1' },
    });
  });

  it('creates exit-planning workflows for talent matrix entries', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 't1', employeeId: 'e1' } as any);
    prisma.talentExitPlan.create.mockResolvedValue({ id: 'exit-1', status: 'DRAFT' });

    await expect(
      service.createExitPlan('t1', 'hr-1', {
        reason: 'Role transition',
        actions: ['Knowledge transfer', 'Successor handoff'],
      } as any)
    ).resolves.toEqual({ id: 'exit-1', status: 'DRAFT' });

    expect(prisma.talentExitPlan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        talentMatrixEntryId: 't1',
        employeeId: 'e1',
        initiatedById: 'hr-1',
        status: 'DRAFT',
      }),
    });
  });

  it('hides cross-tenant exit plans in updateExitPlan (no existence leak)', async () => {
    prisma.talentExitPlan.findUnique.mockResolvedValue({
      id: 'exit-1',
      approvedAt: null,
      talentMatrixEntry: { employee: { companyId: 'company-b' } },
    });

    await expect(
      service.updateExitPlan('exit-1', { reason: 'changed' } as any, 'company-a')
    ).rejects.toThrow(new NotFoundException('Talent exit plan not found'));

    expect(prisma.talentExitPlan.update).not.toHaveBeenCalled();
  });

  it('updates an exit plan within the actor company scope', async () => {
    prisma.talentExitPlan.findUnique.mockResolvedValue({
      id: 'exit-1',
      approvedAt: null,
      talentMatrixEntry: { employee: { companyId: 'company-a' } },
    });
    prisma.talentExitPlan.update.mockResolvedValue({ id: 'exit-1', status: 'APPROVED' });

    await expect(
      service.updateExitPlan('exit-1', { reason: 'changed' } as any, 'company-a')
    ).resolves.toEqual({ id: 'exit-1', status: 'APPROVED' });

    expect(prisma.talentExitPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'exit-1' } })
    );
  });
});
