import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { PrismaService } from '../../common/prisma';

describe('PayrollController', () => {
  let controller: PayrollController;
  let service: jest.Mocked<
    Pick<
      PayrollService,
      'createPayrollRun' | 'findPayrollRuns' | 'findEmployeePayslips' | 'queuePayrollProcessing'
    >
  >;
  let prisma: jest.Mocked<Pick<PrismaService, 'employee'>>;

  beforeEach(() => {
    service = {
      createPayrollRun: jest.fn(),
      findPayrollRuns: jest.fn(),
      findEmployeePayslips: jest.fn(),
      queuePayrollProcessing: jest.fn(),
      getEmployeeStatutoryProfile: jest.fn(),
    } as any;

    prisma = {
      employee: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
    } as any;

    controller = new PayrollController(service as any, prisma as any, {} as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delegate createPayrollRun to service', async () => {
    const dto = { companyId: 'company-1', month: 3, year: 2026 } as any;
    service.createPayrollRun.mockResolvedValue({ id: 'run-1' } as any);

    const result = await controller.createPayrollRun(dto, { user: { id: 'user-1' } } as any);

    expect(service.createPayrollRun).toHaveBeenCalledWith(dto, 'user-1');
    expect(result).toEqual({ id: 'run-1' });
  });

  it('should delegate findPayrollRunsLegacy to service', async () => {
    service.findPayrollRuns.mockResolvedValue([] as any);

    const result = await controller.findPayrollRunsLegacy('company-1', 2026);

    expect(service.findPayrollRuns).toHaveBeenCalledWith('company-1', 2026);
    expect(result).toEqual([]);
  });

  it('should resolve employee and delegate getMyPayslips to service', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findEmployeePayslips.mockResolvedValue([{ id: 'payslip-1' }] as any);

    const result = await controller.getMyPayslips({ user: { id: 'user-1' } } as any, 2026);

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(service.findEmployeePayslips).toHaveBeenCalledWith('emp-1', 2026, {
      releasedOnly: true,
    });
    expect(result).toEqual([{ id: 'payslip-1' }]);
  });

  it('should block an HR admin from reading another company employee statutory profile', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ companyId: 'company-B' });

    await expect(controller.getStatutoryProfile('emp-x', scopedReq)).rejects.toThrow(
      'Employee record not found'
    );
    expect((service as any).getEmployeeStatutoryProfile).not.toHaveBeenCalled();
  });

  it('should allow an HR admin to read a same-company employee statutory profile', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ companyId: 'company-A' });
    (service as any).getEmployeeStatutoryProfile.mockResolvedValue({ uanNumber: 'X' });

    const result = await controller.getStatutoryProfile('emp-x', scopedReq);

    expect((service as any).getEmployeeStatutoryProfile).toHaveBeenCalledWith('emp-x');
    expect(result).toEqual({ uanNumber: 'X' });
  });

  it('should block findEmployeePayslips for a cross-company employee', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ companyId: 'company-B' });

    await expect(controller.findEmployeePayslips('emp-x', scopedReq, 2026)).rejects.toThrow(
      'Employee record not found'
    );
    expect(service.findEmployeePayslips).not.toHaveBeenCalled();
  });

  it('should queue payroll processing instead of processing inline', async () => {
    service.queuePayrollProcessing.mockResolvedValue({
      payrollRunId: 'run-1',
      jobId: 'job-1',
      status: 'QUEUED',
      alreadyQueued: false,
    } as any);

    const result = await controller.processPayroll(
      'run-1',
      { user: { id: 'user-1' } } as any,
      { includeAttendance: false } as any
    );

    expect(service.queuePayrollProcessing).toHaveBeenCalledWith(
      'run-1',
      { includeAttendance: false },
      'user-1'
    );
    expect(result).toMatchObject({
      payrollRunId: 'run-1',
      jobId: 'job-1',
      status: 'QUEUED',
    });
  });
});
