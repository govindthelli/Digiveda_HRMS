import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PayrollStatus } from '@prisma/client';

/**
 * Run statuses whose payslips an employee may see through self-service. DRAFT, PROCESSING,
 * PROCESSED (locked or not) and CANCELLED runs stay visible to HR and finance only.
 */
export const PAYSLIP_RELEASED_RUN_STATUSES: readonly PayrollStatus[] = [
  PayrollStatus.APPROVED,
  PayrollStatus.PAID,
];

export const isPayslipReleasedRunStatus = (status: unknown) =>
  PAYSLIP_RELEASED_RUN_STATUSES.includes(status as PayrollStatus);

/** Bank CSV is only for a run that has final approval and has not been paid yet. */
export const canGenerateBankFile = (status: unknown) => status === PayrollStatus.APPROVED;

/** Statutory artifacts follow the same release gate as employee payslips. */
export const canGenerateStatutoryFile = (status: unknown) => isPayslipReleasedRunStatus(status);

const PAY_ROLES = new Set(['FINANCE_ADMIN', 'SUPER_ADMIN']);

export function assertCanFinalApprove(actor: PayrollActor, status: unknown) {
  if (status !== PayrollStatus.HR_ADMIN_APPROVED) {
    throw new BadRequestException(
      'Payroll can be finally approved only after HR admin verification'
    );
  }
  if (!canOverrideMakerChecker(actor)) {
    throw new ForbiddenException('Only SUPER_ADMIN can give final payroll approval');
  }
}

export function assertCanMarkPaid(actor: PayrollActor, status: unknown) {
  if (status !== PayrollStatus.APPROVED) {
    throw new BadRequestException('Only approved payrolls can be marked as paid');
  }
  const role = String(actor.roleCode || '').trim().toUpperCase();
  if (!PAY_ROLES.has(role) && actor.isSuperAdmin !== true) {
    throw new ForbiddenException('Only FINANCE_ADMIN or SUPER_ADMIN can mark payroll as paid');
  }
}

type PayrollReleaseRun = {
  bankFileGeneratedAt?: Date | null;
  totalNet?: unknown;
  exceptionSummary?: unknown;
};

export function countHighPayrollExceptions(exceptionSummary: unknown): number {
  if (!exceptionSummary || typeof exceptionSummary !== 'object' || Array.isArray(exceptionSummary)) {
    return 0;
  }
  const bySeverity = (exceptionSummary as { bySeverity?: { HIGH?: number } }).bySeverity;
  const high = bySeverity?.HIGH;
  return typeof high === 'number' && Number.isFinite(high) ? Math.max(0, Math.floor(high)) : 0;
}

/**
 * APPROVED runs may be marked paid only when a bank file was generated, net pay is positive,
 * and there are no unresolved HIGH exceptions unless a SUPER_ADMIN override reason is supplied.
 */
export function assertPayReleaseReadiness(
  run: PayrollReleaseRun,
  actor: PayrollActor,
  overrideReason?: string
) {
  if (!run.bankFileGeneratedAt) {
    throw new BadRequestException(
      'Generate a bank disbursement file for this run before marking it as paid'
    );
  }

  const totalNet = Number(run.totalNet ?? 0);
  if (!Number.isFinite(totalNet) || totalNet <= 0) {
    throw new BadRequestException('Cannot mark payroll as paid when total net pay is zero or negative');
  }

  const highExceptions = countHighPayrollExceptions(run.exceptionSummary);
  if (highExceptions === 0) {
    return { makerCheckerOverride: false, reason: undefined as string | undefined };
  }

  if (!canOverrideMakerChecker(actor)) {
    throw new BadRequestException(
      `Resolve ${highExceptions} high-severity payroll exception(s) before payment`
    );
  }

  const reason = String(overrideReason ?? '').trim();
  if (!reason) {
    throw new BadRequestException(
      `A written override reason is required to pay with ${highExceptions} unresolved high-severity exception(s)`
    );
  }

  return { makerCheckerOverride: true, reason };
}

export function assertInputsUnfrozen(run: { inputsFrozenAt?: Date | null }) {
  if (run.inputsFrozenAt) {
    throw new BadRequestException(
      'Payroll inputs are frozen after HR verification. SUPER_ADMIN must unlock the run before it can be processed again.'
    );
  }
}

/**
 * Addresses a payslip may be emailed to. WORK_EMAIL: the HR-maintained work email only
 * (employee self-service). ON_FILE: work or personal email on the employee record
 * (payroll admins).
 */
export type PayslipRecipientScope = 'WORK_EMAIL' | 'ON_FILE';

export type PayrollActor = {
  userId: string;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

export const toPayrollActor = (actor: PayrollActor | string | undefined | null): PayrollActor =>
  typeof actor === 'string' ? { userId: actor } : (actor ?? { userId: '' });

/** Audit value for a run created before processedById / approvedById were recorded. */
export const UNKNOWN_PAYROLL_ACTOR = 'UNKNOWN';

/** Only a super admin may bypass maker-checker, and only with a written reason. */
export const canOverrideMakerChecker = (actor: PayrollActor) =>
  actor.isSuperAdmin === true ||
  String(actor.roleCode || '')
    .trim()
    .toUpperCase() === 'SUPER_ADMIN';

/** Canonical payroll permissions; legacy aliases live in permission-compat.ts. */
export const PAYROLL_PERMISSIONS = [
  'payroll.run.read',
  'payroll.run.create',
  'payroll.run.simulate',
  'payroll.run.process',
  'payroll.run.correct',
  'payroll.run.lock',
  'payroll.run.unlock',
  'payroll.run.submit',
  'payroll.run.verify',
  'payroll.run.approve',
  'payroll.run.pay',
  'payroll.run.reverse',
  'payroll.run.cancel',
  'payroll.bankfile.generate',
  'payroll.payment.manage',
  'payroll.payslip.read',
  'payroll.payslip.email',
  'payroll.template.read',
  'payroll.template.manage',
  'payroll.statutory.read',
  'payroll.statutory.manage',
  'payroll.pf.request',
  'payroll.pf.read',
  'payroll.pf.manage',
  'payroll.fnf.read',
  'payroll.fnf.create',
  'payroll.fnf.manage',
  'payroll.fnf.approve',
] as const;

export type PayrollPermission = (typeof PAYROLL_PERMISSIONS)[number];
