import { AnalyticsService } from './analytics.service';

describe('AnalyticsService', () => {
  let service: AnalyticsService;

  const prisma = {
    employee: {
      count: jest.fn(),
      groupBy: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    jobRequisition: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    resignation: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    employeeSalary: {
      findMany: jest.fn(),
    },
    moodCheckIn: {
      findMany: jest.fn(),
    },
    recognition: {
      count: jest.fn(),
    },
    survey: {
      count: jest.fn(),
    },
    idea: {
      count: jest.fn(),
    },
    leaveRequest: {
      count: jest.fn(),
      groupBy: jest.fn(),
      findMany: jest.fn(),
      aggregate: jest.fn(),
    },
    attendanceRegularization: {
      count: jest.fn(),
    },
    wfhRequest: {
      count: jest.fn(),
    },
    lateArrivalRequest: {
      count: jest.fn(),
    },
    ticket: {
      count: jest.fn(),
    },
    onboarding: {
      count: jest.fn(),
    },
    expenseClaim: {
      count: jest.fn(),
    },
    statutoryComplianceRequirement: {
      count: jest.fn(),
    },
    dataSubjectRequest: {
      count: jest.fn(),
    },
    internalComplianceAudit: {
      count: jest.fn(),
    },
    dataBreachIncident: {
      count: jest.fn(),
    },
    privacyImpactAssessment: {
      count: jest.fn(),
    },
    attendance: {
      count: jest.fn(),
      groupBy: jest.fn(),
      aggregate: jest.fn(),
      findMany: jest.fn(),
    },
    department: {
      findMany: jest.fn(),
    },
    location: {
      findMany: jest.fn(),
    },
    grade: {
      findMany: jest.fn(),
    },
    payrollRun: {
      findMany: jest.fn(),
    },
    jobApplication: {
      count: jest.fn(),
      groupBy: jest.fn(),
      findMany: jest.fn(),
    },
    offer: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    interview: {
      findMany: jest.fn(),
    },
    goal: {
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    performanceReview: {
      count: jest.fn(),
      groupBy: jest.fn(),
      findMany: jest.fn(),
    },
    pIP: {
      count: jest.fn(),
    },
    employeeLifecycleEvent: {
      count: jest.fn(),
    },
    successionPlan: {
      groupBy: jest.fn(),
    },
    trainingNomination: {
      findMany: jest.fn(),
    },
    leaveBalance: {
      findMany: jest.fn(),
    },
    company: {
      findUnique: jest.fn(),
    },
    analyticsSnapshot: {
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AnalyticsService(prisma as any);
  });

  it('builds executive dashboard from all sections', async () => {
    jest.spyOn(service, 'getHeadcountSummary').mockResolvedValue({ total: 10 } as any);
    jest.spyOn(service, 'getHiringTrends').mockResolvedValue({ totalHires: 5 } as any);
    jest.spyOn(service, 'getAttritionTrends').mockResolvedValue({ totalExits: 1 } as any);
    jest.spyOn(service, 'getDiversityMetrics').mockResolvedValue({ totalActive: 9 } as any);
    jest
      .spyOn(service, 'getCostMetrics')
      .mockResolvedValue({ totalAnnualPayrollCost: 1000 } as any);

    const result = await service.getExecutiveDashboard({ companyId: 'company-1' } as any);

    expect(result).toEqual({
      headcount: { total: 10 },
      hiring: { totalHires: 5 },
      attrition: { totalExits: 1 },
      diversity: { totalActive: 9 },
      costMetrics: { totalAnnualPayrollCost: 1000 },
    });
  });

  it('computes headcount summary and type distribution', async () => {
    prisma.employee.count
      .mockResolvedValueOnce(120)
      .mockResolvedValueOnce(110)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    prisma.employee.groupBy.mockResolvedValue([
      { employmentType: 'FULL_TIME', _count: 100 },
      { employmentType: 'CONTRACT', _count: 20 },
    ]);

    const result = await service.getHeadcountSummary({ companyId: 'company-1' });

    expect(result.total).toBe(120);
    expect(result.active).toBe(110);
    expect(result.byType).toHaveLength(2);
  });

  it('returns hiring trend with monthly buckets and open positions', async () => {
    prisma.employee.findMany.mockResolvedValue([
      { dateOfJoining: new Date('2026-01-10T00:00:00.000Z'), departmentId: 'dept-1' },
      { dateOfJoining: new Date('2026-01-20T00:00:00.000Z'), departmentId: 'dept-2' },
      { dateOfJoining: new Date('2026-02-12T00:00:00.000Z'), departmentId: 'dept-1' },
    ]);
    prisma.jobRequisition.count.mockResolvedValue(7);

    const result = await service.getHiringTrends({
      companyId: 'company-1',
      startDate: '2026-01-01',
      endDate: '2026-02-28',
    } as any);

    expect(result.totalHires).toBe(3);
    expect(result.openPositions).toBe(7);
    expect(result.monthlyTrend.find(item => item.month === '2026-01')?.count).toBe(2);
    expect(result.monthlyTrend.find(item => item.month === '2026-02')?.count).toBe(1);
  });

  it('computes attrition trends with reason grouping', async () => {
    prisma.resignation.findMany.mockResolvedValue([
      { submissionDate: new Date('2026-01-10T00:00:00.000Z'), reason: 'Compensation' },
      { submissionDate: new Date('2026-01-11T00:00:00.000Z'), reason: 'Compensation' },
      { submissionDate: new Date('2026-01-12T00:00:00.000Z'), reason: null },
    ]);
    prisma.employee.count.mockResolvedValue(60);

    const result = await service.getAttritionTrends({ companyId: 'company-1' } as any);

    expect(result.totalExits).toBe(3);
    // attritionRate is the raw period (window) rate, not annualized.
    expect(result.attritionRate).toBe(5);
    expect(result.byReason).toEqual(
      expect.arrayContaining([
        { reason: 'Compensation', count: 2 },
        { reason: 'Unspecified', count: 1 },
      ])
    );
  });

  it('annualizes attrition for a partial-year window without changing the period rate', async () => {
    prisma.resignation.findMany.mockResolvedValue([
      { submissionDate: new Date('2026-01-15T00:00:00.000Z'), reason: 'Compensation' },
      { submissionDate: new Date('2026-02-15T00:00:00.000Z'), reason: 'Relocation' },
    ]);
    prisma.employee.count.mockResolvedValue(100);

    // 90-day window (Jan 1 -> Apr 1). 2 exits / 100 = 2% period rate, ~8.1% annualized.
    const result = (await service.getAttritionTrends({
      companyId: 'company-1',
      startDate: '2026-01-01',
      endDate: '2026-04-01',
    } as any)) as any;

    expect(result.attritionRate).toBe(2);
    expect(result.windowDays).toBe(90);
    expect(result.annualizedAttritionRate).toBeGreaterThan(result.attritionRate);
    expect(result.annualizedAttritionRate).toBeCloseTo(8.1, 1);
  });

  it('computes diversity metrics with percentages', async () => {
    prisma.employee.groupBy
      .mockResolvedValueOnce([
        { gender: 'MALE', _count: 3 },
        { gender: null, _count: 1 },
      ])
      .mockResolvedValueOnce([
        { employmentType: 'FULL_TIME', _count: 2 },
        { employmentType: 'CONTRACT', _count: 2 },
      ]);
    prisma.employee.count.mockResolvedValue(4);

    const result = await service.getDiversityMetrics({ companyId: 'company-1' });

    expect(result.totalActive).toBe(4);
    expect(result.genderDistribution).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ gender: 'MALE', percentage: 75 }),
        expect.objectContaining({ gender: 'Not Specified', percentage: 25 }),
      ])
    );
  });

  it('computes cost metrics and salary averages', async () => {
    prisma.employeeSalary.findMany.mockResolvedValue([
      { annualCTC: 1200000, monthlyGross: 100000 },
      { annualCTC: 600000, monthlyGross: 50000 },
    ]);

    const result = await service.getCostMetrics({ companyId: 'company-1' });

    expect(result.totalAnnualPayrollCost).toBe(1800000);
    expect(result.totalMonthlyPayrollCost).toBe(150000);
    expect(result.averageSalary).toBe(900000);
    expect(result.headcount).toBe(2);
  });

  it('builds HR operations dashboard counts', async () => {
    prisma.leaveRequest.count.mockResolvedValueOnce(4);
    prisma.attendanceRegularization.count.mockResolvedValueOnce(2);
    prisma.wfhRequest.count.mockResolvedValueOnce(3);
    prisma.lateArrivalRequest.count.mockResolvedValueOnce(1);
    prisma.ticket.count.mockResolvedValueOnce(6);
    prisma.onboarding.count.mockResolvedValueOnce(2);
    prisma.jobRequisition.count.mockResolvedValueOnce(8);
    prisma.expenseClaim.count.mockResolvedValueOnce(5);
    prisma.statutoryComplianceRequirement.count.mockResolvedValueOnce(7).mockResolvedValueOnce(2);
    prisma.dataSubjectRequest.count.mockResolvedValueOnce(3);
    prisma.internalComplianceAudit.count.mockResolvedValueOnce(4);
    prisma.dataBreachIncident.count.mockResolvedValueOnce(1);
    prisma.privacyImpactAssessment.count.mockResolvedValueOnce(2);

    const result = await service.getHrOperationsDashboard({ companyId: 'company-1' } as any);

    expect(result.pendingApprovals.total).toBe(15);
    expect(result.operations.openTickets).toBe(6);
    expect(result.operations.activeRequisitions).toBe(8);
    expect(result.complianceStatus.totalOpenItems).toBe(19);
    expect(result.complianceStatus.overdueStatutoryRequirements).toBe(2);
  });

  it('builds manager dashboard with attendance, actions and diversity', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce({ id: 'manager-1', companyId: 'company-1' });
    prisma.employee.findMany.mockResolvedValueOnce([
      {
        id: 'emp-1',
        firstName: 'A',
        lastName: 'One',
        employeeCode: 'E1',
        departmentId: 'dept-1',
        gender: 'MALE',
      },
      {
        id: 'emp-2',
        firstName: 'B',
        lastName: 'Two',
        employeeCode: 'E2',
        departmentId: 'dept-1',
        gender: 'FEMALE',
      },
      {
        id: 'emp-3',
        firstName: 'C',
        lastName: 'Three',
        employeeCode: 'E3',
        departmentId: 'dept-2',
        gender: null,
      },
    ]);

    prisma.attendance.count.mockResolvedValueOnce(2);
    prisma.leaveRequest.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    prisma.performanceReview.count.mockResolvedValueOnce(3);
    prisma.goal.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([
      {
        id: 'leave-1',
        fromDate: new Date('2026-03-01T00:00:00.000Z'),
        toDate: new Date('2026-03-03T00:00:00.000Z'),
        employee: { id: 'emp-1', firstName: 'A', lastName: 'One' },
      },
    ]);

    // In-tenant happy path: the actor belongs to the same company as the manager.
    const result = await service.getManagerDashboard('manager-1', {
      companyId: 'company-1',
    } as any);

    expect(result.teamSize).toBe(3);
    expect(result.attendance.presentToday).toBe(2);
    expect(result.pendingActions.leaveApprovals).toBe(2);
    expect(result.performanceSummary.completionRate).toBe(20);
    expect(result.teamDiversity).toHaveLength(3);
  });

  it('manager dashboard blocks cross-tenant access and missing managers', async () => {
    // Cross-tenant: actor in company-2 must not read company-1's manager team/PII.
    prisma.employee.findUnique.mockResolvedValueOnce({ id: 'manager-1', companyId: 'company-1' });
    await expect(
      service.getManagerDashboard('manager-1', { companyId: 'company-2' } as any)
    ).rejects.toThrow();
    // The guard must short-circuit before loading the team's PII.
    expect(prisma.employee.findMany).not.toHaveBeenCalled();

    // Unknown manager id is rejected (existence not leaked, team never loaded).
    prisma.employee.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.getManagerDashboard('does-not-exist', { companyId: 'company-1' } as any)
    ).rejects.toThrow();
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('computes people analytics distributions', async () => {
    jest.spyOn(service, 'getHeadcountSummary').mockResolvedValue({
      total: 3,
      active: 3,
      probation: 0,
      noticePeriod: 0,
      onLeave: 0,
      suspended: 0,
      byType: [],
    } as any);
    jest
      .spyOn(service, 'getDiversityMetrics')
      .mockResolvedValue({ totalActive: 3, genderDistribution: [] } as any);
    jest.spyOn(service as any, 'getOrgHealthIndex').mockResolvedValue({ score: 78 } as any);
    jest
      .spyOn(service as any, 'getTimeToProductivityMetric')
      .mockResolvedValue({ averageDays: 45 } as any);
    jest
      .spyOn(service as any, 'getHighPerformerRetentionMetric')
      .mockResolvedValue({ retentionRate: 92 } as any);
    jest
      .spyOn(service as any, 'getInternalMobilityMetric')
      .mockResolvedValue({ mobilityRate: 18 } as any);
    jest
      .spyOn(service as any, 'getSuccessionReadinessMetric')
      .mockResolvedValue({ readinessIndex: 62 } as any);
    jest.spyOn(service as any, 'getPeopleFinancialMetrics').mockResolvedValue({
      revenuePerEmployee: { value: 1200000, currency: 'INR' },
      costPerHire: 450000,
      trainingROI: { value: 28 },
      leaveLiability: { totalValue: 900000 },
    } as any);

    const now = Date.now();
    prisma.employee.findMany
      .mockResolvedValueOnce([
        { dateOfJoining: new Date(now - 100 * 24 * 60 * 60 * 1000) },
        { dateOfJoining: new Date(now - 800 * 24 * 60 * 60 * 1000) },
        { dateOfJoining: new Date(now - 2500 * 24 * 60 * 60 * 1000) },
      ])
      .mockResolvedValueOnce([
        { dateOfBirth: new Date('2002-01-01T00:00:00.000Z') },
        { dateOfBirth: new Date('1992-01-01T00:00:00.000Z') },
      ])
      .mockResolvedValueOnce([
        {
          id: 'm1',
          firstName: 'Mgr',
          lastName: 'One',
          _count: { reportees: 5 },
        },
        {
          id: 'm2',
          firstName: 'Mgr',
          lastName: 'Two',
          _count: { reportees: 3 },
        },
      ]);

    prisma.employee.groupBy
      .mockResolvedValueOnce([
        { departmentId: 'd1', _count: 2 },
        { departmentId: null, _count: 1 },
      ])
      .mockResolvedValueOnce([
        { locationId: 'l1', _count: 2 },
        { locationId: null, _count: 1 },
      ])
      .mockResolvedValueOnce([
        { gradeId: 'g1', _count: 2 },
        { gradeId: null, _count: 1 },
      ])
      .mockResolvedValueOnce([{ locationId: 'l1', _count: 2 }]);

    prisma.department.findMany.mockResolvedValue([{ id: 'd1', name: 'Engineering' }]);
    prisma.location.findMany.mockResolvedValue([
      {
        id: 'l1',
        name: 'Bangalore',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        latitude: 12.9716,
        longitude: 77.5946,
      },
    ]);
    prisma.grade.findMany.mockResolvedValue([{ id: 'g1', name: 'L3' }]);
    prisma.attendance.findMany.mockResolvedValue([
      { date: new Date('2026-01-06T00:00:00.000Z') },
      { date: new Date('2026-01-06T00:00:00.000Z') },
      { date: new Date('2026-01-08T00:00:00.000Z') },
    ]);

    const result = await service.getPeopleAnalytics({ companyId: 'company-1' } as any);

    expect(result.tenureDistribution).toHaveLength(5);
    expect(result.departmentDistribution).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ department: 'Engineering' }),
        expect.objectContaining({ department: 'Unassigned' }),
      ])
    );
    expect(result.locationDistribution).toEqual(
      expect.arrayContaining([expect.objectContaining({ location: 'Bangalore' })])
    );
    expect(result.spanOfControl).toEqual(
      expect.objectContaining({ totalManagers: 2, averageSpanOfControl: 4 })
    );
    expect(result.workforceMetrics?.orgHealthIndex?.score).toBe(78);
    expect(result.talentMetrics?.highPerformerRetention?.retentionRate).toBe(92);
    expect(result.financialMetrics?.costPerHire).toBe(450000);
    expect(result.visualizations?.heatMap?.maxCount).toBe(2);
    expect(result.visualizations?.geo?.[0]).toEqual(
      expect.objectContaining({
        location: 'Bangalore',
        latitude: 12.9716,
        longitude: 77.5946,
        headcount: 2,
      })
    );
  });

  it('computes attendance analytics', async () => {
    prisma.attendance.groupBy.mockResolvedValue([
      { status: 'PRESENT', _count: 20 },
      { status: 'ABSENT', _count: 3 },
    ]);
    prisma.attendance.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(23);
    prisma.attendance.aggregate.mockResolvedValue({ _avg: { totalWorkingMinutes: 510 } });

    const result = await service.getAttendanceAnalytics({ companyId: 'company-1' } as any);

    expect(result.totalRecords).toBe(23);
    expect(result.lateArrivals).toBe(4);
    expect(result.wfhDays).toBe(2);
    expect(result.averageWorkingHours).toBe(8.5);
  });

  it('computes leave analytics with status and type', async () => {
    prisma.leaveRequest.count.mockResolvedValue(12);
    prisma.leaveRequest.groupBy
      .mockResolvedValueOnce([
        { status: 'APPROVED', _count: 9 },
        { status: 'PENDING', _count: 3 },
      ])
      .mockResolvedValueOnce([{ leaveTypeId: 'lt-1', _count: 5, _sum: { totalDays: 14 } }]);
    prisma.leaveRequest.aggregate.mockResolvedValue({ _avg: { totalDays: 2.3 } });

    const result = await service.getLeaveAnalytics({
      companyId: 'company-1',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    } as any);

    expect(result.totalRequests).toBe(12);
    expect(result.byLeaveType[0]).toEqual({ leaveTypeId: 'lt-1', count: 5, totalDays: 14 });
    expect(result.averageLeaveDuration).toBe(2.3);

    // Finding 3: the window must use an overlap predicate (fromDate <= end AND toDate >= start)
    // so boundary-spanning leaves are not dropped.
    const where = prisma.leaveRequest.count.mock.calls[0][0].where;
    expect(where.fromDate).toEqual({ lte: new Date('2026-01-31') });
    expect(where.toDate).toEqual({ gte: new Date('2026-01-01') });
  });

  it('computes payroll analytics totals and average', async () => {
    prisma.payrollRun.findMany.mockResolvedValue([
      {
        month: 2,
        year: 2026,
        totalNet: 150000,
        totalGross: 180000,
        totalDeductions: 30000,
        totalEmployees: 50,
      },
      {
        month: 1,
        year: 2026,
        totalNet: 100000,
        totalGross: 120000,
        totalDeductions: 20000,
        totalEmployees: 45,
      },
    ]);

    const result = await service.getPayrollAnalytics({ companyId: 'company-1' } as any);

    expect(result.totalPayrollCost).toBe(250000);
    expect(result.averageMonthlyPayroll).toBe(125000);
    expect(result.recentPayrollRuns).toHaveLength(2);
  });

  it('computes recruitment analytics and offer acceptance rate', async () => {
    prisma.jobRequisition.findMany.mockResolvedValue([
      {
        id: 'r1',
        requesterId: 'mgr-1',
        status: 'OPEN',
        createdAt: new Date('2026-01-01'),
        closedAt: null,
      },
      {
        id: 'r2',
        requesterId: 'mgr-1',
        status: 'CLOSED',
        createdAt: new Date('2026-01-01'),
        closedAt: new Date('2026-01-11'),
      },
    ]);
    prisma.jobApplication.findMany.mockResolvedValue([
      {
        id: 'a1',
        stage: 'SCREENING',
        status: 'ACTIVE',
        createdAt: new Date('2026-01-02'),
        hiredAt: null,
        candidate: { source: 'LINKEDIN', gender: 'MALE' },
        requisition: { requesterId: 'mgr-1' },
      },
      {
        id: 'a2',
        stage: 'HIRED',
        status: 'HIRED',
        createdAt: new Date('2026-01-02'),
        hiredAt: new Date('2026-01-12'),
        candidate: { source: 'REFERRAL', gender: 'FEMALE' },
        requisition: { requesterId: 'mgr-1' },
      },
    ]);
    prisma.offer.findMany.mockResolvedValue([
      {
        id: 'o1',
        status: 'SENT',
        ctc: 1000,
        candidateExperienceScore: 4.5,
        createdAt: new Date('2026-01-05'),
        respondedAt: null,
        application: {
          candidate: { source: 'LINKEDIN', gender: 'MALE' },
          requisition: { requesterId: 'mgr-1' },
        },
      },
      {
        id: 'o2',
        status: 'ACCEPTED',
        ctc: 2000,
        candidateExperienceScore: 4.0,
        createdAt: new Date('2026-01-06'),
        respondedAt: new Date('2026-01-08'),
        application: {
          candidate: { source: 'REFERRAL', gender: 'FEMALE' },
          requisition: { requesterId: 'mgr-1' },
        },
      },
    ]);
    prisma.interview.findMany.mockResolvedValue([
      { id: 'i1', status: 'COMPLETED', applicationId: 'a1' },
      { id: 'i2', status: 'COMPLETED', applicationId: 'a2' },
    ]);

    const result = await service.getRecruitmentAnalytics({ companyId: 'company-1' } as any);

    expect(result.metrics.openRequisitions).toBe(1);
    expect(result.metrics.totalApplications).toBe(2);
    expect(result.metrics.offerAcceptanceRate).toBe(50);
    expect(result.metrics.timeToFill).toBe(10);
    expect(result.reports.sourceEffectiveness.length).toBeGreaterThan(0);
  });

  it('computes performance analytics buckets', async () => {
    prisma.goal.count.mockResolvedValue(40);
    prisma.goal.groupBy.mockResolvedValue([{ status: 'ACTIVE', _count: 20 }]);
    prisma.performanceReview.groupBy.mockResolvedValue([{ status: 'COMPLETED', _count: 15 }]);
    prisma.pIP.count.mockResolvedValue(2);

    const result = await service.getPerformanceAnalytics({ companyId: 'company-1' } as any);

    expect(result.totalGoals).toBe(40);
    expect(result.goalsByStatus[0]).toEqual({ status: 'ACTIVE', count: 20 });
    expect(result.activePips).toBe(2);
  });

  it('computes engagement analytics and mood trend', async () => {
    prisma.recognition.count.mockResolvedValue(15);
    prisma.survey.count.mockResolvedValue(3);
    prisma.moodCheckIn.findMany.mockResolvedValue([
      { date: new Date('2026-02-01T00:00:00.000Z'), mood: 'HAPPY' },
      { date: new Date('2026-02-01T00:00:00.000Z'), mood: 'VERY_HAPPY' },
      { date: new Date('2026-02-02T00:00:00.000Z'), mood: 'NEUTRAL' },
    ]);
    prisma.idea.count.mockResolvedValue(6);

    const result = await service.getEngagementAnalytics({ companyId: 'company-1' } as any);

    expect(result.totalRecognitions).toBe(15);
    expect(result.activeSurveys).toBe(3);
    expect(result.totalIdeas).toBe(6);
    expect(result.averageMoodRating).toBeGreaterThan(0);
    expect(result.moodTrend.length).toBeGreaterThan(0);
  });

  it('captures and fetches historical snapshots', async () => {
    jest.spyOn(service, 'getHeadcountSummary').mockResolvedValue({ total: 120 } as any);
    jest.spyOn(service, 'getCostMetrics').mockResolvedValue({ totalAnnualPayrollCost: 123 } as any);
    prisma.analyticsSnapshot.upsert.mockResolvedValue({ id: 'snap-1' });
    prisma.analyticsSnapshot.findMany.mockResolvedValue([{ id: 'snap-1' }]);

    const capture = await service.captureSnapshot('company-1');
    const historical = await service.getHistoricalSnapshots(
      'company-1',
      'DAILY_SUMMARY',
      '2026-01-01',
      '2026-01-31'
    );

    expect(capture.success).toBe(true);
    expect(prisma.analyticsSnapshot.upsert).toHaveBeenCalled();
    expect(historical).toEqual([{ id: 'snap-1' }]);
  });

  it('builds employee where filter and mood scoring helpers', () => {
    const where = (service as any).buildEmployeeWhere({
      companyId: 'company-1',
      departmentId: 'dept-1',
      locationId: 'loc-1',
    });

    expect(where).toEqual({ companyId: 'company-1', departmentId: 'dept-1', locationId: 'loc-1' });
    expect((service as any).moodToScore('VERY_HAPPY')).toBe(5);
    expect((service as any).moodToScore('SAD')).toBe(2);
    expect((service as any).moodToScore('VERY_SAD')).toBe(1);
    expect((service as any).moodToScore('UNKNOWN')).toBe(3);
  });

  it('covers all tenure and age bucket branches including null dates', async () => {
    const now = Date.now();
    prisma.employee.findMany
      .mockResolvedValueOnce([
        { dateOfJoining: null },
        { dateOfJoining: new Date(now - 100 * 24 * 60 * 60 * 1000) }, // <1
        { dateOfJoining: new Date(now - 500 * 24 * 60 * 60 * 1000) }, // 1-2
        { dateOfJoining: new Date(now - 1100 * 24 * 60 * 60 * 1000) }, // 2-5
        { dateOfJoining: new Date(now - 2500 * 24 * 60 * 60 * 1000) }, // 5-10
        { dateOfJoining: new Date(now - 4200 * 24 * 60 * 60 * 1000) }, // 10+
      ])
      .mockResolvedValueOnce([
        { dateOfBirth: null },
        { dateOfBirth: new Date(now - 20 * 365 * 24 * 60 * 60 * 1000) }, // <25
        { dateOfBirth: new Date(now - 27 * 365 * 24 * 60 * 60 * 1000) }, // 25-30
        { dateOfBirth: new Date(now - 33 * 365 * 24 * 60 * 60 * 1000) }, // 30-35
        { dateOfBirth: new Date(now - 37 * 365 * 24 * 60 * 60 * 1000) }, // 35-40
        { dateOfBirth: new Date(now - 45 * 365 * 24 * 60 * 60 * 1000) }, // 40-50
        { dateOfBirth: new Date(now - 55 * 365 * 24 * 60 * 60 * 1000) }, // 50+
      ]);

    const tenure = await (service as any).getTenureDistribution({ companyId: 'company-1' });
    const age = await (service as any).getAgeDistribution({ companyId: 'company-1' });

    expect(tenure.find((t: any) => t.range === '<1 year')?.count).toBe(1);
    expect(tenure.find((t: any) => t.range === '1-2 years')?.count).toBe(1);
    expect(tenure.find((t: any) => t.range === '2-5 years')?.count).toBe(1);
    expect(tenure.find((t: any) => t.range === '5-10 years')?.count).toBe(1);
    expect(tenure.find((t: any) => t.range === '10+ years')?.count).toBe(1);

    expect(age.find((t: any) => t.range === '<25')?.count).toBe(1);
    expect(age.find((t: any) => t.range === '25-30')?.count).toBe(1);
    expect(age.find((t: any) => t.range === '30-35')?.count).toBe(1);
    expect(age.find((t: any) => t.range === '35-40')?.count).toBe(1);
    expect(age.find((t: any) => t.range === '40-50')?.count).toBe(1);
    expect(age.find((t: any) => t.range === '50+')?.count).toBe(1);
  });

  it('returns geo distribution points and aggregates by country/state/city', async () => {
    prisma.employee.groupBy.mockResolvedValue([
      { locationId: 'loc-bom', _count: 7 },
      { locationId: 'loc-blr', _count: 3 },
      { locationId: 'loc-nyc', _count: 5 },
      { locationId: 'loc-no-coords', _count: 9 },
    ] as any);
    prisma.location.findMany.mockResolvedValue([
      {
        id: 'loc-bom',
        name: 'Mumbai HQ',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        latitude: '19.0760',
        longitude: '72.8777',
      },
      {
        id: 'loc-blr',
        name: 'Bangalore Office',
        city: 'Bangalore',
        state: 'Karnataka',
        country: 'India',
        latitude: '12.9716',
        longitude: '77.5946',
      },
      {
        id: 'loc-nyc',
        name: 'New York Office',
        city: 'New York',
        state: 'NY',
        country: 'USA',
        latitude: '40.7128',
        longitude: '-74.006',
      },
      {
        id: 'loc-no-coords',
        name: 'Remote Hub',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        latitude: null,
        longitude: null,
      },
    ] as any);

    const result = await service.getGeoDistribution({ companyId: 'company-1' } as any);

    expect(result.totalMappedHeadcount).toBe(15);
    expect(result.points).toHaveLength(3);
    expect(result.points.every(p => p.latitude !== null && p.longitude !== null)).toBe(true);

    const india = result.byCountry.find(row => row.name === 'India');
    expect(india?.headcount).toBe(10);
    expect(india?.percentage).toBeCloseTo(66.7, 1);

    const usa = result.byCountry.find(row => row.name === 'USA');
    expect(usa?.headcount).toBe(5);

    expect(result.byState.find(row => row.name === 'Maharashtra')?.headcount).toBe(7);
    expect(result.byCity.find(row => row.name === 'Mumbai')?.headcount).toBe(7);
  });

  it('returns empty geo distribution when no geocoded locations exist', async () => {
    prisma.employee.groupBy.mockResolvedValue([] as any);

    const result = await service.getGeoDistribution({ companyId: 'company-1' } as any);

    expect(result).toEqual({
      totalMappedHeadcount: 0,
      points: [],
      byCountry: [],
      byState: [],
      byCity: [],
    });
    expect(prisma.location.findMany).not.toHaveBeenCalled();
  });
});
