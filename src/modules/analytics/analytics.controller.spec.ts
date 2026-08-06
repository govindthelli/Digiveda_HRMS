import { ForbiddenException } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';

describe('AnalyticsController', () => {
  let controller: AnalyticsController;

  const analyticsService = {
    getExecutiveDashboard: jest.fn(),
    getHrOperationsDashboard: jest.fn(),
    getManagerDashboard: jest.fn(),
    getPeopleAnalytics: jest.fn(),
    getGeoDistribution: jest.fn(),
    getHeadcountSummary: jest.fn(),
    getAttendanceAnalytics: jest.fn(),
    getLeaveAnalytics: jest.fn(),
    getPayrollAnalytics: jest.fn(),
    getRecruitmentAnalytics: jest.fn(),
    getPerformanceAnalytics: jest.fn(),
    getEngagementAnalytics: jest.fn(),
    getHiringTrends: jest.fn(),
    getAttritionTrends: jest.fn(),
    captureSnapshot: jest.fn(),
    getHistoricalSnapshots: jest.fn(),
    getRecruitmentSnapshots: jest.fn(),
  };

  // Tenant-bound caller (non-super-admin) pinned to company-1.
  const companyUser = {
    id: 'user-1',
    companyId: 'company-1',
    employee: { id: 'emp-1', companyId: 'company-1' },
    role: { code: 'HR_ADMIN' },
  } as any;

  // Super-admin with no bound company → may target any company.
  const superAdmin = {
    id: 'user-super',
    isSuperAdmin: true,
    role: { code: 'SUPER_ADMIN' },
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AnalyticsController(analyticsService as any);
  });

  it('delegates executive dashboard query to service scoped to the caller company', async () => {
    analyticsService.getExecutiveDashboard.mockResolvedValue({ ok: true });

    const filters = { companyId: 'company-1' } as any;
    const result = await controller.getExecutiveDashboard(filters, companyUser);

    expect(analyticsService.getExecutiveDashboard).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1' })
    );
    expect(result).toEqual({ ok: true });
  });

  it('pins the company filter to the caller even when none is supplied', async () => {
    analyticsService.getPeopleAnalytics.mockResolvedValue({ ok: true });

    await controller.getPeopleAnalytics({} as any, companyUser);

    expect(analyticsService.getPeopleAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1' })
    );
  });

  it('rejects a cross-company companyId for a tenant-bound caller', () => {
    expect(() =>
      controller.getExecutiveDashboard({ companyId: 'other-company' } as any, companyUser)
    ).toThrow(ForbiddenException);
    expect(analyticsService.getExecutiveDashboard).not.toHaveBeenCalled();
  });

  it('allows a super-admin to target any company', async () => {
    analyticsService.getLeaveAnalytics.mockResolvedValue({ ok: true });

    await controller.getLeaveAnalytics({ companyId: 'any-company' } as any, superAdmin);

    expect(analyticsService.getLeaveAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'any-company' })
    );
  });

  it('rejects a cross-company snapshot path param for a tenant-bound caller', () => {
    expect(() =>
      controller.getRecruitmentSnapshots('other-company', companyUser, '2026-01-01', '2026-01-31')
    ).toThrow(ForbiddenException);
    expect(analyticsService.getRecruitmentSnapshots).not.toHaveBeenCalled();
  });

  it('resolves current-user manager dashboard', async () => {
    analyticsService.getManagerDashboard.mockResolvedValue({ teamSize: 5 });

    const user = {
      id: 'user-1',
      employee: { id: 'emp-1' },
    } as any;
    const result = await controller.getMyManagerDashboard(user);

    expect(analyticsService.getManagerDashboard).toHaveBeenCalledWith('emp-1', user);
    expect(result).toEqual({ teamSize: 5 });
  });

  it('delegates geo distribution query to service', async () => {
    analyticsService.getGeoDistribution.mockResolvedValue({
      totalMappedHeadcount: 12,
      points: [],
      byCountry: [],
      byState: [],
      byCity: [],
    });

    const filters = { companyId: 'company-1' } as any;
    const result = await controller.getGeoDistribution(filters, companyUser);

    expect(analyticsService.getGeoDistribution).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1' })
    );
    expect(result.totalMappedHeadcount).toBe(12);
  });

  it('builds headcount where filter before delegating', async () => {
    analyticsService.getHeadcountSummary.mockResolvedValue({ total: 10 });

    const result = await controller.getHeadcountSummary(
      {
        companyId: 'company-1',
        departmentId: 'dept-1',
      } as any,
      companyUser
    );

    expect(analyticsService.getHeadcountSummary).toHaveBeenCalledWith({
      companyId: 'company-1',
      departmentId: 'dept-1',
    });
    expect(result).toEqual({ total: 10 });
  });
});
