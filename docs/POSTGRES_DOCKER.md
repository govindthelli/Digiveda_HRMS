# Local Postgres (Docker)

## Roles

| Role | Purpose |
|------|---------|
| `hrms_user` | Cluster owner / migrations (`DIRECT_URL`) |
| `hrms_app` | Runtime app (`DATABASE_URL`) |

`DATABASE_URL` must use `hrms_app`. Never point runtime traffic at `hrms_user`.

## Compose env

- **Root** `.env` drives `docker compose` for `hrms_postgres` (`POSTGRES_USER`, `POSTGRES_DB`, passwords).
- **`backend/.env`** is loaded for the **api** service only, but if you `export` or `--env-file backend/.env` when running compose, it can recreate postgres with wrong `POSTGRES_USER=HRMS`. Keep `POSTGRES_USER=hrms_user` and `POSTGRES_DB=hrms_db` in backend env files.

## Healthcheck and sync script

- Healthcheck: `pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"` (container env).
- Start script `sync-postgres-password.sh` syncs password to `POSTGRES_PASSWORD_SYNC_ROLE` (default `hrms_user`).

After changing compose or the sync script, rebuild the postgres image and recreate the container:

```bash
docker compose build postgres
docker compose up -d --no-deps --no-build postgres
```

Run compose from the **repo root** without stray `POSTGRES_USER` in the shell (`env | findstr POSTGRES` on Windows).

## Log noise: `role "HRMS" does not exist`

| Interval | Source |
|----------|--------|
| ~1s | `sync-postgres-password.sh` retry loop (`psql --username=$POSTGRES_USER`) when `POSTGRES_USER` is wrong |
| 10s | Docker healthcheck (`pg_isready`; does not require the role to exist, but wrong `-U` still appears in some setups) |

## Restarts during heavy tests (e.g. payroll matrix e2e)

Likely causes on the dev postgres image:

1. **Sync script exit** — wrong `POSTGRES_USER` → 90 failed attempts → container exit → `restart: unless-stopped` (~90s cycle). Unclean shutdown → recovery on every start. **Fix:** correct env + `POSTGRES_PASSWORD_SYNC_ROLE=hrms_user`.
2. **`max_connections = 200`** — matrix e2e opens many HTTP clients; Prisma pools (`connection_limit` in `DATABASE_URL`) × parallel work can exhaust connections. **Mitigate:** lower test parallelism, raise `max_connections` in `sync-postgres-password.sh` generated config (requires image rebuild), or use a single shared Prisma client in tests.
3. **Memory (OOM)** — `shared_buffers = 256MB` + `work_mem = 16MB` per sort/hash; many concurrent queries during matrix can push Docker Desktop memory limit and kill postgres. **Mitigate:** increase Docker memory, reduce `work_mem`, or run matrix with `--runInBand` (already default).
4. **Restart policy** — `unless-stopped` amplifies any startup failure into a visible loop.

Check: `docker inspect hrms_postgres --format '{{.State.OOMKilled}}'`, `docker logs hrms_postgres --tail 50`, and Postgres `too many connections` in logs.