-- CreateEnum
CREATE TYPE "DepreciationMethod" AS ENUM ('SLM', 'WDV');

-- AlterEnum
ALTER TYPE "AssetLifecycleEventType" ADD VALUE 'DEPRECIATION_CALCULATED';

-- AlterTable: Add depreciation fields to assets
ALTER TABLE "assets" ADD COLUMN "depreciationMethod" "DepreciationMethod";
ALTER TABLE "assets" ADD COLUMN "salvageValue" DECIMAL(12,2);
ALTER TABLE "assets" ADD COLUMN "usefulLifeMonths" INTEGER;
ALTER TABLE "assets" ADD COLUMN "lastDepreciationDate" DATE;
ALTER TABLE "assets" ADD COLUMN "depreciationStartDate" DATE;

-- CreateIndex
CREATE INDEX "assets_depreciationMethod_idx" ON "assets"("depreciationMethod");

-- CreateTable
CREATE TABLE "asset_depreciation_entries" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "periodLabel" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "method" "DepreciationMethod" NOT NULL,
    "openingBookValue" DECIMAL(12,2) NOT NULL,
    "depreciationAmount" DECIMAL(12,2) NOT NULL,
    "closingBookValue" DECIMAL(12,2) NOT NULL,
    "accumulatedDepreciation" DECIMAL(12,2) NOT NULL,
    "rateApplied" DECIMAL(5,2) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_depreciation_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_depreciation_entries_assetId_periodLabel_key" ON "asset_depreciation_entries"("assetId", "periodLabel");

-- CreateIndex
CREATE INDEX "asset_depreciation_entries_assetId_idx" ON "asset_depreciation_entries"("assetId");

-- CreateIndex
CREATE INDEX "asset_depreciation_entries_periodStart_idx" ON "asset_depreciation_entries"("periodStart");

-- CreateIndex
CREATE INDEX "asset_depreciation_entries_periodEnd_idx" ON "asset_depreciation_entries"("periodEnd");

-- CreateIndex
CREATE INDEX "asset_depreciation_entries_assetId_periodStart_idx" ON "asset_depreciation_entries"("assetId", "periodStart");

-- AddForeignKey
ALTER TABLE "asset_depreciation_entries" ADD CONSTRAINT "asset_depreciation_entries_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
