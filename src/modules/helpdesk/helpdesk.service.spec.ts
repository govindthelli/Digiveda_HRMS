import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TicketCategory, TicketPriority, TicketStatus } from '@prisma/client';
import { HelpdeskService } from './helpdesk.service';

describe('HelpdeskService', () => {
  let service: HelpdeskService;
  let prisma: any;

  const employeeActor = {
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };
  const assigneeActor = {
    employeeId: 'agent-1',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };
  const adminActor = {
    employeeId: 'admin-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  };

  beforeEach(() => {
    prisma = {
      ticket: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
        updateMany: jest.fn(),
      },
      ticketComment: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      ticketRoutingRule: {
        findMany: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      knowledgeBaseArticle: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
        aggregate: jest.fn(),
      },
      knowledgeBaseArticleFeedback: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      knowledgeBaseArticleView: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      kBSearchLog: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      employee: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(async (arg: any) => {
        if (Array.isArray(arg)) {
          return Promise.all(arg);
        }
        return arg();
      }),
    };

    const distributedJobLockService = {
      runExclusive: jest.fn(async (_key: string, fn: () => unknown) => fn()),
    };

    service = new HelpdeskService(prisma, distributedJobLockService as never);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('requires company context to create tickets', async () => {
    await expect(
      service.createTicket(
        {
          subject: 'Laptop issue',
          description: 'Cannot boot',
          category: TicketCategory.IT_SUPPORT,
        } as any,
        'emp-1'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates company-scoped tickets and scopes ticket listing for employees', async () => {
    prisma.ticketRoutingRule.findMany.mockResolvedValue([]);
    prisma.ticket.create.mockResolvedValue({ id: 'ticket-1', status: TicketStatus.OPEN });
    prisma.ticket.findMany.mockResolvedValue([{ id: 'ticket-1' }]);
    prisma.ticket.count.mockResolvedValue(1);

    await service.createTicket(
      {
        subject: 'Laptop issue',
        description: 'Cannot boot',
        category: TicketCategory.IT_SUPPORT,
        priority: TicketPriority.HIGH,
      } as any,
      'emp-1',
      employeeActor
    );

    expect(prisma.ticket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          requesterId: 'emp-1',
          category: TicketCategory.IT_SUPPORT,
          priority: TicketPriority.HIGH,
        }),
      })
    );

    await service.findAllTickets({ status: 'OPEN', search: 'Laptop' }, employeeActor);

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              companyId: 'company-1',
              status: TicketStatus.OPEN,
            }),
            expect.objectContaining({
              OR: expect.arrayContaining([
                expect.objectContaining({ requesterId: 'emp-1' }),
                expect.objectContaining({ assigneeId: 'emp-1' }),
                expect.objectContaining({ escalatedToId: 'emp-1' }),
              ]),
            }),
          ]),
        }),
      })
    );
  });

  it('auto-assigns and applies routed SLA when a matching routing rule exists', async () => {
    prisma.ticketRoutingRule.findMany.mockResolvedValue([
      {
        id: 'rule-1',
        companyId: 'company-1',
        category: TicketCategory.IT_SUPPORT,
        priority: TicketPriority.HIGH,
        isActive: true,
        autoAssign: true,
        assigneeId: 'agent-9',
        slaHours: 8,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    prisma.ticket.create.mockResolvedValue({ id: 'ticket-2', status: TicketStatus.ASSIGNED });

    await service.createTicket(
      {
        subject: 'Server down',
        description: 'Production outage',
        category: TicketCategory.IT_SUPPORT,
        priority: TicketPriority.HIGH,
      } as any,
      'emp-1',
      employeeActor
    );

    expect(prisma.ticket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assigneeId: 'agent-9',
          status: TicketStatus.ASSIGNED,
          routingRuleId: 'rule-1',
          slaDeadline: expect.any(Date),
        }),
      })
    );
  });

  it('allows assigned agents to reassign tickets and blocks non-requesters from closing them', async () => {
    prisma.ticket.findUnique
      .mockResolvedValueOnce({
        id: 'ticket-1',
        companyId: 'company-1',
        assigneeId: 'agent-1',
        requesterId: 'emp-1',
        routingRule: null,
      })
      .mockResolvedValueOnce({
        id: 'ticket-2',
        companyId: 'company-1',
        requesterId: 'emp-1',
        status: TicketStatus.RESOLVED,
      });
    prisma.employee.findFirst.mockResolvedValue({ id: 'agent-2' });
    prisma.ticket.update.mockResolvedValue({ id: 'ticket-1', assigneeId: 'agent-2' });

    await service.assignTicket('ticket-1', { assigneeId: 'agent-2' } as any, assigneeActor);

    expect(prisma.ticket.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assigneeId: 'agent-2',
          status: TicketStatus.ASSIGNED,
        }),
      })
    );

    await expect(
      service.closeTicket('ticket-2', { satisfactionRating: 4 } as any, {
        employeeId: 'emp-9',
        companyId: 'company-1',
        roleCode: 'EMPLOYEE',
      })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks requester-authored internal notes and filters internal comments by actor visibility', async () => {
    const ticket = {
      id: 'ticket-1',
      companyId: 'company-1',
      requesterId: 'emp-1',
      assigneeId: 'agent-1',
      escalatedToId: null,
      firstResponseAt: null,
    };

    prisma.ticket.findUnique.mockResolvedValue(ticket);
    await expect(
      service.addComment(
        'ticket-1',
        { content: 'Internal only', isInternal: true } as any,
        'emp-1',
        employeeActor
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.ticketComment.findMany.mockResolvedValue([{ id: 'comment-1' }]);
    await service.getComments('ticket-1', true, employeeActor);
    expect(prisma.ticketComment.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ticketId: 'ticket-1',
          isInternal: false,
        }),
      })
    );

    await service.getComments('ticket-1', true, assigneeActor);
    expect(prisma.ticketComment.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { ticketId: 'ticket-1' },
      })
    );
  });

  it('creates company-scoped KB articles and hides drafts from non-admin actors', async () => {
    prisma.knowledgeBaseArticle.create.mockResolvedValue({ id: 'kb-1', title: 'VPN Setup' });
    prisma.knowledgeBaseArticle.findUnique.mockResolvedValue({
      id: 'kb-2',
      companyId: 'company-1',
      isPublished: false,
      viewCount: 2,
      helpfulCount: 1,
      notHelpfulCount: 0,
    });

    await service.createKBArticle(
      {
        title: 'VPN Setup',
        content: 'Steps',
        category: 'IT_HELP',
      } as any,
      'admin-1',
      adminActor
    );

    expect(prisma.knowledgeBaseArticle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          title: 'VPN Setup',
        }),
      })
    );

    await expect(service.findOneKBArticle('kb-2', employeeActor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('deduplicates KB helpful feedback from the same employee', async () => {
    prisma.knowledgeBaseArticle.findUnique.mockResolvedValue({
      id: 'kb-1',
      companyId: 'company-1',
      isPublished: true,
      viewCount: 5,
      helpfulCount: 3,
      notHelpfulCount: 1,
      author: null,
    });
    prisma.knowledgeBaseArticleFeedback.findUnique.mockResolvedValue({
      id: 'feedback-1',
      helpful: true,
    });

    const result = await service.markKBArticleHelpful(
      'kb-1',
      { helpful: true } as any,
      employeeActor
    );

    expect(result).toMatchObject({
      id: 'kb-1',
      helpfulCount: 3,
      notHelpfulCount: 1,
    });
    expect(prisma.knowledgeBaseArticleFeedback.update).not.toHaveBeenCalled();
    expect(prisma.knowledgeBaseArticle.update).not.toHaveBeenCalled();
  });

  it('returns self-service search results with a search log id', async () => {
    prisma.knowledgeBaseArticle.findMany.mockResolvedValue([
      {
        id: 'kb-1',
        title: 'VPN Setup',
        excerpt: 'VPN install guide',
        content: 'Step-by-step VPN setup guide',
        category: 'IT_HELP',
        helpfulCount: 8,
        notHelpfulCount: 2,
        viewCount: 25,
        isFaq: true,
        author: null,
      },
    ]);
    prisma.kBSearchLog.create.mockResolvedValue({ id: 'search-log-1' });

    const result = await service.getSelfServiceAnswers('vpn', 5, employeeActor);

    expect(result).toMatchObject({
      searchLogId: 'search-log-1',
      results: [expect.objectContaining({ id: 'kb-1', title: 'VPN Setup' })],
    });
    expect(prisma.kBSearchLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'emp-1',
        query: 'vpn',
        normalizedQuery: 'vpn',
        source: 'self_service',
        resultsCount: 1,
        resultArticleIds: ['kb-1'],
      }),
    });
  });

  it('logs search clicks only for articles returned in the original search', async () => {
    prisma.kBSearchLog.findUnique.mockResolvedValue({
      id: 'search-log-1',
      companyId: 'company-1',
      resultArticleIds: ['kb-1'],
    });

    await expect(
      service.logSearchClick(
        { searchLogId: 'search-log-1', articleId: 'kb-2' } as any,
        employeeActor
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.logSearchClick(
      { searchLogId: 'search-log-1', articleId: 'kb-1' } as any,
      employeeActor
    );

    expect(prisma.kBSearchLog.update).toHaveBeenCalledWith({
      where: { id: 'search-log-1' },
      data: { clickedArticleId: 'kb-1' },
    });
  });
});
