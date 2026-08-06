import { CompensatoryOffController } from './compensatory-off.controller';
import { CompensatoryOffService } from './compensatory-off.service';

describe('CompensatoryOffController', () => {
  let controller: CompensatoryOffController;
  let service: jest.Mocked<CompensatoryOffService>;
  let prisma: any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findByEmployee: jest.fn(),
      findAvailable: jest.fn(),
      getEmployeeStats: jest.fn(),
      cancel: jest.fn(),
      findPendingApprovals: jest.fn(),
      approve: jest.fn(),
      findByCompany: jest.fn(),
      findById: jest.fn(),
      update: jest.fn(),
      utilize: jest.fn(),
      processExpiredCompOffs: jest.fn(),
    } as any;

    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    };

    controller = new CompensatoryOffController(service, prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create comp-off', async () => {
    const dto = { employeeId: 'emp-1', earnedDate: new Date() } as any;
    const req = { user: { id: 'user-1' } } as any;
    service.create.mockResolvedValue({ id: 'co-1', ...dto });

    const result = await controller.create(dto, req);

    expect(service.create).toHaveBeenCalledWith(dto, req.user);
    expect(result.id).toBe('co-1');
  });

  it('should get my comp-offs', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.findByEmployee.mockResolvedValue([]);

    await controller.getMyCompOffs(req, undefined);

    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', req.user, undefined);
  });

  it('should get available comp-offs', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.findAvailable.mockResolvedValue([]);

    await controller.getMyAvailableCompOffs(req);

    expect(service.findAvailable).toHaveBeenCalledWith('emp-1');
  });

  it('should get stats', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.getEmployeeStats.mockResolvedValue({ earned: 5, utilized: 2 });

    await controller.getMyStats(req);

    expect(service.getEmployeeStats).toHaveBeenCalledWith('emp-1', req.user);
  });

  it('should cancel comp-off', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.cancel.mockResolvedValue({ success: true });

    await controller.cancelMyCompOff('co-1', req);

    expect(service.cancel).toHaveBeenCalledWith('co-1', 'emp-1');
  });

  it('should get pending approvals', async () => {
    const req = { user: { id: 'user-1' } } as any;
    jest.spyOn(controller as any, 'getEmployeeIdFromUser').mockResolvedValue('emp-1');
    service.findPendingApprovals.mockResolvedValue([]);

    await controller.getPendingApprovals(req);

    expect(service.findPendingApprovals).toHaveBeenCalledWith('emp-1');
  });

  it('should approve comp-off', async () => {
    const req = { user: { id: 'user-1' } } as any;
    const dto = { action: 'APPROVE' } as any;
    service.approve.mockResolvedValue({ success: true });

    await controller.approveCompOff('co-1', req, dto);

    expect(service.approve).toHaveBeenCalledWith('co-1', 'user-1', dto);
  });

  it('should get by company', async () => {
    const req = { user: { id: 'user-1' } } as any;
    service.findByCompany.mockResolvedValue({ data: [], total: 0 });

    await controller.getByCompany('company-1', req, undefined, 1, 20);

    expect(service.findByCompany).toHaveBeenCalledWith('company-1', req.user, undefined, 1, 20);
  });

  it('should get by employee', async () => {
    const req = { user: { id: 'user-1' } } as any;
    service.findByEmployee.mockResolvedValue([]);

    await controller.getByEmployee('emp-1', req, undefined);

    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', req.user, undefined);
  });

  it('should get employee stats', async () => {
    const req = { user: { id: 'user-1' } } as any;
    service.getEmployeeStats.mockResolvedValue({ earned: 5, utilized: 2 });

    await controller.getEmployeeStats('emp-1', req);

    expect(service.getEmployeeStats).toHaveBeenCalledWith('emp-1', req.user);
  });

  it('should find by id', async () => {
    const req = { user: { id: 'user-1' } } as any;
    service.findById.mockResolvedValue({ id: 'co-1' });

    const result = await controller.findById('co-1', req);

    expect(service.findById).toHaveBeenCalledWith('co-1', req.user);
    expect(result.id).toBe('co-1');
  });

  it('should update comp-off', async () => {
    const dto = { earnedDate: new Date() } as any;
    service.update.mockResolvedValue({ id: 'co-1', ...dto });

    await controller.update('co-1', dto);

    expect(service.update).toHaveBeenCalledWith('co-1', dto);
  });

  it('should utilize comp-off', async () => {
    const dto = { leaveRequestId: 'leave-1' } as any;
    const req = { user: { id: 'user-1' } } as any;
    service.utilize.mockResolvedValue({ success: true });

    await controller.utilize('co-1', dto, req);

    expect(service.utilize).toHaveBeenCalledWith('co-1', dto, req.user);
  });

  it('should process expired', async () => {
    service.processExpiredCompOffs.mockResolvedValue({ processed: 10 });

    const result = await controller.processExpired();

    expect(service.processExpiredCompOffs).toHaveBeenCalled();
    expect(result.processed).toBe(10);
  });

  it('should resolve employee and delegate to employee scope in legacy findAll', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-10' });
    service.findByEmployee.mockResolvedValue([{ id: 'co-1' }] as any);

    const result = await controller.findAll(
      { user: { id: 'user-10' } } as any,
      undefined,
      'APPROVED' as any,
      1,
      20
    );

    expect(result).toEqual([{ id: 'co-1' }]);
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-10', { id: 'user-10' }, 'APPROVED');
  });

  it('should throw when employee mapping is missing in helper', async () => {
    prisma.employee.findFirst.mockResolvedValue(null);

    await expect((controller as any).getEmployeeIdFromUser('user-missing')).rejects.toThrow(
      'Employee record not found for user'
    );
  });
});
