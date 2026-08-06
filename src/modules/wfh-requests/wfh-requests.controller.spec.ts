import { WfhRequestsController } from './wfh-requests.controller';
import { WfhRequestsService } from './wfh-requests.service';

describe('WfhRequestsController', () => {
  let controller: WfhRequestsController;
  let service: jest.Mocked<WfhRequestsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findPendingForApproval: jest.fn(),
      getWfhDaysCount: jest.fn(),
      findOne: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      cancel: jest.fn(),
    } as any;

    controller = new WfhRequestsController(service);
  });

  const user = { id: 'user-1', role: { code: 'EMPLOYEE' } } as any;

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create WFH request', async () => {
    const dto = { employeeId: 'emp-1', startDate: new Date(), endDate: new Date() } as any;
    service.create.mockResolvedValue({ id: 'wfh-1', ...dto });

    const result = await controller.create(dto, user);

    expect(service.create).toHaveBeenCalledWith(dto, user);
    expect(result.id).toBe('wfh-1');
  });

  it('should find all WFH requests', async () => {
    service.findAll.mockResolvedValue([]);

    await controller.findAll(user, 'emp-1', 'PENDING');

    expect(service.findAll).toHaveBeenCalledWith(user, 'emp-1', 'PENDING');
  });

  it('should find pending approvals bound to the authenticated user', async () => {
    service.findPendingForApproval.mockResolvedValue([]);

    await controller.findPendingForApproval(user);

    expect(service.findPendingForApproval).toHaveBeenCalledWith(user);
  });

  it('should get WFH days count', async () => {
    service.getWfhDaysCount.mockResolvedValue({ count: 5 });

    await controller.getWfhDaysCount('emp-1', 2024, 1, user);

    expect(service.getWfhDaysCount).toHaveBeenCalledWith('emp-1', 2024, 1, user);
  });

  it('should find one WFH request', async () => {
    service.findOne.mockResolvedValue({ id: 'wfh-1' });

    const result = await controller.findOne('wfh-1', user);

    expect(service.findOne).toHaveBeenCalledWith('wfh-1', user);
    expect(result.id).toBe('wfh-1');
  });

  it('should approve WFH request', async () => {
    const dto = { approverId: 'approver-1', comments: 'Approved' } as any;
    service.approve.mockResolvedValue({ success: true });

    await controller.approve('wfh-1', dto, user);

    expect(service.approve).toHaveBeenCalledWith('wfh-1', dto, user);
  });

  it('should reject WFH request', async () => {
    const dto = { approverId: 'approver-1', comments: 'Rejected' } as any;
    service.reject.mockResolvedValue({ success: true });

    await controller.reject('wfh-1', dto, user);

    expect(service.reject).toHaveBeenCalledWith('wfh-1', dto, user);
  });

  it('should cancel WFH request', async () => {
    service.cancel.mockResolvedValue({ success: true });

    await controller.cancel('wfh-1', user);

    expect(service.cancel).toHaveBeenCalledWith('wfh-1', user);
  });
});
