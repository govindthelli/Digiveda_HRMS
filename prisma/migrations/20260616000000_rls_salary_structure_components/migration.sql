-- SEC (OWASP A01 / CWE-639): Enable PostgreSQL Row-Level Security on
-- salary_structure_components, a tenant-scoped CHILD table that carries NO companyId
-- column and was therefore skipped by the companyId-driven loop in
-- 20260313013000_enable_postgres_tenant_rls. Unlike its parents salary_structures and
-- salary_components (both FORCE RLS), this child table had RLS DISABLED
-- (pg_class.relrowsecurity = 'f') and is not in the Prisma tenant-isolation middleware
-- model set, so a direct composite-key access path (structureId_componentId) bypassed
-- every other tenant control. Confirmed live: a tenant-bound SUPER_ADMIN could DELETE
-- another tenant's structure component by id. The service layer now gates the mutating
-- paths behind the RLS-protected parent (SalaryStructuresService.removeComponentFromStructure
-- / updateStructureComponent call findStructureById first); this migration adds the
-- defence-in-depth DB layer so isolation also holds for any direct/raw access path under
-- the non-superuser hrms_app role.
--
-- Policy shape mirrors employee_salary_components in
-- 20260613040000_rls_employee_scoped_child_tables: tenancy is resolved through the parent
-- structureId -> salary_structures.companyId. Because salary_structures itself has FORCE
-- RLS, the EXISTS subquery also double-checks tenant scope. structureId is part of the
-- composite PK (structureId, componentId) and salary_structures.id is the PK, so the check
-- is index-driven.
--   * app.tenant_bypass = 'on'  -> system / bootstrap / background / platform super-admin: full access.
--   * otherwise: the row's owning structure MUST belong to the current company
--     (app.current_company_id).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.table_name = 'salary_structure_components'
      AND c.column_name = 'structureId'
      AND t.table_type = 'BASE TABLE'
  ) THEN
    ALTER TABLE public.salary_structure_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.salary_structure_components FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "salary_structure_components_tenant_isolation" ON public.salary_structure_components;

    CREATE POLICY "salary_structure_components_tenant_isolation" ON public.salary_structure_components
      FOR ALL
      USING (
        current_setting('app.tenant_bypass', true) = 'on'
        OR (
          NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.salary_structures ss
            WHERE ss."id" = salary_structure_components."structureId"
              AND ss."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
      )
      WITH CHECK (
        current_setting('app.tenant_bypass', true) = 'on'
        OR (
          NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.salary_structures ss
            WHERE ss."id" = salary_structure_components."structureId"
              AND ss."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
      );
  END IF;
END $$;

-- Ensure the least-privilege application role retains table DML access (RLS, not GRANTs,
-- provides the isolation). No-op if hrms_app is absent (e.g. some dev setups).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.salary_structure_components TO hrms_app;
  END IF;
END $$;
