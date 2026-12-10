import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PayrollStatus } from '@prisma/client';
import { decidePayrollTransition } from './payroll-approval-flow';
import { PayrollApprovalService } from './payroll-approval.service';
import { PayrollService } from './payroll.service';

describe('frozen payroll unlock', () => {
  it('routes HR_ADMIN_APPROVED unfreeze through PayrollApprovalService and logs it', async () => {
    const store = {
      run: {
        id: 'run-1',
        companyId: 'company-1',
        status: PayrollStatus.HR_ADMIN_APPROVED,
        inputsFrozenAt: new Date(),
        submittedById: 'mgr',
        hrApprovedById: 'hr',
      },
      logs: [] as Array<Record<string, unknown>>,
    };
    const prisma: any = {
      payrollRun: {
        findUnique: jest.fn(async () => ({ ...store.run })),
        update: jest.fn(async ({ data }: any) => Object.assign(store.run, data)),
      },
      payrollApprovalLog: {
        create: jest.fn(async ({ data }: any) => {
          store.logs.push(data);
          return data;
        }),
      },
      $transaction: jest.fn(async (ops: any) => {
        if (Array.isArray(ops)) {
          const results = [];
          for (const op of ops) {
            results.push(await op);
          }
          return results;
        }
        return ops(prisma);
      }),
    };
    const approval = new PayrollApprovalService(prisma);
    const updated = await approval.unlock('run-1', {
      userId: 'super-1',
      roleCode: 'SUPER_ADMIN',
      username: 'root',
    }, 'Correction needed');

    expect(updated.status).toBe(PayrollStatus.PROCESSED);
    expect(store.run.inputsFrozenAt).toBeNull();
    expect(store.logs).toEqual([
      expect.objectContaining({
        action: 'UNLOCK',
        fromStatus: PayrollStatus.HR_ADMIN_APPROVED,
        toStatus: PayrollStatus.PROCESSED,
        actorId: 'super-1',
        remarks: 'Correction needed',
      }),
    ]);
  });

  it('blocks legacy unlock-request while inputs are frozen (FINANCE_ADMIN path)', async () => {
    const store = {
      run: {
        id: 'run-1',
        companyId: 'company-1',
        status: PayrollStatus.HR_ADMIN_APPROVED,
        lockedAt: new Date(),
        inputsFrozenAt: new Date(),
        unlockRequestedById: null,
      },
    };
    const prisma: any = {
      payrollRun: {
        findUnique: jest.fn(async () => ({ ...store.run, payslips: [], statutoryFilings: [], processingJobs: [] })),
      },
      $transaction: jest.fn(),
    };
    const service = new PayrollService(
      prisma,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any
    );

    await expect(
      service.requestPayrollUnlock('run-1', 'finance-1', 'Need to reprocess')
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a non-super-admin hierarchy unlock attempt', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'UNLOCK',
        roleCode: 'FINANCE_ADMIN',
        status: 'HR_ADMIN_APPROVED',
        actorId: 'finance-1',
        reason: 'please',
      })
    ).toThrow(ForbiddenException);
  });
});