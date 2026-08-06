import { Test, TestingModule } from '@nestjs/testing';
import { CertificationStatus, EnrollmentStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { LearningAnalyticsService } from './learning-analytics.service';

describe('LearningAnalyticsService', () => {
  let service: LearningAnalyticsService;
  const prisma = {
    courseEnrollment: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    employeeSkill: {
      findMany: jest.fn(),
    },
    trainingSession: {
      findMany: jest.fn(),
    },
    trainingNomination: {
      findMany: jest.fn(),
    },
    employeeCertification: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const adminUser = { role: { code: 'HR_ADMIN' } } as any;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LearningAnalyticsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<LearningAnalyticsService>(LearningAnalyticsService);
  });

  it('calculates course completion rates including zero-total branch', async () => {
    prisma.courseEnrollment.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(2);
    await expect(service.getCourseCompletionRates()).resolves.toEqual({
      totalEnrollments: 10,
      completed: 6,
      inProgress: 2,
      completionRate: 60,
    });

    prisma.courseEnrollment.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);
    await expect(service.getCourseCompletionRates()).resolves.toEqual({
      totalEnrollments: 0,
      completed: 0,
      inProgress: 0,
      completionRate: 0,
    });
  });

  describe('org-wide aggregates are tenant-scoped (SEC-026)', () => {
    const tenantUser = { role: { code: 'HR_ADMIN' }, companyId: 'co-1' } as any;
    const superAdmin = { role: { code: 'SUPER_ADMIN' }, isSuperAdmin: true } as any;

    it('scopes course-completion counts to the caller company via the employee relation', async () => {
      prisma.courseEnrollment.count.mockResolvedValue(0);
      await service.getCourseCompletionRates(tenantUser);
      for (const call of prisma.courseEnrollment.count.mock.calls) {
        expect(call[0].where.employee).toEqual({ companyId: 'co-1' });
      }
    });

    it('scopes compliance certification counts to the caller company', async () => {
      prisma.employeeCertification.count.mockResolvedValue(0);
      await service.getComplianceStatus(tenantUser);
      for (const call of prisma.employeeCertification.count.mock.calls) {
        expect(call[0].where.employee).toEqual({ companyId: 'co-1' });
      }
    });

    it('scopes training ROI sessions via nominations and nominations via employee', async () => {
      prisma.trainingSession.findMany.mockResolvedValue([]);
      prisma.trainingNomination.findMany.mockResolvedValue([]);
      await service.getTrainingROI(tenantUser);
      expect(prisma.trainingSession.findMany.mock.calls[0][0].where.nominations).toEqual({
        some: { employee: { companyId: 'co-1' } },
      });
      expect(prisma.trainingNomination.findMany.mock.calls[0][0].where.employee).toEqual({
        companyId: 'co-1',
      });
    });

    it('keeps the global (unfiltered) view for super-admins', async () => {
      prisma.courseEnrollment.count.mockResolvedValue(0);
      await service.getCourseCompletionRates(superAdmin);
      for (const call of prisma.courseEnrollment.count.mock.calls) {
        expect(call[0].where.employee).toBeUndefined();
      }
    });
  });

  it('calculates time-learning and assessment metrics', async () => {
    prisma.courseEnrollment.findMany.mockResolvedValueOnce([
      { timeSpentMinutes: 120, employeeId: 'e1' },
      { timeSpentMinutes: 30, employeeId: 'e1' },
      { timeSpentMinutes: 90, employeeId: 'e2' },
    ]);
    await expect(service.getTimeLearningMetrics()).resolves.toEqual({
      totalHoursSpent: 4,
      averageHoursPerEmployee: 2,
      activeLearnersCount: 2,
    });

    prisma.courseEnrollment.findMany.mockResolvedValueOnce([
      { score: 90 },
      { score: 80 },
      { score: 70 },
    ]);
    await expect(service.getAssessmentScoreMetrics()).resolves.toEqual({
      totalAssessments: 3,
      averageScore: 80,
      highestScore: 90,
      lowestScore: 70,
    });

    prisma.courseEnrollment.findMany.mockResolvedValueOnce([]);
    await expect(service.getAssessmentScoreMetrics()).resolves.toEqual({
      totalAssessments: 0,
      averageScore: 0,
      highestScore: 0,
      lowestScore: 0,
    });
  });

  it('calculates skill improvement and training ROI metrics', async () => {
    prisma.employeeSkill.findMany.mockResolvedValueOnce([
      { selfRating: 'INTERMEDIATE', managerRating: 'ADVANCED', targetProficiency: 'INTERMEDIATE' },
      { selfRating: 'BEGINNER', managerRating: 'BEGINNER', targetProficiency: 'ADVANCED' },
    ]);
    await expect(service.getSkillImprovementMetrics()).resolves.toEqual({
      totalAssessedSkills: 2,
      atTargetProficiency: 1,
      atTargetRate: 50,
    });

    prisma.trainingSession.findMany.mockResolvedValueOnce([
      { totalBudget: 1000 },
      { totalBudget: 500 },
    ]);
    prisma.trainingNomination.findMany.mockResolvedValueOnce([
      { feedbackRating: 4, effectiveness: 'EFFECTIVE' },
      { feedbackRating: 5, effectiveness: 'HIGHLY_EFFECTIVE' },
      { feedbackRating: null, effectiveness: 'NOT_EFFECTIVE' },
    ]);
    await expect(service.getTrainingROI()).resolves.toEqual({
      totalBudgetSpent: 1500,
      totalTraineesAttended: 3,
      effectiveOutcomes: 2,
      averageFeedbackRating: 4.5,
      effectivenessRate: 67,
      costPerTrainee: 500,
      costPerEffectiveOutcome: 750,
      benefitMultiple: 3,
      estimatedBenefitValue: 3000,
      roiPercentage: 100,
    });
  });

  it('calculates compliance status', async () => {
    prisma.employeeCertification.count
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(15)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2);

    await expect(service.getComplianceStatus()).resolves.toEqual({
      totalCertifications: 20,
      activeCertifications: 15,
      expiredCertifications: 3,
      pendingRenewal: 2,
      complianceRate: 75,
    });
  });

  it('builds individual dashboard metrics', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({
      id: 'e1',
      companyId: 'c1',
      reportingManagerId: null,
    });
    prisma.courseEnrollment.findMany.mockResolvedValueOnce([
      {
        status: EnrollmentStatus.COMPLETED,
        timeSpentMinutes: 120,
        course: { id: 'c1', title: 'A', courseType: 'X' },
      },
      {
        status: EnrollmentStatus.IN_PROGRESS,
        timeSpentMinutes: 60,
        course: { id: 'c2', title: 'B', courseType: 'Y' },
      },
    ]);
    prisma.employeeSkill.findMany.mockResolvedValueOnce([{ skill: { id: 's1', name: 'TS' } }]);
    prisma.employeeCertification.findMany.mockResolvedValueOnce([
      {
        status: CertificationStatus.ACTIVE,
        expiryDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        certification: { id: 'k1', name: 'Cert' },
      },
      {
        status: CertificationStatus.EXPIRED,
        expiryDate: new Date(Date.now() - 1),
        certification: { id: 'k2', name: 'Old' },
      },
    ]);

    const result = await service.getIndividualDashboard('e1', adminUser);
    expect(result).toEqual({
      courses: {
        total: 2,
        completed: 1,
        inProgress: 1,
        completionRate: 50,
      },
      totalHoursLearned: 3,
      skillsAssessed: 1,
      activeCertifications: 1,
      expiringCertifications: 1,
    });
  });

  it('builds team report and learning budget utilization', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({ id: 'mgr-1', companyId: 'c1' });
    prisma.employee.findMany.mockResolvedValueOnce([
      { id: 'e1', firstName: 'A', lastName: 'B', employeeCode: 'E1' },
      { id: 'e2', firstName: 'C', lastName: 'D', employeeCode: 'E2' },
    ]);
    prisma.courseEnrollment.count.mockResolvedValueOnce(8).mockResolvedValueOnce(5);
    await expect(service.getTeamLearningReport('mgr-1', adminUser)).resolves.toEqual({
      teamSize: 2,
      totalEnrollments: 8,
      totalCompleted: 5,
      completionRate: 63,
    });

    prisma.trainingSession.findMany.mockResolvedValueOnce([
      { totalBudget: 1000, status: 'COMPLETED' },
      { totalBudget: 300, status: 'PLANNED' },
    ]);
    prisma.employeeCertification.findMany.mockResolvedValueOnce([
      { costIncurred: 100, reimbursed: true },
      { costIncurred: 200, reimbursed: false },
    ]);
    await expect(service.getLearningBudgetUtilization()).resolves.toEqual({
      totalTrainingBudget: 1300,
      totalCertificationCost: 300,
      totalReimbursed: 100,
      totalSpent: 1600,
    });
  });

  it('blocks a non-privileged caller from another employees individual dashboard (IDOR)', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({
      id: 'victim',
      companyId: 'c1',
      reportingManagerId: 'someone-else',
    });

    await expect(
      service.getIndividualDashboard('victim', {
        role: { code: 'MANAGER' },
        employee: { id: 'attacker' },
      } as any)
    ).rejects.toThrow('You can only view your own or your direct reports learning data');
    expect(prisma.courseEnrollment.findMany).not.toHaveBeenCalled();
  });

  it('hides cross-company employees as not-found on the individual dashboard', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({
      id: 'foreign',
      companyId: 'other-co',
      reportingManagerId: null,
    });

    await expect(
      service.getIndividualDashboard('foreign', {
        role: { code: 'HR_ADMIN' },
        employee: { id: 'hr', companyId: 'c1' },
        companyId: 'c1',
      } as any)
    ).rejects.toThrow('Employee not found');
    expect(prisma.courseEnrollment.findMany).not.toHaveBeenCalled();
  });

  it('forces a manager team report to the callers own team (ignores foreign managerId)', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({ id: 'mgr-self', companyId: 'c1' });
    prisma.employee.findMany.mockResolvedValueOnce([]);
    prisma.courseEnrollment.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0);

    await service.getTeamLearningReport('mgr-foreign', {
      role: { code: 'MANAGER' },
      employee: { id: 'mgr-self', companyId: 'c1' },
      companyId: 'c1',
    } as any);

    expect(prisma.employee.findUnique).toHaveBeenCalledWith({
      where: { id: 'mgr-self' },
      select: { id: true, companyId: true },
    });
    expect(prisma.employee.findMany).toHaveBeenCalledWith({
      where: { reportingManagerId: 'mgr-self' },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
    });
  });

  it('aggregates overall dashboard from sub-metrics', async () => {
    jest
      .spyOn(service, 'getCourseCompletionRates')
      .mockResolvedValue({ completionRate: 80 } as any);
    jest
      .spyOn(service, 'getTimeLearningMetrics')
      .mockResolvedValue({ totalHoursSpent: 100 } as any);
    jest
      .spyOn(service, 'getSkillImprovementMetrics')
      .mockResolvedValue({ atTargetRate: 60 } as any);
    jest.spyOn(service, 'getComplianceStatus').mockResolvedValue({ complianceRate: 90 } as any);

    await expect(service.getOverallDashboard()).resolves.toEqual({
      courseCompletion: { completionRate: 80 },
      learningTime: { totalHoursSpent: 100 },
      skillImprovement: { atTargetRate: 60 },
      compliance: { complianceRate: 90 },
    });
  });
});
