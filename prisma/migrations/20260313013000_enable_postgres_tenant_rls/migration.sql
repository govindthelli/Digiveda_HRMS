DO $$
DECLARE
  tenant_table_name text;
  tenant_policy_name text;
BEGIN
  FOR tenant_table_name IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'companyId'
      AND c.table_name <> 'roles'
      AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name
  LOOP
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
