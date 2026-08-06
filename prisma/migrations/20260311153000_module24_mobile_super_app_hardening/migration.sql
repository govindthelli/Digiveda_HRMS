-- DropIndex
DROP INDEX "kb_article_feedback_articleId_idx";

-- DropIndex
DROP INDEX "kb_article_views_articleId_idx";

-- AlterTable
ALTER TABLE "refresh_tokens"
ADD COLUMN "deviceBindingId" TEXT,
ADD COLUMN "ipAddress" TEXT,
ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "platform" TEXT,
ADD COLUMN "sessionLabel" TEXT,
ADD COLUMN "userAgent" TEXT;

-- AlterTable
ALTER TABLE "users"
ADD COLUMN "mobilePreferences" JSONB;

-- CreateTable
CREATE TABLE "mobile_device_bindings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "platform" TEXT,
    "deviceName" TEXT,
    "deviceModel" TEXT,
    "appVersion" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remoteWipeRequestedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mobile_device_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mobile_device_bindings_userId_idx" ON "mobile_device_bindings"("userId");

-- CreateIndex
CREATE INDEX "mobile_device_bindings_isActive_idx" ON "mobile_device_bindings"("isActive");

-- CreateIndex
CREATE INDEX "mobile_device_bindings_remoteWipeRequestedAt_idx" ON "mobile_device_bindings"("remoteWipeRequestedAt");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_device_bindings_userId_installationId_key" ON "mobile_device_bindings"("userId", "installationId");

-- CreateIndex
CREATE INDEX "knowledge_base_article_feedback_companyId_articleId_idx" ON "knowledge_base_article_feedback"("companyId", "articleId");

-- CreateIndex
CREATE INDEX "knowledge_base_article_views_companyId_articleId_idx" ON "knowledge_base_article_views"("companyId", "articleId");

-- CreateIndex
CREATE INDEX "mobile_push_tokens_deviceBindingId_idx" ON "mobile_push_tokens"("deviceBindingId");

-- CreateIndex
CREATE INDEX "refresh_tokens_deviceBindingId_idx" ON "refresh_tokens"("deviceBindingId");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_isRevoked_expiresAt_idx" ON "refresh_tokens"("userId", "isRevoked", "expiresAt");

-- AddForeignKey
ALTER TABLE "refresh_tokens"
ADD CONSTRAINT "refresh_tokens_deviceBindingId_fkey"
FOREIGN KEY ("deviceBindingId") REFERENCES "mobile_device_bindings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_push_tokens"
ADD CONSTRAINT "mobile_push_tokens_deviceBindingId_fkey"
FOREIGN KEY ("deviceBindingId") REFERENCES "mobile_device_bindings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_device_bindings"
ADD CONSTRAINT "mobile_device_bindings_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "kb_article_feedback_companyId_idx"
RENAME TO "knowledge_base_article_feedback_companyId_idx";

-- RenameIndex
ALTER INDEX "kb_article_feedback_company_article_employee_key"
RENAME TO "knowledge_base_article_feedback_companyId_articleId_employe_key";

-- RenameIndex
ALTER INDEX "kb_article_feedback_employeeId_idx"
RENAME TO "knowledge_base_article_feedback_employeeId_idx";

-- RenameIndex
ALTER INDEX "kb_article_views_companyId_idx"
RENAME TO "knowledge_base_article_views_companyId_idx";

-- RenameIndex
ALTER INDEX "kb_article_views_company_article_employee_date_key"
RENAME TO "knowledge_base_article_views_companyId_articleId_employeeId_key";

-- RenameIndex
ALTER INDEX "kb_article_views_employeeId_idx"
RENAME TO "knowledge_base_article_views_employeeId_idx";

-- RenameIndex
ALTER INDEX "kb_article_views_viewDate_idx"
RENAME TO "knowledge_base_article_views_viewDate_idx";
