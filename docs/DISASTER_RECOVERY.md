# Disaster Recovery

This document is the single authoritative source for HRMS recovery objectives.
Where `DEPLOYMENT.md` mentions disaster recovery, the objectives and procedures here
take precedence.

## Recovery objectives

These objectives are bounded by the backup mechanism that the repository actually
provides (scheduled full database dumps plus a pre-migration backup on every deploy):

- **Target RPO (Recovery Point Objective): 24 hours.** Bounded by the scheduled daily
  full database backup. A pre-migration backup is also taken on every deploy
  (Operations Runbook, "Production deploy" step 3), so data loss is bounded by the
  more recent of the last scheduled backup or the last pre-migration backup. RPO can
  be tightened to minutes only after enabling WAL archiving / point-in-time recovery
  on the managed database; until that is in place, do not claim a sub-24h RPO.
- **Target RTO (Recovery Time Objective): 2 hours.** Time budget to restore the latest
  approved database backup, redeploy the last known good API and web images, and
  validate health endpoints. Allocate roughly 60 minutes for database restore and
  verification and 60 minutes for application rollout and smoke validation.

## Backup schedule and retention

- **Frequency:** daily full database backup (`pg_dump`), plus a pre-migration backup
  before every production migration.
- **Retention:** 30 days of database backups (older artifacts are pruned).
- **Storage:** encrypted off-site object storage (`s3://hrms-backups/database/`); see
  `DEPLOYMENT.md` ("Backup and Restore") for the backup and restore commands.
- **Audit-log archive:** failover audit-log files must be imported into the external
  immutable archive; its retention follows `AUDIT_LOG_RETENTION_DAYS`. Naming the
  concrete immutable archive destination remains a tracked residual risk
  (`THREAT_MODEL.md`).
- **Ownership and drills:** the operations owner is responsible for verifying that a
  recent restorable backup exists and for running a restore drill at least quarterly
  (see the validation checklist below).

## Recovery steps

1. Restore PostgreSQL from the latest approved backup.
2. Re-deploy the last known good API and web images.
3. Verify Redis connectivity and key application probes.
4. Reconcile failed webhooks from `webhook_dispatch_jobs`.
5. Review audit-log failover files and import them into the external archive if needed.

## Validation checklist

- A recent restorable database backup exists (confirm the most recent
  `s3://hrms-backups/database/` artifact is within the backup window before relying
  on it).
- Authentication and token refresh
- Interview create/update/feedback authorization
- File upload/download
- Metrics and readiness endpoints
- Background webhook dispatch

## DR drills

- Run a full restore drill at least quarterly: restore the latest backup into an
  isolated environment, redeploy the last known good images, and walk the validation
  checklist above against the documented RTO budget.
- Record the measured restore time and any deviation from the RPO/RTO targets, and
  feed corrective actions back into this document.
