import { LeavesController } from './leaves.controller';
import { LeavesService } from './leaves.service';

describe('LeavesController', () => {
  let controller: LeavesController;
  let service: jest.Mocked<LeavesService>;
  let prisma: any;

  beforeEach(() => {
    service = {
      createLeaveType: jest.fn(),
      findAllLeaveTypes: jest.fn(),
      findLeaveTypeById: jest.fn(),
      updateLeaveType: jest.fn(),
      deleteLeaveType: jest.fn(),
      applyLeave: jest.fn(),
      getMyLeaves: jest.fn(),
      cancelLeave: jest.fn(),
      getPendingApprovals: jest.fn(),
      approveLeave: jest.fn(),
      bulkApproveLeaves: jest.fn(),
      getLeaveBalances: jest.fn(),
      applyLeaveOnBehalf: jest.fn(),
      getPersonalCalendar: jest.fn(),
      getTeamCalendar: jest.fn(),
      getOrganizationCalendar: jest.fn(),
      exportCalendar: jest.fn(),
      getLeaveBalanceReport: jest.fn(),
      getLeaveUtilizationReport: jest.fn(),
      getLeaveTrendReport: jest.fn(),
      getAbsenteeismReport: jest.fn(),
      getLeaveLiabilityReport: jest.fn(),
      getLeaveEncashmentReport: jest.fn(),
      getDepartmentLeaveAnalysisReport: jest.fn(),
      getApprovalTatReport: jest.fn(),
      processLeaveAccruals: jest.fn(),
      processCarryForward: jest.fn(),
      processLeaveLapse: jest.fn(),
      requestLeaveEncashment: jest.fn(),
      getMyEncashments: jest.fn(),
      getCompanyEncashments: jest.fn(),
      approveLeaveEncashment: jest.fn(),
      payLeaveEncashment: jest.fn(),
    } as any;

    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    };

    controller = new LeavesController(service, prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create leave type', async () => {
    const dto = { name: 'Sick Leave', code: 'SL' } as any;
    service.createLeaveType.mockResolvedValue({ id: 'lt-1', ...dto });

    const result = await controller.createLeaveType(dto);

    expect(service.createLeaveType).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('lt-1');
  });

  it('should find all leave types', async () => {
    service.findAllLeaveTypes.mockResolvedValue([]);

    await controller.findAllLeaveTypes('company-1');

    expect(service.findAllLeaveTypes).toHaveBeenCalledWith('company-1');
  });

  it('should find leave type by id', async () => {
    service.findLeaveTypeById.mockResolvedValue({ id: 'lt-1', name: 'Sick Leave' });

    const result = await controller.findLeaveTypeById('lt-1');

    expect(service.findLeaveTypeById).toHaveBeenCalledWith('lt-1');
    expect(result.id).toBe('lt-1');
  });

  it('should update leave type', async () => {
    const dto = { name: 'Updated Leave' } as any;
    service.updateLeaveType.mockResolvedValue({ id: 'lt-1', ...dto });

    await controller.updateLeaveType('lt-1', dto);

    expect(service.updateLeaveType).toHaveBeenCalledWith('lt-1', dto);
  });

  it('should delete leave type', async () => {
    service.deleteLeaveType.mockResolvedValue({ success: true });

    await controller.deleteLeaveType('lt-1');

    expect(service.deleteLeaveType).toHaveBeenCalledWith('lt-1');
  });

  it('should apply leave', async () => {
    const req = { user: { id: 'user-1' } } as any;
    const dto = { leaveTypeId: 'lt-1', startDate: new Date(), endDate: new Date() } as any;

    // Mock the private method
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.applyLeave.mockResolvedValue({ id: 'leave-1' });

    await controller.applyLeave(req, dto);

    expect(service.applyLeave).toHaveBeenCalledWith('emp-1', dto);
  });

  it('should get my leaves', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.getMyLeaves.mockResolvedValue([]);

    await controller.getMyLeaves(req, undefined);

    expect(service.getMyLeaves).toHaveBeenCalledWith('emp-1', undefined);
  });

  it('should cancel leave', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.cancelLeave.mockResolvedValue({ success: true });

    await controller.cancelLeave('leave-1', req);

    expect(service.cancelLeave).toHaveBeenCalledWith('leave-1', 'emp-1');
  });

  it('should get pending approvals', async () => {
    const req = { user: { id: 'user-1' } } as any;
    service.getPendingApprovals.mockResolvedValue([]);

    await controller.getPendingApprovals(req);

    expect(service.getPendingApprovals).toHaveBeenCalledWith('user-1');
  });

  it('should approve leave', async () => {
    const req = { user: { id: 'user-1' } } as any;
    const dto = { action: 'APPROVE', comments: 'Approved' } as any;
    service.approveLeave.mockResolvedValue({ success: true });

    await controller.approveLeave('leave-1', req, dto);

    expect(service.approveLeave).toHaveBeenCalledWith('leave-1', 'user-1', dto);
  });

  it('should get my balances', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.getLeaveBalances.mockResolvedValue([]);

    await controller.getMyBalances(req, { year: 2024 });

    expect(service.getLeaveBalances).toHaveBeenCalledWith('emp-1', 2024);
  });

  it('should get employee balances', async () => {
    const user = { id: 'user-1', role: { code: 'HR_ADMIN' } } as any;
    service.getLeaveBalances.mockResolvedValue([]);

    await controller.getEmployeeBalances(user, 'emp-1', { year: 2024 });

    expect(service.getLeaveBalances).toHaveBeenCalledWith('emp-1', 2024, user);
  });
});
