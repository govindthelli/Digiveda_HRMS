import { LateRequestsController } from './late-requests.controller';
import { LateRequestsService } from './late-requests.service';

describe('LateRequestsController', () => {
  let controller: LateRequestsController;
  let service: jest.Mocked<LateRequestsService>;
  const user = {
    id: 'user-1',
    email: 'mgr@acme.test',
    role: { code: 'MANAGER' },
    employee: { id: 'mgr-1', companyId: 'company-1' },
  } as any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findPendingForApproval: jest.fn(),
      getMonthlyCount: jest.fn(),
      findOne: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      cancel: jest.fn(),
    } as any;

    controller = new LateRequestsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create late request bound to the authenticated actor', async () => {
    const dto = { employeeId: 'emp-1', date: new Date(), reason: 'Traffic' } as any;
    service.create.mockResolvedValue({ id: 'lr-1', ...dto });

    const result = await controller.create(user, dto);

    expect(service.create).toHaveBeenCalledWith(dto, user);
    expect(result.id).toBe('lr-1');
  });

  it('should find all late requests with actor and pagination', async () => {
    service.findAll.mockResolvedValue([]);

    await controller.findAll(user, {
      employeeId: 'emp-1',
      status: 'PENDING',
      page: 1,
      limit: 50,
    } as any);

    expect(service.findAll).toHaveBeenCalledWith('emp-1', 'PENDING', user, { page: 1, limit: 50 });
  });

  it('should find pending approvals', async () => {
    service.findPendingForApproval.mockResolvedValue([]);

    await controller.findPendingForApproval('approver-1');

    expect(service.findPendingForApproval).toHaveBeenCalledWith('approver-1');
  });

  it('should get monthly count', async () => {
    service.getMonthlyCount.mockResolvedValue({ count: 5 });

    await controller.getMonthlyCount(user, 'emp-1', { year: 2024, month: 1 } as any);

    expect(service.getMonthlyCount).toHaveBeenCalledWith('emp-1', 2024, 1, user);
  });

  it('should find one late request', async () => {
    service.findOne.mockResolvedValue({ id: 'lr-1' });

    const result = await controller.findOne(user, 'lr-1');

    expect(service.findOne).toHaveBeenCalledWith('lr-1', user);
    expect(result.id).toBe('lr-1');
  });

  it('should approve late request', async () => {
    const dto = { approverId: 'approver-1', comments: 'OK' } as any;
    service.approve.mockResolvedValue({ success: true });

    await controller.approve(user, 'lr-1', dto);

    expect(service.approve).toHaveBeenCalledWith('lr-1', dto, user);
  });

  it('should reject late request', async () => {
    const dto = { approverId: 'approver-1', comments: 'Not valid' } as any;
    service.reject.mockResolvedValue({ success: true });

    await controller.reject(user, 'lr-1', dto);

    expect(service.reject).toHaveBeenCalledWith('lr-1', dto, user);
  });

  it('should cancel late request', async () => {
    service.cancel.mockResolvedValue({ success: true });

    await controller.cancel(user, 'lr-1', 'emp-1');

    expect(service.cancel).toHaveBeenCalledWith('lr-1', 'emp-1', user);
  });
});
