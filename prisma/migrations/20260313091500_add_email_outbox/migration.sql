CREATE TYPE "EmailOutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRY', 'SENT', 'FAILED');

CREATE TABLE "email_outbox_jobs" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "subject" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "EmailOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  "lastAttemptAt" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3),
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "sentAt" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_outbox_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "email_outbox_jobs_status_nextAttemptAt_idx"
  ON "email_outbox_jobs"("status", "nextAttemptAt");
CREATE INDEX "email_outbox_jobs_createdAt_idx"
  ON "email_outbox_jobs"("createdAt");
CREATE INDEX "email_outbox_jobs_companyId_idx"
  ON "email_outbox_jobs"("companyId");
