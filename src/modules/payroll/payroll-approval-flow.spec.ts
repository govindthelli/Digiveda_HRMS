import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { canAssignSuperAdminRole, decidePayrollTransition } from './payroll-approval-flow';

describe('payroll approval hierarchy', () => {
  const base = {
    actorId: 'user-hr-manager',
    submittedById: 'user-hr-manager',
    hrApprovedById: null as string | null,
  };

  it('rejects the wrong role at each step', () => {
    expect(() =>
      decidePayrollTransition({ ...base, action: 'SUBMIT', roleCode: 'HR_ADMIN', status: 'PROCESSED' })
    ).toThrow(ForbiddenException);
    expect(() =>
      decidePayrollTransition({
        ...base,
        action: 'HR_VERIFY',
        roleCode: 'HR_MANAGER',
        status: 'SUBMITTED',
        actorId: 'user-hr-admin',
      })
    ).toThrow(ForbiddenException);
    expect(() =>
      decidePayrollTransition({
        ...base,
        action: 'FINAL_APPROVE',
        roleCode: 'HR_ADMIN',
        status: 'HR_ADMIN_APPROVED',
        actorId: 'user-hr-admin',
        hrApprovedById: 'other',
      })
    ).toThrow(ForbiddenException);
  });

  it('allows the processor role to submit a processed run', () => {
    expect(
      decidePayrollTransition({
        action: 'SUBMIT',
        roleCode: 'HR_MANAGER',
        status: 'PROCESSED',
        actorId: 'processor-and-submitter',
      }).toStatus
    ).toBe('SUBMITTED');
  });

  it('blocks the submitter from verifying or finally approving', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'HR_VERIFY',
        roleCode: 'HR_ADMIN',
        status: 'SUBMITTED',
        actorId: 'same-user',
        submittedById: 'same-user',
      })
    ).toThrow(ForbiddenException);
    expect(() =>
      decidePayrollTransition({
        action: 'FINAL_APPROVE',
        roleCode: 'SUPER_ADMIN',
        status: 'HR_ADMIN_APPROVED',
        actorId: 'same-user',
        submittedById: 'maker',
        hrApprovedById: 'same-user',
      })
    ).toThrow(ForbiddenException);
  });

  it('returns a rejected run to PROCESSED and requires a reason', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'REJECT',
        roleCode: 'HR_ADMIN',
        status: 'SUBMITTED',
        actorId: 'hr',
        submittedById: 'manager',
      })
    ).toThrow(BadRequestException);
    expect(
      decidePayrollTransition({
        action: 'REJECT',
        roleCode: 'HR_ADMIN',
        status: 'SUBMITTED',
        actorId: 'hr',
        submittedById: 'manager',
        reason: 'Variance unexplained',
      }).toStatus
    ).toBe('PROCESSED');
    expect(() =>
      decidePayrollTransition({
        action: 'REJECT',
        roleCode: 'HR_MANAGER',
        status: 'PROCESSED',
        actorId: 'manager',
        reason: 'take it back',
      })
    ).toThrow(ForbiddenException);
  });

  it('does not let SUPER_ADMIN skip HR verification, and an override still cannot skip it', () => {
    expect(() =>
      decidePayrollTransition({
        action: 'FINAL_APPROVE',
        roleCode: 'SUPER_ADMIN',
        status: 'SUBMITTED',
        actorId: 'super',
        submittedById: 'manager',
      })
    ).toThrow(ForbiddenException);
    expect(() =>
      decidePayrollTransition({
        action: 'FINAL_APPROVE',
        roleCode: 'SUPER_ADMIN',
        status: 'PROCESSED',
        actorId: 'super',
        submittedById: 'manager',
        force: true,
        reason: 'Emergency',
      })
    ).toThrow(ForbiddenException);
  });

  it('flags a reasoned SUPER_ADMIN unlock as an override only when force is set', () => {
    const unlock = decidePayrollTransition({
      action: 'UNLOCK',
      roleCode: 'SUPER_ADMIN',
      status: 'APPROVED',
      actorId: 'super',
      reason: 'Need a correction',
    });
    expect(unlock.toStatus).toBe('PROCESSED');
    expect(unlock.isOverride).toBe(false);
  });

  it('stops HR_ADMIN from assigning SUPER_ADMIN', () => {
    expect(canAssignSuperAdminRole('HR_ADMIN')).toBe(false);
    expect(canAssignSuperAdminRole('SUPER_ADMIN')).toBe(true);
  });
});
