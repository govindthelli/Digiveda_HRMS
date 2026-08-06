ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS roles_tenant_isolation ON public.roles;

CREATE POLICY roles_tenant_isolation ON public.roles
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      "companyId" IS NULL
      AND "isSystem" = true
    )
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  );
