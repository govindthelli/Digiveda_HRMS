import { PayrollLegacyController } from './payroll-legacy.controller';

describe('PayrollLegacyController', () => {
  let controller: PayrollLegacyController;
  let payrollService: any;
  let prisma: any;

  beforeEach(() => {
    payrollService = {
      findEmployeePayslips: jest.fn(),
    };
    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    };
    controller = new PayrollLegacyController(payrollService, prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('delegates payslip lookup using resolved employee id', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    payrollService.findEmployeePayslips.mockResolvedValue([{ id: 'payslip-1' }]);

    const result = await controller.getMyPayslipsLegacy({ user: { id: 'user-1' } } as any, 2026);

    expect(result).toEqual([{ id: 'payslip-1' }]);
    expect(payrollService.findEmployeePayslips).toHaveBeenCalledWith('emp-1', 2026, {
      releasedOnly: true,
    });
  });

  it('passes undefined year when query uses default zero', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
    payrollService.findEmployeePayslips.mockResolvedValue([]);

    await controller.getMyPayslipsLegacy({ user: { id: 'user-1' } } as any, 0);

    expect(payrollService.findEmployeePayslips).toHaveBeenCalledWith('emp-1', undefined, {
      releasedOnly: true,
    });
  });

  it('throws when user does not map to employee', async () => {
    prisma.employee.findFirst.mockResolvedValue(null);

    await expect((controller as any).getEmployeeIdFromUser('user-missing')).rejects.toThrow(
      'Employee record not found for user'
    );
  });
});
