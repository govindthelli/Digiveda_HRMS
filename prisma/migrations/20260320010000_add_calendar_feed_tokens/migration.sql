-- CreateEnum
CREATE TYPE "CalendarFeedType" AS ENUM ('MY_LEAVES', 'TEAM_LEAVES', 'HOLIDAYS', 'SHIFTS', 'ALL');

-- CreateTable
CREATE TABLE "calendar_feed_tokens" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "feedType" "CalendarFeedType" NOT NULL,
    "label" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastAccessedAt" TIMESTAMP(3),
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_feed_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "calendar_feed_tokens_tokenHash_key" ON "calendar_feed_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "calendar_feed_tokens_employeeId_idx" ON "calendar_feed_tokens"("employeeId");

-- CreateIndex
CREATE INDEX "calendar_feed_tokens_companyId_idx" ON "calendar_feed_tokens"("companyId");

-- CreateIndex
CREATE INDEX "calendar_feed_tokens_tokenHash_idx" ON "calendar_feed_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "calendar_feed_tokens_feedType_idx" ON "calendar_feed_tokens"("feedType");

-- CreateIndex
CREATE INDEX "calendar_feed_tokens_employeeId_feedType_idx" ON "calendar_feed_tokens"("employeeId", "feedType");

-- AddForeignKey
ALTER TABLE "calendar_feed_tokens" ADD CONSTRAINT "calendar_feed_tokens_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_feed_tokens" ADD CONSTRAINT "calendar_feed_tokens_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
