import { GoalsController } from './goals.controller';

describe('GoalsController', () => {
  let controller: GoalsController;

  const service = {
    create: jest.fn(),
    submitForApproval: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new GoalsController(service as any);
  });

  it('creates goals for the authenticated employee when no explicit employeeId is provided', async () => {
    service.create.mockResolvedValue({ id: 'goal-1' });
    const user = { employee: { id: 'emp-1' } } as any;

    const result = await controller.create({ title: 'Improve SLA' } as any, user);

    expect(service.create).toHaveBeenCalledWith(
      'emp-1',
      { title: 'Improve SLA' },
      { roleCodes: [], employeeId: 'emp-1', userId: null, companyId: null }
    );
    expect(result).toEqual({ id: 'goal-1' });
  });

  it('submits a goal for approval using the authenticated employee actor', async () => {
    service.submitForApproval.mockResolvedValue({ id: 'goal-1', status: 'PENDING_APPROVAL' });
    const user = { employee: { id: 'emp-1' } } as any;

    const result = await controller.submitForApproval('goal-1', user);

    expect(service.submitForApproval).toHaveBeenCalledWith('goal-1', 'emp-1', null);
    expect(result).toEqual({ id: 'goal-1', status: 'PENDING_APPROVAL' });
  });
});
