import { normalizePermissionCode } from '../utils/access-control.util';

export const ACCESS_SCOPES = ['OWN', 'TEAM', 'DEPARTMENT', 'LOCATION', 'COMPANY'] as const;
export type AccessScopeName = (typeof ACCESS_SCOPES)[number];

/** Legacy `{module}:{action}` codes that satisfy a canonical `module.resource.action` check. */
export const CANONICAL_TO_LEGACY: Record<string, string[]> = {
  'iam.role.assign': ['roles:update', 'users:update'],
  'iam.role.delegate': ['roles:update'],
  'iam.permission.read': ['roles:read'],
  'performance.review.assign': ['performance-reviews:update', 'performance-reviews:create'],
  'performance.goal.assign': ['goals:update', 'goals:create'],
  'performance.360.request': ['three-sixty-feedback:update', 'three-sixty-feedback:create'],
  'project.assignment.create': ['projects:update', 'projects:create'],
  'notification.inbox.read': [],
  'notification.preference.update': [],
  'notification.template.manage': ['roles:read', 'admin-config:update'],
  'performance.goal.read': ['goals:read'],
  'performance.review.read': ['performance-reviews:read'],
  'performance.360.read': ['three-sixty-feedback:read'],
  'performance.pip.assign': ['pip:create', 'pip:update'],
  'performance.pip.read': ['pip:read'],
  'performance.one_on_one.create': ['one-on-ones:create', 'one-on-ones:update'],
  'performance.one_on_one.read': ['one-on-ones:read'],
  'leave.request.approve': ['leaves:update'],
  'leave.request.read': ['leaves:read'],
  'leave.scheme.read': ['leaves:read'],
  'leave.scheme.manage': ['leaves:update'],
  'leave.balance.grant': ['leaves:update'],
  'leave.year.lock': ['leaves:update'],
  'attendance.shift.assign': ['shifts:create', 'shifts:update'],
  'attendance.shift.read': ['shifts:read'],
  'attendance.feature.read': ['attendance:read'],
  'attendance.scheme.read': ['attendance:read'],
  'attendance.scheme.manage': ['attendance:update'],
  'attendance.feature.manage': ['attendance:update'],
  'attendance.processing.run': ['attendance:update'],
  'attendance.onduty.read': ['attendance:read'],
  'attendance.onduty.decide': ['attendance:update'],
  'attendance.tracking.read': ['attendance:read'],
  'attendance.tracking.write': ['attendance:create'],
  'onboarding.task.assign': ['onboarding:update', 'onboarding:create'],
  'recruitment.candidate.read': ['candidates:read'],
  'recruitment.job.read': ['job-postings:read', 'job-postings:create'],
  'recruitment.job.internal.read': ['job-postings:read'],
  // Job-portal permissions are intentionally new grants. They must not inherit
  // recruitment.job.read or any legacy job-postings CRUD permission.
  'recruitment.job_portal.manage': [],
  'recruitment.job_portal.read': [],
  'recruitment.job_portal.publish': [],
  'recruitment.job_portal.retry': [],
  'recruitment.job_portal.close': [],
  // Explicit grants. Scheduling an interview must not manage the company mailbox.
  'recruitment.calendar.read': [],
  'recruitment.calendar.manage': [],
  // Explicit grant. A broad recruitment.job.read must not reveal a confidential posting.
  'recruitment.job_posting.read_confidential': [],
  'recruitment.job_posting.delete': [],
  'recruitment.offer.create': ['offers:create'],
  'recruitment.offer.read': ['offers:read'],
  'recruitment.offer.convert': ['offers:update'],
  'payroll.run.read': ['payroll:read'],
  // Explicit grant only — HR_ADMIN holds broad payroll:create / payroll:update via template/statutory/PF.
  'payroll.run.create': [],
  'payroll.run.simulate': [],
  'payroll.run.process': [],
  'payroll.run.correct': [],
  'payroll.run.lock': [],
  'payroll.run.unlock': ['payroll:update'],
  // Hierarchy-only grants (migration 20261203120000); no broad payroll:update fallback.
  'payroll.run.submit': [],
  'payroll.run.verify': [],
  // No legacy alias: approve and pay need an explicit grant, so a broad payroll:update
  // (held by HR_ADMIN and EMPLOYEE) never reaches the maker-checker steps.
  'payroll.run.approve': [],
  'payroll.run.pay': [],
  'payroll.run.reverse': ['payroll:update'],
  'payroll.run.cancel': ['payroll:update'],
  'payroll.bankfile.generate': ['payroll:update'],
  'payroll.payment.manage': ['payroll:update'],
  'payroll.payslip.read': ['payroll:read'],
  'payroll.payslip.email': ['payroll:update'],
  'payroll.template.read': ['payroll:read'],
  'payroll.template.manage': ['payroll:create'],
  'payroll.statutory.read': ['payroll:read'],
  'payroll.statutory.manage': ['payroll:update'],
  'payroll.pf.request': ['payroll:update'],
  'payroll.pf.read': ['payroll:read'],
  'payroll.pf.manage': ['payroll:update'],
  'payroll.fnf.read': ['payroll:read'],
  'payroll.fnf.create': ['payroll:create'],
  'payroll.fnf.manage': ['payroll:update'],
  'payroll.fnf.approve': ['payroll:update'],
  // Scheduled report delivery ledger: explicit grants only. A broad reports:read (held by
  // MANAGER) must not reveal recipient addresses, and nothing legacy may trigger a resend.
  'reports.scheduled_delivery.read': [],
  'reports.scheduled_delivery.resend': [],
  'reports.scheduled_delivery.manage': [],
};

export function permissionAliases(code: string): string[] {
  const normalized = normalizePermissionCode(code);
  const dotted = normalized.replace(/:/g, '.');
  const aliases = new Set<string>([normalized, dotted]);
  const legacy = CANONICAL_TO_LEGACY[dotted] || CANONICAL_TO_LEGACY[code];
  if (legacy) {
    for (const item of legacy) {
      aliases.add(normalizePermissionCode(item));
    }
  }
  return [...aliases];
}

export function isAccessScope(value: unknown): value is AccessScopeName {
  return ACCESS_SCOPES.includes(String(value || '').toUpperCase() as AccessScopeName);
}

export function parseAccessScope(
  value: unknown,
  fallback: AccessScopeName = 'COMPANY'
): AccessScopeName {
  const raw = String(value || '')
    .trim()
    .toUpperCase();
  return isAccessScope(raw) ? raw : fallback;
}
