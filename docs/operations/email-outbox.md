# Durable email outbox

`EmailService.queueEmail()` now persists jobs into `email_outbox_jobs` instead of using an in-memory array.

## Processing model

- queue enablement is controlled by `EMAIL_ENABLE_QUEUE`
- jobs are persisted with retry metadata and locking columns
- `SchedulerService.handleQueuedEmails()` drains the outbox every minute
- failed jobs are retried with exponential backoff
- sent and failed jobs can be cleaned up with `clearCompletedJobs()`

## Migration

Apply Prisma migration `20260313091500_add_email_outbox` before enabling queue processing.

## Operational expectation

For multi-instance deployments, database row locking via the `lockedAt` and `lockedBy` fields prevents duplicate processing from healthy workers claiming the same job simultaneously.
