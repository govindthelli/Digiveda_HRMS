import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AUTO_SEND_STATUSES,
  canTransitionDelivery,
  canTransitionRun,
  decideAfterSend,
  DELIVERY_TRANSITIONS,
  MANUAL_RESEND_STATUSES,
  pauseBackoffMs,
  retryBackoffMs,
  RUN_TRANSITIONS,
  runStatusForCounts,
} from './scheduled-delivery-state';

const migration = readFileSync(
  join(
    __dirname,
    '../../../../prisma/migrations/20261130120000_scheduled_report_delivery_ledger/migration.sql'
  ),
  'utf8'
);

/** Pairs listed in a trigger function's `IN ( ('A', 'B'), ... )` clause. */
function triggerPairs(functionName: string): string[] {
  const body = migration.split(`FUNCTION ${functionName}()`)[1]?.split('$$ LANGUAGE')[0] ?? '';
  const list = body.split(') IN (')[1]?.split(') THEN')[0] ?? '';
  return [...list.matchAll(/\('([A-Z_]+)', '([A-Z_]+)'\)/g)]
    .map(match => `${match[1]}->${match[2]}`)
    .sort();
}

const tablePairs = (table: Record<string, readonly string[]>) =>
  Object.entries(table)
    .flatMap(([from, targets]) => targets.map(to => `${from}->${to}`))
    .sort();

describe('scheduled delivery state machine', () => {
  it('matches the database trigger for deliveries', () => {
    expect(triggerPairs('scheduled_report_delivery_status_guard')).toEqual(
      tablePairs(DELIVERY_TRANSITIONS)
    );
  });

  it('matches the database trigger for runs', () => {
    expect(triggerPairs('scheduled_report_run_status_guard')).toEqual(tablePairs(RUN_TRANSITIONS));
  });

  it('never lets the worker claim UNCERTAIN, FAILED, SENT or CANCELLED', () => {
    expect([...AUTO_SEND_STATUSES].sort()).toEqual(['PENDING', 'RETRYABLE']);
    expect([...MANUAL_RESEND_STATUSES].sort()).toEqual(['FAILED', 'UNCERTAIN']);
    expect(canTransitionDelivery('UNCERTAIN', 'SENDING')).toBe(false);
    expect(canTransitionDelivery('FAILED', 'SENDING')).toBe(false);
  });

  it('keeps SENT and CANCELLED terminal', () => {
    for (const to of Object.keys(DELIVERY_TRANSITIONS)) {
      if (to === 'SENT') continue;
      expect(canTransitionDelivery('SENT', to as never)).toBe(false);
    }
    expect(DELIVERY_TRANSITIONS.CANCELLED).toEqual([]);
    expect(canTransitionRun('COMPLETED', 'DELIVERING')).toBe(false);
    expect(canTransitionRun('COMPLETED_WITH_FAILURES', 'DELIVERING')).toBe(true);
  });
});

describe('retry timing', () => {
  it('backs off exponentially with jitter and a 2-hour cap', () => {
    const mid = () => 0.5;
    expect(retryBackoffMs(1, mid)).toBe(60_000);
    expect(retryBackoffMs(2, mid)).toBe(120_000);
    expect(retryBackoffMs(4, mid)).toBe(480_000);
    expect(retryBackoffMs(20, mid)).toBe(7_200_000);
    expect(retryBackoffMs(1, () => 0)).toBe(48_000);
    expect(retryBackoffMs(1, () => 1)).toBe(72_000);
  });

  it('pauses a run for 1, 2, 4 ... minutes, capped at 30', () => {
    expect(pauseBackoffMs(0)).toBe(60_000);
    expect(pauseBackoffMs(3)).toBe(480_000);
    expect(pauseBackoffMs(10)).toBe(1_800_000);
  });
});

