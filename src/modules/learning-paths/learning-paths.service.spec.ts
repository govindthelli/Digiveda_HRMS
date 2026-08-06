import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma';
import { LearningPathsService } from './learning-paths.service';

describe('LearningPathsService', () => {
  let service: LearningPathsService;

  const prisma = {
    learningPath: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    learningPathCourse: {
      create: jest.fn(),
      delete: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    employeeSkill: {
      findMany: jest.fn(),
    },
    employeeCertification: {
      findMany: jest.fn(),
    },
    courseEnrollment: {
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LearningPathsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<LearningPathsService>(LearningPathsService);
  });

  it('creates path with completion criteria', async () => {
    prisma.learningPath.create.mockResolvedValue({ id: 'lp1' });

    await expect(
      service.create({
        title: 'Engineer Ramp-up',
        code: 'LP-ENG-01',
        pathType: 'ROLE_BASED',
        completionCriteria: {
          minCourses: 2,
          minCredits: 5,
          mandatoryCourseIds: ['c1'],
        },
      } as any)
    ).resolves.toEqual({ id: 'lp1' });

    expect(prisma.learningPath.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          completionCriteria: {
            minCourses: 2,
            minCredits: 5,
            mandatoryCourseIds: ['c1'],
          },
        }),
      })
    );
  });

  it('returns scored recommendations for an employee profile + skill gaps', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp1',
      businessUnit: 'Engineering',
      department: { name: 'Engineering' },
      designation: { name: 'Software Engineer' },
    });
    prisma.employeeSkill.findMany.mockResolvedValue([
      {
        managerRating: 'BEGINNER',
        targetProficiency: 'ADVANCED',
        skill: {
          name: 'TypeScript',
          category: { name: 'Engineering' },
        },
      },
    ]);
    prisma.employeeCertification.findMany.mockResolvedValue([]);
    prisma.learningPath.findMany.mockResolvedValue([
      {
        id: 'lp-role',
        title: 'Engineering Role Path',
        code: 'LP-ROLE',
        pathType: 'ROLE_BASED',
        category: 'Engineering',
        isSequential: true,
        isActive: true,
        createdAt: new Date('2026-01-01'),
        _count: { courses: 4 },
      },
      {
        id: 'lp-compliance',
        title: 'Compliance Basics',
        code: 'LP-COMP',
        pathType: 'COMPLIANCE',
        category: null,
        isSequential: false,
        isActive: true,
        createdAt: new Date('2026-01-02'),
        _count: { courses: 1 },
      },
    ]);

    const result = await service.getRecommendations('emp1');

    expect(result[0]).toEqual(
      expect.objectContaining({
        id: 'lp-role',
        recommendationScore: expect.any(Number),
        recommendationReasons: expect.arrayContaining(['role-aligned']),
      })
    );
  });

  it('falls back to latest active paths when scoring returns empty', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp1',
      businessUnit: null,
      department: null,
      designation: null,
    });
    prisma.employeeSkill.findMany.mockResolvedValue([]);
    prisma.employeeCertification.findMany.mockResolvedValue([]);
    prisma.learningPath.findMany
      .mockResolvedValueOnce([
        {
          id: 'lp-unscored',
          title: 'Unmatched Role Path',
          code: 'LP-UN',
          pathType: 'ROLE_BASED',
          category: 'Finance',
          isSequential: false,
          isActive: true,
          createdAt: new Date('2026-01-01'),
          _count: { courses: 0 },
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'lp-fallback',
          title: 'Fallback Path',
          code: 'LP-FB',
          pathType: 'CUSTOM',
          category: null,
          isSequential: false,
          isActive: true,
          createdAt: new Date('2026-01-03'),
          _count: { courses: 2 },
        },
      ]);

    const result = await service.getRecommendations('emp1');
    expect(result).toEqual([expect.objectContaining({ id: 'lp-fallback' })]);
  });

  it('computes path analytics with completion criteria', async () => {
    prisma.learningPath.findUnique.mockResolvedValue({
      id: 'lp1',
      pathType: 'SKILL_BASED',
      isSequential: true,
      completionCriteria: {
        minCourses: 2,
        minCredits: 3,
        mandatoryCourseIds: ['c1'],
      },
      courses: [
        {
          id: 'pc1',
          courseId: 'c1',
          isMandatory: true,
          sortOrder: 1,
          course: { id: 'c1', title: 'Course 1', code: 'C1', creditHours: 2 },
        },
        {
          id: 'pc2',
          courseId: 'c2',
          isMandatory: false,
          sortOrder: 2,
          course: { id: 'c2', title: 'Course 2', code: 'C2', creditHours: 2 },
        },
      ],
    });

    prisma.courseEnrollment.findMany.mockResolvedValue([
      {
        employeeId: 'e1',
        courseId: 'c1',
        status: 'COMPLETED',
        completedAt: new Date('2026-01-02'),
      },
      {
        employeeId: 'e1',
        courseId: 'c2',
        status: 'COMPLETED',
        completedAt: new Date('2026-01-05'),
      },
      {
        employeeId: 'e2',
        courseId: 'c1',
        status: 'COMPLETED',
        completedAt: new Date('2026-01-03'),
      },
    ]);

    const analytics = await service.getPathAnalytics('lp1');

    expect(analytics).toEqual(
      expect.objectContaining({
        participants: 2,
        completedParticipants: 1,
        completionRate: 50,
        mandatoryCourses: 1,
      })
    );
    expect(analytics.courseAnalytics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ courseId: 'c1', completionRate: 100 }),
        expect.objectContaining({ courseId: 'c2', completionRate: 100 }),
      ])
    );
  });
});
