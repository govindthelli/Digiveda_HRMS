import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TimesheetEntryType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ProjectsActorContext, ProjectsService } from './projects.service';

/**
 * Phase 1 (P0) authorization regression suite for the Projects module.
 *
 * Uses a small in-memory Prisma fake so the service's visibility `where` clauses are evaluated
 * against fixture rows (own / team / other team / other company) instead of only asserting the
 * query shape.
 *
 * Fixture (company c1 unless noted):
 *  - hr1   HR_ADMIN
 *  - m1    MANAGER, manager of P1
 *  - m2    MANAGER, reporting manager of e2; manages nothing
 *  - e1    EMPLOYEE, allocated to P1 (rate 50) and assignee of T1
 *  - e2    EMPLOYEE, reports to m2, allocated to P2
 *  - e3    EMPLOYEE, on no project
 *  - e4    EMPLOYEE, allocated to P1 (rate 80)
 *  - P1    managed by m1, budget 1000, one budget line
 *  - P2    managed by m3 (not a test actor)
 *  - PX    company c2
 */

type Row = Record<string, any>;

const daysAgo = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
};

function buildFixture() {
  return {
    employees: [
      { id: 'hr1', companyId: 'c1', reportingManagerId: null },
      { id: 'm1', companyId: 'c1', reportingManagerId: null },
      { id: 'm2', companyId: 'c1', reportingManagerId: null },
      { id: 'm3', companyId: 'c1', reportingManagerId: null },
      { id: 'e1', companyId: 'c1', reportingManagerId: 'm1' },
      { id: 'e2', companyId: 'c1', reportingManagerId: 'm2' },
      { id: 'e3', companyId: 'c1', reportingManagerId: null },
      { id: 'e4', companyId: 'c1', reportingManagerId: null },
      { id: 'x1', companyId: 'c2', reportingManagerId: null },
    ] as Row[],
    projects: [
      {
        id: 'P1',
        companyId: 'c1',
        code: 'P1',
        name: 'Project One',
        managerEmployeeId: 'm1',
        parentProjectId: null,
        budget: 1000,
        budgetUtilized: 200,
        plannedHours: 100,
        actualHours: 0,
        progressPercent: 0,
        resourceUtilizationPercent: 0,
        status: 'ACTIVE',
      },
      {
        id: 'P2',
        companyId: 'c1',
        code: 'P2',
        name: 'Project Two',
        managerEmployeeId: 'm3',
        parentProjectId: null,
        budget: 5000,
        budgetUtilized: 0,
        plannedHours: 10,
        actualHours: 0,
        progressPercent: 0,
        resourceUtilizationPercent: 0,
        status: 'ACTIVE',
      },
      {
        id: 'PX',
        companyId: 'c2',
        code: 'PX',
        name: 'Other Tenant Project',
        managerEmployeeId: 'x1',
        parentProjectId: null,
        budget: 9000,
        budgetUtilized: 0,
        plannedHours: 0,
        actualHours: 0,
        progressPercent: 0,
        resourceUtilizationPercent: 0,
        status: 'ACTIVE',
      },
    ] as Row[],
    allocations: [
      {
        id: 'A1',
        companyId: 'c1',
        projectId: 'P1',
        employeeId: 'e1',
        allocationPercent: 50,
        plannedHours: 40,
        actualHours: 0,
        hourlyRate: 50,
        notes: 'e1 notes',
        status: 'ACTIVE',
        startDate: new Date('2026-01-01'),
        endDate: null,
      },
      {
        id: 'A4',
        companyId: 'c1',
        projectId: 'P1',
        employeeId: 'e4',
        allocationPercent: 100,
        plannedHours: 80,
        actualHours: 0,
        hourlyRate: 80,
        notes: 'e4 notes',
        status: 'ACTIVE',
        startDate: new Date('2026-01-01'),
        endDate: null,
      },
      {
        id: 'A2',
        companyId: 'c1',
        projectId: 'P2',
        employeeId: 'e2',
        allocationPercent: 100,
        plannedHours: 10,
        actualHours: 0,
        hourlyRate: 60,
        notes: null,
        status: 'ACTIVE',
        startDate: new Date('2026-01-01'),
        endDate: null,
      },
    ] as Row[],
    tasks: [
      {
        id: 'T1',
        companyId: 'c1',
        projectId: 'P1',
        parentTaskId: null,
        title: 'Task one',
        status: 'TODO',
        progressPercent: 0,
        assigneeEmployeeId: 'e1',
        dueDate: null,
        createdAt: new Date(),
      },
    ] as Row[],
    milestones: [
      {
        id: 'MS1',
        companyId: 'c1',
        projectId: 'P1',
        name: 'Go live',
        status: 'PENDING',
        progressPercent: 0,
        weight: 1,
        targetDate: null,
        createdAt: new Date(),
      },
    ] as Row[],
    budgets: [
      {
        id: 'B1',
        companyId: 'c1',
        projectId: 'P1',
        category: 'Delivery',
        allocatedAmount: 600,
        utilizedAmount: 200,
        departmentId: null,
        createdByEmployeeId: 'm1',
      },
    ] as Row[],
    timesheets: [] as Row[],
    lockPeriods: [
      {
        id: 'L1',
        companyId: 'c1',
        periodStart: new Date('2026-01-01'),
        periodEnd: new Date('2026-01-07'),
        isLocked: true,
        lockedByEmployeeId: 'hr1',
      },
      {
        id: 'LX',
        companyId: 'c2',
        periodStart: new Date('2026-01-01'),
        periodEnd: new Date('2026-01-07'),
        isLocked: true,
        lockedByEmployeeId: 'x1',
      },
    ] as Row[],
  };
}

