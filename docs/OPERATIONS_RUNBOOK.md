# Operations Runbook

## Production deploy

1. Validate release artifact and backward-compatible migrations.
2. Build immutable images.
3. Create a pre-migration database backup artifact.
4. Apply manifests, including `infrastructure/kubernetes/api-observability.yaml`.
5. Run migrations.
6. Roll out API and web deployments.
7. Validate readiness and confirm Prometheus can scrape `/api/v1/metrics` with the monitoring bearer token.
8. Verify the deployed image digest has a keyless Cosign signature and GitHub build provenance attestation.

## API contract

- The committed REST contract lives at `contracts/openapi.json`.
- Regenerate it with `corepack pnpm run openapi:generate`.
- CI rejects contract drift before merge.

## Failed deploy

1. Stop further rollouts.
2. Restore the pre-migration database backup.
3. Roll back API deployment.
4. Roll back web deployment.
5. Verify `/api/v1/health/ready` and core auth flows.

## Backup automation and retention

- Database backups run daily (`pg_dump`), with a pre-migration backup taken on every
  production deploy (see "Production deploy" step 3).
- Backups are uploaded to encrypted off-site object storage (`s3://hrms-backups/database/`)
  and retained for 30 days.
- The operations owner is responsible for confirming a recent restorable backup exists
  and for running quarterly restore drills.
- Full objectives (RPO/RTO), the backup schedule, the immutable audit-log archive, and
  the DR drill cadence are documented authoritatively in `DISASTER_RECOVERY.md`.

## Audit retention

- Audit rows are append-only.
- Use `POST /audit-logs/retention-policy/apply` only to generate a retention manifest.
- Perform archival and legal approval outside the app before any destructive action.

## Privacy retention automation

- Audit retention runs at `0 2 * * 0` through `SchedulerService.handleAuditLogRetentionPolicy()`.
- Candidate GDPR anonymization runs at `30 2 * * *` through `SchedulerService.handleCandidateRetentionPolicy()`.
- Biometric enrollment retention runs at `0 3 * * *` through `SchedulerService.handleBiometricRetentionPolicy()`.
- Review scheduler logs after every deploy to confirm all three jobs are registered and healthy.

## File upload incident

- Quarantine the object key.
- Review ClamAV output and uploader identity.
- Revoke signed URLs if the file was exposed.
- Search audit logs for all access/download events.

## Webhook backlog

- Check `webhook_dispatch_jobs` counts by status and `nextAttemptAt`.
- Scale API workers if queue depth exceeds SLO.
- Verify outbound DNS/connectivity to subscriber endpoints.

## Observability alerts

- `HrmsApiUnavailable` means Prometheus cannot scrape any API pods for 5 minutes.
- `HrmsApiHealthDegraded` means `/api/v1/health/ready` has remained degraded for 5 minutes.
- `HrmsApiHighErrorRate` means 5xx responses exceeded 1% over 10 minutes.
- `HrmsApiHighLatencyP95` means API p95 latency exceeded 1 second over 10 minutes.
- `HrmsApiPodRestarts` means API containers restarted more than once in 1 hour.
- `HrmsWebhookBacklogHigh` means the oldest pending webhook job has been queued for more than 5 minutes.
- Source-controlled alert rules live in `infrastructure/monitoring/prometheus/alerts/hrms-api-alerts.yml`.
- Source-controlled Grafana dashboards live in `infrastructure/monitoring/grafana/dashboards/`.

## Frontend telemetry

- CSP `connect-src` for the web app is rendered from exact origins derived from `VITE_API_URL`, `VITE_SENTRY_DSN`, and any explicit `VITE_CSP_CONNECT_SRC` overrides.
- Keep Sentry project allowed domains limited to the production web origins and API origins rendered by `frontend/web/csp.util.js`.
- Apply server-side Sentry rate limits in the Sentry project settings so a leaked DSN cannot generate unbounded ingest volume.
- Verify production Sentry settings after every environment cutover:
  - Allowed domains contain only the intended production or staging origins.
  - Quotas and spike protection are enabled for the frontend project.
  - Release health is mapped to the deployed `VITE_APP_VERSION`.
