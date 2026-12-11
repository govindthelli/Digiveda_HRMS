import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PayrollStatus } from '@prisma/client';
import { decidePayrollTransition } from './payroll-approval-flow';
import {
  assertCanFinalApprove,
  assertCanMarkPaid,
  assertInputsUnfrozen,
  canGenerateBankFile,
  canGenerateStatutoryFile,
  isPayslipReleasedRunStatus,
} from './payroll-governance';

describe('legacy payroll release gate', () => {
  it('does not approve a PROCESSED or SUBMITTED run through the legacy gate', () => {
    const actor = { userId: 'super', roleCode: 'SUPER_ADMIN' };
    expect(() => assertCanFinalApprove(actor, PayrollStatus.PROCESSED)).toThrow(BadRequestException);
    expect(() => assertCanFinalApprove(actor, PayrollStatus.SUBMITTED)).toThrow(BadRequestException);
    expect(() => assertCanFinalApprove(actor, PayrollStatus.HR_ADMIN_APPROVED)).not.toThrow();
    expect(() =>
      assertCanFinalApprove({ userId: 'finance', roleCode: 'FINANCE_ADMIN' }, PayrollStatus.HR_ADMIN_APPROVED)
    ).toThrow(ForbiddenException);
  });

  it('pays only an APPROVED run and only as finance admin or super admin', () => {
    expect(() =>
      assertCanMarkPaid({ userId: 'finance', roleCode: 'FINANCE_ADMIN' }, PayrollStatus.SUBMITTED)
    ).toThrow(BadRequestException);
    expect(() =>
      assertCanMarkPaid({ userId: 'hr', roleCode: 'HR_ADMIN' }, PayrollStatus.APPROVED)
    ).toThrow(ForbiddenException);
    expect(() =>
      assertCanMarkPaid({ userId: 'finance', roleCode: 'FINANCE_ADMIN' }, PayrollStatus.APPROVED)
    ).not.toThrow();
    expect(() =>
      assertCanMarkPaid({ userId: 'super', roleCode: 'SUPER_ADMIN' }, PayrollStatus.APPROVED)
    ).not.toThrow();
  });

  it('hides ESS, bank files and statutory files before APPROVED', () => {
    for (const status of [PayrollStatus.PROCESSED, PayrollStatus.SUBMITTED, PayrollStatus.HR_ADMIN_APPROVED]) {
      expect(isPayslipReleasedRunStatus(status)).toBe(false);
      expect(canGenerateBankFile(status)).toBe(false);
      expect(canGenerateStatutoryFile(status)).toBe(false);
    }
    expect(isPayslipReleasedRunStatus(PayrollStatus.APPROVED)).toBe(true);
    expect(canGenerateBankFile(PayrollStatus.APPROVED)).toBe(true);
  });

  it('rejects an empty reason and blocks the same user at both approval levels', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'REJECT',
        roleCode: 'HR_ADMIN',
        status: 'SUBMITTED',
        actorId: 'hr',
        submittedById: 'manager',
        reason: '   ',
      })
    ).toThrow(BadRequestException);
    expect(() =>
      decidePayrollTransition({
        action: 'HR_VERIFY',
        roleCode: 'HR_ADMIN',
        status: 'SUBMITTED',
        actorId: 'manager',
        submittedById: 'manager',
      })
    ).toThrow(ForbiddenException);
    expect(() =>
      decidePayrollTransition({
        action: 'FINAL_APPROVE',
        roleCode: 'SUPER_ADMIN',
        status: 'HR_ADMIN_APPROVED',
        actorId: 'hr',
        submittedById: 'manager',
        hrApprovedById: 'hr',
      })
    ).toThrow(ForbiddenException);
  });

  it('refuses processing while inputs are frozen', () => {
    expect(() => assertInputsUnfrozen({ inputsFrozenAt: new Date() })).toThrow(BadRequestException);
    expect(() => assertInputsUnfrozen({ inputsFrozenAt: null })).not.toThrow();
  });

  it('blocks the payroll submitter from final approval even when they did not HR-verify', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'FINAL_APPROVE',
        roleCode: 'SUPER_ADMIN',
        status: 'HR_ADMIN_APPROVED',
        actorId: 'manager',
        submittedById: 'manager',
        hrApprovedById: 'hr',
      })
    ).toThrow(ForbiddenException);
  });

  it('does not let legacy final approval apply to PROCESSED (locked or not)', () => {
    const actor = { userId: 'super', roleCode: 'SUPER_ADMIN' };
    for (const status of [PayrollStatus.PROCESSED] as const) {
      expect(() => assertCanFinalApprove(actor, status)).toThrow(BadRequestException);
    }
  });
});
