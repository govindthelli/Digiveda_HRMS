import { NotFoundException } from '@nestjs/common';
import { ChatbotService } from './chatbot.service';

describe('ChatbotService', () => {
  let service: ChatbotService;
  const actor = {
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;
  const helpdeskService = {
    createTicket: jest.fn(),
  };

  const prisma = {
    company: {
      findUnique: jest.fn(),
    },
    chatbotConversation: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    chatbotMessage: {
      create: jest.fn(),
      groupBy: jest.fn(),
    },
    leaveBalance: {
      findMany: jest.fn(),
    },
    payslip: {
      findFirst: jest.fn(),
    },
    attendance: {
      findFirst: jest.fn(),
      groupBy: jest.fn(),
    },
    holiday: {
      findMany: jest.fn(),
    },
    policyDocument: {
      findMany: jest.fn(),
    },
    benefitEnrollment: {
      findMany: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    courseEnrollment: {
      findMany: jest.fn(),
    },
    course: {
      findMany: jest.fn(),
    },
  };

  const localAiService = {
    invokeJson: jest.fn(),
    getProviderName: jest.fn(),
  };

  const knowledgeFactory = (overrides: Record<string, unknown> = {}) => ({
    leaveBalances: [],
    latestPayslip: null,
    requestedPayslip: null,
    attendance: {
      todayStatus: 'NOT_MARKED',
      checkInTime: null,
      monthStats: {},
    },
    holidays: [],
    policies: [],
    benefits: [],
    learning: {
      active: [],
      suggested: [],
    },
    employeeProfile: {
      annualCtc: null,
    },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.company.findUnique.mockResolvedValue({ language: 'en' });
    localAiService.invokeJson.mockResolvedValue(null);
    localAiService.getProviderName.mockReturnValue('OLLAMA');
    service = new ChatbotService(prisma as any, helpdeskService as any, localAiService as any);
  });

  it('throws NotFoundException for unknown conversation', async () => {
    prisma.chatbotConversation.findUnique.mockResolvedValue(null);

    await expect(service.getConversation('missing-session', actor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('sends message with new session and persists user plus assistant messages', async () => {
    prisma.chatbotConversation.findUnique.mockResolvedValue(null);
    prisma.chatbotConversation.create.mockResolvedValue({
      id: 'conversation-1',
      sessionId: 'session-1',
      employeeId: 'emp-1',
      companyId: 'company-1',
    });
    prisma.chatbotMessage.create.mockResolvedValue({});
    prisma.leaveBalance.findMany.mockResolvedValue([
      {
        openingBalance: 5,
        accrued: 2,
        carryForwarded: 1,
        used: 3,
        adjusted: 0,
        leaveType: { name: 'Casual Leave' },
      },
    ]);
    prisma.payslip.findFirst.mockResolvedValue(null);
    prisma.attendance.findFirst.mockResolvedValue(null);
    prisma.attendance.groupBy.mockResolvedValue([]);
    prisma.holiday.findMany.mockResolvedValue([]);
    prisma.policyDocument.findMany.mockResolvedValue([]);
    prisma.benefitEnrollment.findMany.mockResolvedValue([]);
    prisma.employee.findUnique.mockResolvedValue({ salaries: [] });
    prisma.courseEnrollment.findMany.mockResolvedValue([]);
    prisma.course.findMany.mockResolvedValue([]);
    localAiService.invokeJson.mockResolvedValue({
      intent: 'LEAVE_BALANCE',
      confidence: 0.96,
      entities: {},
      response: 'Here are your leave balances.',
      suggestions: ['Apply for leave', 'View leave history'],
      citedSources: ['leave-balances'],
      requiresHumanFollowup: false,
    });

    const result = await service.sendMessage(
      { companyId: 'company-1', message: 'show my leave balance' } as any,
      actor
    );

    expect(prisma.chatbotConversation.create).toHaveBeenCalled();
    expect(prisma.chatbotMessage.create).toHaveBeenCalledTimes(2);
    expect(result.sessionId).toBe('session-1');
    expect(result.intent).toBe('LEAVE_BALANCE');
    expect(result.response).toBe('Here are your leave balances.');
    expect(result.data[0].leaveTypeName).toBe('Casual Leave');
  });

  it('hydrates stored suggestions when loading a conversation', async () => {
    prisma.chatbotConversation.findUnique.mockResolvedValue({
      id: 'conversation-1',
      sessionId: 'session-1',
      employeeId: 'emp-1',
      companyId: 'company-1',
      messages: [
        {
          id: 'message-1',
          role: 'assistant',
          content: 'Policy answer',
          metadata: { suggestions: ['Leave policy'], citedSources: ['policy:1'] },
          timestamp: new Date(),
        },
      ],
    });

    const result = await service.getConversation('session-1', actor);

    expect(result.messages[0].suggestions).toEqual(['Leave policy']);
    expect(result.messages[0].citedSources).toEqual(['policy:1']);
  });

  it('gets conversation history, rates and ends conversations', async () => {
    prisma.chatbotConversation.findMany.mockResolvedValue([{ id: 'conversation-1' }]);
    prisma.chatbotConversation.findUnique.mockResolvedValue({
      id: 'conversation-1',
      sessionId: 'session-1',
      employeeId: 'emp-1',
      companyId: 'company-1',
    });
    prisma.chatbotConversation.update
      .mockResolvedValueOnce({ id: 'conversation-1', satisfactionRating: 5 })
      .mockResolvedValueOnce({ id: 'conversation-1', endedAt: new Date() });

    const history = await service.getConversationHistory(actor);
    const rated = await service.rateConversation(
      'session-1',
      { rating: 5, feedback: 'great' } as any,
      actor
    );
    const ended = await service.endConversation('session-1', actor);

    expect(history).toEqual([{ id: 'conversation-1' }]);
    expect(rated.satisfactionRating).toBe(5);
    expect(ended.id).toBe('conversation-1');
  });

  it('computes chatbot stats', async () => {
    prisma.chatbotConversation.count.mockResolvedValue(20);
    prisma.chatbotConversation.aggregate.mockResolvedValue({ _avg: { satisfactionRating: 4.26 } });
    prisma.chatbotMessage.groupBy.mockResolvedValue([
      { intent: 'LEAVE_BALANCE', _count: 12 },
      { intent: 'PAYSLIP_QUERY', _count: 8 },
    ]);

    const stats = await service.getChatbotStats('company-1', actor);

    expect(stats.totalConversations).toBe(20);
    expect(stats.averageSatisfactionRating).toBe(4.3);
    expect(stats.intentDistribution).toHaveLength(2);
  });

  it('formats leave balance, payslip, attendance, holiday, policy, benefits, and learning responses from knowledge data', async () => {
    const leave = await (service as any).handleLeaveBalance(
      'emp-1',
      knowledgeFactory({
        leaveBalances: [{ leaveTypeName: 'Sick Leave', availableDays: 6, usedDays: 3 }],
      })
    );
    const payslip = await (service as any).handlePayslipQuery(
      'company-1',
      'emp-1',
      {},
      knowledgeFactory({
        latestPayslip: {
          month: 2,
          year: 2026,
          netPay: 100000,
          grossEarnings: 130000,
          totalDeductions: 30000,
        },
      })
    );
    const attendance = await (service as any).handleAttendanceQuery(
      'emp-1',
      knowledgeFactory({
        attendance: {
          todayStatus: 'PRESENT',
          checkInTime: new Date('2026-02-22T09:15:00.000Z'),
          monthStats: { PRESENT: 18, ABSENT: 2, WFH: 4, ON_LEAVE: 1 },
        },
      })
    );
    const holiday = await (service as any).handleHolidayList(
      'company-1',
      knowledgeFactory({
        holidays: [
          { date: new Date('2026-03-08T00:00:00.000Z'), name: 'Festival Day', isOptional: false },
          { date: new Date('2026-03-10T00:00:00.000Z'), name: 'Local Holiday', isOptional: true },
        ],
      })
    );
    const policy = await (service as any).handlePolicyQuery(
      'company-1',
      knowledgeFactory({
        policies: [
          {
            id: 'policy-1',
            title: 'Leave Policy',
            category: 'HR',
            description: 'Covers annual leave',
            content: null,
            tags: [],
            effectiveDate: null,
            publishedAt: null,
            score: 10,
          },
        ],
      })
    );
    const benefits = await (service as any).handleBenefitsQuery(
      'company-1',
      'emp-1',
      knowledgeFactory({
        employeeProfile: { annualCtc: 1250000 },
        benefits: [
          {
            planName: 'Group Medical Insurance',
            category: 'HEALTH',
            status: 'ENROLLED',
            provider: 'Insurer',
            description: null,
            annualCost: null,
            startDate: null,
            endDate: null,
          },
        ],
      })
    );
    const learning = await (service as any).handleLearningQuery(
      'emp-1',
      knowledgeFactory({
        learning: {
          active: [{ title: 'Advanced SQL', progressPercent: 66, status: 'IN_PROGRESS' }],
          suggested: [
            {
              id: 'course-1',
              title: 'Advanced SQL',
              category: 'Data',
              description: null,
              tags: [],
              score: 12,
            },
          ],
        },
      })
    );

    expect(leave.message).toContain('Sick Leave');
    expect(payslip.message).toContain('February 2026');
    expect(attendance.message).toContain('Present: 18');
    expect(holiday.message).toContain('Festival Day');
    expect(policy.message).toContain('Leave Policy');
    expect(benefits.message).toContain('1,250,000');
    expect(learning.message).toContain('Advanced SQL');
  });

  it('builds fallback response branches with knowledge context', async () => {
    const policyKnowledge = knowledgeFactory({
      policies: [
        {
          id: 'policy-1',
          title: 'Attendance Policy',
          category: 'HR',
          description: 'Attendance expectations',
          content: null,
          tags: [],
          effectiveDate: null,
          publishedAt: null,
          score: 8,
        },
      ],
    });

    const generalFaq = await (service as any).buildFallbackResponse(
      { intent: 'GENERAL_FAQ', confidence: 0.8, entities: {} },
      'emp-1',
      'company-1',
      policyKnowledge
    );
    const unknown = await (service as any).buildFallbackResponse(
      { intent: 'UNKNOWN', confidence: 0.3, entities: {} },
      'emp-1',
      'company-1',
      knowledgeFactory()
    );

    expect(generalFaq.message).toContain('Attendance Policy');
    expect(unknown.message).toContain("I don't have enough company-specific context");
  });

  it('submits chatbot request as helpdesk ticket and logs confirmation', async () => {
    helpdeskService.createTicket.mockResolvedValue({
      id: 'ticket-1',
      ticketNumber: 'TKT-202603-0001',
      status: 'OPEN',
      category: 'IT_SUPPORT',
      priority: 'HIGH',
    });
    prisma.chatbotConversation.findUnique.mockResolvedValue({
      id: 'conv-1',
      sessionId: 'session-1',
    });
    prisma.chatbotConversation.findUnique.mockResolvedValue({
      id: 'conv-1',
      sessionId: 'session-1',
      employeeId: 'emp-1',
      companyId: 'company-1',
    });
    prisma.chatbotMessage.create.mockResolvedValue({});

    const result = await service.submitRequest(
      {
        subject: 'Laptop issue',
        description: 'Unable to login',
        category: 'IT_SUPPORT',
        priority: 'HIGH',
        sessionId: 'session-1',
      } as any,
      actor
    );

    expect(helpdeskService.createTicket).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'IT_SUPPORT', priority: 'HIGH' }),
      'emp-1',
      actor
    );
    expect(prisma.chatbotMessage.create).toHaveBeenCalled();
    expect(result.ticketNumber).toBe('TKT-202603-0001');
  });
});
