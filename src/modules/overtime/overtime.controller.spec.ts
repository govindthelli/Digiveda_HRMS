import { OvertimeController } from './overtime.controller';
import { OvertimeService } from './overtime.service';

describe('OvertimeController', () => {
  let controller: OvertimeController;
  let service: jest.Mocked<OvertimeService>;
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
      getMonthlySummary: jest.fn(),
      getCompanyOvertimeReport: jest.fn(),
      getPolicyInsights: jest.fn(),
      getPendingPayouts: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      approve: jest.fn(),
      hrApprove: jest.fn(),
      reject: jest.fn(),
      cancel: jest.fn(),
      processPayout: jest.fn(),
    } as any;

    controller = new OvertimeController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create overtime request bound to the authenticated actor', async () => {
    const dto = { employeeId: 'emp-1', date: new Date(), hours: 2 } as any;
    service.create.mockResolvedValue({ id: 'ot-1', ...dto });

    const result = await controller.create(user, dto);

    expect(service.create).toHaveBeenCalledWith(dto, user);
    expect(result.id).toBe('ot-1');
  });

  it('should find all overtime requests with actor and pagination', async () => {
    service.findAll.mockResolvedValue([]);

    await controller.findAll(user, {
      employeeId: 'emp-1',
      status: 'PENDING',
      month: 1,
      year: 2024,
      page: 1,
      limit: 50,
    } as any);

    expect(service.findAll).toHaveBeenCalledWith('emp-1', 'PENDING', 1, 2024, user, {
      page: 1,
      limit: 50,
    });
  });

  it('should find pending approvals', async () => {
    service.findPendingForApproval.mockResolvedValue([]);

    await controller.findPendingForApproval('approver-1');

    expect(service.findPendingForApproval).toHaveBeenCalledWith('approver-1');
  });

  it('should get monthly summary', async () => {
    service.getMonthlySummary.mockResolvedValue({ totalHours: 10 });

    await controller.getMonthlySummary(user, 'emp-1', { year: 2024, month: 1 } as any);

    expect(service.getMonthlySummary).toHaveBeenCalledWith('emp-1', 2024, 1, user);
  });

  it('should get company report', async () => {
    service.getCompanyOvertimeReport.mockResolvedValue([]);

    await controller.getCompanyReport(user, { companyId: 'company-1', year: 2024, month: 1 } as any);

    expect(service.getCompanyOvertimeReport).toHaveBeenCalledWith('company-1', 2024, 1, user);
  });

  it('should get policy insights and pending payouts', async () => {
    service.getPolicyInsights.mockResolvedValue({});
    service.getPendingPayouts.mockResolvedValue({});

    await controller.getPolicyInsights(user, 'company-1', { year: 2024, month: 1 } as any);
    await controller.getPendingPayouts(user, 'company-1', { year: 2024, month: 1 } as any);

    expect(service.getPolicyInsights).toHaveBeenCalledWith('company-1', 2024, 1, user);
    expect(service.getPendingPayouts).toHaveBeenCalledWith('company-1', 2024, 1, user);
  });

  it('should find one overtime request', async () => {
    service.findOne.mockResolvedValue({ id: 'ot-1' });

    const result = await controller.findOne(user, 'ot-1');

    expect(service.findOne).toHaveBeenCalledWith('ot-1', user);
    expect(result.id).toBe('ot-1');
  });

  it('should update overtime request', async () => {
    const dto = { hours: 3 } as any;
    service.update.mockResolvedValue({ id: 'ot-1', ...dto });

    await controller.update(user, 'ot-1', dto);

    expect(service.update).toHaveBeenCalledWith('ot-1', dto, user);
  });

  it('should approve overtime request', async () => {
    const dto = { approverId: 'approver-1', comments: 'Approved' } as any;
    service.approve.mockResolvedValue({ success: true });

    await controller.approve(user, 'ot-1', dto);

    expect(service.approve).toHaveBeenCalledWith('ot-1', dto, user);
  });

  it('should reject overtime request', async () => {
    const dto = { approverId: 'approver-1', comments: 'Rejected' } as any;
    service.reject.mockResolvedValue({ success: true });

    await controller.reject(user, 'ot-1', dto);

    expect(service.reject).toHaveBeenCalledWith('ot-1', dto, user);
  });

  it('should hr approve and process payout', async () => {
    const hrDto = { hrApproverId: 'hr-1' } as any;
    const payoutDto = { processedById: 'hr-1', payoutReference: 'PAY-1' } as any;
    service.hrApprove.mockResolvedValue({ success: true } as any);
    service.processPayout.mockResolvedValue({ success: true } as any);

    await controller.hrApprove(user, 'ot-1', hrDto);
    await controller.processPayout(user, 'ot-1', payoutDto);

    expect(service.hrApprove).toHaveBeenCalledWith('ot-1', hrDto, user);
    expect(service.processPayout).toHaveBeenCalledWith('ot-1', payoutDto, user);
  });

  it('should cancel overtime request', async () => {
    service.cancel.mockResolvedValue({ success: true });

    await controller.cancel(user, 'ot-1', 'emp-1');

    expect(service.cancel).toHaveBeenCalledWith('ot-1', 'emp-1', user);
  });
});
