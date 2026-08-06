import { RegularizationsController } from './regularizations.controller';
import { RegularizationsService } from './regularizations.service';

describe('RegularizationsController', () => {
  let controller: RegularizationsController;
  let service: jest.Mocked<RegularizationsService>;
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
      findOne: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      cancel: jest.fn(),
    } as any;

    controller = new RegularizationsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create regularization bound to the authenticated actor', async () => {
    const dto = { employeeId: 'emp-1', date: new Date(), reason: 'Missed punch' } as any;
    service.create.mockResolvedValue({ id: 'reg-1', ...dto });

    const result = await controller.create(user, dto);

    expect(service.create).toHaveBeenCalledWith(dto, user);
    expect(result.id).toBe('reg-1');
  });

  it('should find all regularizations with actor and pagination', async () => {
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

  it('should find one regularization', async () => {
    service.findOne.mockResolvedValue({ id: 'reg-1' });

    const result = await controller.findOne(user, 'reg-1');

    expect(service.findOne).toHaveBeenCalledWith('reg-1', user);
    expect(result.id).toBe('reg-1');
  });

  it('should approve regularization', async () => {
    const dto = { approverId: 'approver-1', comments: 'Approved' } as any;
    service.approve.mockResolvedValue({ success: true });

    await controller.approve(user, 'reg-1', dto);

    expect(service.approve).toHaveBeenCalledWith('reg-1', dto, user);
  });

  it('should reject regularization', async () => {
    const dto = { approverId: 'approver-1', comments: 'Rejected' } as any;
    service.reject.mockResolvedValue({ success: true });

    await controller.reject(user, 'reg-1', dto);

    expect(service.reject).toHaveBeenCalledWith('reg-1', dto, user);
  });

  it('should cancel regularization', async () => {
    service.cancel.mockResolvedValue({ success: true });

    await controller.cancel(user, 'reg-1', 'emp-1');

    expect(service.cancel).toHaveBeenCalledWith('reg-1', 'emp-1', user);
  });
});