function matchScalar(value: unknown, condition: unknown): boolean {
  if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
    const cond = condition as Record<string, unknown>;
    if (Array.isArray(cond.in)) {
      return (cond.in as unknown[]).includes(value);
    }
    if ('not' in cond) {
      return value !== cond.not;
    }
    return true;
  }
  return value === condition;
}

function createFakePrisma() {
  const db = buildFixture();

  const matchRow = (row: Row, where: Row | undefined): boolean => {
    if (!where) {
      return true;
    }
    return Object.entries(where).every(([key, condition]) => {
      if (key === 'OR') {
        return (condition as Row[]).some(clause => matchRow(row, clause));
      }
      if (key === 'resourceAllocations') {
        return db.allocations
          .filter(a => a.projectId === row.id)
          .some(a => matchRow(a, (condition as Row).some));
      }
      if (key === 'tasks') {
        return db.tasks
          .filter(t => t.projectId === row.id)
          .some(t => matchRow(t, (condition as Row).some));
      }
      if (key === 'timesheets') {
        return db.timesheets
          .filter(t => t.projectId === row.id)
          .some(t => matchRow(t, (condition as Row).some));
      }
      if (key === 'workDate' || key === 'periodStart' || key === 'periodEnd') {
        return true;
      }
      return matchScalar(row[key], condition);
    });
  };

  const zeroAggregate = { _sum: { hours: 0, allocatedAmount: 0, utilizedAmount: 0, plannedHours: 0 } };

  const prisma: Row = {
    $transaction: jest.fn((arg: unknown) =>
      typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as unknown[])
    ),
    employee: {
      findFirst: jest.fn(async ({ where }: Row) => db.employees.find(e => matchRow(e, where)) ?? null),
      findMany: jest.fn(async ({ where }: Row) => db.employees.filter(e => matchRow(e, where))),
      count: jest.fn(async () => db.employees.length),
    },
    department: { findFirst: jest.fn(async () => ({ id: 'd1' })) },
    project: {
      findUnique: jest.fn(async ({ where, include }: Row) => {
        const project = db.projects.find(p => p.id === where.id);
        if (!project) {
          return null;
        }
        if (!include) {
          return { ...project };
        }
        return {
          ...project,
          tasks: db.tasks.filter(t => t.projectId === project.id).map(t => ({ ...t })),
          milestones: db.milestones.filter(m => m.projectId === project.id).map(m => ({ ...m })),
          resourceAllocations: db.allocations
            .filter(a => a.projectId === project.id)
            .map(a => ({ ...a })),
          budgetAllocations: db.budgets.filter(b => b.projectId === project.id).map(b => ({ ...b })),
        };
      }),
      findFirst: jest.fn(async ({ where }: Row) => {
        const project = db.projects.find(p => matchRow(p, where));
        return project ? { id: project.id } : null;
      }),
      findMany: jest.fn(async ({ where }: Row) =>
        db.projects.filter(p => matchRow(p, where)).map(p => ({ ...p }))
      ),
      count: jest.fn(async ({ where }: Row) => db.projects.filter(p => matchRow(p, where)).length),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW', ...data })),
      update: jest.fn(async ({ where, data }: Row) => {
        const project = db.projects.find(p => p.id === where.id);
        return { ...project, ...data };
      }),
    },
    projectTask: {
      findUnique: jest.fn(async ({ where }: Row) => db.tasks.find(t => t.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: Row) => db.tasks.find(t => matchRow(t, where)) ?? null),
      findMany: jest.fn(async ({ where }: Row) => db.tasks.filter(t => matchRow(t, where))),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-TASK', ...data })),
      update: jest.fn(async ({ where, data }: Row) => ({ id: where.id, ...data })),
    },
    projectMilestone: {
      findFirst: jest.fn(async ({ where }: Row) => db.milestones.find(m => matchRow(m, where)) ?? null),
      findMany: jest.fn(async ({ where }: Row) => db.milestones.filter(m => matchRow(m, where))),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-MS', ...data })),
      update: jest.fn(async ({ where, data }: Row) => ({ id: where.id, ...data })),
    },
    projectResourceAllocation: {
      findFirst: jest.fn(async ({ where }: Row) => db.allocations.find(a => matchRow(a, where)) ?? null),
      findMany: jest.fn(async ({ where }: Row) =>
        db.allocations.filter(a => matchRow(a, where)).map(a => ({ ...a }))
      ),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-ALLOC', ...data })),
      update: jest.fn(async ({ where, data }: Row) => ({ id: where.id, ...data })),
      aggregate: jest.fn(async () => zeroAggregate),
    },
    projectBudgetAllocation: {
      findFirst: jest.fn(async ({ where }: Row) => db.budgets.find(b => matchRow(b, where)) ?? null),
      findMany: jest.fn(async ({ where }: Row) => db.budgets.filter(b => matchRow(b, where))),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-BUDGET', ...data })),
      update: jest.fn(async ({ where, data }: Row) => ({ id: where.id, ...data })),
      aggregate: jest.fn(async () => zeroAggregate),
    },
    timesheetEntry: {
      aggregate: jest.fn(async () => zeroAggregate),
      groupBy: jest.fn(async () => []),
      findMany: jest.fn(async () => []),
      create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-ENTRY', ...data })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    timesheetFavorite: { create: jest.fn(async ({ data }: Row) => ({ id: 'NEW-FAV', ...data })) },
    timesheetLockPeriod: {
      findFirst: jest.fn(async () => null),
      findUnique: jest.fn(async ({ where }: Row) => db.lockPeriods.find(l => l.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: Row) => db.lockPeriods.filter(l => matchRow(l, where))),
      upsert: jest.fn(async ({ create }: Row) => ({ id: 'NEW-LOCK', ...create })),
      update: jest.fn(async ({ where, data }: Row) => {
        const lock = db.lockPeriods.find(l => l.id === where.id);
        return { ...lock, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) };
      }),
    },
  };

  return { prisma, db };
}

