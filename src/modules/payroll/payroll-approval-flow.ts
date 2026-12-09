import { ForbiddenException, BadRequestException } from '@nestjs/common';

export type PayrollFlowStatus =
  | 'DRAFT'
  | 'PROCESSING'
  | 'PROCESSED'
  | 'SUBMITTED'
  | 'HR_ADMIN_APPROVED'
  | 'APPROVED'
  | 'PAID'
  | 'CANCELLED';

export type PayrollFlowAction = 'SUBMIT' | 'HR_VERIFY' | 'FINAL_APPROVE' | 'REJECT' | 'UNLOCK';

export type PayrollFlowDecision = {
  toStatus: PayrollFlowStatus;
  isOverride: boolean;
};

const ROLE_FOR_ACTION: Record<Exclude<PayrollFlowAction, 'REJECT' | 'UNLOCK'>, string> = {
  SUBMIT: 'HR_MANAGER',
  HR_VERIFY: 'HR_ADMIN',
  FINAL_APPROVE: 'SUPER_ADMIN',
};

export function decidePayrollTransition(input: {
  action: PayrollFlowAction;
  roleCode: string;
  status: PayrollFlowStatus;
  actorId: string;
  submittedById?: string | null;
  hrApprovedById?: string | null;
  reason?: string | null;
  force?: boolean;
}): PayrollFlowDecision {
  const reason = input.reason?.trim() || '';
  const role = input.roleCode;

  if (input.force) {
    if (role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only SUPER_ADMIN can force a payroll status change');
    }
    if (!reason) {
      throw new BadRequestException('A reason is required for a Super Admin override');
    }
    if (input.action === 'FINAL_APPROVE' && input.status !== 'HR_ADMIN_APPROVED') {
      throw new ForbiddenException(
        'SUPER_ADMIN cannot skip HR_ADMIN verification in the normal flow'
      );
    }
    return { toStatus: targetFor(input.action, input.status), isOverride: true };
  }

  if (input.action === 'SUBMIT') {
    assertRole(role, 'HR_MANAGER');
    assertStatus(input.status, 'PROCESSED');
    return { toStatus: 'SUBMITTED', isOverride: false };
  }

  if (input.action === 'HR_VERIFY') {
    assertRole(role, 'HR_ADMIN');
    assertStatus(input.status, 'SUBMITTED');
    if (input.submittedById && input.submittedById === input.actorId) {
      throw new ForbiddenException('The user who submitted the run cannot verify it');
    }
    return { toStatus: 'HR_ADMIN_APPROVED', isOverride: false };
  }

  if (input.action === 'FINAL_APPROVE') {
    assertRole(role, 'SUPER_ADMIN');
    if (input.status !== 'HR_ADMIN_APPROVED') {
      throw new ForbiddenException(
        'SUPER_ADMIN cannot skip HR_ADMIN verification in the normal flow'
      );
    }
    if (input.hrApprovedById && input.hrApprovedById === input.actorId) {
      throw new ForbiddenException('The same user cannot approve at two levels');
    }
    if (input.submittedById && input.submittedById === input.actorId) {
      throw new ForbiddenException('The user who submitted the run cannot give final approval');
    }
    return { toStatus: 'APPROVED', isOverride: false };
  }

  if (input.action === 'REJECT') {
    if (!reason) {
      throw new BadRequestException('A reason is required to reject a payroll run');
    }
    if (role !== 'HR_ADMIN' && role !== 'SUPER_ADMIN' && role !== 'HR_MANAGER') {
      throw new ForbiddenException('You cannot reject this payroll run');
    }
    if (role === 'HR_MANAGER' && input.status !== 'DRAFT' && input.status !== 'PROCESSED') {
      throw new ForbiddenException('HR_MANAGER can reject only a draft or processed run they own');
    }
    if (role === 'HR_ADMIN' && input.status !== 'SUBMITTED') {
      throw new ForbiddenException('HR_ADMIN can reject only a submitted run');
    }
    if (role === 'SUPER_ADMIN' && input.status !== 'HR_ADMIN_APPROVED' && input.status !== 'SUBMITTED') {
      throw new ForbiddenException('SUPER_ADMIN can reject a submitted or HR-verified run');
    }
    return { toStatus: 'PROCESSED', isOverride: false };
  }

  if (input.action === 'UNLOCK') {
    assertRole(role, 'SUPER_ADMIN');
    if (!reason) {
      throw new BadRequestException('A reason is required to unlock a payroll run');
    }
    if (input.status !== 'HR_ADMIN_APPROVED' && input.status !== 'APPROVED') {
      throw new BadRequestException('Only a verified or approved run can be unlocked');
    }
    return { toStatus: 'PROCESSED', isOverride: false };
  }

  throw new BadRequestException('Unsupported payroll action');
}

function assertRole(actual: string, expected: string) {
  if (actual !== expected) {
    throw new ForbiddenException(`Only ${expected} can perform this payroll step`);
  }
}

function assertStatus(actual: PayrollFlowStatus, expected: PayrollFlowStatus) {
  if (actual !== expected) {
    throw new BadRequestException(`Payroll run must be ${expected} for this step`);
  }
}

function targetFor(action: PayrollFlowAction, status: PayrollFlowStatus): PayrollFlowStatus {
  if (action === 'SUBMIT') return 'SUBMITTED';
  if (action === 'HR_VERIFY') return 'HR_ADMIN_APPROVED';
  if (action === 'FINAL_APPROVE') return 'APPROVED';
  if (action === 'REJECT' || action === 'UNLOCK') return 'PROCESSED';
  return status;
}

export function canAssignSuperAdminRole(actorRole: string) {
  return actorRole === 'SUPER_ADMIN';
}

export { ROLE_FOR_ACTION };
