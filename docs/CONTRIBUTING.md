# Contributing

## Scope

This repository contains the HRMS Ultimate Enterprise monorepo:

- `backend/` for the NestJS backend
- `frontend/web` for the React web app
- `frontend/admin` for the admin surface
- `frontend/mobile` for the Expo mobile app
- `backend/infrastructure` for deployment assets
- `backend/docs` for operational, security, and architecture guidance

Contributions must preserve production-hardening work already present in the codebase. Changes that weaken security, tenant isolation, auditability, migration safety, or test coverage should not be merged.

## Prerequisites

- Node.js `>=20`
- pnpm `>=8`
- PostgreSQL
- Redis
- Docker Desktop for containerized verification when required

Install dependencies from the repository root:

```bash
corepack pnpm install
```

## Branching And Commits

- Create a focused branch for each change.
- Keep changes small enough to review safely.
- Use Conventional Commits:
  - `feat:`
  - `fix:`
  - `docs:`
  - `refactor:`
  - `test:`
  - `chore:`
  - `perf:`
  - `security:`

## Required Before Opening A Pull Request

Run the relevant checks from the repository root.

General validation:

```bash
corepack pnpm validate:repo-docs
corepack pnpm validate:runtime-config
corepack pnpm format:check
```

Application build and type safety:

```bash
corepack pnpm build
corepack pnpm typecheck:api
corepack pnpm typecheck:mobile
```

Core automated tests:

```bash
corepack pnpm test
corepack pnpm test:e2e:api
corepack pnpm test:e2e:web
corepack pnpm test:contract
corepack pnpm test:chaos
```

If your change touches Prisma schema or migrations:

```bash
corepack pnpm db:generate
corepack pnpm db:migrate
```

If your change affects deployment assets:

```bash
node ./scripts/validate-repo-docs.mjs
```

## Database Change Rules

- Never rewrite applied migration history.
- Add a new migration for every schema change.
- Make migrations backward compatible unless the release process explicitly allows otherwise.
- Validate migrations against a real PostgreSQL instance before requesting review.
- Preserve tenant isolation, soft-delete semantics, audit columns, and encryption paths when changing data models.

## Security And Privacy Rules

- Do not commit secrets, tokens, kubeconfigs, or real credentials.
- Do not add mock production APIs, fake tenant data paths, or insecure bypasses.
- Do not disable authentication, authorization, audit logging, or encryption to “simplify” development.
- Route vulnerability reports and sensitive findings through the process documented in [SECURITY.md](./SECURITY.md).

## Testing Expectations

- Add or update tests for every behavioral change.
- Prefer real-path validation over mocks when the repository already has integration, contract, browser, or chaos coverage for that surface.
- Keep coverage and CI thresholds aligned with repository configuration.
- For frontend changes, preserve accessibility, locale-awareness, and response-shape hardening.

## Documentation Expectations

Update documentation when you change:

- runtime configuration
- deployment behavior
- operator workflows
- public or internal APIs
- security posture
- developer workflow

At minimum, update the affected files under `docs/` and any root documents referenced by the change.

## Pull Request Checklist

- Summary explains the problem and the concrete fix.
- Tests and validation commands are listed.
- Migration impact is documented if schema changed.
- Breaking changes are called out explicitly.
- Rollback or operational considerations are included for deployment-sensitive changes.

## Review Standard

Every contribution is expected to be production-minded:

- secure by default
- deterministic
- tenant-safe
- migration-safe
- observable
- test-backed
- documented