const actor = (
  employeeId: string,
  roleCode: string,
  companyId = 'c1',
  isSuperAdmin = false
): ProjectsActorContext => ({
  companyId,
  employeeId,
  roleCode,
  isSuperAdmin,
  userId: `user-${employeeId}`,
});

const HR_ADMIN = actor('hr1', 'HR_ADMIN');
const PM = actor('m1', 'MANAGER');
const OTHER_MANAGER = actor('m2', 'MANAGER');
const MEMBER = actor('e1', 'EMPLOYEE');
const UNRELATED = actor('e3', 'EMPLOYEE');
const TENANT_SUPER_ADMIN = actor('hr1', 'SUPER_ADMIN');
const PLATFORM_SUPER_ADMIN = actor('platform', 'SUPER_ADMIN', 'c1', true);

describe('ProjectsService authorization (Phase 1 P0)', () => {
  let service: ProjectsService;
  let fake: ReturnType<typeof createFakePrisma>;

  beforeEach(async () => {
    fake = createFakePrisma();
    const module: TestingModule = await Test.createTestingModule({
      providers: [ProjectsService, { provide: PrismaService, useValue: fake.prisma }],
    }).compile();
    service = module.get(ProjectsService);
  });

  describe('project by id and nested reads (IDOR)', () => {
    it('rejects an employee with no link to the project (404)', async () => {
      await expect(service.findProjectById('P1', UNRELATED)).rejects.toThrow(NotFoundException);
    });

    it('rejects an unrelated employee on every nested project resource (404)', async () => {
      await expect(service.findProjectTasks('P1', undefined, undefined, undefined, UNRELATED)).rejects.toThrow(
        NotFoundException
      );
      await expect(service.findProjectMilestones('P1', undefined, undefined, UNRELATED)).rejects.toThrow(
        NotFoundException
      );
      await expect(
        service.findProjectResourceAllocations('P1', undefined, undefined, UNRELATED)
      ).rejects.toThrow(NotFoundException);
      await expect(service.findProjectBudgetAllocations('P1', undefined, UNRELATED)).rejects.toThrow(
        NotFoundException
      );
      await expect(service.getProjectTracking('P1', UNRELATED)).rejects.toThrow(NotFoundException);
    });

    it('lets an allocated member read the project, its tasks and milestones', async () => {
      const project = await service.findProjectById('P1', MEMBER);
      expect(project.id).toBe('P1');
      await expect(
        service.findProjectTasks('P1', undefined, undefined, undefined, MEMBER)
      ).resolves.toHaveLength(1);
      await expect(
        service.findProjectMilestones('P1', undefined, undefined, MEMBER)
      ).resolves.toHaveLength(1);
    });

    it('lets a task assignee who is not allocated see the project', async () => {
      fake.db.allocations = fake.db.allocations.filter(a => a.employeeId !== 'e1');
      await expect(service.findProjectById('P1', MEMBER)).resolves.toMatchObject({ id: 'P1' });
    });

    it('lets a manager read a project their reportee is allocated to, but not other projects', async () => {
      await expect(service.findProjectById('P2', OTHER_MANAGER)).resolves.toMatchObject({ id: 'P2' });
      await expect(service.findProjectById('P1', OTHER_MANAGER)).rejects.toThrow(NotFoundException);
    });

    it('no longer lists every company project for a MANAGER who does not manage them', async () => {
      const rows = await service.findProjects('c1', undefined, undefined, OTHER_MANAGER);
      expect(rows.map(row => row.id)).toEqual(['P2']);
    });

    it('lists only linked projects for an employee', async () => {
      const rows = await service.findProjects('c1', undefined, undefined, MEMBER);
      expect(rows.map(row => row.id)).toEqual(['P1']);
      await expect(service.findProjects('c1', undefined, undefined, UNRELATED)).resolves.toEqual([]);
    });
  });

  describe('financial data', () => {
    it('removes budget figures, budget lines and hourly rates from a member response', async () => {
      const project = (await service.findProjectById('P1', MEMBER)) as Row;
      expect(project).not.toHaveProperty('budget');
      expect(project).not.toHaveProperty('budgetUtilized');
      expect(project).not.toHaveProperty('budgetAllocations');
      expect(project.resourceAllocations).toHaveLength(2);
      project.resourceAllocations.forEach((row: Row) => expect(row).not.toHaveProperty('hourlyRate'));
    });

    it('shows a member their own allocation details but not a colleague’s', async () => {
      const rows = (await service.findProjectResourceAllocations(
        'P1',
        undefined,
        undefined,
        MEMBER
      )) as Row[];
      const own = rows.find(row => row.employeeId === 'e1') as Row;
      const colleague = rows.find(row => row.employeeId === 'e4') as Row;
      expect(own.allocationPercent).toBe(50);
      expect(own).not.toHaveProperty('hourlyRate');
      expect(colleague).not.toHaveProperty('allocationPercent');
      expect(colleague).not.toHaveProperty('plannedHours');
      expect(colleague).not.toHaveProperty('notes');
      expect(colleague).not.toHaveProperty('hourlyRate');
      expect(colleague.employeeId).toBe('e4');
    });

    it('forbids budget allocations to a member (403) and hides budget tracking', async () => {
      await expect(service.findProjectBudgetAllocations('P1', undefined, MEMBER)).rejects.toThrow(
        ForbiddenException
      );
      const tracking = await service.getProjectTracking('P1', MEMBER);
      expect(tracking.budgetTracking).toBeNull();
      expect(tracking.taskTracking.totalTaskCount).toBe(1);
    });

    it('omits budget fields from list and hierarchy rows the actor does not manage', async () => {
      const rows = (await service.findProjects('c1', undefined, undefined, OTHER_MANAGER)) as Row[];
      expect(rows[0]).not.toHaveProperty('budget');
      const tree = (await service.findProjectHierarchy('c1', MEMBER)) as Row[];
      expect(tree[0]).not.toHaveProperty('budget');
    });

    it('limits the billing report of a non-administrator to projects they manage', async () => {
      await expect(
        service.getBillingReport({ companyId: 'c1', projectId: 'P2' } as any, OTHER_MANAGER)
      ).rejects.toThrow(ForbiddenException);

      await service.getBillingReport({ companyId: 'c1' } as any, OTHER_MANAGER);
      const where = fake.prisma.timesheetEntry.findMany.mock.calls.at(-1)[0].where;
      expect(where.projectId).toEqual({ in: [] });
    });
  });

  describe('project manager ownership', () => {
    it('gives the project manager full financial visibility on their project', async () => {
      const project = (await service.findProjectById('P1', PM)) as Row;
      expect(project.budget).toBe(1000);
      expect(project.budgetAllocations).toHaveLength(1);
      expect(project.resourceAllocations[0].hourlyRate).toBe(50);
      await expect(service.findProjectBudgetAllocations('P1', undefined, PM)).resolves.toHaveLength(1);
      const tracking = await service.getProjectTracking('P1', PM);
      expect(tracking.budgetTracking).not.toBeNull();
    });

    it('lets the project manager update the project and manage tasks, milestones, team and budget', async () => {
      await expect(service.updateProject('P1', { name: 'Renamed' }, PM)).resolves.toMatchObject({
        name: 'Renamed',
      });
      await expect(
        service.createProjectTask('P1', { companyId: 'c1', title: 'New task' } as any, PM)
      ).resolves.toMatchObject({ title: 'New task' });
      await expect(
        service.updateProjectTask('P1', 'T1', { status: 'IN_PROGRESS' } as any, PM)
      ).resolves.toBeDefined();
      await expect(
        service.createProjectMilestone('P1', { companyId: 'c1', name: 'M2' } as any, PM)
      ).resolves.toBeDefined();
      await expect(
        service.updateProjectMilestone('P1', 'MS1', { progressPercent: 50 } as any, PM)
      ).resolves.toBeDefined();
      await expect(
        service.createProjectResourceAllocation(
          'P1',
          { companyId: 'c1', employeeId: 'e3', startDate: '2026-02-01' } as any,
          PM
        )
      ).resolves.toMatchObject({ employeeId: 'e3' });
      await expect(
        service.updateProjectResourceAllocation('P1', 'A1', { status: 'RELEASED' } as any, PM)
      ).resolves.toBeDefined();
      await expect(
        service.updateProjectBudgetAllocation('P1', 'B1', { utilizedAmount: 300 } as any, PM)
      ).resolves.toBeDefined();
    });

    it('records the authenticated actor as budget-line creator, ignoring the body value', async () => {
      await service.createProjectBudgetAllocation(
        'P1',
        { companyId: 'c1', category: 'Travel', allocatedAmount: 10, createdByEmployeeId: 'e3' } as any,
        PM
      );
      expect(fake.prisma.projectBudgetAllocation.create.mock.calls[0][0].data.createdByEmployeeId).toBe(
        'm1'
      );
    });

    it('does not let a project manager hand the project to someone else', async () => {
      await expect(
        service.updateProject('P1', { managerEmployeeId: 'm2' }, PM)
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets an HR administrator reassign the project manager', async () => {
      await expect(
        service.updateProject('P1', { managerEmployeeId: 'm2' }, HR_ADMIN)
      ).resolves.toMatchObject({ managerEmployeeId: 'm2' });
    });

    it('makes a MANAGER who creates a project its manager, and blocks naming another manager', async () => {
      await service.createProject({ companyId: 'c1', code: 'NEW', name: 'New' } as any, OTHER_MANAGER);
      expect(fake.prisma.project.create.mock.calls[0][0].data.managerEmployeeId).toBe('m2');

      await expect(
        service.createProject(
          { companyId: 'c1', code: 'NEW2', name: 'New 2', managerEmployeeId: 'm1' } as any,
          OTHER_MANAGER
        )
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets an HR administrator create a project for any manager', async () => {
      await service.createProject(
        { companyId: 'c1', code: 'NEW3', name: 'New 3', managerEmployeeId: 'm1' } as any,
        HR_ADMIN
      );
      expect(fake.prisma.project.create.mock.calls[0][0].data.managerEmployeeId).toBe('m1');
    });
  });

  describe('modification by non-owners', () => {
    it('rejects a member changing the project they belong to (403)', async () => {
      await expect(service.updateProject('P1', { name: 'x' }, MEMBER)).rejects.toThrow(ForbiddenException);
      await expect(
        service.createProjectTask('P1', { companyId: 'c1', title: 'x' } as any, MEMBER)
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an employee changing a project they cannot see (404)', async () => {
      await expect(service.updateProject('P1', { name: 'x' }, UNRELATED)).rejects.toThrow(
        NotFoundException
      );
    });

    it('rejects a MANAGER who does not manage the project, even when their team works on it (403)', async () => {
      await expect(service.updateProject('P2', { status: 'CANCELLED' } as any, OTHER_MANAGER)).rejects.toThrow(
        ForbiddenException
      );
      await expect(
        service.createProjectTask('P2', { companyId: 'c1', title: 'x' } as any, OTHER_MANAGER)
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.createProjectResourceAllocation(
          'P2',
          { companyId: 'c1', employeeId: 'e3', startDate: '2026-02-01', hourlyRate: 1 } as any,
          OTHER_MANAGER
        )
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateProjectResourceAllocation('P2', 'A2', { hourlyRate: 1 } as any, OTHER_MANAGER)
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.createProjectBudgetAllocation(
          'P2',
          { companyId: 'c1', category: 'x', allocatedAmount: 1 } as any,
          OTHER_MANAGER
        )
      ).rejects.toThrow(ForbiddenException);
      await expect(service.findProjectBudgetAllocations('P2', undefined, OTHER_MANAGER)).rejects.toThrow(
        ForbiddenException
      );
      expect(fake.prisma.project.update).not.toHaveBeenCalled();
      expect(fake.prisma.projectTask.create).not.toHaveBeenCalled();
      expect(fake.prisma.projectResourceAllocation.create).not.toHaveBeenCalled();
      expect(fake.prisma.projectBudgetAllocation.create).not.toHaveBeenCalled();
    });

    it('rejects a MANAGER changing a project neither they nor their team are on (404)', async () => {
      await expect(service.updateProject('P1', { name: 'x' }, OTHER_MANAGER)).rejects.toThrow(
        NotFoundException
      );
      await expect(
        service.updateProjectMilestone('P1', 'MS1', { progressPercent: 1 } as any, OTHER_MANAGER)
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('cross-company access', () => {
    it('hides another tenant’s project from HR admin and tenant-bound SUPER_ADMIN (404)', async () => {
      await expect(service.findProjectById('PX', HR_ADMIN)).rejects.toThrow(NotFoundException);
      await expect(service.findProjectById('PX', TENANT_SUPER_ADMIN)).rejects.toThrow(NotFoundException);
      await expect(service.updateProject('PX', { name: 'x' }, TENANT_SUPER_ADMIN)).rejects.toThrow(
        NotFoundException
      );
      await expect(
        service.findProjectTasks('PX', undefined, undefined, undefined, HR_ADMIN)
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a request-supplied companyId for another tenant on list endpoints', async () => {
      await expect(service.findProjects('c2', undefined, undefined, HR_ADMIN)).rejects.toThrow(
        ForbiddenException
      );
      await expect(
        service.findTimesheetLockPeriods('c2', undefined, undefined, HR_ADMIN)
      ).rejects.toThrow(ForbiddenException);
    });

    it('keeps the tenant SUPER_ADMIN a company-wide administrator of its own tenant', async () => {
      const project = (await service.findProjectById('P2', TENANT_SUPER_ADMIN)) as Row;
      expect(project.budget).toBe(5000);
    });

    it('keeps platform super admin break-glass', async () => {
      await expect(service.findProjectById('PX', PLATFORM_SUPER_ADMIN)).resolves.toMatchObject({
        id: 'PX',
      });
    });
  });

  describe('lock periods', () => {
    it('rejects lock and unlock by non-administrators (403)', async () => {
      await expect(
        service.updateTimesheetLockPeriod('L1', { isLocked: false } as any, PM)
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.createTimesheetLockPeriod(
          { companyId: 'c1', periodStart: '2026-02-01', periodEnd: '2026-02-07' } as any,
          MEMBER
        )
      ).rejects.toThrow(ForbiddenException);
      expect(fake.prisma.timesheetLockPeriod.update).not.toHaveBeenCalled();
      expect(fake.prisma.timesheetLockPeriod.upsert).not.toHaveBeenCalled();
      expect(fake.prisma.timesheetEntry.updateMany).not.toHaveBeenCalled();
    });

    it('hides another tenant’s lock period from an HR administrator (404)', async () => {
      await expect(
        service.updateTimesheetLockPeriod('LX', { isLocked: false } as any, HR_ADMIN)
      ).rejects.toThrow(NotFoundException);
      expect(fake.prisma.timesheetEntry.updateMany).not.toHaveBeenCalled();
    });

    it('lets an HR administrator lock and unlock, attributing the change to the actor', async () => {
      await service.createTimesheetLockPeriod(
        {
          companyId: 'c1',
          periodStart: '2026-02-01',
          periodEnd: '2026-02-07',
          lockedByEmployeeId: 'e3',
        } as any,
        HR_ADMIN
      );
      expect(fake.prisma.timesheetLockPeriod.upsert.mock.calls[0][0].create.lockedByEmployeeId).toBe(
        'hr1'
      );

      const unlocked = await service.updateTimesheetLockPeriod(
        'L1',
        { isLocked: false, lockedByEmployeeId: 'e3' } as any,
        HR_ADMIN
      );
      expect(unlocked.isLocked).toBe(false);
      expect(fake.prisma.timesheetLockPeriod.update.mock.calls[0][0].data.lockedByEmployeeId).toBe(
        'hr1'
      );
    });
  });

  describe('timesheets against projects', () => {
    it('lets a project member log time to their project', async () => {
      await expect(
        service.createTimesheetEntry(
          {
            companyId: 'c1',
            employeeId: 'e1',
            projectId: 'P1',
            workDate: daysAgo(1),
            hours: 2,
            entryType: TimesheetEntryType.PROJECT,
          },
          MEMBER
        )
      ).resolves.toMatchObject({ projectId: 'P1', status: 'DRAFT' });
    });

    it('stops an employee logging time to a project they cannot see (no self-granted visibility)', async () => {
      await expect(
        service.createTimesheetEntry(
          {
            companyId: 'c1',
            employeeId: 'e3',
            projectId: 'P1',
            workDate: daysAgo(1),
            hours: 2,
            entryType: TimesheetEntryType.PROJECT,
          },
          UNRELATED
        )
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.startTimer({ companyId: 'c1', employeeId: 'e3', projectId: 'P1' } as any, UNRELATED)
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.createTimesheetFavorite(
          { companyId: 'c1', label: 'x', projectId: 'P1' } as any,
          UNRELATED
        )
      ).rejects.toThrow(NotFoundException);
      expect(fake.prisma.timesheetEntry.create).not.toHaveBeenCalled();
    });

    it('lets HR administrators keep logging time on behalf of any employee', async () => {
      await expect(
        service.createTimesheetEntry(
          {
            companyId: 'c1',
            employeeId: 'e3',
            projectId: 'P2',
            workDate: daysAgo(1),
            hours: 1,
            entryType: TimesheetEntryType.PROJECT,
          },
          HR_ADMIN
        )
      ).resolves.toMatchObject({ employeeId: 'e3', projectId: 'P2' });
    });

    it('still rejects a non-project entry that names a project', async () => {
      await expect(
        service.createTimesheetEntry(
          {
            companyId: 'c1',
            employeeId: 'e1',
            projectId: 'P1',
            workDate: daysAgo(1),
            hours: 1,
            entryType: TimesheetEntryType.INTERNAL,
          },
          MEMBER
        )
      ).rejects.toThrow(BadRequestException);
    });
  });
});
