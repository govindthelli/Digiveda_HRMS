import { BadRequestException, ForbiddenException } from '@nestjs/common';

export function assertStageWindow(
  review: { reviewCycle?: Record<string, unknown> | null },
  stage: 'self' | 'manager' | 'calibration',
  override?: { enabled?: boolean; reason?: string; isHr?: boolean }
) {
  if (override?.enabled) {
    if (!override.isHr) {
      throw new ForbiddenException('Only HR can override an assessment window');
    }
    if (!String(override.reason || '').trim()) {
      throw new BadRequestException('A reason is required to override the assessment window');
    }
    return;
  }
  const cycle = review.reviewCycle || {};
  const bounds =
    stage === 'self'
      ? [cycle.selfAssessmentStart, cycle.selfAssessmentEnd]
      : stage === 'manager'
        ? [cycle.managerAssessmentStart, cycle.managerAssessmentEnd]
        : [cycle.calibrationStart, cycle.calibrationEnd];
  const [start, end] = bounds;
  if (!start || !end) {
    return;
  }
  const now = Date.now();
  const endAt = new Date(end as string | Date);
  endAt.setHours(23, 59, 59, 999);
  if (now < new Date(start as string | Date).getTime() || now > endAt.getTime()) {
    throw new BadRequestException('This assessment window is closed');
  }
}

export function redactUnpublishedResult<T extends Record<string, unknown>>(
  review: T,
  actor?: { employeeId?: string | null; isHrAdmin?: boolean }
): T {
  const cycle = review.reviewCycle as { resultsPublishedAt?: Date | null } | null | undefined;
  const published = Boolean(cycle?.resultsPublishedAt);
  const acknowledged = Boolean(review.employeeAcknowledgedAt) || review.status === 'ACKNOWLEDGED';
  const viewer = actor?.employeeId || null;
  const isSubject = Boolean(viewer && review.employeeId === viewer);
  const isManager = Boolean(viewer && review.managerId === viewer);
  if (actor?.isHrAdmin || isManager || !isSubject || published || acknowledged) {
    return review;
  }
  return {
    ...review,
    finalRating: null,
    managerAssessment: null,
    overallComments: null,
  };
}

export function goalScoreFromSnapshot(items: Array<Record<string, unknown>>): number | null {
  const rows = items.filter(item => {
    if (!item.goalId || item.managerRating == null) return false;
    const completion = String(item.completionStatus || '');
    const status = String(item.status || '');
    return completion === 'VERIFIED' || status === 'IN_PROGRESS' || status === 'ACTIVE';
  });
  const weighted = rows.filter(row => Number(row.weight) > 0 && Number(row.managerRating) > 0);
  if (!weighted.length) return null;
  const total = weighted.reduce((sum, row) => sum + Number(row.weight), 0);
  const score = weighted.reduce(
    (sum, row) => sum + Number(row.weight) * Number(row.managerRating),
    0
  );
  return Math.round((score / total) * 100) / 100;
}
