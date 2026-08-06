import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { SkillsService } from './skills.service';

describe('SkillsService', () => {
  let service: SkillsService;

  const prisma = {
    skillCategory: {
      create: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    skill: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    employeeSkill: {
      upsert: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SkillsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<SkillsService>(SkillsService);
  });

  describe('category', () => {
    it('creates, lists and updates categories', async () => {
      prisma.skillCategory.create.mockResolvedValue({ id: 'cat-1' });
      prisma.skillCategory.findMany.mockResolvedValue([{ id: 'cat-1' }]);
      prisma.skillCategory.update.mockResolvedValue({ id: 'cat-1', name: 'Updated' });

      await expect(service.createCategory({ name: 'Backend' } as any)).resolves.toEqual({
        id: 'cat-1',
      });
      await expect(service.findAllCategories()).resolves.toEqual([{ id: 'cat-1' }]);
      await expect(service.updateCategory('cat-1', { name: 'Updated' } as any)).resolves.toEqual({
        id: 'cat-1',
        name: 'Updated',
      });
    });
  });

  describe('skills', () => {
    it('creates skill and finds all skills with filters and pagination', async () => {
      prisma.skill.create.mockResolvedValue({ id: 'skill-1' });
      prisma.skill.findMany.mockResolvedValue([{ id: 'skill-1' }]);
      prisma.skill.count.mockResolvedValue(1);

      await expect(
        service.createSkill({
          categoryId: 'cat-1',
          name: 'TypeScript',
          code: 'TS',
          description: 'Typed JS',
        } as any)
      ).resolves.toEqual({ id: 'skill-1' });

      await expect(
        service.findAllSkills({ categoryId: 'cat-1', search: 'type', skip: 5, take: 10 })
      ).resolves.toEqual({
        data: [{ id: 'skill-1' }],
        total: 1,
      });

      expect(prisma.skill.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isActive: true,
            categoryId: 'cat-1',
            OR: expect.any(Array),
          }),
          skip: 5,
          take: 10,
        })
      );
    });

    it('finds one skill or throws not found', async () => {
      prisma.skill.findUnique
        .mockResolvedValueOnce({
          id: 'skill-1',
          employeeSkills: [{ id: 'es-1', testScore: new Prisma.Decimal('81.25') }],
        })
        .mockResolvedValueOnce(null);

      await expect(service.findOneSkill('skill-1')).resolves.toEqual({
        id: 'skill-1',
        employeeSkills: [{ id: 'es-1', testScore: 81.25 }],
      });
      await expect(service.findOneSkill('missing')).rejects.toThrow(
        new NotFoundException('Skill not found')
      );
    });

    it('scopes the embedded employeeSkills to the caller company (learner-PII)', async () => {
      prisma.skill.findUnique.mockResolvedValue({ id: 'skill-1', employeeSkills: [] });

      await service.findOneSkill('skill-1', {
        role: { code: 'HR_ADMIN' },
        companyId: 'c1',
      } as any);

      const args = prisma.skill.findUnique.mock.calls[0][0];
      expect(args.include.employeeSkills.where).toEqual({ employee: { companyId: 'c1' } });
    });

    it('updates skill', async () => {
      prisma.skill.update.mockResolvedValue({ id: 'skill-1', name: 'Updated' });

      await expect(service.updateSkill('skill-1', { name: 'Updated' } as any)).resolves.toEqual({
        id: 'skill-1',
        name: 'Updated',
      });
    });
  });

  describe('employee skill assessments', () => {
    it('upserts assessments with both self and manager timestamps', async () => {
      prisma.employeeSkill.upsert.mockResolvedValue({
        id: 'es-1',
        testScore: new Prisma.Decimal('88.25'),
      });

      await expect(
        service.assessSkill({
          employeeId: 'e1',
          skillId: 'skill-1',
          selfRating: 'INTERMEDIATE',
          managerRating: 'ADVANCED',
          assessedById: 'm1',
          testScore: 88,
          targetProficiency: 'EXPERT',
          notes: 'Good progress',
        } as any)
      ).resolves.toEqual({ id: 'es-1', testScore: 88.25 });

      const upsertArgs = prisma.employeeSkill.upsert.mock.calls[0][0];
      expect(upsertArgs.create.selfAssessmentDate).toBeInstanceOf(Date);
      expect(upsertArgs.create.managerAssessmentDate).toBeInstanceOf(Date);
      expect(upsertArgs.update.selfAssessmentDate).toBeInstanceOf(Date);
      expect(upsertArgs.update.managerAssessmentDate).toBeInstanceOf(Date);
      expect(upsertArgs.create.testScore).toBeInstanceOf(Prisma.Decimal);
      expect(upsertArgs.update.testScore).toBeInstanceOf(Prisma.Decimal);
    });

    it('records the authenticated actor as assessor and ignores a forged assessedById (actor-from-body)', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'c1' });
      prisma.employeeSkill.upsert.mockResolvedValue({ id: 'es-1' });

      await service.assessSkill(
        {
          employeeId: 'e1',
          skillId: 'skill-1',
          managerRating: 'ADVANCED',
          assessedById: 'forged',
        } as any,
        {
          role: { code: 'HR_ADMIN' },
          employee: { id: 'real-assessor', companyId: 'c1' },
          companyId: 'c1',
        } as any
      );

      const upsertArgs = prisma.employeeSkill.upsert.mock.calls[0][0];
      expect(upsertArgs.create.assessedById).toBe('real-assessor');
      expect(upsertArgs.update.assessedById).toBe('real-assessor');
    });

    it('rejects assessing an employee outside the callers company (privileged path too)', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'e9', companyId: 'other-co' });

      await expect(
        service.assessSkill(
          { employeeId: 'e9', skillId: 'skill-1', managerRating: 'ADVANCED' } as any,
          {
            role: { code: 'HR_ADMIN' },
            employee: { id: 'hr', companyId: 'c1' },
            companyId: 'c1',
          } as any
        )
      ).rejects.toThrow('Employee not found');
      expect(prisma.employeeSkill.upsert).not.toHaveBeenCalled();
    });

    it('updates employee skill with selective fields', async () => {
      const actor = {
        role: { code: 'HR_ADMIN' },
        employee: { id: 'hr', companyId: 'c1' },
        companyId: 'c1',
      } as any;

      // The record's owning employee is in the actor's company so the
      // tenant-ownership guard lets the in-tenant happy path through.
      prisma.employeeSkill.findUnique
        .mockResolvedValueOnce({ id: 'es-1', employee: { companyId: 'c1' } })
        .mockResolvedValueOnce({ id: 'es-2', employee: { companyId: 'c1' } });
      prisma.employeeSkill.update
        .mockResolvedValueOnce({ id: 'es-1', testScore: new Prisma.Decimal('70.50') })
        .mockResolvedValueOnce({ id: 'es-2', testScore: new Prisma.Decimal('0.00') });

      await expect(
        service.updateEmployeeSkill(
          'es-1',
          {
            selfRating: 'BEGINNER',
            managerRating: 'INTERMEDIATE',
            assessedById: 'm1',
            testScore: 70,
            targetProficiency: 'ADVANCED',
            notes: 'Updated',
          } as any,
          actor
        )
      ).resolves.toEqual({ id: 'es-1', testScore: 70.5 });

      const updateData = prisma.employeeSkill.update.mock.calls[0][0].data;
      expect(updateData.selfAssessmentDate).toBeInstanceOf(Date);
      expect(updateData.managerAssessmentDate).toBeInstanceOf(Date);
      // Assessor is derived from the authenticated actor, not the forged body id.
      expect(updateData.assessedById).toBe('hr');
      expect(updateData.testScore).toBeInstanceOf(Prisma.Decimal);

      prisma.employeeSkill.update.mockClear();
      prisma.employeeSkill.update.mockResolvedValueOnce({
        id: 'es-2',
        testScore: new Prisma.Decimal('0.00'),
      });
      await expect(
        service.updateEmployeeSkill('es-2', { testScore: 0 } as any, actor)
      ).resolves.toEqual({
        id: 'es-2',
        testScore: 0,
      });
      const updateData2 = prisma.employeeSkill.update.mock.calls[0][0].data;
      expect(updateData2.testScore).toBeInstanceOf(Prisma.Decimal);
      expect(updateData2.selfAssessmentDate).toBeUndefined();
      expect(updateData2.managerAssessmentDate).toBeUndefined();
    });

    it('rejects updating an employee skill owned by another company (tenant-ownership guard)', async () => {
      // Record belongs to a different tenant than the actor.
      prisma.employeeSkill.findUnique.mockResolvedValue({
        id: 'es-x',
        employee: { companyId: 'other-co' },
      });

      await expect(
        service.updateEmployeeSkill('es-x', { testScore: 50 } as any, {
          role: { code: 'HR_ADMIN' },
          employee: { id: 'hr', companyId: 'c1' },
          companyId: 'c1',
        } as any)
      ).rejects.toThrow('Resource not found');
      expect(prisma.employeeSkill.update).not.toHaveBeenCalled();
    });

    it('returns employee skills list', async () => {
      prisma.employeeSkill.findMany.mockResolvedValue([
        { id: 'es-1', testScore: new Prisma.Decimal('91.75') },
      ]);

      await expect(service.getEmployeeSkills('e1')).resolves.toEqual([
        { id: 'es-1', testScore: 91.75 },
      ]);
    });

    it('computes skill gap analysis using manager rating or self rating fallback', async () => {
      prisma.employeeSkill.findMany.mockResolvedValue([
        {
          skill: { id: 's1', name: 'TS', code: 'TS' },
          managerRating: 'INTERMEDIATE',
          targetProficiency: 'ADVANCED',
          selfRating: 'BEGINNER',
        },
        {
          skill: { id: 's2', name: 'React', code: 'RE' },
          managerRating: null,
          targetProficiency: 'EXPERT',
          selfRating: 'BEGINNER',
        },
      ]);

      await expect(service.getSkillGapAnalysis('e1')).resolves.toEqual([
        expect.objectContaining({ skill: { id: 's1', name: 'TS', code: 'TS' }, gap: 1 }),
        expect.objectContaining({ skill: { id: 's2', name: 'React', code: 'RE' }, gap: 3 }),
      ]);
    });

    it('derives current-vs-required gap from the skill role mapping and employee designation', async () => {
      prisma.employee.findUnique.mockResolvedValue({
        designationId: 'desig-1',
        designation: { id: 'desig-1', name: 'Senior Engineer' },
      });
      prisma.employeeSkill.findMany.mockResolvedValue([
        {
          skill: {
            id: 's1',
            name: 'TS',
            code: 'TS',
            roleMapping: [{ roleId: 'desig-1', requiredLevel: 'EXPERT' }],
          },
          managerRating: 'INTERMEDIATE',
          targetProficiency: null,
          selfRating: null,
        },
      ]);

      const result = await service.getSkillGapAnalysis('e1');
      // EXPERT(5) - INTERMEDIATE(3) = 2
      expect(result[0]).toEqual(
        expect.objectContaining({ requiredProficiency: 'EXPERT', gapVsRequired: 2 })
      );
      // roleMapping must not leak into the returned skill object
      expect(result[0].skill).toEqual({ id: 's1', name: 'TS', code: 'TS' });
    });

    it('returns team skill matrix for manager', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'mgr-1', companyId: 'c1' });
      prisma.employee.findMany.mockResolvedValue([{ id: 'e1', firstName: 'A' }]);
      prisma.employeeSkill.findMany.mockResolvedValue([
        { id: 'es-1', testScore: new Prisma.Decimal('64.25') },
      ]);

      await expect(
        service.getTeamSkillMatrix('mgr-1', { role: { code: 'HR_ADMIN' } } as any)
      ).resolves.toEqual({
        employees: [{ id: 'e1', firstName: 'A' }],
        skills: [{ id: 'es-1', testScore: 64.25 }],
      });
      expect(prisma.employeeSkill.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { employeeId: { in: ['e1'] } },
        })
      );
    });

    it('forces a non-privileged manager team matrix to the callers own team (ignores foreign managerId)', async () => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'mgr-self', companyId: 'c1' });
      prisma.employee.findMany.mockResolvedValue([]);
      prisma.employeeSkill.findMany.mockResolvedValue([]);

      await service.getTeamSkillMatrix('mgr-foreign', {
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
  });
});
