-- SEC (OWASP A01 / CWE-639): Enable PostgreSQL Row-Level Security on sensitive
-- employee-scoped child tables that carry NO companyId column and were therefore
-- skipped by the companyId-driven loop in 20260313013000_enable_postgres_tenant_rls.
--
-- These tables are tenant-scoped indirectly via employeeId (or, for
-- employee_salary_components, via employeeSalaryId -> employee_salaries.employeeId),
-- so DB RLS previously gave them NO protection — isolation rested entirely on the
-- app layer filtering by the employee's company in every query. This migration
-- resolves tenancy through the employee relationship so isolation also holds for any
-- direct/raw access path under the non-superuser hrms_app role.
--
-- Policy shape mirrors the standard tenant-isolation policy (FOR ALL, USING +
-- WITH CHECK):
--   * app.tenant_bypass = 'on'  -> system / bootstrap / background / super-admin: full access.
--   * otherwise: the row's owning employee MUST belong to the current company
--     (app.current_company_id). The EXISTS subquery resolves the company through the
--     employees table; because employees itself has FORCE RLS, this also double-checks
--     tenant scope. employeeId is indexed on every child table and employees.id is the
--     PK, so the check is index-driven.

-- Direct employeeId -> employees.companyId tables.
DO $$
DECLARE
  child_table_name text;
  child_policy_name text;
  child_tables text[] := ARRAY[
    'payslips',
    'employee_salaries',
    'employee_bank_accounts',
    'tax_declarations',
    'leave_requests'
  ];
BEGIN
  FOREACH child_table_name IN ARRAY child_tables
  LOOP
    -- Defensive: only act on tables that actually exist and carry an employeeId column.
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND c.table_name = child_table_name
        AND c.column_name = 'employeeId'
        AND t.table_type = 'BASE TABLE'
    ) THEN
      CONTINUE;
    END IF;

    child_policy_name := child_table_name || '_tenant_isolation';

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', child_table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', child_table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', child_policy_name, child_table_name);

    EXECUTE format(
      $policy$
      CREATE POLICY %I ON public.%I
        FOR ALL
        USING (
          current_setting('app.tenant_bypass', true) = 'on'
          OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.employees e
              WHERE e."id" = %I."employeeId"
                AND e."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
            )
          )
        )
        WITH CHECK (
          current_setting('app.tenant_bypass', true) = 'on'
          OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.employees e
              WHERE e."id" = %I."employeeId"
                AND e."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
            )
          )
        )
      $policy$,
      child_policy_name,
      child_table_name,
      child_table_name,
      child_table_name
    );
  END LOOP;
END $$;

-- employee_salary_components has no employeeId; resolve through
-- employeeSalaryId -> employee_salaries.employeeId -> employees.companyId.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.table_name = 'employee_salary_components'
      AND c.column_name = 'employeeSalaryId'
      AND t.table_type = 'BASE TABLE'
  ) THEN
    ALTER TABLE public.employee_salary_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.employee_salary_components FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "employee_salary_components_tenant_isolation" ON public.employee_salary_components;

    CREATE POLICY "employee_salary_components_tenant_isolation" ON public.employee_salary_components
      FOR ALL
      USING (
        current_setting('app.tenant_bypass', true) = 'on'
        OR (
          NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.employee_salaries es
            JOIN public.employees e ON e."id" = es."employeeId"
            WHERE es."id" = employee_salary_components."employeeSalaryId"
              AND e."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
      )
      WITH CHECK (
        current_setting('app.tenant_bypass', true) = 'on'
        OR (
          NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.employee_salaries es
            JOIN public.employees e ON e."id" = es."employeeId"
            WHERE es."id" = employee_salary_components."employeeSalaryId"
              AND e."companyId" = NULLIF(current_setting('app.current_company_id', true), '')
          )
        )
      );
  END IF;
END $$;

-- Ensure the least-privilege application role retains table DML access (RLS, not
-- GRANTs, provides the isolation). No-op if hrms_app is absent (e.g. dev).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      public.payslips,
      public.employee_salaries,
      public.employee_salary_components,
      public.employee_bank_accounts,
      public.tax_declarations,
      public.leave_requests
    TO hrms_app;
  END IF;
END $$;
