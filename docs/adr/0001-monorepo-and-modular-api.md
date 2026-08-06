# ADR 0001: Monorepo And Modular API

- Status: Superseded by [0005](./0005-backend-frontend-split-layout.md)
- Date: 2026-03-18

> **Superseded:** The `apps/*` + `packages/*` `pnpm` workspace monorepo described
> below has been dissolved in favor of self-contained `backend/` and `frontend/`
> projects. See [ADR 0005](./0005-backend-frontend-split-layout.md) for the current
> repository layout decision. The modular domain/feature-module structure of the API
> still applies.

## Context

The platform ships four application surfaces from one repository:

- NestJS API
- React web app
- React admin app
- Expo mobile app

The backend remains a single deployable NestJS application, but it is partitioned into feature modules and domain modules. This keeps cross-cutting security, audit, and tenancy controls centralized while the platform is still evolving.

## Decision

Keep the repository as a `pnpm` workspace monorepo and keep the API as one deployable NestJS application composed from modular domain packages and feature modules.

## Consequences

- Cross-cutting controls such as tenant isolation, auditing, observability, and auth remain centralized.
- Frontend, admin, mobile, and API changes can evolve under one contract and one CI pipeline.
- Independent backend deployment by business domain is deferred until there is sustained operational need and a clear bounded-context extraction plan.
- ADRs and committed interface artifacts are required because a monorepo alone does not preserve decision history.
