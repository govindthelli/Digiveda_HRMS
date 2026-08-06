import { LoansController } from './loans.controller';
import { PrismaService } from '../../common/prisma';

describe('LoansController', () => {
  let controller: LoansController;
  let service: jest.Mocked<any>;
  let prisma: jest.Mocked<Pick<PrismaService, 'employee'>>;
  const adminReq = { user: { id: 'user-1', role: { code: 'HR_ADMIN' } } } as any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findByCompany: jest.fn(),
      findByEmployee: jest.fn(),
      findById: jest.fn(),
      update: jest.fn(),
      getEmployeeStats: jest.fn(),
      cancel: jest.fn(),
      findPendingApprovals: jest.fn(),
      approve: jest.fn(),
      disburse: jest.fn(),
      recordRepayment: jest.fn(),
    };

    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    } as any;

    controller = new LoansController(service as any, prisma as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delegate create to service', async () => {
    const dto = { employeeId: 'emp-1', amount: 10000 } as any;
    service.create.mockResolvedValue({ id: 'loan-1' } as any);

    const result = await controller.create(dto, adminReq);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ id: 'loan-1' });
  });

  it('should use company scope in findAll when companyId is provided', async () => {
    service.findByCompany.mockResolvedValue({ data: [] } as any);

    await controller.findAll(adminReq, 'company-1' as any);

    expect(service.findByCompany).toHaveBeenCalledWith(
      'company-1',
      undefined,
      undefined,
      undefined
    );
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it('should use employee scope in findAll when companyId is not provided', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findByEmployee.mockResolvedValue([] as any);

    await controller.findAll({ user: { id: 'user-1' } } as any, undefined, 'PENDING' as any);

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', 'PENDING');
  });

  it('should delegate findById to service', async () => {
    service.findById.mockResolvedValue({ id: 'loan-1', employeeId: 'emp-1' } as any);

    const result = await controller.findById('loan-1', adminReq);

    expect(service.findById).toHaveBeenCalledWith('loan-1');
    expect(result).toEqual({ id: 'loan-1', employeeId: 'emp-1' });
  });

  it('should delegate update to service', async () => {
    const dto = { reason: 'Updated reason' } as any;
    service.findById.mockResolvedValue({ id: 'loan-1', employeeId: 'emp-1' } as any);
    service.update.mockResolvedValue({ id: 'loan-1', reason: 'Updated reason' } as any);

    const result = await controller.update('loan-1', adminReq, dto);

    expect(service.update).toHaveBeenCalledWith('loan-1', dto);
    expect(result).toEqual({ id: 'loan-1', reason: 'Updated reason' });
  });

  it('should delegate my-loans/my-stats/cancel/pending approvals with resolved employee id', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findByEmployee.mockResolvedValue([{ id: 'loan-1' }]);
    service.getEmployeeStats.mockResolvedValue({ total: 2 });
    service.cancel.mockResolvedValue({ id: 'loan-1', status: 'CANCELLED' });
    service.findPendingApprovals.mockResolvedValue([{ id: 'loan-2' }]);

    const req = { user: { id: 'user-1' } } as any;
    const my = await controller.getMyLoans(req, 'PENDING' as any);
    const stats = await controller.getMyStats(req);
    const cancelled = await controller.cancelMyLoan('loan-1', req);
    const pending = await controller.getPendingApprovals(req);

    expect(my).toEqual([{ id: 'loan-1' }]);
    expect(stats).toEqual({ total: 2 });
    expect(cancelled).toEqual({ id: 'loan-1', status: 'CANCELLED' });
    expect(pending).toEqual([{ id: 'loan-2' }]);
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', 'PENDING');
    expect(service.getEmployeeStats).toHaveBeenCalledWith('emp-1');
    expect(service.cancel).toHaveBeenCalledWith('loan-1', 'emp-1');
    expect(service.findPendingApprovals).toHaveBeenCalledWith('emp-1');
  });

  it('should throw when user does not map to employee', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

    await expect((controller as any).getEmployeeIdFromUser('user-missing')).rejects.toThrow(
      'Employee record not found for user'
    );
  });

  it('should reject getByCompany for a company outside the actor tenant', () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;

    expect(() => controller.getByCompany('company-B', scopedReq)).toThrow(
      'Cross-company loan access is not allowed'
    );
    expect(service.findByCompany).not.toHaveBeenCalled();
  });

  it('should allow getByCompany for the actor own company', () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findByCompany.mockResolvedValue({ data: [] } as any);

    controller.getByCompany('company-A', scopedReq);

    expect(service.findByCompany).toHaveBeenCalledWith(
      'company-A',
      undefined,
      undefined,
      undefined
    );
  });

  it('should reject getByEmployee for an employee outside the actor tenant', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee.findFirst as jest.Mock).mockReset();
    (prisma.employee as any).findUnique = jest.fn().mockResolvedValue({ companyId: 'company-B' });

    await expect(controller.getByEmployee('emp-x', scopedReq)).rejects.toThrow('Loan not found');
    expect(service.findByEmployee).not.toHaveBeenCalled();
  });

  it('should allow getByEmployee for an employee in the actor tenant', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee as any).findUnique = jest.fn().mockResolvedValue({ companyId: 'company-A' });
    service.findByEmployee.mockResolvedValue([{ id: 'loan-1' }] as any);

    const result = await controller.getByEmployee('emp-x', scopedReq, 'PENDING' as any);

    expect(service.findByEmployee).toHaveBeenCalledWith('emp-x', 'PENDING');
    expect(result).toEqual([{ id: 'loan-1' }]);
  });

  it('should block FINANCE_ADMIN disburse on a cross-company loan', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({
      id: 'loan-1',
      employeeId: 'emp-x',
      employee: { companyId: 'company-B' },
    } as any);

    await expect(controller.disburse('loan-1', scopedReq)).rejects.toThrow(
      'Cross-company loan access is not allowed'
    );
    expect(service.disburse).not.toHaveBeenCalled();
  });

  it('should allow FINANCE_ADMIN disburse on a same-company loan', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({
      id: 'loan-1',
      employeeId: 'emp-x',
      employee: { companyId: 'company-A' },
    } as any);
    service.disburse.mockResolvedValue({ id: 'loan-1', status: 'DISBURSED' } as any);

    const result = await controller.disburse('loan-1', scopedReq);

    expect(service.disburse).toHaveBeenCalledWith('loan-1');
    expect(result).toEqual({ id: 'loan-1', status: 'DISBURSED' });
  });
});
