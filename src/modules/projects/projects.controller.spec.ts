import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

describe('ProjectsController', () => {
  let controller: ProjectsController;
  const employeeUser = {
    employee: {
      id: 'employee-1',
      companyId: 'company-1',
    },
    role: {
      code: 'EMPLOYEE',
      name: 'EMPLOYEE',
    },
    isSuperAdmin: false,
  };
  const superAdminUser = {
    employee: {
      id: 'employee-1',
      companyId: 'company-1',
    },
    role: {
      code: 'SUPER_ADMIN',
      name: 'SUPER_ADMIN',
    },
    isSuperAdmin: true,
  };
  const hrAdminUser = {
    employee: { id: 'hr-1', companyId: 'company-1' },
    role: { code: 'HR_ADMIN', name: 'HR_ADMIN' },
    isSuperAdmin: false,
  };
  // Tenant-bound SUPER_ADMIN: role code only, no platform flag.
  const tenantSuperAdminUser = {
    employee: { id: 'sa-1', companyId: 'company-1' },
    companyId: 'company-1',
    role: { code: 'SUPER_ADMIN', name: 'SUPER_ADMIN' },
    isSuperAdmin: false,
  };
  const expectedHrAdminActor = expect.objectContaining({
    companyId: 'company-1',
    employeeId: 'hr-1',
    roleCode: 'HR_ADMIN',
    isSuperAdmin: false,
  });
  const expectedEmployeeActor = expect.objectContaining({
    companyId: 'company-1',
    employeeId: 'employee-1',
    roleCode: 'EMPLOYEE',
    isSuperAdmin: false,
  });
  const expectedAdminActor = expect.objectContaining({
    companyId: 'company-2',
    employeeId: 'employee-1',
    roleCode: 'SUPER_ADMIN',
    isSuperAdmin: true,
  });
  const serviceMock = {
    createProject: jest.fn(),
    findProjects: jest.fn(),
    findProjectHierarchy: jest.fn(),
    createProjectTask: jest.fn(),
    findProjectTasks: jest.fn(),
    updateProjectTask: jest.fn(),
    createProjectMilestone: jest.fn(),
    findProjectMilestones: jest.fn(),
    updateProjectMilestone: jest.fn(),
    createProjectResourceAllocation: jest.fn(),
    findProjectResourceAllocations: jest.fn(),
    updateProjectResourceAllocation: jest.fn(),
    createProjectBudgetAllocation: jest.fn(),
    findProjectBudgetAllocations: jest.fn(),
    updateProjectBudgetAllocation: jest.fn(),
    getProjectTracking: jest.fn(),
    createTimesheetEntry: jest.fn(),
    createWeeklyTimesheetEntries: jest.fn(),
    findTimesheetEntries: jest.fn(),
    updateTimesheetEntry: jest.fn(),
    getDashboard: jest.fn(),
    submitTimesheetEntry: jest.fn(),
    reviewTimesheetEntry: jest.fn(),
    startTimer: jest.fn(),
    stopTimer: jest.fn(),
    copyPreviousWeek: jest.fn(),
    createTimesheetLockPeriod: jest.fn(),
    findTimesheetLockPeriods: jest.fn(),
    updateTimesheetLockPeriod: jest.fn(),
    createTimesheetFavorite: jest.fn(),
    findTimesheetFavorites: jest.fn(),
    updateTimesheetFavorite: jest.fn(),
    getComplianceSummary: jest.fn(),
    getProjectTimeAnalysis: jest.fn(),
    getResourceUtilizationReport: jest.fn(),
    getBillingReport: jest.fn(),
    findProjectById: jest.fn(),
    updateProject: jest.fn(),
  };

  beforeEach(() => {
    controller = new ProjectsController(serviceMock as unknown as ProjectsService);
    jest.clearAllMocks();
  });

  it('admits HR_MANAGER to timesheet review and keeps project create as setup-only', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.reviewTimesheetEntry)
    ).toEqual(['MANAGER', 'HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN']);
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.createProject)).toEqual([
      'MANAGER',
      'HR_ADMIN',
      'SUPER_ADMIN',
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.findProjects)).toEqual(
      expect.arrayContaining(['EMPLOYEE', 'HR_MANAGER', 'HR_ADMIN'])
    );
    expect(
      Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.getBillingReport)
    ).toEqual(['MANAGER', 'HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN']);
  });

  it('findProjects should delegate to service', async () => {
    serviceMock.findProjects.mockResolvedValue([]);

    const result = await controller.findProjects('company-1', undefined, employeeUser as any);

    expect(result).toEqual([]);
    expect(serviceMock.findProjects).toHaveBeenCalledWith(
      'company-1',
      undefined,
      undefined,
      expectedEmployeeActor
    );
  });

  it('findTimesheetEntries should delegate to service', async () => {
    serviceMock.findTimesheetEntries.mockResolvedValue([]);

    const result = await controller.findTimesheetEntries(
      'company-1',
      undefined,
      undefined,
      undefined,
      employeeUser as any
    );

    expect(result).toEqual([]);
    expect(serviceMock.findTimesheetEntries).toHaveBeenCalledWith(
      'company-1',
      undefined,
      undefined,
      undefined,
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        isSuperAdmin: false,
      }),
      undefined
    );
  });

  it('getDashboard should delegate to service', async () => {
    serviceMock.getDashboard.mockResolvedValue({ totalProjects: 0 });

    const result = await controller.getDashboard('company-1', employeeUser as any);

    expect(result).toEqual({ totalProjects: 0 });
    expect(serviceMock.getDashboard).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        isSuperAdmin: false,
      })
    );
  });

  it('project setup and tracking endpoints should resolve tenant scope and delegate to service', () => {
    controller.createProject(
      {
        companyId: 'company-1',
        code: 'PRJ-1',
        name: 'Implementation',
      } as any,
      employeeUser as any
    );
    expect(serviceMock.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        code: 'PRJ-1',
        name: 'Implementation',
      }),
      expectedEmployeeActor
    );

    controller.getProjectHierarchy('company-2', superAdminUser as any);
    expect(serviceMock.findProjectHierarchy).toHaveBeenCalledWith('company-2', expectedAdminActor);

    controller.createProjectTask(
      'project-1',
      { companyId: 'company-1', title: 'Build approvals' } as any,
      employeeUser as any
    );
    expect(serviceMock.createProjectTask).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({ companyId: 'company-1', title: 'Build approvals' }),
      expectedEmployeeActor
    );

    const actorMatcher = expectedEmployeeActor;

    controller.findProjectTasks(
      'project-1',
      'IN_PROGRESS' as any,
      'employee-2',
      undefined,
      undefined,
      employeeUser as any
    );
    expect(serviceMock.findProjectTasks).toHaveBeenCalledWith(
      'project-1',
      'IN_PROGRESS',
      'employee-2',
      undefined,
      actorMatcher
    );

    controller.updateProjectTask(
      'project-1',
      'task-1',
      { status: 'DONE' } as any,
      employeeUser as any
    );
    expect(serviceMock.updateProjectTask).toHaveBeenCalledWith(
      'project-1',
      'task-1',
      { status: 'DONE' },
      actorMatcher
    );

    controller.createProjectMilestone(
      'project-1',
      { companyId: 'company-1', name: 'Go live' } as any,
      employeeUser as any
    );
    expect(serviceMock.createProjectMilestone).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({ companyId: 'company-1', name: 'Go live' }),
      expectedEmployeeActor
    );

    controller.findProjectMilestones(
      'project-1',
      'PLANNED' as any,
      undefined,
      undefined,
      employeeUser as any
    );
    expect(serviceMock.findProjectMilestones).toHaveBeenCalledWith(
      'project-1',
      'PLANNED',
      undefined,
      actorMatcher
    );

    controller.updateProjectMilestone(
      'project-1',
      'milestone-1',
      { status: 'COMPLETED' } as any,
      employeeUser as any
    );
    expect(serviceMock.updateProjectMilestone).toHaveBeenCalledWith(
      'project-1',
      'milestone-1',
      { status: 'COMPLETED' },
      actorMatcher
    );

    controller.createProjectResourceAllocation(
      'project-1',
      { companyId: 'company-1', employeeId: 'employee-2', startDate: '2026-05-01' } as any,
      employeeUser as any
    );
    expect(serviceMock.createProjectResourceAllocation).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-2',
        startDate: '2026-05-01',
      }),
      expectedEmployeeActor
    );

    controller.findProjectResourceAllocations(
      'project-1',
      'ACTIVE' as any,
      undefined,
      undefined,
      employeeUser as any
    );
    expect(serviceMock.findProjectResourceAllocations).toHaveBeenCalledWith(
      'project-1',
      'ACTIVE',
      undefined,
      actorMatcher
    );

    controller.updateProjectResourceAllocation(
      'project-1',
      'resource-1',
      {
        status: 'RELEASED',
      } as any,
      employeeUser as any
    );
    expect(serviceMock.updateProjectResourceAllocation).toHaveBeenCalledWith(
      'project-1',
      'resource-1',
      { status: 'RELEASED' },
      actorMatcher
    );

    controller.createProjectBudgetAllocation(
      'project-1',
      { companyId: 'company-1', category: 'Delivery', allocatedAmount: 1000 } as any,
      employeeUser as any
    );
    expect(serviceMock.createProjectBudgetAllocation).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        companyId: 'company-1',
        category: 'Delivery',
        allocatedAmount: 1000,
      }),
      expectedEmployeeActor
    );

    controller.findProjectBudgetAllocations('project-1', undefined, undefined, employeeUser as any);
    expect(serviceMock.findProjectBudgetAllocations).toHaveBeenCalledWith(
      'project-1',
      undefined,
      actorMatcher
    );

    controller.updateProjectBudgetAllocation(
      'project-1',
      'budget-1',
      {
        utilizedAmount: 500,
      } as any,
      employeeUser as any
    );
    expect(serviceMock.updateProjectBudgetAllocation).toHaveBeenCalledWith(
      'project-1',
      'budget-1',
      { utilizedAmount: 500 },
      actorMatcher
    );

    controller.getProjectTracking('project-1', employeeUser as any);
    expect(serviceMock.getProjectTracking).toHaveBeenCalledWith('project-1', actorMatcher);

    controller.findProjectById('project-1', employeeUser as any);
    expect(serviceMock.findProjectById).toHaveBeenCalledWith('project-1', actorMatcher);

    controller.updateProject('project-1', { status: 'CANCELLED' } as any, employeeUser as any);
    expect(serviceMock.updateProject).toHaveBeenCalledWith(
      'project-1',
      { status: 'CANCELLED' },
      actorMatcher
    );
  });

  it('timesheet workflow endpoints should resolve tenant scope, actor context, and delegate to service', () => {
    controller.createTimesheetEntry(
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        workDate: '2026-05-04',
        hours: 8,
        entryType: 'PROJECT',
      } as any,
      employeeUser as any
    );
    expect(serviceMock.createTimesheetEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        workDate: '2026-05-04',
        hours: 8,
      }),
      expectedEmployeeActor
    );

    controller.createWeeklyTimesheetEntries(
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        weekStartDate: '2026-05-04',
        dailyHours: 8,
      } as any,
      employeeUser as any
    );
    expect(serviceMock.createWeeklyTimesheetEntries).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        weekStartDate: '2026-05-04',
        dailyHours: 8,
      }),
      expectedEmployeeActor
    );

    controller.updateTimesheetEntry(
      'timesheet-1',
      { description: 'Updated work' } as any,
      employeeUser as any
    );
    expect(serviceMock.updateTimesheetEntry).toHaveBeenCalledWith(
      'timesheet-1',
      { description: 'Updated work' },
      expectedEmployeeActor
    );

    controller.submitTimesheetEntry('timesheet-1', {} as any, employeeUser as any);
    expect(serviceMock.submitTimesheetEntry).toHaveBeenCalledWith(
      'timesheet-1',
      expectedEmployeeActor
    );

    controller.reviewTimesheetEntry(
      'timesheet-1',
      { status: 'REVISION_REQUESTED', rejectedReason: 'Missing task notes' } as any,
      employeeUser as any
    );
    expect(serviceMock.reviewTimesheetEntry).toHaveBeenCalledWith(
      'timesheet-1',
      { status: 'REVISION_REQUESTED', rejectedReason: 'Missing task notes' },
      expectedEmployeeActor
    );

    controller.startTimer(
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        projectId: 'project-1',
        source: 'WEB',
      } as any,
      employeeUser as any
    );
    expect(serviceMock.startTimer).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        projectId: 'project-1',
        source: 'WEB',
      }),
      expectedEmployeeActor
    );

    controller.stopTimer(
      { employeeId: 'employee-1', entryType: 'PROJECT' } as any,
      employeeUser as any
    );
    expect(serviceMock.stopTimer).toHaveBeenCalledWith(
      { employeeId: 'employee-1', entryType: 'PROJECT' },
      expectedEmployeeActor
    );

    controller.copyPreviousWeek(
      { companyId: 'company-1', employeeId: 'employee-1', weekStartDate: '2026-05-04' } as any,
      employeeUser as any
    );
    expect(serviceMock.copyPreviousWeek).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        weekStartDate: '2026-05-04',
      }),
      expectedEmployeeActor
    );
  });

  it('lock period and favorite endpoints should delegate with the expected soft-state controls', () => {
    controller.createTimesheetLockPeriod(
      {
        companyId: 'company-1',
        periodStart: '2026-05-01',
        periodEnd: '2026-05-31',
        isLocked: true,
      } as any,
      hrAdminUser as any
    );
    expect(serviceMock.createTimesheetLockPeriod).toHaveBeenCalledWith(
      {
        companyId: 'company-1',
        periodStart: '2026-05-01',
        periodEnd: '2026-05-31',
        isLocked: true,
      },
      expectedHrAdminActor
    );

    controller.findTimesheetLockPeriods('company-1', false, undefined, undefined, employeeUser as any);
    expect(serviceMock.findTimesheetLockPeriods).toHaveBeenCalledWith(
      'company-1',
      false,
      undefined,
      expectedEmployeeActor
    );

    controller.updateTimesheetLockPeriod('lock-1', { isLocked: false } as any, hrAdminUser as any);
    expect(serviceMock.updateTimesheetLockPeriod).toHaveBeenCalledWith(
      'lock-1',
      { isLocked: false },
      expectedHrAdminActor
    );

    controller.createTimesheetFavorite(
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        label: 'Standup',
        entryType: 'INTERNAL',
        isActive: true,
      } as any,
      employeeUser as any
    );
    expect(serviceMock.createTimesheetFavorite).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
        label: 'Standup',
        entryType: 'INTERNAL',
        isActive: true,
      }),
      expectedEmployeeActor
    );

    controller.findTimesheetFavorites('company-1', 'employee-1', true, employeeUser as any);
    expect(serviceMock.findTimesheetFavorites).toHaveBeenCalledWith(
      'company-1',
      'employee-1',
      true,
      expectedEmployeeActor,
      undefined
    );

    controller.updateTimesheetFavorite(
      'favorite-1',
      { isActive: false } as any,
      employeeUser as any
    );
    expect(serviceMock.updateTimesheetFavorite).toHaveBeenCalledWith(
      'favorite-1',
      { isActive: false },
      expectedEmployeeActor
    );
  });

  it('report endpoints should resolve super-admin company override and pass actor context', () => {
    controller.getComplianceSummary(
      { companyId: 'company-2', employeeId: 'employee-2', dateFrom: '2026-05-01' } as any,
      superAdminUser as any
    );
    expect(serviceMock.getComplianceSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-2',
        employeeId: 'employee-2',
        dateFrom: '2026-05-01',
      }),
      expectedAdminActor
    );

    controller.getProjectTimeAnalysis(
      { companyId: 'company-2', projectId: 'project-1' } as any,
      superAdminUser as any
    );
    expect(serviceMock.getProjectTimeAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-2', projectId: 'project-1' }),
      expectedAdminActor
    );

    controller.getResourceUtilizationReport(
      { companyId: 'company-2', employeeId: 'employee-2' } as any,
      superAdminUser as any
    );
    expect(serviceMock.getResourceUtilizationReport).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-2', employeeId: 'employee-2' }),
      expectedAdminActor
    );

    controller.getBillingReport(
      { companyId: 'company-2', dateTo: '2026-05-31' } as any,
      superAdminUser as any
    );
    expect(serviceMock.getBillingReport).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-2', dateTo: '2026-05-31' }),
      expectedAdminActor
    );

    controller.getDashboard('company-2', superAdminUser as any);
    expect(serviceMock.getDashboard).toHaveBeenCalledWith('company-2', expectedAdminActor);
  });

  it('tenant-scoped endpoints should reject cross-company access before service execution', () => {
    expect(() =>
      controller.createTimesheetEntry(
        {
          companyId: 'company-2',
          employeeId: 'employee-1',
          workDate: '2026-05-04',
          hours: 8,
        } as any,
        employeeUser as any
      )
    ).toThrow(BadRequestException);
    expect(serviceMock.createTimesheetEntry).not.toHaveBeenCalled();
  });

  it('tenant-scoped endpoints should require company context for unaffiliated users', () => {
    expect(() =>
      controller.findProjects(undefined, undefined, {
        employee: { id: 'employee-1' },
        role: { code: 'EMPLOYEE' },
      } as any)
    ).toThrow(BadRequestException);
    expect(serviceMock.findProjects).not.toHaveBeenCalled();
  });

  describe('Phase 1 P0 security', () => {
    it('limits lock and unlock to HR administrators at the role gate', () => {
      expect(
        Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.createTimesheetLockPeriod)
      ).toEqual(['HR_ADMIN', 'SUPER_ADMIN']);
      expect(
        Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.updateTimesheetLockPeriod)
      ).toEqual(['HR_ADMIN', 'SUPER_ADMIN']);
    });

    it('rejects a request-supplied companyId on lock-period routes before the service runs', () => {
      expect(() =>
        controller.createTimesheetLockPeriod(
          { companyId: 'company-2', periodStart: '2026-05-01', periodEnd: '2026-05-31' } as any,
          hrAdminUser as any
        )
      ).toThrow(BadRequestException);
      expect(() =>
        controller.findTimesheetLockPeriods('company-2', undefined, undefined, undefined, hrAdminUser as any)
      ).toThrow(BadRequestException);
      expect(() =>
        controller.updateTimesheetLockPeriod(
          'lock-1',
          { companyId: 'company-2', isLocked: false } as any,
          hrAdminUser as any
        )
      ).toThrow(BadRequestException);
      expect(serviceMock.createTimesheetLockPeriod).not.toHaveBeenCalled();
      expect(serviceMock.findTimesheetLockPeriods).not.toHaveBeenCalled();
      expect(serviceMock.updateTimesheetLockPeriod).not.toHaveBeenCalled();
    });

    it('derives the lock-period company from the session when none is supplied', () => {
      controller.findTimesheetLockPeriods(undefined, undefined, undefined, undefined, hrAdminUser as any);
      expect(serviceMock.findTimesheetLockPeriods).toHaveBeenCalledWith(
        'company-1',
        undefined,
        undefined,
        expectedHrAdminActor
      );
    });

    it('rejects a request-supplied companyId on project create and nested creates', () => {
      expect(() =>
        controller.createProject(
          { companyId: 'company-2', code: 'X', name: 'X' } as any,
          hrAdminUser as any
        )
      ).toThrow(BadRequestException);
      expect(() =>
        controller.createProjectTask(
          'project-1',
          { companyId: 'company-2', title: 'X' } as any,
          hrAdminUser as any
        )
      ).toThrow(BadRequestException);
      expect(serviceMock.createProject).not.toHaveBeenCalled();
      expect(serviceMock.createProjectTask).not.toHaveBeenCalled();
    });

    it('does not treat a tenant-bound SUPER_ADMIN role as platform break-glass', () => {
      expect(() =>
        controller.findProjects('company-2', undefined, tenantSuperAdminUser as any)
      ).toThrow(BadRequestException);

      controller.findProjectById('project-1', tenantSuperAdminUser as any);
      expect(serviceMock.findProjectById).toHaveBeenCalledWith(
        'project-1',
        expect.objectContaining({
          companyId: 'company-1',
          roleCode: 'SUPER_ADMIN',
          isSuperAdmin: false,
        })
      );
    });

    it('keeps project setup routes on the existing role gate', () => {
      for (const handler of [
        'createProject',
        'updateProject',
        'createProjectTask',
        'updateProjectTask',
        'createProjectResourceAllocation',
        'updateProjectResourceAllocation',
        'createProjectBudgetAllocation',
        'updateProjectBudgetAllocation',
      ] as const) {
        expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype[handler])).toEqual([
          'MANAGER',
          'HR_ADMIN',
          'SUPER_ADMIN',
        ]);
      }
    });
  });
});
