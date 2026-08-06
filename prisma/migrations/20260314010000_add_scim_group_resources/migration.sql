CREATE TABLE "scim_groups" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scim_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "scim_group_members" (
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scim_group_members_pkey" PRIMARY KEY ("groupId","userId")
);

CREATE UNIQUE INDEX "scim_groups_companyId_externalId_key" ON "scim_groups"("companyId", "externalId");
CREATE INDEX "scim_groups_companyId_idx" ON "scim_groups"("companyId");
CREATE INDEX "scim_groups_companyId_displayName_idx" ON "scim_groups"("companyId", "displayName");
CREATE INDEX "scim_groups_externalId_idx" ON "scim_groups"("externalId");
CREATE INDEX "scim_group_members_companyId_idx" ON "scim_group_members"("companyId");
CREATE INDEX "scim_group_members_userId_idx" ON "scim_group_members"("userId");
CREATE INDEX "scim_group_members_companyId_userId_idx" ON "scim_group_members"("companyId", "userId");

ALTER TABLE "scim_group_members"
    ADD CONSTRAINT "scim_group_members_groupId_fkey"
    FOREIGN KEY ("groupId") REFERENCES "scim_groups"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "scim_group_members"
    ADD CONSTRAINT "scim_group_members_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public.scim_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scim_groups FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scim_groups_tenant_isolation ON public.scim_groups;

CREATE POLICY scim_groups_tenant_isolation ON public.scim_groups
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
  );

ALTER TABLE public.scim_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scim_group_members FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scim_group_members_tenant_isolation ON public.scim_group_members;

CREATE POLICY scim_group_members_tenant_isolation ON public.scim_group_members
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
  );
