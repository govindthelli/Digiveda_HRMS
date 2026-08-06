# ADR 0002: Committed API Contract And Monitoring Artifacts

- Status: Accepted
- Date: 2026-03-18

## Context

Runtime Swagger UI existed, but the repository did not contain a committed OpenAPI artifact. Observability alerting existed in Kubernetes manifests, but the repo did not contain standalone monitoring artifacts that operators could review offline.

## Decision

- Commit the generated OpenAPI contract to `contracts/openapi.json`.
- Generate the contract from the live NestJS module graph with `corepack pnpm run openapi:generate`.
- Fail CI if the committed contract drifts.
- Commit standalone monitoring assets under `infrastructure/monitoring/`, including Prometheus rule files and Grafana dashboards.

## Consequences

- API consumers can review and diff the contract without depending on a live environment.
- Reviewers can detect contract drift during CI instead of after deployment.
- Operations teams have source-controlled monitoring artifacts that are readable outside Kubernetes manifests.
- Monitoring rules embedded in deployment manifests must remain aligned with the standalone source-controlled artifacts.
