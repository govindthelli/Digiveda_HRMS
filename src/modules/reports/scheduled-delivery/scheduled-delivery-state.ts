import {
  ScheduledReportAttemptOutcome,
  ScheduledReportDeliveryStatus,
  ScheduledReportRunStatus,
} from '@prisma/client';
import type { TrackedSendResult } from '../../email/tracked-email-transport.service';

/**
 * State machine for the scheduled report delivery ledger.
 * The same transition tables are enforced by database triggers
 * (migration 20261130120000_scheduled_report_delivery_ledger); keep the two in step.
 */
export const DELIVERY_TRANSITIONS: Readonly<
  Record<ScheduledReportDeliveryStatus, readonly ScheduledReportDeliveryStatus[]>
> = {
  PENDING: ['SENDING', 'FAILED', 'CANCELLED'],
  RETRYABLE: ['SENDING', 'FAILED', 'CANCELLED'],
  SENDING: ['SENT', 'RETRYABLE', 'FAILED', 'UNCERTAIN', 'CANCELLED', 'PENDING'],
  // Manual resend only. The worker never moves these rows on its own.
  FAILED: ['PENDING'],
  // Manual resend, or provider reconciliation of a lost result.
  UNCERTAIN: ['PENDING', 'SENT', 'FAILED'],
  SENT: [],
  CANCELLED: [],
};

export const RUN_TRANSITIONS: Readonly<
  Record<ScheduledReportRunStatus, readonly ScheduledReportRunStatus[]>
> = {
  PREPARING: ['DELIVERING', 'COMPLETED', 'FAILED', 'CANCELLED'],
  DELIVERING: ['COMPLETED', 'COMPLETED_WITH_FAILURES', 'FAILED', 'CANCELLED'],
  // Manual resend reopens a closed run.
  COMPLETED_WITH_FAILURES: ['DELIVERING'],
  FAILED: ['DELIVERING'],
  COMPLETED: [],
  CANCELLED: [],
};

/** Statuses the worker may claim. UNCERTAIN is deliberately absent. */
export const AUTO_SEND_STATUSES: readonly ScheduledReportDeliveryStatus[] = [
  'PENDING',
  'RETRYABLE',
];
/** Statuses an administrator may resend (D2). */
export const MANUAL_RESEND_STATUSES: readonly ScheduledReportDeliveryStatus[] = [
  'FAILED',
  'UNCERTAIN',
];
/** Rows that still need the worker. A run closes when none are left. */
export const OPEN_DELIVERY_STATUSES: readonly ScheduledReportDeliveryStatus[] = [
  'PENDING',
  'SENDING',
  'RETRYABLE',
];
export const TERMINAL_RUN_STATUSES: readonly ScheduledReportRunStatus[] = [
  'COMPLETED',
  'COMPLETED_WITH_FAILURES',
  'FAILED',
  'CANCELLED',
];

export function canTransitionDelivery(
  from: ScheduledReportDeliveryStatus,
  to: ScheduledReportDeliveryStatus
): boolean {
  return from === to || DELIVERY_TRANSITIONS[from].includes(to);
}

export function canTransitionRun(
  from: ScheduledReportRunStatus,
  to: ScheduledReportRunStatus
): boolean {
  return from === to || RUN_TRANSITIONS[from].includes(to);
}

export class InvalidDeliveryTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
    kind: 'delivery' | 'run' = 'delivery'
  ) {
    super(`Invalid scheduled report ${kind} transition ${from} -> ${to}`);
  }
}

export function assertDeliveryTransition(
  from: ScheduledReportDeliveryStatus,
  to: ScheduledReportDeliveryStatus
): void {
  if (!canTransitionDelivery(from, to)) throw new InvalidDeliveryTransitionError(from, to);
}

export function assertRunTransition(
  from: ScheduledReportRunStatus,
  to: ScheduledReportRunStatus
): void {
  if (!canTransitionRun(from, to)) throw new InvalidDeliveryTransitionError(from, to, 'run');
}

// ---------------------------------------------------------------------------
// Retry timing (D3)
// ---------------------------------------------------------------------------

const MINUTE = 60_000;
const RETRY_BASE_MS = MINUTE;
const RETRY_CAP_MS = 2 * 60 * MINUTE;
const PAUSE_BASE_MS = MINUTE;
const PAUSE_CAP_MS = 30 * MINUTE;

/** 1, 2, 4, 8, 16 ... minutes, capped at 2 hours, with +/-20% jitter. */
export function retryBackoffMs(
  countedAttempts: number,
  random: () => number = Math.random
): number {
  const exponent = Math.max(0, countedAttempts - 1);
  const base = Math.min(RETRY_BASE_MS * 2 ** exponent, RETRY_CAP_MS);
  return Math.round(base * (0.8 + random() * 0.4));
}

/** Run pause after throttling or an outage: 1, 2, 4 ... minutes, capped at 30 minutes. */
export function pauseBackoffMs(consecutivePauses: number): number {
  return Math.min(PAUSE_BASE_MS * 2 ** Math.max(0, consecutivePauses), PAUSE_CAP_MS);
}

export interface DeliveryRetryState {
  countedAttempts: number;
  maxAttempts: number;
  expiresAt: Date;
  /** The run's current pause streak, for the pause backoff. */
  consecutivePauses: number;
}

