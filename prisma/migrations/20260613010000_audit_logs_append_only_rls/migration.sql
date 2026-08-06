-- Audit-log RLS: append-only + tenant-scoped reads.
--
-- audit_logs received the generic `FOR ALL` tenant-isolation policy, which blocks
-- INSERTs that run outside a tenant transaction (system/bootstrap/background writes,
-- and the audit-trail middleware's dedicated-connection writes) under the
-- non-superuser application role. Audit logging must never be blocked: the row's
-- companyId is set from the trusted server context, rows are append-only, and the
-- failover path already handles true outages.
--
-- Replace the single FOR ALL policy with:
--   * a permissive INSERT policy (any insert by the app role is allowed),
--   * a tenant-scoped SELECT policy (a tenant only reads its own audit rows; the
--     system reads all via app.tenant_bypass),
--   * NO update/delete policy => updates/deletes are denied at the DB layer too,
--     complementing the application-level append-only audit middleware.

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_tenant_isolation" ON "audit_logs";
DROP POLICY IF EXISTS "audit_logs_insert" ON "audit_logs";
DROP POLICY IF EXISTS "audit_logs_select" ON "audit_logs";

CREATE POLICY "audit_logs_insert" ON "audit_logs"
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "audit_logs_select" ON "audit_logs"
  FOR SELECT
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );
