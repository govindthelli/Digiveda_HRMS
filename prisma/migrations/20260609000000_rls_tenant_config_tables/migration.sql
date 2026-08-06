-- DATA-M37: Enable PostgreSQL Row-Level Security on the three tenant config tables
-- that received a "companyId" column in migration 20260608000000.
--
-- These tables existed (without companyId) when the global RLS migration
-- 20260313013000_enable_postgres_tenant_rls ran, so they were skipped by that
-- migration's companyId-driven loop and were left with NO row-level security.
-- Combined with their absence from the Prisma tenant allowlist, this left them
-- cross-tenant readable/writable. This migration adds the matching DB-enforced
-- policy so the isolation also holds for any direct/raw access path.
--
-- These tables are scoped OWN-OR-GLOBAL by design: companyId is NULLABLE and a
-- NULL row is a global/shared default that EVERY tenant is meant to see (e.g. a
-- built-in onboarding template, reward-catalog item, or wellness program). The
-- owning services deliberately query `OR: [{ companyId }, { companyId: null }]`,
-- so the DB policy must NOT hide the NULL rows (that is why these models are also
-- intentionally kept OUT of the strict Prisma allowlist in prisma-schema-metadata.ts).
-- Policy shape:
--   * app.tenant_bypass = 'on'  -> super-admin / system context: full access (the
--     only path that may create/own a global NULL-companyId row).
--   * READ (USING): a tenant session sees its OWN rows AND the global NULL rows.
--   * WRITE (WITH CHECK): a tenant session may only insert/update rows stamped with
--     its OWN companyId — it cannot create or mutate a global row.

DO $$
DECLARE
  tenant_table_name text;
  tenant_policy_name text;
  config_tables text[] := ARRAY[
    'onboarding_templates',
    'reward_catalog_items',
    'wellness_programs'
  ];
BEGIN
  FOREACH tenant_table_name IN ARRAY config_tables
  LOOP
    -- Defensive: only act on tables that actually exist and carry a companyId column.
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND c.table_name = tenant_table_name
        AND c.column_name = 'companyId'
        AND t.table_type = 'BASE TABLE'
    ) THEN
      CONTINUE;
    END IF;

    tenant_policy_name := tenant_table_name || '_tenant_isolation';

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tenant_table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tenant_table_name);
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      tenant_policy_name,
      tenant_table_name
    );

    EXECUTE format(
      $policy$
      CREATE POLICY %I ON public.%I
        FOR ALL
        USING (
          current_setting('app.tenant_bypass', true) = 'on'
          OR "companyId" IS NULL
          OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
        WITH CHECK (
          current_setting('app.tenant_bypass', true) = 'on'
          OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
      $policy$,
      tenant_policy_name,
      tenant_table_name
    );
  END LOOP;
END $$;
