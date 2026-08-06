## Non-Production Data Service Fallbacks

These manifests provide single-node, self-hosted PostgreSQL and Redis
fallbacks for local or non-production Kubernetes environments only.

They are not a supported enterprise production topology. Production
deployments must use managed high-availability PostgreSQL and Redis services.

## Storage class rendering

The non-production manifests do not hardcode a cluster-specific storage class.
Render them with explicit values before applying them to a cluster.

PowerShell:

```powershell
./render-manifests.ps1 `
  -PrimaryStorageClass fast-ssd `
  -BackupStorageClass standard `
  -OutputDir ./rendered
```

Apply the rendered output:

```powershell
kubectl apply -f ./rendered
```

Rendered files:

- `postgres-statefulset.yaml` uses `__PRIMARY_STORAGE_CLASS__` for the main PostgreSQL volume claims.
- `postgres-statefulset.yaml` uses `__BACKUP_STORAGE_CLASS__` for the backup PVC.
- `redis-deployment.yaml` uses `__PRIMARY_STORAGE_CLASS__` for the Redis PVC.