describe('decideAfterSend', () => {
  const now = new Date('2026-11-30T10:00:00.000Z');
  const state = {
    countedAttempts: 0,
    maxAttempts: 6,
    expiresAt: new Date('2026-12-01T10:00:00.000Z'),
    consecutivePauses: 0,
  };
  const fail = (
    outcome: 'RETRYABLE' | 'THROTTLED' | 'PROVIDER_UNAVAILABLE' | 'FAILED' | 'UNCERTAIN',
    extra = {}
  ) => ({
    outcome,
    reason: `${outcome}_TEST`,
    errorCode: 'ETEST',
    message: 'test failure',
    ...extra,
  });

  it('records SENT with the provider id', () => {
    const decision = decideAfterSend(
      { outcome: 'ACCEPTED', providerMessageId: 'p-1', messageIdHeader: '<m@x>' },
      state,
      now
    );
    expect(decision).toEqual(
      expect.objectContaining({ status: 'SENT', sentAt: now, providerMessageId: 'p-1' })
    );
  });

  it('falls back to the Message-ID header when the provider gives no id', () => {
    expect(
      decideAfterSend({ outcome: 'ACCEPTED', messageIdHeader: '<m@x>' }, state, now)
        .providerMessageId
    ).toBe('<m@x>');
  });

  it('counts a temporary failure and schedules the retry', () => {
    const decision = decideAfterSend(fail('RETRYABLE'), state, now, () => 0.5);
    expect(decision).toEqual(
      expect.objectContaining({
        status: 'RETRYABLE',
        countedAttempts: 1,
        nextAttemptAt: new Date(now.getTime() + 60_000),
      })
    );
    expect(decision.pauseRun).toBeUndefined();
  });

  it('honours a longer provider Retry-After for a temporary failure', () => {
    const decision = decideAfterSend(
      fail('RETRYABLE', { retryAfterMs: 600_000 }),
      state,
      now,
      () => 0.5
    );
    expect(decision.nextAttemptAt).toEqual(new Date(now.getTime() + 600_000));
  });

  it('fails at the attempt limit', () => {
    const decision = decideAfterSend(fail('RETRYABLE'), { ...state, countedAttempts: 5 }, now);
    expect(decision).toEqual(
      expect.objectContaining({ status: 'FAILED', errorClass: 'MAX_ATTEMPTS', countedAttempts: 6 })
    );
  });

  it('fails when the next retry would fall after the window', () => {
    const decision = decideAfterSend(
      fail('RETRYABLE'),
      { ...state, expiresAt: new Date(now.getTime() + 30_000) },
      now,
      () => 0.5
    );
    expect(decision).toEqual(expect.objectContaining({ status: 'FAILED', errorClass: 'EXPIRED' }));
  });

  it('pauses the run on throttling without using an attempt', () => {
    const decision = decideAfterSend(
      fail('THROTTLED', { retryAfterMs: 120_000 }),
      { ...state, countedAttempts: 2 },
      now
    );
    expect(decision).toEqual(
      expect.objectContaining({
        status: 'RETRYABLE',
        attemptOutcome: 'THROTTLED',
        countedAttempts: 2,
      })
    );
    expect(decision.pauseRun?.until).toEqual(new Date(now.getTime() + 120_000));
  });

  it('pauses on a provider outage with the pause backoff', () => {
    const decision = decideAfterSend(
      fail('PROVIDER_UNAVAILABLE'),
      { ...state, consecutivePauses: 2 },
      now
    );
    expect(decision.pauseRun?.until).toEqual(new Date(now.getTime() + 240_000));
    expect(decision.countedAttempts).toBe(0);
  });

  it('still fails a paused row once the window has passed', () => {
    const decision = decideAfterSend(
      fail('THROTTLED', { retryAfterMs: 3_600_000 }),
      { ...state, expiresAt: new Date(now.getTime() + 60_000) },
      now
    );
    expect(decision).toEqual(expect.objectContaining({ status: 'FAILED', errorClass: 'EXPIRED' }));
    expect(decision.pauseRun).toBeDefined();
  });

  it('keeps permanent failures FAILED and unknown outcomes UNCERTAIN', () => {
    expect(decideAfterSend(fail('FAILED'), state, now).status).toBe('FAILED');
    const uncertain = decideAfterSend(fail('UNCERTAIN'), state, now);
    expect(uncertain.status).toBe('UNCERTAIN');
    expect(uncertain.nextAttemptAt).toBeUndefined();
  });
});

describe('runStatusForCounts', () => {
  it.each([
    [{ sent: 0, failed: 0, uncertain: 0, cancelled: 0 }, 'COMPLETED'],
    [{ sent: 3, failed: 0, uncertain: 0, cancelled: 0 }, 'COMPLETED'],
    [{ sent: 2, failed: 0, uncertain: 0, cancelled: 1 }, 'COMPLETED'],
    [{ sent: 0, failed: 0, uncertain: 0, cancelled: 2 }, 'CANCELLED'],
    [{ sent: 0, failed: 2, uncertain: 0, cancelled: 0 }, 'FAILED'],
    [{ sent: 0, failed: 0, uncertain: 1, cancelled: 0 }, 'COMPLETED_WITH_FAILURES'],
    [{ sent: 2, failed: 1, uncertain: 0, cancelled: 0 }, 'COMPLETED_WITH_FAILURES'],
  ])('%j -> %s', (counts, expected) => {
    expect(runStatusForCounts(counts)).toBe(expected);
  });
});
