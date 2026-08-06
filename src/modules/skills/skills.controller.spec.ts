import { ForbiddenException } from '@nestjs/common';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';

describe('SkillsController', () => {
  let controller: SkillsController;
  let service: jest.Mocked<SkillsService>;

  const selfUser = (employeeId: string, roleCode = 'EMPLOYEE') =>
    ({
      role: { code: roleCode },
      employee: { id: employeeId },
    }) as any;

  beforeEach(() => {
    service = {
      createCategory: jest.fn(),
      findAllCategories: jest.fn(),
      updateCategory: jest.fn(),
      createSkill: jest.fn(),
      findAllSkills: jest.fn(),
      findOneSkill: jest.fn(),
      updateSkill: jest.fn(),
      assessSkill: jest.fn(),
      updateEmployeeSkill: jest.fn(),
      isDirectReport: jest.fn(),
      getEmployeeSkillRecord: jest.fn(),
      getEmployeeSkills: jest.fn(),
      getSkillGapAnalysis: jest.fn(),
      getGapReport: jest.fn(),
      getLearningRecommendations: jest.fn(),
      getTeamSkillMatrix: jest.fn(),
    } as any;

    controller = new SkillsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('allows employees to list the skill catalog', async () => {
    service.findAllSkills.mockResolvedValue({ data: [], total: 0 });

    await controller.findAllSkills(undefined, 'react', 0, 20);

    expect(service.findAllSkills).toHaveBeenCalledWith({
      categoryId: undefined,
      search: 'react',
      skip: 0,
      take: 20,
    });
  });

  it('sanitizes employee self-assessments to self-service fields only', async () => {
    service.assessSkill.mockResolvedValue({ id: 'emp-skill-1' } as any);

    await controller.assessSkill(
      {
        employeeId: 'emp-1',
        skillId: 'skill-1',
        selfRating: 'ADVANCED' as any,
        managerRating: 'EXPERT' as any,
        assessedById: 'mgr-1',
        notes: 'Self-assessed',
      },
      selfUser('emp-1')
    );

    expect(service.assessSkill).toHaveBeenCalledWith(
      {
        employeeId: 'emp-1',
        skillId: 'skill-1',
        selfRating: 'ADVANCED',
        targetProficiency: undefined,
        testScore: undefined,
        certificationId: undefined,
        notes: 'Self-assessed',
      },
      // user is threaded through so the service can tenant-verify + derive the assessor
      selfUser('emp-1')
    );
  });

  it('rejects employee self-assessments for another employee', async () => {
    await expect(
      controller.assessSkill(
        {
          employeeId: 'emp-2',
          skillId: 'skill-1',
        } as any,
        selfUser('emp-1')
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a manager manager-assess a direct report (sets managerRating, records assessor)', async () => {
    service.isDirectReport.mockResolvedValue(true);
    service.assessSkill.mockResolvedValue({ id: 'emp-skill-2' } as any);

    await controller.assessSkill(
      {
        employeeId: 'report-1',
        skillId: 'skill-1',
        managerRating: 'ADVANCED' as any,
        selfRating: 'EXPERT' as any,
        notes: 'Manager review',
      } as any,
      selfUser('mgr-1', 'MANAGER')
    );

    expect(service.isDirectReport).toHaveBeenCalledWith('report-1', 'mgr-1');
    expect(service.assessSkill).toHaveBeenCalledWith(
      {
        employeeId: 'report-1',
        skillId: 'skill-1',
        managerRating: 'ADVANCED',
        assessedById: 'mgr-1',
        targetProficiency: undefined,
        testScore: undefined,
        certificationId: undefined,
        notes: 'Manager review',
      },
      selfUser('mgr-1', 'MANAGER')
    );
  });

  it('blocks a manager from assessing an employee who is not their direct report', async () => {
    service.isDirectReport.mockResolvedValue(false);

    await expect(
      controller.assessSkill(
        {
          employeeId: 'not-my-report',
          skillId: 'skill-1',
          managerRating: 'ADVANCED' as any,
        } as any,
        selfUser('mgr-1', 'MANAGER')
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.assessSkill).not.toHaveBeenCalled();
  });

  it('allows employees to update only their own employee skill record', async () => {
    service.getEmployeeSkillRecord.mockResolvedValue({
      id: 'emp-skill-1',
      employeeId: 'emp-1',
      skillId: 'skill-1',
    });
    service.updateEmployeeSkill.mockResolvedValue({ id: 'emp-skill-1' } as any);

    await controller.updateEmployeeSkill(
      'emp-skill-1',
      {
        selfRating: 'INTERMEDIATE' as any,
        managerRating: 'EXPERT' as any,
        assessedById: 'mgr-1',
        notes: 'Updated notes',
      },
      selfUser('emp-1')
    );

    expect(service.updateEmployeeSkill).toHaveBeenCalledWith(
      'emp-skill-1',
      {
        selfRating: 'INTERMEDIATE',
        targetProficiency: undefined,
        testScore: undefined,
        certificationId: undefined,
        notes: 'Updated notes',
      },
      // user is threaded through so the service can tenant-verify the record
      selfUser('emp-1')
    );
    // the ownership check loads the record with the actor's context for tenant scoping
    expect(service.getEmployeeSkillRecord).toHaveBeenCalledWith('emp-skill-1', selfUser('emp-1'));
  });

  it('rejects employee skill updates for another employee record', async () => {
    service.getEmployeeSkillRecord.mockResolvedValue({
      id: 'emp-skill-1',
      employeeId: 'emp-2',
      skillId: 'skill-1',
    });

    await expect(
      controller.updateEmployeeSkill(
        'emp-skill-1',
        {
          selfRating: 'INTERMEDIATE' as any,
        },
        selfUser('emp-1')
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('limits employee skill lookups to the current employee when not privileged', async () => {
    service.getEmployeeSkills.mockResolvedValue([]);

    const user = selfUser('emp-1');
    await controller.getEmployeeSkills('emp-1', user);

    expect(service.getEmployeeSkills).toHaveBeenCalledWith('emp-1', user);
  });

  it('lets privileged roles review any employee skill data', async () => {
    service.getEmployeeSkills.mockResolvedValue([]);

    const user = selfUser('hr-1', 'HR_MANAGER');
    await controller.getEmployeeSkills('emp-2', user);

    expect(service.getEmployeeSkills).toHaveBeenCalledWith('emp-2', user);
  });
});
