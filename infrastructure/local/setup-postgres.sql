-- Local (no-Docker) database bootstrap.
--
-- The Docker stack runs infrastructure/docker/init.sql automatically; a native Postgres
-- install does not, so run this once by hand or the API will not start. It creates the
-- same two roles the app requires:
--
--   hrms_user  owner  — runs `prisma migrate deploy` / seeds (DIRECT_URL)
--   hrms_app   runtime — the API connects as this (DATABASE_URL). It MUST be
--                        NOSUPERUSER / NOBYPASSRLS or PrismaService.assertDatabaseRole
--                        EnforcesRls() refuses to boot: a superuser silently bypasses
--                        every Row-Level Security tenant-isolation policy.
--
-- Run as a superuser (the `postgres` account created by the installer):
--   psql -U postgres -f setup-postgres.sql
--
-- Change both passwords below and mirror them into backend/.env.local.

\set owner_password 'LocalDevPostgresPassword2026'
\set app_password   'LocalDevAppRolePassword2026'

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
SELECT format('CREATE ROLE hrms_user LOGIN CREATEDB PASSWORD %L', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_user') \gexec

SELECT format(
  'CREATE ROLE hrms_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L',
  :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') \gexec

-- Re-assert on every run: these attributes are the RLS guarantee, not cosmetic.
ALTER ROLE hrms_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
SELECT format('ALTER ROLE hrms_app LOGIN PASSWORD %L', :'app_password') \gexec
SELECT format('ALTER ROLE hrms_user LOGIN PASSWORD %L', :'owner_password') \gexec

-- Operations outside a request scope (login lookup before the tenant is known, startup
-- bootstrap, background jobs) run with this default ON; TenantContextInterceptor sets it
-- LOCALLY to 'off' inside each authenticated request, which is where isolation is enforced.
ALTER ROLE hrms_app SET app.tenant_bypass = 'on';

-- ---------------------------------------------------------------------------
-- Database (owned by hrms_user so migrations and DEFAULT PRIVILEGES line up)
-- ---------------------------------------------------------------------------
SELECT 'CREATE DATABASE hrms_db OWNER hrms_user'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'hrms_db') \gexec

GRANT CONNECT, CREATE ON DATABASE hrms_db TO hrms_user;
GRANT CONNECT ON DATABASE hrms_db TO hrms_app;

\connect hrms_db

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

GRANT USAGE ON SCHEMA public TO hrms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hrms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hrms_app;

-- Tables do not exist yet (migrations run later), so grant on FUTURE objects created by
-- the owner. Without this the API connects fine and then gets permission-denied on every
-- query against anything a later migration adds.
ALTER DEFAULT PRIVILEGES FOR ROLE hrms_user IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hrms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hrms_user IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO hrms_app;

-- public schema must be owned by hrms_user so migrations can create objects in it
-- (Postgres 15+ revoked CREATE on public from PUBLIC).
ALTER SCHEMA public OWNER TO hrms_user;

\echo ''
\echo 'Verifying role attributes (hrms_app must be login=t, super=f, bypassrls=f):'
SELECT rolname, rolcanlogin AS login, rolsuper AS super, rolbypassrls AS bypassrls
FROM pg_roles WHERE rolname IN ('hrms_user', 'hrms_app') ORDER BY rolname;
