-- Audit 2026-06-08 deferred-item closure: TOTP replay protection + tenant ownership
-- for previously-global config/catalog tables. All columns are nullable and additive
-- (zero backfill required): existing rows keep NULL, which for the config tables means
-- "legacy/global" (visible to every company) and is handled by the service layer's
-- own-or-global scoping. Apply with `prisma migrate deploy`.

-- TOTP replay protection: highest RFC-6238 time-step already consumed, per user.
ALTER TABLE "users" ADD COLUMN "lastTotpStep" INTEGER;

-- Tenant ownership for onboarding templates (NULL = legacy/global).
ALTER TABLE "onboarding_templates" ADD COLUMN "companyId" TEXT;
CREATE INDEX "onboarding_templates_companyId_idx" ON "onboarding_templates"("companyId");

-- Tenant ownership for reward catalog items (NULL = legacy/global).
ALTER TABLE "reward_catalog_items" ADD COLUMN "companyId" TEXT;
CREATE INDEX "reward_catalog_items_companyId_idx" ON "reward_catalog_items"("companyId");

-- Tenant ownership for wellness programs (NULL = legacy/global).
ALTER TABLE "wellness_programs" ADD COLUMN "companyId" TEXT;
CREATE INDEX "wellness_programs_companyId_idx" ON "wellness_programs"("companyId");
