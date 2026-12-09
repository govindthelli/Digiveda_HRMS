/**
 * Limits for the scheduled report delivery ledger. Approved decisions:
 * D3 retry window 24 hours; D4 exports kept 7 days, delivery records 180 days.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

function readInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = parseInt(String(process.env[name] ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/**
 * Global emergency switch (D6). Off by default. When off, the ledger claims and sends
 * nothing and every company uses the existing scheduled-report path; rows already on the
 * ledger wait, and their periods are not sent again by the existing path.
 * Changing it needs a restart: stop all workers before switching to avoid one tick on each path.
 */
export const isScheduledReportLedgerSwitchOn = () =>
  TRUE_VALUES.has(
    String(process.env.SCHEDULED_REPORT_LEDGER_ENABLED ?? '')
      .trim()
      .toLowerCase()
  );

export const LEDGER_LIMITS = {
  /** D3: retry window from run start (or from a manual resend). Can only be shortened. */
  get retryWindowMs() {
    return readInt('SCHEDULED_REPORT_RETRY_WINDOW_HOURS', 24, 1, 24) * HOUR;
  },
  /** Attempts that count against the limit (definite temporary failures). */
  get maxAttempts() {
    return readInt('SCHEDULED_REPORT_MAX_ATTEMPTS', 6, 1, 20);
  },
  /** Largest export sent as an attachment; larger ones get a secure download link (D5). */
  get maxAttachmentBytes() {
    return readInt('SCHEDULED_REPORT_MAX_ATTACHMENT_BYTES', 10 * MB, 64 * 1024, 30 * MB);
  },
  /** Largest export the ledger stores at all. */
  get maxExportBytes() {
    return readInt('SCHEDULED_REPORT_MAX_EXPORT_BYTES', 50 * MB, 1 * MB, 200 * MB);
  },
  /** D4. */
  exportRetentionMs: 7 * DAY,
  deliveryRetentionMs: 180 * DAY,
  /** A SENDING row whose lease passes this is recovered (never sent -> retry, else UNCERTAIN). */
  deliveryLeaseMs: 10 * 60 * 1000,
  prepareLeaseMs: 10 * 60 * 1000,
  maxPrepareAttempts: 3,
  /** Stop a worker pass after this, inside the 5-minute lock. */
  passBudgetMs: 4 * 60 * 1000,
  workerLockTtlMs: 5 * 60 * 1000,
  sendBatchSize: 50,
  /**
   * After a company flag changes, neither path handles that company for this long, so a tick
   * that started on the old path (lock TTL 15 minutes) finishes before the other path starts.
   */
  flagSettleMs: 15 * 60 * 1000,
  /** Lifetime of the storage URL issued after an authenticated download check. */
  signedDownloadTtlSeconds: 60,
  cleanupBatchSize: 200,
} as const;
