import { FeedbackController } from './feedback.controller';

describe('FeedbackController', () => {
  let controller: FeedbackController;

  const service = {
    create: jest.fn(),
    getAiSuggestions: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new FeedbackController(service as any);
  });

  it('creates feedback using the authenticated employee as the sender', async () => {
    service.create.mockResolvedValue({ id: 'feedback-1' });
    const user = {
      employee: { id: 'emp-1' },
      activeCompanyId: 'company-1',
    } as any;

    const result = await controller.create(
      // A spoofed fromEmployeeId must be ignored in favour of the authenticated sender.
      { toEmployeeId: 'emp-2', message: 'Great work', fromEmployeeId: 'attacker' } as any,
      user
    );

    // The sender is the authenticated employee (not the spoofed body value) and the
    // create is scoped to the actor's tenant company.
    expect(service.create).toHaveBeenCalledWith(
      'emp-1',
      {
        toEmployeeId: 'emp-2',
        message: 'Great work',
        fromEmployeeId: 'attacker',
      },
      'company-1'
    );
    expect(result).toEqual({ id: 'feedback-1' });
  });

  it('uses the authenticated employee when requesting AI feedback suggestions', async () => {
    service.getAiSuggestions.mockResolvedValue({ suggestions: ['Be more specific'] });
    const user = { employee: { id: 'emp-1' } } as any;

    const result = await controller.getSuggestions({ tone: 'positive' } as any, user);

    expect(service.getAiSuggestions).toHaveBeenCalledWith('emp-1', { tone: 'positive' });
    expect(result).toEqual({ suggestions: ['Be more specific'] });
  });
});
