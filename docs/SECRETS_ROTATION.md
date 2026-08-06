# Secrets Rotation Policy

This repository uses two separate controls for runtime secret rotation in
Kubernetes:

1. `infrastructure/kubernetes/external-secrets.yaml` refreshes secret material
   from the backing secret store every `1h`.
2. `infrastructure/kubernetes/secret-rotation-controller.yaml` runs every
   `5m` and rolls workloads when the Kubernetes Secret resource version changes.

Without both controls, secret rotation is incomplete for workloads that consume
values via `env` or `envFrom`.

## Rotation Cadence

Production runtime secrets must be rotated in the backing secret store:

- At least every 90 days.
- Immediately after suspected exposure or incident response.
- Immediately after privileged operator offboarding.

This cadence applies to:

- JWT signing secrets
- Cookie secrets
- Database credentials
- Redis credentials
- SMTP credentials
- Cloud access keys and storage signing secrets
- Monitoring and telemetry bearer tokens

## Automated Kubernetes Flow

1. Rotate the secret value in the external secret manager.
2. External Secrets Operator syncs the updated value into Kubernetes within
   `1h`.
3. `hrms-secret-rotation-rollout` detects the changed Secret
   `resourceVersion` within `5m`.
4. The controller patches the workload pod template annotations, which triggers
   a Kubernetes rolling restart.
5. New pods start with the rotated secret values.

## Workloads Covered

- `Deployment/hrms-api` watches `Secret/hrms-api-secrets`
- `Deployment/hrms-webhook-worker` watches `Secret/hrms-api-secrets`
- `StatefulSet/postgres` watches `Secret/postgres-credentials` and
  `Secret/postgres-exporter-dsn`
- `Deployment/redis` watches `Secret/redis-credentials`

`CronJob/postgres-backup` does not require a forced rollout because each backup
run starts a new pod and reads the latest Secret values when that pod is
created.

## Manual-Fallback Mode

If `USE_EXTERNAL_SECRETS=false`, Kubernetes Secrets are managed directly and
must be rotated manually. After updating those Secrets, operators must also run
an explicit workload restart because the external secret refresh path is not in
use.

## Verification

After rotating a secret, verify the automated path:

```bash
kubectl get externalsecret -n <namespace>
kubectl get cronjob hrms-secret-rotation-rollout -n <namespace>
kubectl get deployment hrms-api -n <namespace> -o jsonpath='{.spec.template.metadata.annotations.hrms\.io/secret-versions}'
kubectl rollout status deployment/hrms-api -n <namespace>
```
