import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TimesheetEntryStatus, TimesheetEntryType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ProjectsService } from './projects.service';

describe('ProjectsService', () => {
  let service: ProjectsService;
  const formatDateOnly = (date: Date) => date.toISOString().split('T')[0];
  const daysAgo = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() - days);
    return formatDateOnly(date);
  };
  const prismaMock = {
    $transaction: jest.fn((arg: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>)) =>
      typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg)
    ),
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    department: {
      findFirst: jest.fn(),
    },
    project: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    timesheetEntry: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      count: jest.fn(),
      updateMany: jest.fn(),
    },
    projectTask: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    projectMilestone: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    projectResourceAllocation: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
    projectBudgetAllocation: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
    timesheetTimerSession: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    timesheetLockPeriod: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    timesheetFavorite: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ProjectsService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
    jest.clearAllMocks();
    prismaMock.employee.findMany.mockResolvedValue([]);
  });

  it('findProjects should query by company id', async () => {
    prismaMock.project.findMany.mockResolvedValue([]);

    const result = await service.findProjects('company-1');

    expect(result).toEqual([]);
    expect(prismaMock.project.findMany).toHaveBeenCalled();
  });

  it('findProjects should limit employees to allocated or booked projects', async () => {
    prismaMock.project.findMany.mockResolvedValue([]);

    await service.findProjects('company-1', undefined, undefined, {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'EMPLOYEE',
      isSuperAdmin: false,
    });

    expect(prismaMock.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          OR: expect.arrayContaining([
            { resourceAllocations: { some: { employeeId: 'employee-1' } } },
            { timesheets: { some: { employeeId: 'employee-1' } } },
          ]),
        }),
      })
    );
  });

  it('findProjectById should throw NotFoundException when missing', async () => {
    prismaMock.project.findUnique.mockResolvedValue(null);

    await expect(service.findProjectById('project-1')).rejects.toThrow(NotFoundException);
  });

  it('findTimesheetEntries should query by company id', async () => {
    prismaMock.timesheetEntry.findMany.mockResolvedValue([]);

    const result = await service.findTimesheetEntries('company-1');

    expect(result).toEqual([]);
    expect(prismaMock.timesheetEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('findTimesheetEntries should scope managers to self and reportees', async () => {
    prismaMock.employee.findMany.mockResolvedValue([{ id: 'employee-2' }]);
    prismaMock.timesheetEntry.findMany.mockResolvedValue([]);

    await service.findTimesheetEntries('company-1', undefined, undefined, undefined, {
      companyId: 'company-1',
      employeeId: 'manager-1',
      roleCode: 'MANAGER',
      isSuperAdmin: false,
    });

    expect(prismaMock.timesheetEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          employeeId: { in: ['manager-1', 'employee-2'] },
        }),
      })
    );
  });

  it('findTimesheetEntries should reject a manager listing someone outside their team', async () => {
    prismaMock.employee.findMany.mockResolvedValue([{ id: 'employee-2' }]);

    await expect(
      service.findTimesheetEntries('company-1', 'employee-9', undefined, undefined, {
        companyId: 'company-1',
        employeeId: 'manager-1',
        roleCode: 'HR_MANAGER',
        isSuperAdmin: false,
      })
    ).rejects.toThrow(ForbiddenException);
  });

  it('getDashboard should not count company-wide projects for an employee', async () => {
    prismaMock.project.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    prismaMock.timesheetEntry.aggregate.mockResolvedValue({ _sum: { hours: 8 } });
    prismaMock.timesheetEntry.groupBy.mockResolvedValue([]);

    await service.getDashboard('company-1', {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'EMPLOYEE',
      isSuperAdmin: false,
    });

    expect(prismaMock.project.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          OR: expect.any(Array),
        }),
      })
    );
  });

  it('findTimesheetEntries should reject access to another employee for non-privileged actor', async () => {
    await expect(
      service.findTimesheetEntries('company-1', 'employee-2', undefined, undefined, {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        isSuperAdmin: false,
      })
    ).rejects.toThrow(ForbiddenException);
  });

  it('getDashboard should aggregate project and timesheet metrics', async () => {
    prismaMock.project.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2);
    prismaMock.timesheetEntry.aggregate.mockResolvedValue({ _sum: { hours: 12 } });
    prismaMock.timesheetEntry.groupBy.mockResolvedValue([
      { status: 'APPROVED', _count: { _all: 3 } },
    ]);

    const result = await service.getDashboard('company-1');

    expect(result).toEqual({
      totalProjects: 4,
      activeProjects: 2,
      totalLoggedHours: 12,
      timesheetsByStatus: { APPROVED: 3 },
    });
  });

  it('stopTimer should reject PROJECT entry when timer has no project/task', async () => {
    prismaMock.timesheetTimerSession.findFirst.mockResolvedValue({
      id: 'timer-1',
      companyId: 'company-1',
      projectId: null,
      taskId: null,
      employeeId: 'employee-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      description: 'work',
      isBillable: true,
    });

    await expect(
      service.stopTimer({
        employeeId: 'employee-1',
        entryType: TimesheetEntryType.PROJECT,
      })
    ).rejects.toThrow(BadRequestException);
  });

  it('createTimesheetEntry should reject creating entries in non-draft status', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
    const workDate = daysAgo(1);

    await expect(
      service.createTimesheetEntry({
        companyId: 'company-1',
        employeeId: 'employee-1',
        workDate,
        hours: 8,
        description: 'status bypass attempt',
        entryType: TimesheetEntryType.LEAVE,
        status: TimesheetEntryStatus.SUBMITTED,
      })
    ).rejects.toThrow(BadRequestException);

    expect(prismaMock.timesheetEntry.create).not.toHaveBeenCalled();
  });

  it('createTimesheetEntry should block non-privileged actors from creating timesheets for another employee', async () => {
    const workDate = daysAgo(1);
    await expect(
      service.createTimesheetEntry(
        {
          companyId: 'company-1',
          employeeId: 'employee-2',
          workDate,
          hours: 8,
          description: 'ownership bypass attempt',
          entryType: TimesheetEntryType.LEAVE,
        },
        {
          companyId: 'company-1',
          employeeId: 'employee-1',
          roleCode: 'EMPLOYEE',
          isSuperAdmin: false,
        }
      )
    ).rejects.toThrow(ForbiddenException);

    expect(prismaMock.timesheetEntry.create).not.toHaveBeenCalled();
  });

  it('createWeeklyTimesheetEntries should create all 7 entries inside a single transaction', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
    const weekStartDate = daysAgo(6);
    prismaMock.timesheetEntry.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: `entry-${String(data.workDate)}`,
          ...data,
        })
    );

    const result = await service.createWeeklyTimesheetEntries({
      companyId: 'company-1',
      employeeId: 'employee-1',
      weekStartDate,
      dailyHours: 8,
      description: 'weekly leave',
      entryType: TimesheetEntryType.LEAVE,
    });

    expect(result.created).toBe(7);
    expect(prismaMock.timesheetEntry.create).toHaveBeenCalledTimes(7);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction.mock.calls[0][0]).toHaveLength(7);
  });

  it('updateTimesheetEntry should reject direct status mutation', async () => {
    prismaMock.timesheetEntry.findUnique.mockResolvedValue({
      id: 'timesheet-1',
      companyId: 'company-1',
      employeeId: 'employee-1',
      status: TimesheetEntryStatus.DRAFT,
      workDate: new Date('2026-03-10T00:00:00.000Z'),
    });

    await expect(
      service.updateTimesheetEntry('timesheet-1', {
        status: TimesheetEntryStatus.APPROVED,
      })
    ).rejects.toThrow(BadRequestException);

    expect(prismaMock.timesheetEntry.update).not.toHaveBeenCalled();
  });

  it('reviewTimesheetEntry should reject self-review', async () => {
    prismaMock.timesheetEntry.findUnique.mockResolvedValue({
      id: 'timesheet-1',
      companyId: 'company-1',
      employeeId: 'employee-1',
      status: TimesheetEntryStatus.SUBMITTED,
    });
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1' });

    await expect(
      service.reviewTimesheetEntry(
        'timesheet-1',
        { status: 'APPROVED' },
        {
          companyId: 'company-1',
          employeeId: 'employee-1',
          roleCode: 'MANAGER',
          isSuperAdmin: false,
        }
      )
    ).rejects.toThrow(ForbiddenException);

    expect(prismaMock.timesheetEntry.update).not.toHaveBeenCalled();
  });

  it('stopTimer should reject non-project entry when timer has project/task', async () => {
    prismaMock.timesheetTimerSession.findFirst.mockResolvedValue({
      id: 'timer-2',
      companyId: 'company-1',
      projectId: 'project-1',
      taskId: null,
      employeeId: 'employee-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      description: 'work',
      isBillable: true,
    });

    await expect(
      service.stopTimer({
        employeeId: 'employee-1',
        entryType: TimesheetEntryType.LEAVE,
      })
    ).rejects.toThrow(BadRequestException);
  });

  it('createTimesheetFavorite should reject non-project favorite carrying project/task references', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
    prismaMock.project.findUnique.mockResolvedValue({ id: 'project-1', companyId: 'company-1' });

    await expect(
      service.createTimesheetFavorite({
        companyId: 'company-1',
        employeeId: 'employee-1',
        label: 'leave template',
        projectId: 'project-1',
        entryType: TimesheetEntryType.LEAVE,
      })
    ).rejects.toThrow(BadRequestException);
  });

  it('findTimesheetFavorites should include inactive favorites when requested', async () => {
    prismaMock.timesheetFavorite.findMany.mockResolvedValue([]);

    await service.findTimesheetFavorites('company-1', undefined, true, {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'EMPLOYEE',
      isSuperAdmin: false,
    });

    const args = prismaMock.timesheetFavorite.findMany.mock.calls[0][0];
    expect(args.where).toEqual(
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'employee-1',
      })
    );
    expect(args.where).not.toHaveProperty('isActive');
  });

  it('syncProjectAggregates should zero logged hours for tasks with no qualifying time entries', async () => {
    prismaMock.projectTask.findMany.mockResolvedValue([
      { id: 'task-1', progressPercent: 0, status: 'TODO' },
      { id: 'task-2', progressPercent: 0, status: 'TODO' },
    ]);
    prismaMock.projectMilestone.findMany.mockResolvedValue([]);
    prismaMock.timesheetEntry.aggregate
      .mockResolvedValueOnce({ _sum: { hours: 5 } })
      .mockResolvedValueOnce({ _sum: { hours: 5 } })
      .mockResolvedValueOnce({ _sum: { hours: 0 } });
    prismaMock.projectBudgetAllocation.aggregate.mockResolvedValue({
      _sum: { allocatedAmount: 0, utilizedAmount: 0 },
    });
    prismaMock.projectResourceAllocation.aggregate.mockResolvedValue({ _sum: { plannedHours: 0 } });
    prismaMock.project.update.mockResolvedValue({ id: 'project-1' });
    prismaMock.timesheetEntry.groupBy.mockResolvedValue([{ taskId: 'task-1', _sum: { hours: 5 } }]);
    prismaMock.projectTask.update.mockResolvedValue({});

    await (service as any).syncProjectAggregates('project-1');

    expect(prismaMock.projectTask.update).toHaveBeenCalledTimes(2);
    expect(prismaMock.projectTask.update).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: { loggedHours: 5 },
    });
    expect(prismaMock.projectTask.update).toHaveBeenCalledWith({
      where: { id: 'task-2' },
      data: { loggedHours: 0 },
    });
  });

  it('getProjectTimeAnalysis excludes rejected/revision-requested hours', async () => {
    prismaMock.timesheetEntry.findMany.mockResolvedValue([]);

    await service.getProjectTimeAnalysis({ companyId: 'company-1' } as any);

    expect(prismaMock.timesheetEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          status: {
            notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
          },
        }),
      })
    );
  });

  it('locking a period transitions APPROVED entries to LOCKED', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    prismaMock.timesheetLockPeriod.upsert.mockResolvedValue({ id: 'lock-1', isLocked: true });
    prismaMock.timesheetEntry.updateMany.mockResolvedValue({ count: 0 });

    await service.createTimesheetLockPeriod({
      companyId: 'company-1',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-07',
      lockedByEmployeeId: 'emp-1',
    } as any);

    // Approved entries in the locked range are promoted to LOCKED (kept billable in reports).
    expect(prismaMock.timesheetEntry.updateMany).toHaveBeenCalledWith({
      where: {
        companyId: 'company-1',
        lockPeriodId: 'lock-1',
        status: TimesheetEntryStatus.APPROVED,
      },
      data: { status: TimesheetEntryStatus.LOCKED },
    });
  });

  it('unlocking a period reverts LOCKED entries back to APPROVED', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    prismaMock.timesheetLockPeriod.findUnique.mockResolvedValue({
      id: 'lock-1',
      companyId: 'company-1',
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-01-07'),
    });
    prismaMock.timesheetLockPeriod.update.mockResolvedValue({
      id: 'lock-1',
      companyId: 'company-1',
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-01-07'),
      isLocked: false,
    });
    prismaMock.timesheetEntry.updateMany.mockResolvedValue({ count: 0 });

    await service.updateTimesheetLockPeriod('lock-1', {
      isLocked: false,
      lockedByEmployeeId: 'emp-1',
    } as any);

    expect(prismaMock.timesheetEntry.updateMany).toHaveBeenCalledWith({
      where: { lockPeriodId: 'lock-1', status: TimesheetEntryStatus.LOCKED },
      data: { status: TimesheetEntryStatus.APPROVED },
    });
  });

  it('getComplianceSummary should count LOCKED entries separately and not mis-bucket them as draft', async () => {
    // total=10: submitted=1, approved=2, rejected=1, revision=1, locked=3 -> draft must be 2.
    prismaMock.timesheetEntry.count
      .mockResolvedValueOnce(10) // total (no status filter, includes LOCKED)
      .mockResolvedValueOnce(1) // SUBMITTED
      .mockResolvedValueOnce(2) // APPROVED
      .mockResolvedValueOnce(1) // REJECTED
      .mockResolvedValueOnce(1) // REVISION_REQUESTED
      .mockResolvedValueOnce(3); // LOCKED
    prismaMock.employee.count.mockResolvedValue(1);

    const result = await service.getComplianceSummary({
      companyId: 'company-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    } as any);

    expect(result.locked).toBe(3);
    expect(result.draft).toBe(2);
    // Buckets (excluding total) must sum back to the total.
    expect(
      result.submitted +
        result.approved +
        result.rejected +
        result.revisionRequested +
        result.locked +
        result.draft
    ).toBe(result.totalEntries);
  });

  it('findTimesheetEntries should always apply a bounded take even without pagination', async () => {
    prismaMock.timesheetEntry.findMany.mockResolvedValue([]);

    await service.findTimesheetEntries('company-1');

    const args = prismaMock.timesheetEntry.findMany.mock.calls[0][0];
    expect(args.take).toBe(200);
    expect(args.skip).toBe(0);
  });

  it('findTimesheetEntries should clamp an over-large requested limit to the max take', async () => {
    prismaMock.timesheetEntry.findMany.mockResolvedValue([]);

    await service.findTimesheetEntries('company-1', undefined, undefined, undefined, undefined, {
      page: 2,
      limit: 5000,
    });

    const args = prismaMock.timesheetEntry.findMany.mock.calls[0][0];
    expect(args.take).toBe(200);
    expect(args.skip).toBe(200);
  });

  it('startTimer should run the active-session check and create inside a single transaction', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1', companyId: 'company-1' });
    prismaMock.timesheetTimerSession.findFirst.mockResolvedValue(null);
    prismaMock.timesheetTimerSession.create.mockResolvedValue({
      id: 'timer-1',
      startedAt: new Date(),
    });

    const result = await service.startTimer({
      companyId: 'company-1',
      employeeId: 'employee-1',
    } as any);

    expect(result.success).toBe(true);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(typeof prismaMock.$transaction.mock.calls[0][0]).toBe('function');
    expect(prismaMock.timesheetTimerSession.findFirst).toHaveBeenCalledWith({
      where: { employeeId: 'employee-1', stoppedAt: null },
    });
    expect(prismaMock.timesheetTimerSession.create).toHaveBeenCalledTimes(1);
  });

  it('startTimer should throw ConflictException from inside the transaction when an active timer exists', async () => {
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'employee-1', companyId: 'company-1' });
    prismaMock.timesheetTimerSession.findFirst.mockResolvedValue({ id: 'existing-open-timer' });

    await expect(
      service.startTimer({ companyId: 'company-1', employeeId: 'employee-1' } as any)
    ).rejects.toThrow(ConflictException);

    expect(prismaMock.timesheetTimerSession.create).not.toHaveBeenCalled();
  });

  it('getBillingReport should pick the date-effective rate when an employee has multiple rated allocations on a project', async () => {
    prismaMock.timesheetEntry.findMany.mockResolvedValue([
      {
        projectId: 'project-1',
        employeeId: 'employee-1',
        hours: 10,
        isBillable: true,
        workDate: new Date('2026-02-15T00:00:00.000Z'),
        project: { id: 'project-1', code: 'P1', name: 'Project One' },
      },
    ]);
    // Two rated allocations for the same project:employee. Insertion order would have made the
    // first (older, rate 50) win under last-write-wins; the date-effective one (rate 90) must win.
    prismaMock.projectResourceAllocation.findMany.mockResolvedValue([
      {
        projectId: 'project-1',
        employeeId: 'employee-1',
        hourlyRate: 90,
        startDate: new Date('2026-02-01T00:00:00.000Z'),
        endDate: new Date('2026-02-28T00:00:00.000Z'),
      },
      {
        projectId: 'project-1',
        employeeId: 'employee-1',
        hourlyRate: 50,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: new Date('2026-01-31T00:00:00.000Z'),
      },
    ]);

    const result = await service.getBillingReport({ companyId: 'company-1' } as any);

    // 10 hours * the Feb rate (90), not the Jan rate (50).
    expect(result.totalBillableAmount).toBe(900);
    expect(result.projects[0].billableAmount).toBe(900);
  });
});
