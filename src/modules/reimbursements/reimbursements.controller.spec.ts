import { ReimbursementsController } from './reimbursements.controller';
import { PrismaService } from '../../common/prisma';

describe('ReimbursementsController', () => {
  let controller: ReimbursementsController;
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
      markAsPaid: jest.fn(),
    };

    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    } as any;

    controller = new ReimbursementsController(service as any, prisma as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delegate create to service', async () => {
    const dto = { employeeId: 'emp-1', amount: 1200 } as any;
    service.create.mockResolvedValue({ id: 'claim-1' } as any);

    const result = await controller.create(dto, adminReq);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ id: 'claim-1' });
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
    service.findById.mockResolvedValue({ id: 'claim-1', employeeId: 'emp-1' } as any);

    const result = await controller.findById('claim-1', adminReq);

    expect(service.findById).toHaveBeenCalledWith('claim-1');
    expect(result).toEqual({ id: 'claim-1', employeeId: 'emp-1' });
  });

  it('should delegate update to service', async () => {
    const dto = { description: 'Taxi to client site' } as any;
    service.findById.mockResolvedValue({ id: 'claim-1', employeeId: 'emp-1' } as any);
    service.update.mockResolvedValue({ id: 'claim-1', description: dto.description } as any);

    const result = await controller.update('claim-1', adminReq, dto);

    expect(service.update).toHaveBeenCalledWith('claim-1', dto);
    expect(result).toEqual({ id: 'claim-1', description: dto.description });
  });

  it('should delegate my-claims/my-stats/cancel/pending approvals with resolved employee id', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findByEmployee.mockResolvedValue([{ id: 'claim-1' }]);
    service.getEmployeeStats.mockResolvedValue({ total: 3 });
    service.cancel.mockResolvedValue({ id: 'claim-1', status: 'CANCELLED' });
    service.findPendingApprovals.mockResolvedValue([{ id: 'claim-2' }]);

    const req = { user: { id: 'user-1' } } as any;
    const my = await controller.getMyClaims(req, 'PENDING' as any);
    const stats = await controller.getMyStats(req, 2026);
    const cancelled = await controller.cancelMyClaim('claim-1', req);
    const pending = await controller.getPendingApprovals(req);

    expect(my).toEqual([{ id: 'claim-1' }]);
    expect(stats).toEqual({ total: 3 });
    expect(cancelled).toEqual({ id: 'claim-1', status: 'CANCELLED' });
    expect(pending).toEqual([{ id: 'claim-2' }]);
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', 'PENDING');
    expect(service.getEmployeeStats).toHaveBeenCalledWith('emp-1', 2026);
    expect(service.cancel).toHaveBeenCalledWith('claim-1', 'emp-1');
    expect(service.findPendingApprovals).toHaveBeenCalledWith('emp-1');
  });

  it('should throw when user does not map to employee', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

    await expect((controller as any).getEmployeeIdFromUser('user-missing')).rejects.toThrow(
      'Employee not found'
    );
  });

  it('should reject getByCompany for a company outside the actor tenant', () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;

    expect(() => controller.getByCompany('company-B', scopedReq)).toThrow(
      'Cross-company reimbursement access is not allowed'
    );
    expect(service.findByCompany).not.toHaveBeenCalled();
  });

  it('should reject getByEmployee for an employee outside the actor tenant', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee as any).findUnique = jest.fn().mockResolvedValue({ companyId: 'company-B' });

    await expect(controller.getByEmployee('emp-x', scopedReq)).rejects.toThrow(
      'Reimbursement not found'
    );
    expect(service.findByEmployee).not.toHaveBeenCalled();
  });

  it('should allow getByEmployee for an employee in the actor tenant', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee as any).findUnique = jest.fn().mockResolvedValue({ companyId: 'company-A' });
    service.findByEmployee.mockResolvedValue([{ id: 'claim-1' }] as any);

    const result = await controller.getByEmployee('emp-x', scopedReq, 'APPROVED' as any);

    expect(service.findByEmployee).toHaveBeenCalledWith('emp-x', 'APPROVED');
    expect(result).toEqual([{ id: 'claim-1' }]);
  });

  it('should block markAsPaid on a cross-company claim before mutating it', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({
      id: 'claim-1',
      employeeId: 'emp-x',
      employee: { companyId: 'company-B' },
    } as any);

    await expect(
      controller.markAsPaid('claim-1', scopedReq, { payrollRunId: 'run-1' })
    ).rejects.toThrow('Cross-company reimbursement access is not allowed');
    expect(service.markAsPaid).not.toHaveBeenCalled();
  });

  it('should mark a same-company claim as paid', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({
      id: 'claim-1',
      employeeId: 'emp-x',
      employee: { companyId: 'company-A' },
    } as any);
    service.markAsPaid.mockResolvedValue({ id: 'claim-1', status: 'PAID' } as any);

    const result = await controller.markAsPaid('claim-1', scopedReq, { payrollRunId: 'run-1' });

    expect(service.markAsPaid).toHaveBeenCalledWith('claim-1', {
      payrollId: 'run-1',
      directPaymentReference: undefined,
    });
    expect(result).toEqual({ id: 'claim-1', status: 'PAID' });
  });

  it('should block elevated admin from viewing a cross-company claim by id', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({
      id: 'claim-1',
      employeeId: 'emp-x',
      employee: { companyId: 'company-B' },
    } as any);

    await expect(controller.findById('claim-1', scopedReq)).rejects.toThrow(
      'Cross-company reimbursement access is not allowed'
    );
  });
});
