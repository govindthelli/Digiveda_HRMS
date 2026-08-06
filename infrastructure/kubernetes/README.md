## Kubernetes Manifests

The top-level manifests in this directory are the production application-tier
resources. Enterprise production deployments must use externally managed,
high-availability PostgreSQL and Redis services.

Single-node self-hosted Postgres and Redis fallback manifests are intentionally
isolated under [non-production/](./non-production/) and must never be applied
to production environments.

Runtime secret rotation for Kubernetes deployments is implemented through
[external-secrets.yaml](./external-secrets.yaml) plus
[secret-rotation-controller.yaml](./secret-rotation-controller.yaml). The
rotation policy and operator workflow are documented in
[SECRETS_ROTATION.md](../../SECRETS_ROTATION.md).
