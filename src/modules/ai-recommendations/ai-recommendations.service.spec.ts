import { AiRecommendationsService } from './ai-recommendations.service';

describe('AiRecommendationsService', () => {
  let service: AiRecommendationsService;
  const actor = {
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;

  const prisma = {
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    course: {
      findMany: jest.fn(),
    },
    recommendation: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    recognition: {
      count: jest.fn(),
    },
    moodCheckIn: {
      findMany: jest.fn(),
    },
    jobRequisition: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AiRecommendationsService(prisma as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('generates company recommendations by iterating active employees', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1' }, { id: 'emp-2' }]);
    jest
      .spyOn(service, 'generateForEmployee')
      .mockResolvedValueOnce({ employeeId: 'emp-1', totalGenerated: 3, types: [] })
      .mockResolvedValueOnce({ employeeId: 'emp-2', totalGenerated: 2, types: [] });

    const result = await service.generateForCompany('company-1', actor);

    expect(service.generateForEmployee).toHaveBeenCalledTimes(2);
    expect(result.employeesProcessed).toBe(2);
    expect(result.totalRecommendations).toBe(5);
  });

  it('aggregates recommendation stats correctly', async () => {
    prisma.recommendation.count
      .mockResolvedValueOnce(100)
      .mockResolvedValueOnce(70)
      .mockResolvedValueOnce(45);
    prisma.recommendation.groupBy.mockResolvedValue([
      { type: 'LEARNING_COURSE', _count: 30 },
      { type: 'CAREER_PATH', _count: 20 },
    ]);

    const result = await service.getRecommendationStats('company-1', actor);

    expect(result.total).toBe(100);
    expect(result.viewRate).toBe(70);
    expect(result.actionRate).toBe(45);
    expect(result.byType).toHaveLength(2);
  });

  it('gets recommendations for employee with filters', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.recommendation.findMany.mockResolvedValue([{ id: 'rec-1' }]);

    const result = await service.getForEmployee(
      'emp-1',
      {
        type: 'CAREER_PATH' as any,
        isViewed: false,
        isDismissed: false,
      } as any,
      actor
    );

    expect(result).toEqual([{ id: 'rec-1' }]);
    expect(prisma.recommendation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp-1',
          type: 'CAREER_PATH',
        }),
      })
    );
  });

  it('marks recommendation lifecycle flags', async () => {
    prisma.recommendation.findUnique
      .mockResolvedValueOnce({ id: 'rec-1', employeeId: 'emp-1', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'rec-1', employeeId: 'emp-1', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'rec-1', employeeId: 'emp-1', companyId: 'company-1' });
    prisma.recommendation.update
      .mockResolvedValueOnce({ id: 'rec-1', isViewed: true })
      .mockResolvedValueOnce({ id: 'rec-1', isDismissed: true })
      .mockResolvedValueOnce({ id: 'rec-1', isActedUpon: true });

    const viewed = await service.markAsViewed('rec-1', actor);
    const dismissed = await service.dismiss('rec-1', actor);
    const acted = await service.markAsActedUpon('rec-1', actor);

    expect(viewed).toEqual(expect.objectContaining({ isViewed: true }));
    expect(dismissed).toEqual(expect.objectContaining({ isDismissed: true }));
    expect(acted).toEqual(expect.objectContaining({ isActedUpon: true }));
  });

  it('runs full generation pipeline for one employee', async () => {
    jest
      .spyOn(service as any, 'generateLearningRecommendations')
      .mockResolvedValue(['LEARNING_COURSE']);
    jest
      .spyOn(service as any, 'generateCareerPathRecommendations')
      .mockResolvedValue(['CAREER_PATH']);
    jest
      .spyOn(service as any, 'generateRetentionRecommendations')
      .mockResolvedValue(['RECOGNITION']);
    jest
      .spyOn(service as any, 'generateWellnessRecommendations')
      .mockResolvedValue(['WELLNESS_SUGGESTION']);

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    const result = await service.generateForEmployee('emp-1', 'company-1', actor);

    expect(result.totalGenerated).toBe(4);
    expect(result.types).toEqual([
      'LEARNING_COURSE',
      'CAREER_PATH',
      'RECOGNITION',
      'WELLNESS_SUGGESTION',
    ]);
  });

  it('handles learning recommendations for missing employee and skill-gap branches', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      designationId: 'desig-1',
      employeeSkills: [
        {
          skill: { name: 'TypeScript', category: 'Tech' },
          selfRating: 'BEGINNER',
          targetProficiency: 'ADVANCED',
        },
        {
          skill: { name: 'SQL', category: 'Tech' },
          selfRating: 'INTERMEDIATE',
          targetProficiency: 'EXPERT',
        },
      ],
      courseEnrollments: [{ courseId: 'c-1' }],
    });
    prisma.course.findMany.mockResolvedValue([
      { id: 'c-2', title: 'Advanced SQL' },
      { id: 'c-3', title: 'Advanced TypeScript' },
    ]);
    prisma.recommendation.findFirst.mockResolvedValue(null);
    prisma.recommendation.create.mockResolvedValue({ id: 'rec-1' });

    const none = await (service as any).generateLearningRecommendations('emp-1', 'company-1');

    prisma.employee.findUnique.mockResolvedValueOnce({
      designationId: 'desig-1',
      employeeSkills: [],
      courseEnrollments: [],
    });

    const lowSkill = await (service as any).generateLearningRecommendations('emp-1', 'company-1');

    expect(none).toEqual([]);
    expect(lowSkill).toContain('SKILL_DEVELOPMENT');
    expect(prisma.recommendation.create).toHaveBeenCalled();
  });

  it('handles career path recommendation branches', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-03-01T00:00:00.000Z').getTime());
    prisma.employee.findUnique.mockReset().mockResolvedValue({
      dateOfJoining: new Date('2021-01-01T00:00:00.000Z'),
      gradeId: 'g1',
      designationId: 'd1',
      departmentId: 'dept-1',
      designation: { name: 'Engineer' },
      employeeSkills: [{ skill: { name: 'TypeScript' } }, { skill: { name: 'SQL' } }],
      experience: [
        {
          startDate: new Date('2019-01-01T00:00:00.000Z'),
          endDate: new Date('2020-12-31T00:00:00.000Z'),
          isCurrentJob: false,
        },
      ],
      performanceReviews: [{ finalRating: 4.5, managerRating: null, selfRating: null }],
    });
    prisma.jobRequisition.findMany.mockReset().mockResolvedValue([
      {
        id: 'req-1',
        title: 'Senior Engineer',
        departmentId: 'dept-1',
        requiredSkills: ['TypeScript', 'SQL'],
        minExperience: 3,
        maxExperience: 8,
      },
      {
        id: 'req-2',
        title: 'Data Engineer',
        departmentId: 'dept-2',
        requiredSkills: ['Python'],
        minExperience: 2,
        maxExperience: 6,
      },
    ]);
    prisma.recommendation.findFirst.mockReset().mockResolvedValue(null);
    prisma.recommendation.create.mockReset().mockResolvedValue({ id: 'rec-1' });

    const result = await (service as any).generateCareerPathRecommendations('emp-1', 'company-1');

    expect(result).toContain('CAREER_PATH');
    expect(result).toContain('INTERNAL_JOB');
  });

  it('returns no career recommendations when employee does not exist', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);

    const result = await (service as any).generateCareerPathRecommendations(
      'missing-emp',
      'company-1'
    );

    expect(result).toEqual([]);
  });

  it('handles retention and wellness recommendation branches', async () => {
    prisma.recognition.count.mockResolvedValue(0);
    prisma.moodCheckIn.findMany.mockResolvedValue([
      { mood: 'VERY_SAD' },
      { mood: 'SAD' },
      { mood: 'NEUTRAL' },
    ]);
    prisma.recommendation.findFirst.mockResolvedValue(null);
    prisma.recommendation.create.mockResolvedValue({ id: 'rec-1' });

    const retention = await (service as any).generateRetentionRecommendations('emp-1', 'company-1');
    const wellness = await (service as any).generateWellnessRecommendations('emp-1', 'company-1');

    expect(retention).toEqual(['RECOGNITION']);
    expect(wellness).toEqual(['WELLNESS_SUGGESTION']);
  });

  it('skips retention/wellness recommendations when signals are healthy or missing', async () => {
    prisma.recognition.count.mockResolvedValue(3);
    prisma.moodCheckIn.findMany.mockResolvedValue([]);

    const retention = await (service as any).generateRetentionRecommendations('emp-1', 'company-1');
    const wellness = await (service as any).generateWellnessRecommendations('emp-1', 'company-1');

    expect(retention).toEqual([]);
    expect(wellness).toEqual([]);
  });

  it('does not create duplicate recommendation when existing active item exists', async () => {
    prisma.recommendation.findFirst.mockResolvedValue({ id: 'existing' });

    await (service as any).upsertRecommendation({
      employeeId: 'emp-1',
      companyId: 'company-1',
      type: 'CAREER_PATH',
      title: 'Career',
      description: 'Career',
      reasoning: 'Reason',
      priority: 2,
      confidence: 0.8,
    });

    expect(prisma.recommendation.create).not.toHaveBeenCalled();
  });

  it('covers mood score helper', () => {
    expect((service as any).moodToScore('VERY_HAPPY')).toBe(5);
    expect((service as any).moodToScore('HAPPY')).toBe(4);
    expect((service as any).moodToScore('NEUTRAL')).toBe(3);
    expect((service as any).moodToScore('SAD')).toBe(2);
    expect((service as any).moodToScore('VERY_SAD')).toBe(1);
    expect((service as any).moodToScore('UNKNOWN')).toBe(3);
  });
});
