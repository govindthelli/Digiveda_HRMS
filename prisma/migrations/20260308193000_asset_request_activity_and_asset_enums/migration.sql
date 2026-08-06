-- CreateEnum
CREATE TYPE "AssetRequestActivityType" AS ENUM ('CREATED', 'APPROVED', 'REJECTED', 'FULFILLED', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AssetRequestUrgency" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED', 'NEEDS_REPAIR', 'LOST');

-- AlterTable
ALTER TABLE "assets"
ALTER COLUMN "condition" TYPE "AssetCondition"
USING CASE
  WHEN "condition" IS NULL THEN NULL
  ELSE "condition"::"AssetCondition"
END;

-- AlterTable
ALTER TABLE "asset_allocations"
ALTER COLUMN "returnCondition" TYPE "AssetCondition"
USING CASE
  WHEN "returnCondition" IS NULL THEN NULL
  ELSE "returnCondition"::"AssetCondition"
END;

-- AlterTable
ALTER TABLE "asset_requests"
ALTER COLUMN "urgency" DROP DEFAULT,
ALTER COLUMN "urgency" TYPE "AssetRequestUrgency"
USING CASE
  WHEN "urgency" IS NULL OR BTRIM("urgency") = '' THEN 'NORMAL'::"AssetRequestUrgency"
  ELSE UPPER("urgency")::"AssetRequestUrgency"
END,
ALTER COLUMN "urgency" SET DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE "asset_maintenance_requests"
ALTER COLUMN "conditionBefore" TYPE "AssetCondition"
USING CASE
  WHEN "conditionBefore" IS NULL THEN NULL
  ELSE "conditionBefore"::"AssetCondition"
END,
ALTER COLUMN "conditionAfter" TYPE "AssetCondition"
USING CASE
  WHEN "conditionAfter" IS NULL THEN NULL
  ELSE "conditionAfter"::"AssetCondition"
END;

-- CreateTable
CREATE TABLE "asset_request_activities" (
    "id" TEXT NOT NULL,
    "assetRequestId" TEXT NOT NULL,
    "actorEmployeeId" TEXT,
    "activityType" "AssetRequestActivityType" NOT NULL,
    "notes" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_request_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_request_activities_assetRequestId_idx" ON "asset_request_activities"("assetRequestId");

-- CreateIndex
CREATE INDEX "asset_request_activities_actorEmployeeId_idx" ON "asset_request_activities"("actorEmployeeId");

-- CreateIndex
CREATE INDEX "asset_request_activities_assetRequestId_createdAt_idx" ON "asset_request_activities"("assetRequestId", "createdAt");

-- CreateIndex
CREATE INDEX "asset_requests_fulfilledAssetId_idx" ON "asset_requests"("fulfilledAssetId");

-- AddForeignKey
ALTER TABLE "asset_requests"
ADD CONSTRAINT "asset_requests_fulfilledAssetId_fkey"
FOREIGN KEY ("fulfilledAssetId") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_request_activities"
ADD CONSTRAINT "asset_request_activities_assetRequestId_fkey"
FOREIGN KEY ("assetRequestId") REFERENCES "asset_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_request_activities"
ADD CONSTRAINT "asset_request_activities_actorEmployeeId_fkey"
FOREIGN KEY ("actorEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
