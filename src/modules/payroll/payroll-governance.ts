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
