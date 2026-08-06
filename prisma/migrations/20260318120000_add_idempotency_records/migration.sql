CREATE TYPE "IdempotencyRecordState" AS ENUM ('IN_PROGRESS', 'COMPLETED');

CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "routeKey" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "state" "IdempotencyRecordState" NOT NULL DEFAULT 'IN_PROGRESS',
    "statusCode" INTEGER,
    "responseBody" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "idempotency_records_actorKey_method_routeKey_idempotencyKey_key"
ON "idempotency_records"("actorKey", "method", "routeKey", "idempotencyKey");

CREATE INDEX "idempotency_records_expiresAt_idx" ON "idempotency_records"("expiresAt");
