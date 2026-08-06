-- Module 10 engagement gap closure:
-- Adds a reusable Survey Question Bank, multilingual question translations, and persisted
-- Wellness health-tracking metrics. All additive and idempotent.

-- 1. Survey question multilingual + bank provenance columns -------------------
ALTER TABLE "survey_questions"
  ADD COLUMN IF NOT EXISTS "translations" JSONB,
  ADD COLUMN IF NOT EXISTS "bankItemId" TEXT;

-- 2. Survey question bank -----------------------------------------------------
CREATE TABLE IF NOT EXISTS "survey_question_bank_items" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "questionText" TEXT NOT NULL,
  "questionType" "QuestionType" NOT NULL,
  "options" JSONB,
  "category" TEXT,
  "tags" JSONB,
  "translations" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "survey_question_bank_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "survey_question_bank_items_companyId_idx" ON "survey_question_bank_items"("companyId");
CREATE INDEX IF NOT EXISTS "survey_question_bank_items_category_idx" ON "survey_question_bank_items"("category");
CREATE INDEX IF NOT EXISTS "survey_question_bank_items_isActive_idx" ON "survey_question_bank_items"("isActive");

-- 3. Wellness health metrics --------------------------------------------------
CREATE TABLE IF NOT EXISTS "wellness_health_metrics" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "metricType" TEXT NOT NULL,
  "value" DOUBLE PRECISION NOT NULL,
  "unit" TEXT,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "source" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wellness_health_metrics_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wellness_health_metrics_employeeId_idx" ON "wellness_health_metrics"("employeeId");
CREATE INDEX IF NOT EXISTS "wellness_health_metrics_employeeId_metricType_idx" ON "wellness_health_metrics"("employeeId", "metricType");
CREATE INDEX IF NOT EXISTS "wellness_health_metrics_recordedAt_idx" ON "wellness_health_metrics"("recordedAt");
