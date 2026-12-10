export type DerivedAttendanceStatus =
  | 'PRESENT'
  | 'ABSENT'
  | 'HALF_DAY'
  | 'ON_LEAVE'
  | 'HOLIDAY'
  | 'WEEKEND'
  | 'WFH'
  | 'CLIENT_VISIT'
  | 'ON_DUTY'
  | 'MISSING_PUNCH';

export function deriveAttendanceStatus(input: {
  hasCheckIn: boolean;
  hasCheckOut: boolean;
  workedMinutes?: number | null;
  fullDayMinutes: number;
  halfDayMinutes?: number | null;
  onLeave?: boolean;
  holiday?: boolean;
  weeklyOff?: boolean;
  wfh?: boolean;
  onDuty?: boolean;
  clientVisit?: boolean;
}): DerivedAttendanceStatus {
  if (input.onLeave) return 'ON_LEAVE';
  if (input.holiday) return 'HOLIDAY';
  if (input.weeklyOff) return 'WEEKEND';
  if (input.onDuty) return 'ON_DUTY';
  if (input.wfh) return 'WFH';
  if (input.clientVisit) return 'CLIENT_VISIT';
  if (!input.hasCheckIn) return 'ABSENT';
  if (!input.hasCheckOut || input.workedMinutes == null) return 'MISSING_PUNCH';
  const half = input.halfDayMinutes ?? Math.round(input.fullDayMinutes / 2);
  if (input.workedMinutes < half) return 'ABSENT';
  if (input.workedMinutes < input.fullDayMinutes) return 'HALF_DAY';
  return 'PRESENT';
}

export type StoredPolicyRules = {
  graceMinutes?: number;
  halfDayHours?: number;
  minimumHours?: number;
  autoAbsent?: boolean;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
};

export function policyRulesForDate(
  rules: StoredPolicyRules | null | undefined,
  date: Date
): StoredPolicyRules | null {
  if (!rules || typeof rules !== 'object') return null;
  const day = date.toISOString().slice(0, 10);
  if (rules.effectiveFrom && day < String(rules.effectiveFrom).slice(0, 10)) return null;
  if (rules.effectiveTo && day > String(rules.effectiveTo).slice(0, 10)) return null;
  return rules;
}

export function isWeeklyOff(date: Date, weekendDays: string[] | undefined): boolean {
  const names = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  const day = names[date.getUTCDay()];
  const configured = (weekendDays || ['SATURDAY', 'SUNDAY']).map(item => item.toUpperCase());
  return configured.includes(day);
}
