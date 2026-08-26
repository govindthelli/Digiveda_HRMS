# Local setup (backend + frontend folders only, no Docker)

For a machine that has been handed just the `backend/` and `frontend/` folders. Put them
side by side — the parent directory matters, see step 3:

```text
<workspace>/
  .env.local      <-- web app env (step 3b)
  backend/
  frontend/
```

## 1. Prerequisites

| | version | notes |
| --- | --- | --- |
| Node | 20.11.0 (`.nvmrc`) | `engines` requires >= 20 |
| PostgreSQL | 16 | [installer](https://www.postgresql.org/download/windows/); note the `postgres` superuser password |
| Redis | 7 | **required — you cannot log in without it.** See below. |

### Redis is not optional

The API boots without Redis, so it looks like it works — but `/auth/login`,
`/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/mfa` and
`/auth/sso` are rate-limited with `consistency: 'hard'`. When the limiter cannot reach
Redis, hard policies throw rather than degrade, and the guard returns:

```text
503  {"statusCode":503,"message":"Request throttling is temporarily unavailable"}
```

`/health` also reports `503 {"status":"degraded"}`. Only `soft` policies (the default
route policy, employee directory) fall back to in-memory counters.

Pick one on Windows:

- **[Memurai](https://www.memurai.com/get-memurai)** — native Windows Redis-compatible
  server, free Developer edition, installs as a service. Simplest.
- **WSL2** — `wsl --install`, then `sudo apt install redis-server && sudo service redis-server start`.
- **A single Docker container** (no compose file needed):
  `docker run -d --name hrms-redis -p 6379:6379 redis:7-alpine`

**A stock local Redis has no password.** `backend/.env.example` ships `REDIS_PASSWORD` set,
and sending AUTH to a server with no `requirepass` is an error. Either blank
`REDIS_PASSWORD=` in `.env.local`, or configure `requirepass` on the server to match.

Corepack ships with Node and provisions pnpm automatically from the `packageManager`
field — do not `npm i -g pnpm`.

## 2. Create the database and roles (once, as superuser)

Docker used to do this automatically via `infrastructure/docker/init.sql`. A native
install has no equivalent hook, so run it by hand:

```bash
psql -U postgres -f backend/infrastructure/local/setup-postgres.sql
```

It creates two roles, and both matter:

- **`hrms_user`** — owns the schema, used by `prisma migrate` and the seeds (`DIRECT_URL`).
- **`hrms_app`** — what the running API connects as (`DATABASE_URL`). Deliberately
  `NOSUPERUSER NOBYPASSRLS`. `PrismaService.assertDatabaseRoleEnforcesRls()` refuses to
  boot if this role can bypass Row-Level Security, because a superuser silently defeats
  every tenant-isolation policy in the schema.

The script is idempotent and prints the role attributes at the end. `hrms_app` must show
`login=t super=f bypassrls=f`.

> Skipping the `ALTER DEFAULT PRIVILEGES` statements it contains is the classic mistake:
> migrations and seeds both succeed, then the API fails at runtime with permission-denied,
> because `hrms_app` has no rights on tables the migrations created afterwards.

## 3. Environment files

Neither is in git — `.env.local` is gitignored.

### 3a. `backend/.env.local`

```bash
cp backend/.env.example backend/.env.local
```

Then edit:

| key | value | why |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://hrms_app:<app-pw>@localhost:5432/hrms_db?schema=public` | **5432**, not the 5433 the Docker stack published |
| `DIRECT_URL` | `postgresql://hrms_user:<owner-pw>@localhost:5432/hrms_db?schema=public` | migrations/seeds only |
| `POSTGRES_APP_PASSWORD` | same as in `DATABASE_URL` | |
| `REDIS_HOST` / `REDIS_PORT` | `localhost` / `6379` | must point at a **running** Redis — see the prerequisites |
| `REDIS_PASSWORD` | blank, unless the server sets `requirepass` | sending AUTH to a Redis with no password configured is an error |

Passwords must match what step 2 set.

`REDIS_HOST` is read through `getRequiredEnv`, so an empty value fails startup outright —
and a value pointing at nothing that is listening produces a `503` on every auth route.

### 3b. `<workspace>/.env.local` — one level ABOVE `frontend/`

```bash
cp frontend/.env.local.example .env.local     # from <workspace>, NOT from frontend/
```

`frontend/web/vite.config.ts` resolves its env dir as `path.resolve(__dirname, '../..')`,
which is the parent of `frontend/`. Put this file inside `frontend/` and it is silently
ignored: Vite starts fine, the app loads, and every API call 404s through an unconfigured
proxy.

## 4. Install

```bash
cd backend  && corepack pnpm install
cd ../frontend && corepack pnpm install     # one install covers web + admin
```

## 5. Schema and seed data

From `backend/`. `run-with-env-local.cjs` loads `.env.local` into the process — without it
nothing resolves.

```bash
node run-with-env-local.cjs npx prisma generate         # writes the typed client; touches no DB
node run-with-env-local.cjs npx prisma migrate deploy   # creates the tables
node run-with-env-local.cjs npx ts-node prisma/seed.ts               # roles, permissions, company, 2 admins
node run-with-env-local.cjs npx ts-node prisma/seed-org-hierarchy.ts # departments + 12 role logins
```

> Use `migrate deploy`, **never `migrate dev`**. `migrate dev` compares `schema.prisma`
> against a replayed shadow database and offers to author a *new* migration — it will
> prompt about a `grade_approval_limits` unique constraint. Answer No. The repo currently
> carries ~87 statements of cosmetic drift (mostly `updatedAt` defaults and index-name
> truncation from hand-written SQL), which only `migrate dev` looks at. `migrate deploy`
> just replays the committed migrations in order and is unaffected.

Both seeds are idempotent — safe to re-run.

## 6. Run

Two terminals:

```bash
# backend/
node run-with-env-local.cjs npx nest start --watch

# frontend/
corepack pnpm --filter @hrms/web dev
```

- Web — <http://localhost:5173>
- API — <http://localhost:3000/api/v1>
- Swagger — <http://localhost:3000/api/docs>

`--watch` recompiles on save but fully restarts rather than hot-reloading; the restart also
re-runs the access-control bootstrap that grants controller-derived permissions.

## 7. Verify

```bash
curl http://localhost:3000/api/v1/health          # {"status":"ok",...}
```

Then sign in at <http://localhost:5173>:

| email | password | role |
| --- | --- | --- |
| `admin@local.hrms` | `LocalAdminPass2026!` | Super Admin |
| `hr.admin@local.hrms` | `LocalHrAdminPass2026!` | HR Admin |
| `employee@local.hrms` | `HrmsDev@2026!` | Employee |

The org-hierarchy seed prints the full 12-account table, one per role.

## Troubleshooting

| symptom | cause |
| --- | --- |
| `credentials for 'hrms_user' are not valid` | step 2 not run, or password differs from `DIRECT_URL`. Postgres returns the same error for a missing role and a wrong password. |
| `Database 'hrms_db' does not exist` | step 2 not run (or only the roles part was). |
| `table 'permissions' does not exist` during seed | `migrate deploy` skipped — the seed only inserts rows. |
| permission denied on a table at runtime | the `ALTER DEFAULT PRIVILEGES` statements in step 2 were skipped. |
| app loads but every API call 404s | `.env.local` is inside `frontend/` instead of one level above it (step 3b). |
| `Missing VITE_DEV_PROXY_TARGET` at Vite startup | same file, not found at all. |
