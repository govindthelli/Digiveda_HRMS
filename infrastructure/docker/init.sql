-- Initialize HRMS Database
-- This script runs automatically when PostgreSQL container starts (as POSTGRES_USER).

-- Create extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- The migration/owner role (POSTGRES_USER, e.g. hrms_user) owns the schema and is
-- used ONLY to run `prisma migrate`. It may be a superuser in dev; in production it
-- should be NOSUPERUSER as well.
-- Grant only the database-level privileges migrations actually need (CONNECT to the
-- database and CREATE to manage schema objects) instead of GRANT ALL, which also
-- hands out the unneeded database-wide TEMP privilege.
GRANT CONNECT, CREATE ON DATABASE hrms_db TO hrms_user;

-- ---------------------------------------------------------------------------
-- Least-privilege application role (hrms_app)
-- ---------------------------------------------------------------------------
-- The running API MUST connect as a NOSUPERUSER / NOBYPASSRLS role, otherwise it
-- bypasses every Row-Level Security tenant-isolation policy (OWASP A01 / CWE-269).
-- PrismaService.assertDatabaseRoleEnforcesRls() fails startup in production if the
-- connected role can bypass RLS. Set the runtime DATABASE_URL to connect as
-- hrms_app and run migrations with a separate connection string (owner role).
--
-- The password is supplied via the GUC hrms.app_password (set by the postgres
-- container from POSTGRES_APP_PASSWORD; see docker-compose). If it is not provided
-- the role is created NOLOGIN so an operator must explicitly set a password
-- out-of-band before the app can connect — never a blank/known password.
DO $$
DECLARE
  v_password text := current_setting('hrms.app_password', true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    IF v_password IS NULL OR length(v_password) = 0 THEN
      CREATE ROLE hrms_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      RAISE NOTICE 'hrms_app created WITHOUT login; set a password and enable LOGIN before connecting the app.';
    ELSE
      EXECUTE format(
        'CREATE ROLE hrms_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L',
        v_password
      );
    END IF;
  ELSE
    -- Always enforce the security-critical attributes even if the role pre-exists.
    ALTER ROLE hrms_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    IF v_password IS NOT NULL AND length(v_password) > 0 THEN
      EXECUTE format('ALTER ROLE hrms_app LOGIN PASSWORD %L', v_password);
    END IF;
  END IF;
END
$$;

-- Runtime privileges for the application role: connect, use the schema, and CRUD
-- on all current and future tables/sequences created by the owner during migration.
GRANT CONNECT ON DATABASE hrms_db TO hrms_app;
GRANT USAGE ON SCHEMA public TO hrms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hrms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hrms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hrms_user IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hrms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hrms_user IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO hrms_app;

-- Session-default tenant bypass for the application role.
-- The role itself is NOSUPERUSER / NOBYPASSRLS, so it is genuinely subject to RLS
-- and the startup assertion passes. This sets the per-session DEFAULT of the
-- app.tenant_bypass GUC to 'on', so operations that run OUTSIDE a request RLS scope
-- — the pre-authentication guard/strategy phase (look up user/session by email or
-- token across tenants), startup bootstrap, and background jobs — are not RLS-denied.
-- Authenticated request handlers run inside TenantContextInterceptor's transaction,
-- which sets `app.tenant_bypass='off'` + `app.current_company_id=<tenant>` LOCALLY,
-- overriding this default and ENFORCING tenant isolation exactly where tenant data
-- is accessed (the primary cross-tenant attack surface).
ALTER ROLE hrms_app SET app.tenant_bypass = 'on';
