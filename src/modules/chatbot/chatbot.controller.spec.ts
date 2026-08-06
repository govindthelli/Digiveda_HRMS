import { ChatbotController } from './chatbot.controller';

describe('ChatbotController', () => {
  let controller: ChatbotController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'EMPLOYEE' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const chatbotService = {
    sendMessage: jest.fn(),
    getConversation: jest.fn(),
    getConversationHistory: jest.fn(),
    rateConversation: jest.fn(),
    endConversation: jest.fn(),
    submitRequest: jest.fn(),
    getChatbotStats: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ChatbotController(chatbotService as any);
  });

  it('sends message using current user identity', async () => {
    chatbotService.sendMessage.mockResolvedValue({ sessionId: 'session-1', response: 'Hello' });

    const result = await controller.sendMessage(
      { companyId: 'company-1', message: 'leave balance' } as any,
      user
    );

    expect(chatbotService.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'leave balance' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'EMPLOYEE' }
    );
    expect(result).toEqual({ sessionId: 'session-1', response: 'Hello' });
  });

  it('gets conversation history for current user', async () => {
    chatbotService.getConversationHistory.mockResolvedValue([]);

    await controller.getHistory(user);

    expect(chatbotService.getConversationHistory).toHaveBeenCalledWith({
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'EMPLOYEE',
    });
  });

  it('rates and ends conversation through service', async () => {
    chatbotService.rateConversation.mockResolvedValue({
      sessionId: 'session-1',
      satisfactionRating: 5,
    });
    chatbotService.endConversation.mockResolvedValue({
      sessionId: 'session-1',
      endedAt: new Date(),
    });

    const rateResult = await controller.rateConversation('session-1', { rating: 5 } as any, user);
    const endResult = await controller.endConversation('session-1', user);

    expect(chatbotService.rateConversation).toHaveBeenCalledWith(
      'session-1',
      { rating: 5 },
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'EMPLOYEE',
      }
    );
    expect(chatbotService.endConversation).toHaveBeenCalledWith('session-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'EMPLOYEE',
    });
    expect(rateResult).toEqual(expect.objectContaining({ sessionId: 'session-1' }));
    expect(endResult).toEqual(expect.objectContaining({ sessionId: 'session-1' }));
  });

  it('submits helpdesk request using current user identity', async () => {
    chatbotService.submitRequest.mockResolvedValue({ ticketNumber: 'TKT-202603-0001' });

    const result = await controller.submitRequest(
      {
        subject: 'Laptop issue',
        description: 'Unable to boot',
        category: 'IT_SUPPORT',
      } as any,
      user
    );

    expect(chatbotService.submitRequest).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'IT_SUPPORT' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'EMPLOYEE' }
    );
    expect(result.ticketNumber).toBe('TKT-202603-0001');
  });
});
