import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollService } from './payroll.service';

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';

describe('Payroll run detail payslip items', () => {
  const payslip = {
    id: 'payslip-1',
    employeeId: 'emp-1',
    grossEarnings: 50000,
    totalDeductions: 5000,
    netPay: 45000,
    lopDays: 1,
    employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', employeeCode: 'E1' },
    items: [
      {
        componentName: 'Basic',
        componentType: 'EARNING',
        amount: 25000,
        arrearsSettledKey: null,
      },
    ],
  };

  const run = {
    id: 'run-1',
    companyId: COMPANY_A,
    status: 'PROCESSED',
    payslips: [payslip],
    statutoryFilings: [],
    processingJobs: [],
  };

  let service: PayrollService;
  let findUnique: jest.Mock;

  beforeEach(() => {
    findUnique = jest.fn().mockResolvedValue(run);
    const prisma = { payrollRun: { findUnique } } as unknown as PrismaService;
    service = new PayrollService(
      prisma,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
  });

  it.each(['HR_MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'])(
    'includes payslip component lines for %s in the same company',
    async roleCode => {
      const detail = await service.findPayrollRunDetail('run-1', {
        roleCode,
        companyId: COMPANY_A,
      });
      expect(findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'run-1' },
          include: expect.objectContaining({
            payslips: expect.objectContaining({
              include: expect.objectContaining({
                items: expect.objectContaining({
                  select: expect.objectContaining({
                    componentName: true,
                    componentType: true,
                    amount: true,
                    arrearsSettledKey: true,
                  }),
                }),
              }),
            }),
          }),
        })
      );
      expect(detail.payslips[0]).toEqual(expect.objectContaining({ items: payslip.items }));
    }
  );

  it('omits payslip component lines for FINANCE_MANAGER', async () => {
    const detail = await service.findPayrollRunDetail('run-1', {
      roleCode: 'FINANCE_MANAGER',
      companyId: COMPANY_A,
    });
    expect(detail.payslips[0]).toEqual(
      expect.objectContaining({ id: 'payslip-1', grossEarnings: 50000, netPay: 45000 })
    );
    expect(detail.payslips[0]).not.toHaveProperty('items');
  });

  it('does not return a run from another company', async () => {
    await expect(
      service.findPayrollRunDetail('run-1', { roleCode: 'HR_ADMIN', companyId: COMPANY_B })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns not found when the run does not exist', async () => {
    findUnique.mockResolvedValue(null);
    await expect(
      service.findPayrollRunDetail('missing', { roleCode: 'HR_ADMIN', companyId: COMPANY_A })
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
