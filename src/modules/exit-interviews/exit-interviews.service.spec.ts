import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { ExitInterviewsService } from './exit-interviews.service';

describe('ExitInterviewsService', () => {
  let service: ExitInterviewsService;
  const prisma = {
    resignation: {
      findUnique: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    exitInterview: {
      findUnique: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    exitInterviewQuestionTemplate: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExitInterviewsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<ExitInterviewsService>(ExitInterviewsService);
  });

  describe('schedule', () => {
    it('throws when resignation does not exist', async () => {
      prisma.resignation.findUnique.mockResolvedValue(null);

      await expect(
        service.schedule({
          resignationId: 'res-1',
          scheduledDate: '2026-03-05',
          interviewerId: 'u1',
        } as any)
      ).rejects.toThrow(new NotFoundException('Resignation with ID res-1 not found'));
    });

    it('throws when interview already exists', async () => {
      prisma.resignation.findUnique.mockResolvedValue({ id: 'res-1' });
      prisma.exitInterview.findUnique.mockResolvedValue({ id: 'int-1' });

      await expect(
        service.schedule({
          resignationId: 'res-1',
          scheduledDate: '2026-03-05',
          interviewerId: 'u1',
        } as any)
      ).rejects.toThrow(
        new BadRequestException('Exit interview already scheduled for this resignation')
      );
    });

    it('throws when interviewer does not exist', async () => {
      prisma.resignation.findUnique.mockResolvedValue({ id: 'res-1' });
      prisma.exitInterview.findUnique.mockResolvedValue(null);
      prisma.employee.findUnique.mockResolvedValue(null);

      await expect(
        service.schedule({
          resignationId: 'res-1',
          scheduledDate: '2026-03-05',
          interviewerId: 'u1',
        } as any)
      ).rejects.toThrow(new NotFoundException('Interviewer with ID u1 not found'));
    });

    it('blocks scheduling against a resignation in another company', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employee: { companyId: 'other-company' },
      });

      await expect(
        service.schedule(
          {
            resignationId: 'res-1',
            scheduledDate: '2026-03-05',
            interviewerId: 'u1',
          } as any,
          'company-1'
        )
      ).rejects.toThrow(new NotFoundException('Resignation with ID res-1 not found'));
      expect(prisma.exitInterview.create).not.toHaveBeenCalled();
    });

    it('creates interview when prerequisites are valid', async () => {
      prisma.resignation.findUnique.mockResolvedValue({ id: 'res-1' });
      prisma.exitInterview.findUnique.mockResolvedValue(null);
      prisma.employee.findUnique.mockResolvedValue({ id: 'u1' });
      prisma.exitInterview.create.mockResolvedValue({ id: 'int-1' });

      await expect(
        service.schedule({
          resignationId: 'res-1',
          scheduledDate: '2026-03-05',
          interviewerId: 'u1',
        } as any)
      ).resolves.toEqual({ id: 'int-1' });
      expect(prisma.exitInterview.create).toHaveBeenCalledWith({
        data: {
          resignationId: 'res-1',
          scheduledDate: new Date('2026-03-05'),
          interviewerId: 'u1',
        },
        include: expect.any(Object),
      });
    });
  });

  it('findAll applies conducted filter and returns pagination payload', async () => {
    prisma.exitInterview.findMany.mockResolvedValue([{ id: 'a' }]);
    prisma.exitInterview.count.mockResolvedValue(1);
    await expect(service.findAll({ skip: 0, take: 10, conducted: true })).resolves.toEqual({
      data: [{ id: 'a' }],
      total: 1,
      skip: 0,
      take: 10,
    });
    expect(prisma.exitInterview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { conductedAt: { not: null } },
      })
    );
  });

  describe('findOne and findByResignation', () => {
    it('throws when interview is missing', async () => {
      prisma.exitInterview.findUnique.mockResolvedValue(null);
      await expect(service.findOne('int-1')).rejects.toThrow(
        new NotFoundException('Exit interview with ID int-1 not found')
      );
      await expect(service.findByResignation('res-1')).rejects.toThrow(
        new NotFoundException('Exit interview for resignation res-1 not found')
      );
    });

    it('returns found records', async () => {
      prisma.exitInterview.findUnique.mockResolvedValueOnce({ id: 'int-1' });
      prisma.exitInterview.findUnique.mockResolvedValueOnce({ id: 'int-2' });

      await expect(service.findOne('int-1')).resolves.toEqual({ id: 'int-1' });
      await expect(service.findByResignation('res-1')).resolves.toEqual({ id: 'int-2' });
    });
  });

  it('updates interview after existence check', async () => {
    prisma.exitInterview.findUnique.mockResolvedValue({ id: 'int-1' });
    prisma.employee.findUnique.mockResolvedValue({ id: 'u2' });
    prisma.exitInterview.update.mockResolvedValue({ id: 'int-1', interviewerId: 'u2' });

    await expect(
      service.update('int-1', {
        scheduledDate: '2026-03-10',
        interviewerId: 'u2',
      } as any)
    ).resolves.toEqual({ id: 'int-1', interviewerId: 'u2' });
    expect(prisma.exitInterview.update).toHaveBeenCalledWith({
      where: { id: 'int-1' },
      data: {
        scheduledDate: new Date('2026-03-10'),
        interviewerId: 'u2',
      },
      include: expect.any(Object),
    });
  });

  it('rejects interview update when interviewer does not exist', async () => {
    prisma.exitInterview.findUnique.mockResolvedValue({ id: 'int-1' });
    prisma.employee.findUnique.mockResolvedValue(null);

    await expect(
      service.update('int-1', {
        interviewerId: 'u2',
      } as any)
    ).rejects.toThrow(new NotFoundException('Interviewer with ID u2 not found'));
  });

  describe('conduct', () => {
    it('throws when interview already conducted', async () => {
      prisma.exitInterview.findUnique.mockResolvedValue({ id: 'int-1', conductedAt: new Date() });
      await expect(service.conduct('int-1', {} as any)).rejects.toThrow(
        new BadRequestException('Exit interview has already been conducted')
      );
    });

    it('conducts interview with full feedback payload', async () => {
      prisma.exitInterview.findUnique.mockResolvedValue({ id: 'int-1', conductedAt: null });
      prisma.exitInterview.update.mockResolvedValue({ id: 'int-1', conductedAt: new Date() });

      const dto = {
        feedback: { reason: 'growth' },
        notes: 'notes',
        overallExperience: 4,
        managementRating: 5,
        growthOpportunities: 3,
        workLifeBalance: 4,
        compensationRating: 3,
        wouldRecommend: true,
        isRehireEligible: true,
        rehireComments: 'yes',
      };

      await expect(service.conduct('int-1', dto as any)).resolves.toEqual(
        expect.objectContaining({ id: 'int-1' })
      );
      expect(prisma.exitInterview.update).toHaveBeenCalledWith({
        where: { id: 'int-1' },
        data: expect.objectContaining({
          conductedAt: expect.any(Date),
          feedback: { reason: 'growth' },
        }),
        include: expect.any(Object),
      });
    });
  });

  it('returns upcoming interviews and pending count', async () => {
    prisma.exitInterview.findMany.mockResolvedValue([{ id: 'up-1' }]);
    prisma.exitInterview.count.mockResolvedValue(2);

    await expect(service.getUpcoming()).resolves.toEqual([{ id: 'up-1' }]);
    await expect(service.getPendingCount()).resolves.toBe(2);
  });

  describe('getAnalytics', () => {
    it('returns empty analytics when no interviews are conducted', async () => {
      prisma.exitInterview.findMany.mockResolvedValue([]);
      await expect(service.getAnalytics()).resolves.toEqual({
        totalConducted: 0,
        averageRatings: null,
        wouldRecommendPercentage: 0,
        rehireEligiblePercentage: 0,
      });
    });

    it('returns aggregated analytics for conducted interviews', async () => {
      prisma.exitInterview.findMany.mockResolvedValue([
        {
          overallExperience: 4,
          managementRating: 5,
          growthOpportunities: 4,
          workLifeBalance: 3,
          compensationRating: 2,
          wouldRecommend: true,
          isRehireEligible: true,
        },
        {
          overallExperience: 2,
          managementRating: 3,
          growthOpportunities: 2,
          workLifeBalance: 4,
          compensationRating: 3,
          wouldRecommend: false,
          isRehireEligible: false,
        },
      ]);

      await expect(service.getAnalytics()).resolves.toEqual({
        totalConducted: 2,
        averageRatings: {
          overallExperience: 3,
          managementRating: 4,
          growthOpportunities: 3,
          workLifeBalance: 3.5,
          compensationRating: 2.5,
        },
        wouldRecommendPercentage: 50,
        rehireEligiblePercentage: 50,
      });
    });
  });

  describe('createQuestionTemplate', () => {
    it('creates a template without touching defaults when isDefault is not set', async () => {
      prisma.exitInterviewQuestionTemplate.create.mockResolvedValue({ id: 'tpl-1' });

      const dto = {
        companyId: 'co-1',
        name: 'Standard',
        questions: [{ id: 'q1', text: 'Why leaving?', type: 'text', required: true }],
      };

      await expect(service.createQuestionTemplate(dto as any)).resolves.toEqual({ id: 'tpl-1' });
      expect(prisma.exitInterviewQuestionTemplate.updateMany).not.toHaveBeenCalled();
      expect(prisma.exitInterviewQuestionTemplate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          companyId: 'co-1',
          name: 'Standard',
          questions: dto.questions,
        }),
      });
    });

    it('binds new template to the caller resolved company, ignoring dto.companyId', async () => {
      prisma.exitInterviewQuestionTemplate.create.mockResolvedValue({ id: 'tpl-x' });

      const dto = {
        companyId: 'attacker-company',
        name: 'Standard',
        questions: [{ id: 'q1', text: 'Why leaving?', type: 'text', required: true }],
      };

      await service.createQuestionTemplate(dto as any, 'caller-company');

      expect(prisma.exitInterviewQuestionTemplate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ companyId: 'caller-company' }),
      });
    });

    it('hides another company template by id (getQuestionTemplate)', async () => {
      prisma.exitInterviewQuestionTemplate.findUnique.mockResolvedValue({
        id: 'tpl-1',
        companyId: 'other-company',
      });

      await expect(service.getQuestionTemplate('tpl-1', 'caller-company')).rejects.toThrow(
        new NotFoundException('Exit interview question template with ID tpl-1 not found')
      );
    });

    it('unsets isDefault on other company templates when creating a new default', async () => {
      prisma.exitInterviewQuestionTemplate.create.mockResolvedValue({ id: 'tpl-2' });

      const dto = {
        companyId: 'co-1',
        name: 'Default Template',
        isDefault: true,
        questions: [{ id: 'q1', text: 'Rate management', type: 'rating', required: false }],
      };

      await expect(service.createQuestionTemplate(dto as any)).resolves.toEqual({ id: 'tpl-2' });
      expect(prisma.exitInterviewQuestionTemplate.updateMany).toHaveBeenCalledWith({
        where: { companyId: 'co-1', isDefault: true },
        data: { isDefault: false },
      });
      expect(prisma.exitInterviewQuestionTemplate.create).toHaveBeenCalled();
    });
  });
});
