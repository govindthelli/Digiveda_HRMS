# ADR 0005: Backend And Frontend Split Repository Layout

- Status: Accepted
- Date: 2026-06-14
- Supersedes: [0001](./0001-monorepo-and-modular-api.md)

## Context

ADR 0001 recorded a single `pnpm` workspace monorepo that shipped four application
surfaces (`apps/api`, `apps/web`, `apps/admin`, `apps/mobile`) plus shared
`packages/*` under one install, one lockfile, and one CI pipeline.

That `apps/*` + `packages/*` monorepo has since been dissolved. The repository now
contains two largely self-contained projects:

- `backend/` — the NestJS API, with its own `package.json` and `pnpm-lock.yaml`,
  and its operational assets (`prisma/`, `infrastructure/`, `contracts/`, `docs/`,
  `repo-scripts/`).
- `frontend/` — a `pnpm` workspace for `web` (React + Vite) and `admin`
  (React + Vite), with its own `package.json` and `pnpm-lock.yaml`; `mobile`
  (Expo / React Native) lives under `frontend/mobile`, is npm-managed, and is **not**
  part of the frontend `pnpm` workspace.

A thin root `pnpm` workspace (`package.json` + `pnpm-workspace.yaml`) remains, but it
only wraps cross-cutting commands (build, lint, typecheck, test, SBOM and license
generation) and holds no application code. Each project installs, builds, lints,
typechecks, and tests independently and keeps its own lockfile.

The backend remains a single deployable NestJS application composed from modular
domain and feature modules, exactly as ADR 0001 intended for the API.

## Decision

- Keep the repository split into self-contained `backend/` and `frontend/` projects,
  each with its own `package.json` and lockfile, rather than a unified `apps/*` +
  `packages/*` workspace.
- Keep a thin root command-wrapper `pnpm` workspace that only delegates cross-cutting
  scripts and contains no application code.
- Keep `frontend/web` and `frontend/admin` as frontend `pnpm` workspace members and
  keep `frontend/mobile` as a standalone npm/Expo app installed and built separately.
- Keep the API as one deployable NestJS application composed from modular domain
  packages and feature modules (unchanged from ADR 0001).

## Consequences

- Cross-cutting controls such as tenant isolation, auditing, observability, and auth
  remain centralized inside the backend application.
- Backend and frontend can install, build, and test independently, reducing
  cross-project coupling and lockfile churn.
- Dependency-security pins (`pnpm.overrides`) must be duplicated into both
  `backend/package.json` and `frontend/package.json`.
- Documentation, scripts, and CI that referenced `apps/*` or `packages/*` paths must
  use `backend/` and `frontend/<surface>` paths instead.
- ADR 0001 is superseded by this decision; its `apps/*` layout no longer reflects the
  repository.
