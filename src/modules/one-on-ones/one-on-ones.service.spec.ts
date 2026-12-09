import { NotFoundException } from '@nestjs/common';
import { OneOnOnesService } from './one-on-ones.service';

describe('OneOnOnesService', () => {
  let service: OneOnOnesService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      oneOnOneMeeting: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      oneOnOneActionItem: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn(),
      },
      oneOnOneAgendaTemplate: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      oneOnOneTalkingPoint: {
        create: jest.fn(),
        createMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      oneOnOneFeedbackDiscussion: {
        upsert: jest.fn(),
        findMany: jest.fn(),
      },
      feedback: {
        findUnique: jest.fn(),
      },
      goal: {
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
    };
    service = new OneOnOnesService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('applies upcoming filters in findAll', async () => {
    prisma.oneOnOneMeeting.findMany.mockResolvedValue([{ id: 'm-1' }]);
    prisma.oneOnOneMeeting.count.mockResolvedValue(1);

    const result = await service.findAll({
      managerId: 'mgr-1',
      employeeId: 'emp-1',
      upcoming: true,
      skip: 0,
      take: 10,
    });

    expect(result.total).toBe(1);
    expect(prisma.oneOnOneMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          managerId: 'mgr-1',
          employeeId: 'emp-1',
          isCompleted: false,
          isCancelled: false,
          scheduledAt: expect.objectContaining({ gte: expect.any(Date) }),
        }),
      })
    );
  });

  it('throws not found when meeting does not exist', async () => {
    prisma.oneOnOneMeeting.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-meeting')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('injects tenant scope through the employee relation in findAll', async () => {
    prisma.oneOnOneMeeting.findMany.mockResolvedValue([]);
    prisma.oneOnOneMeeting.count.mockResolvedValue(0);

    await service.findAll({ companyId: 'company-a' });

    expect(prisma.oneOnOneMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('scopes non-HR list queries to meetings the actor participates in', async () => {
    prisma.oneOnOneMeeting.findMany.mockResolvedValue([
      { id: 'as-manager', managerId: 'emp-1', employeeId: 'emp-2', privateNotes: 'mgr' },
      { id: 'as-employee', managerId: 'mgr-9', employeeId: 'emp-1', privateNotes: 'secret' },
    ]);
    prisma.oneOnOneMeeting.count.mockResolvedValue(2);

    const result = await service.findAll(
      { take: 10 },
      { employeeId: 'emp-1', isHrAdmin: false }
    );

    expect(prisma.oneOnOneMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ managerId: 'emp-1' }, { employeeId: 'emp-1' }],
        }),
      })
    );
    expect(result.data).toEqual([
      expect.objectContaining({ id: 'as-manager', privateNotes: 'mgr' }),
      expect.objectContaining({ id: 'as-employee', privateNotes: null }),
    ]);
  });

  it('SEC-M26: scopes getUpcoming to the actor company via the employee relation', async () => {
    prisma.oneOnOneMeeting.findMany.mockResolvedValue([]);

    await service.getUpcoming('mgr-1', 'company-a');

    expect(prisma.oneOnOneMeeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          managerId: 'mgr-1',
          employee: { companyId: 'company-a' },
        }),
      })
    );
  });

  it('SEC-M26: scopes getFollowUpItems to the actor company via the meeting employee', async () => {
    prisma.oneOnOneActionItem.findMany = jest.fn().mockResolvedValue([]);

    await service.getFollowUpItems('mgr-1', 'company-a');

    expect(prisma.oneOnOneActionItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          meeting: expect.objectContaining({
            managerId: 'mgr-1',
            employee: { companyId: 'company-a' },
          }),
        }),
      })
    );
  });

  it('hides cross-tenant meetings in findOne (no existence leak)', async () => {
    prisma.oneOnOneMeeting.findUnique.mockResolvedValue({
      id: 'm-1',
      employee: { id: 'emp-1', companyId: 'company-b' },
    });

    await expect(service.findOne('m-1', 'company-a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides cross-tenant action items in updateActionItem (no existence leak)', async () => {
    prisma.oneOnOneActionItem.findUnique.mockResolvedValue({
      id: 'item-1',
      meeting: { id: 'm-1', employee: { companyId: 'company-b' } },
    });

    await expect(service.updateActionItem('item-1', true, 'company-a')).rejects.toBeInstanceOf(
      NotFoundException
    );

    expect(prisma.oneOnOneActionItem.update).not.toHaveBeenCalled();
  });

  it('updates an action item within the actor company scope', async () => {
    prisma.oneOnOneActionItem.findUnique.mockResolvedValue({
      id: 'item-1',
      meeting: { id: 'm-1', employee: { companyId: 'company-a' } },
    });
    prisma.oneOnOneActionItem.update.mockResolvedValue({ id: 'item-1', isCompleted: true });

    await expect(service.updateActionItem('item-1', true, 'company-a')).resolves.toEqual({
      id: 'item-1',
      isCompleted: true,
    });

    expect(prisma.oneOnOneActionItem.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'item-1' } })
    );
  });

  it('hides cross-tenant talking points in updateTalkingPoint (no existence leak)', async () => {
    prisma.oneOnOneTalkingPoint.findUnique.mockResolvedValue({
      id: 'tp-1',
      meeting: { id: 'm-1', employee: { companyId: 'company-b' } },
    });

    await expect(
      service.updateTalkingPoint('tp-1', { isDiscussed: true } as any, 'company-a')
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.oneOnOneTalkingPoint.update).not.toHaveBeenCalled();
  });

  it('creates meetings with agenda templates and structured talking points', async () => {
    prisma.oneOnOneAgendaTemplate.findUnique.mockResolvedValue({
      id: 'template-1',
      name: 'Growth conversation',
      isActive: true,
      sections: ['Wins', 'Risks'],
      talkingPoints: ['Career goals'],
    });
    prisma.oneOnOneMeeting.create.mockResolvedValue({
      id: 'meeting-1',
      agenda:
        'Template: Growth conversation\nSections: Wins; Risks\nTalking Points: Delivery quality',
    });
    prisma.oneOnOneTalkingPoint.createMany.mockResolvedValue({ count: 2 });

    await expect(
      service.create('mgr-1', {
        employeeId: 'emp-1',
        scheduledAt: '2026-05-10T10:00:00.000Z',
        agendaTemplateId: 'template-1',
        talkingPoints: ['Delivery quality'],
      } as any)
    ).resolves.toEqual(expect.objectContaining({ id: 'meeting-1' }));

    expect(prisma.oneOnOneMeeting.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          agendaTemplateId: 'template-1',
          agenda: expect.stringContaining('Growth conversation'),
        }),
      })
    );
    expect(prisma.oneOnOneTalkingPoint.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ sourceType: 'TEMPLATE', title: 'Career goals' }),
        expect.objectContaining({ sourceType: 'MANUAL', title: 'Delivery quality' }),
      ]),
    });
  });
});
