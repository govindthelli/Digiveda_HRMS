import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MoodWellnessService } from './mood-wellness.service';

describe('MoodWellnessService', () => {
  let service: MoodWellnessService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      moodCheckIn: {
        upsert: jest.fn(),
        findMany: jest.fn(),
        groupBy: jest.fn(),
        count: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      wellnessProgram: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      wellnessEnrollment: {
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        count: jest.fn(),
      },
      wellnessHealthMetric: {
        createMany: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
      },
    };

    prisma.employee.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, isActive: true, companyId: 'company-1' })
    );

    service = new MoodWellnessService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('records daily mood check-in via upsert', async () => {
    prisma.moodCheckIn.upsert.mockResolvedValue({ id: 'm-1' });

    await expect(
      service.checkIn({ employeeId: 'emp-1', mood: 'HAPPY', comment: 'Good day' } as any)
    ).resolves.toEqual({ id: 'm-1' });

    expect(prisma.moodCheckIn.upsert).toHaveBeenCalled();
  });

  it('builds team mood dashboard with check-in rate and trend', async () => {
    prisma.employee.findMany.mockResolvedValue([
      { id: 'emp-1', firstName: 'A', lastName: 'One' },
      { id: 'emp-2', firstName: 'B', lastName: 'Two' },
    ]);
    prisma.moodCheckIn.findMany.mockResolvedValue([{ employeeId: 'emp-1' }]);
    prisma.moodCheckIn.groupBy
      .mockResolvedValueOnce([{ mood: 'HAPPY', _count: { mood: 2 } }])
      .mockResolvedValueOnce([
        { date: new Date('2026-03-01'), mood: 'HAPPY', _count: { mood: 2 } },
      ]);

    const result = await service.getTeamMoodDashboard('mgr-1');
    expect(result.teamSize).toBe(2);
    expect(result.todayCheckIns).toBe(1);
    expect(result.checkInRate).toBe(50);
    expect(result.weekTrend.length).toBe(1);
  });

  it('returns mood analytics with participation and trend', async () => {
    prisma.moodCheckIn.count.mockResolvedValueOnce(3).mockResolvedValueOnce(40);
    prisma.employee.count.mockResolvedValue(20);
    prisma.moodCheckIn.groupBy
      .mockResolvedValueOnce([{ mood: 'NEUTRAL', _count: { mood: 5 } }])
      .mockResolvedValueOnce([{ date: new Date('2026-03-01'), _count: { id: 2 } }]);

    const analytics = await service.getMoodAnalytics();
    expect(analytics.todayCheckIns).toBe(3);
    expect(analytics.totalCheckIns).toBe(40);
    expect(analytics.participationRateToday).toBe(15);
    expect(analytics.monthTrend.length).toBe(1);
  });

  it('scopes the participation denominator to the caller company', async () => {
    prisma.moodCheckIn.count.mockResolvedValueOnce(2).mockResolvedValueOnce(20);
    prisma.employee.count.mockResolvedValue(10);
    prisma.moodCheckIn.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await service.getMoodAnalytics('company-1');

    expect(prisma.employee.count).toHaveBeenCalledWith({
      where: { isActive: true, companyId: 'company-1' },
    });
  });

  it('lets a non-privileged manager view only their own team mood dashboard', async () => {
    await expect(
      service.getTeamMoodDashboard('mgr-2', { employeeId: 'mgr-1', isPrivileged: false })
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('lets a privileged caller view any manager team mood dashboard', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1', firstName: 'A', lastName: 'One' }]);
    prisma.moodCheckIn.findMany.mockResolvedValue([]);
    prisma.moodCheckIn.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const result = await service.getTeamMoodDashboard('mgr-2', {
      employeeId: 'hr-1',
      isPrivileged: true,
    });
    expect(result.teamSize).toBe(1);
  });

  it('applies category and active filters while listing programs', async () => {
    prisma.wellnessProgram.findMany.mockResolvedValue([{ id: 'prog-1' }]);

    await expect(service.findAllPrograms({ category: 'FITNESS', isActive: true })).resolves.toEqual(
      [{ id: 'prog-1' }]
    );

    expect(prisma.wellnessProgram.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { category: 'FITNESS', isActive: true },
      })
    );
  });

  it('scopes the program list to own + global for a company actor', async () => {
    prisma.wellnessProgram.findMany.mockResolvedValue([{ id: 'prog-1' }]);

    await service.findAllPrograms({}, 'company-1');

    expect(prisma.wellnessProgram.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ companyId: 'company-1' }, { companyId: null }] },
      })
    );
  });

  it('does not scope the program list for a super-admin (companyId null)', async () => {
    prisma.wellnessProgram.findMany.mockResolvedValue([]);

    await service.findAllPrograms({}, null);

    expect(prisma.wellnessProgram.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} })
    );
  });

  it('stamps the actor company id when creating a program', async () => {
    prisma.wellnessProgram.create.mockResolvedValue({ id: 'prog-1' });

    await service.createProgram({ name: 'Steps', category: 'FITNESS' } as any, 'company-1');

    expect(prisma.wellnessProgram.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('hides an out-of-scope program from a company actor on update', async () => {
    prisma.wellnessProgram.findUnique.mockResolvedValue({
      id: 'prog-1',
      startDate: null,
      endDate: null,
      companyId: 'other-company',
    });

    await expect(
      service.updateProgram('prog-1', { name: 'x' } as any, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.wellnessProgram.update).not.toHaveBeenCalled();
  });

  it('forbids a company actor from editing a global program', async () => {
    prisma.wellnessProgram.findUnique.mockResolvedValue({
      id: 'prog-1',
      startDate: null,
      endDate: null,
      companyId: null,
    });

    await expect(
      service.updateProgram('prog-1', { name: 'x' } as any, 'company-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.wellnessProgram.update).not.toHaveBeenCalled();
  });

  it('lets a company actor edit their own program', async () => {
    prisma.wellnessProgram.findUnique.mockResolvedValue({
      id: 'prog-1',
      startDate: null,
      endDate: null,
      companyId: 'company-1',
    });
    prisma.wellnessProgram.update.mockResolvedValue({ id: 'prog-1', name: 'x' });

    await expect(
      service.updateProgram('prog-1', { name: 'x' } as any, 'company-1')
    ).resolves.toEqual({ id: 'prog-1', name: 'x' });
  });

  it('lets a super-admin edit a global program', async () => {
    prisma.wellnessProgram.findUnique.mockResolvedValue({
      id: 'prog-1',
      startDate: null,
      endDate: null,
      companyId: null,
    });
    prisma.wellnessProgram.update.mockResolvedValue({ id: 'prog-1', name: 'x' });

    await expect(service.updateProgram('prog-1', { name: 'x' } as any, null)).resolves.toEqual({
      id: 'prog-1',
      name: 'x',
    });
  });

  it('blocks enrolling in a program outside the employee scope', async () => {
    prisma.wellnessProgram.findFirst.mockResolvedValue(null);

    await expect(
      service.enrollInProgram({ programId: 'prog-1', employeeId: 'emp-1' }, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.wellnessProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'prog-1',
          OR: [{ companyId: 'company-1' }, { companyId: null }],
        }),
      })
    );
  });

  it('prevents duplicate enrollment and enforces active program', async () => {
    prisma.wellnessProgram.findFirst.mockResolvedValue({
      id: 'prog-1',
      isActive: true,
      startDate: null,
      endDate: null,
    });
    prisma.wellnessEnrollment.findUnique.mockResolvedValue({ id: 'enroll-1' });

    await expect(
      service.enrollInProgram({ programId: 'prog-1', employeeId: 'emp-1' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates enrollment transition and auto-completes at 100%', async () => {
    prisma.wellnessEnrollment.findUnique.mockResolvedValue({
      id: 'enroll-1',
      status: 'IN_PROGRESS',
      progress: 80,
    });
    prisma.wellnessEnrollment.update.mockResolvedValue({
      id: 'enroll-1',
      status: 'COMPLETED',
      progress: 100,
    });

    await expect(service.updateEnrollment('enroll-1', { progress: 100 } as any)).resolves.toEqual({
      id: 'enroll-1',
      status: 'COMPLETED',
      progress: 100,
    });
  });

  it('rejects invalid mood-history day range', async () => {
    await expect(service.getMyMoodHistory('emp-1', 500)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('persists synced health metrics locally and skips non-numeric values', async () => {
    delete process.env.WELLNESS_HEALTH_INTEGRATION_URL;
    prisma.wellnessHealthMetric.createMany.mockResolvedValue({ count: 2 });

    const result = await service.syncHealthMetrics({
      employeeId: 'emp-1',
      provider: 'FITBIT',
      metrics: [
        { metricType: 'steps', value: 8000, unit: 'count', recordedAt: '2026-06-01T08:00:00Z' },
        { type: 'heartRate', amount: 72 },
        { name: 'sleepHours', value: 'not-a-number' },
      ],
    } as any);

    expect(prisma.wellnessHealthMetric.createMany).toHaveBeenCalledTimes(1);
    const callArg = prisma.wellnessHealthMetric.createMany.mock.calls[0][0];
    // Third metric has a non-numeric value and must be skipped.
    expect(callArg.data).toHaveLength(2);
    expect(callArg.data[0]).toMatchObject({
      employeeId: 'emp-1',
      provider: 'FITBIT',
      metricType: 'steps',
      value: 8000,
      unit: 'count',
    });
    expect(callArg.data[1]).toMatchObject({ metricType: 'heartRate', value: 72 });
    expect(result.stored).toBe(2);
    expect(result.forwarded).toBe(false);
    expect(result.metricCount).toBe(3);
  });
});