export interface DeliveryDecision {
  status: ScheduledReportDeliveryStatus;
  attemptOutcome: ScheduledReportAttemptOutcome;
  countedAttempts: number;
  nextAttemptAt?: Date;
  sentAt?: Date;
  providerMessageId?: string | null;
  errorClass: string | null;
  errorCode: string | null;
  smtpResponseCode: number | null;
  errorMessage: string | null;
  retryAfterMs: number | null;
  /** Pause the whole run: throttling or provider outage. Paused rows keep their attempt budget. */
  pauseRun?: { until: Date; reason: string };
}

/**
 * What the delivery becomes after one SMTP call.
 * - ACCEPTED -> SENT. FAILED -> FAILED. UNCERTAIN -> UNCERTAIN (never retried automatically).
 * - RETRYABLE -> RETRYABLE with exponential backoff, or FAILED once the attempt limit or the
 *   24-hour window is reached.
 * - THROTTLED / PROVIDER_UNAVAILABLE -> RETRYABLE without using an attempt, and the run pauses
 *   until the provider's Retry-After hint or the pause backoff, whichever is later. Still
 *   FAILED when the next try would fall after the window.
 */
export function decideAfterSend(
  result: TrackedSendResult,
  state: DeliveryRetryState,
  now: Date,
  random: () => number = Math.random
): DeliveryDecision {
  if (result.outcome === 'ACCEPTED') {
    return {
      status: 'SENT',
      attemptOutcome: 'SENT',
      countedAttempts: state.countedAttempts,
      sentAt: now,
      providerMessageId: result.providerMessageId ?? result.messageIdHeader ?? null,
      errorClass: null,
      errorCode: null,
      smtpResponseCode: null,
      errorMessage: null,
      retryAfterMs: null,
    };
  }

  const errorFields = {
    errorClass: result.reason,
    errorCode: result.errorCode,
    smtpResponseCode: result.smtpResponseCode ?? null,
    errorMessage: result.message,
    retryAfterMs: result.retryAfterMs ?? null,
  };

  if (result.outcome === 'FAILED') {
    return {
      status: 'FAILED',
      attemptOutcome: 'FAILED',
      countedAttempts: state.countedAttempts,
      ...errorFields,
    };
  }
  if (result.outcome === 'UNCERTAIN') {
    return {
      status: 'UNCERTAIN',
      attemptOutcome: 'UNCERTAIN',
      countedAttempts: state.countedAttempts,
      ...errorFields,
    };
  }

  if (result.outcome === 'RETRYABLE') {
    const counted = state.countedAttempts + 1;
    if (counted >= state.maxAttempts) {
      return {
        status: 'FAILED',
        attemptOutcome: 'RETRYABLE',
        countedAttempts: counted,
        ...errorFields,
        errorClass: 'MAX_ATTEMPTS',
        errorMessage: `Stopped after ${counted} attempts. Last error: ${result.message}`.slice(
          0,
          500
        ),
      };
    }
    const delay = Math.max(result.retryAfterMs ?? 0, retryBackoffMs(counted, random));
    const nextAttemptAt = new Date(now.getTime() + delay);
    if (nextAttemptAt.getTime() >= state.expiresAt.getTime()) {
      return expired(counted, 'RETRYABLE', errorFields, result.message);
    }
    return {
      status: 'RETRYABLE',
      attemptOutcome: 'RETRYABLE',
      countedAttempts: counted,
      nextAttemptAt,
      ...errorFields,
    };
  }

  // THROTTLED or PROVIDER_UNAVAILABLE: provider-wide, so the attempt does not count.
  const pauseMs = Math.max(result.retryAfterMs ?? 0, pauseBackoffMs(state.consecutivePauses));
  const until = new Date(now.getTime() + pauseMs);
  const pauseRun = { until, reason: `${result.outcome}:${result.reason}` };
  if (until.getTime() >= state.expiresAt.getTime()) {
    return {
      ...expired(state.countedAttempts, result.outcome, errorFields, result.message),
      pauseRun,
    };
  }
  return {
    status: 'RETRYABLE',
    attemptOutcome: result.outcome,
    countedAttempts: state.countedAttempts,
    nextAttemptAt: until,
    pauseRun,
    ...errorFields,
  };
}

function expired(
  counted: number,
  attemptOutcome: ScheduledReportAttemptOutcome,
  errorFields: Omit<DeliveryDecision, 'status' | 'attemptOutcome' | 'countedAttempts'>,
  message: string
): DeliveryDecision {
  return {
    status: 'FAILED',
    attemptOutcome,
    countedAttempts: counted,
    ...errorFields,
    errorClass: 'EXPIRED',
    errorMessage: `The retry window ended before delivery. Last error: ${message}`.slice(0, 500),
  };
}

// ---------------------------------------------------------------------------
// Run close
// ---------------------------------------------------------------------------

export interface RunDeliveryCounts {
  sent: number;
  failed: number;
  uncertain: number;
  cancelled: number;
}

/**
 * Final run status once no delivery is open.
 * Cancelled rows (schedule turned off, recipient left) are intentional and do not count as
 * failures. Any UNCERTAIN row keeps the run in COMPLETED_WITH_FAILURES for review.
 */
export function runStatusForCounts(counts: RunDeliveryCounts): ScheduledReportRunStatus {
  const total = counts.sent + counts.failed + counts.uncertain + counts.cancelled;
  if (total === 0) return 'COMPLETED';
  if (counts.failed === 0 && counts.uncertain === 0) {
    return counts.sent > 0 ? 'COMPLETED' : 'CANCELLED';
  }
  if (counts.sent === 0 && counts.uncertain === 0) return 'FAILED';
  return 'COMPLETED_WITH_FAILURES';
}
