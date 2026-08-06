-- CreateTable
CREATE TABLE "kb_search_logs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT,
    "query" TEXT NOT NULL,
    "normalizedQuery" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'kb_search',
    "resultsCount" INTEGER NOT NULL DEFAULT 0,
    "resultArticleIds" JSONB,
    "clickedArticleId" TEXT,
    "searchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kb_search_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "kb_search_logs_companyId_idx" ON "kb_search_logs"("companyId");

-- CreateIndex
CREATE INDEX "kb_search_logs_companyId_normalizedQuery_idx" ON "kb_search_logs"("companyId", "normalizedQuery");

-- CreateIndex
CREATE INDEX "kb_search_logs_companyId_resultsCount_idx" ON "kb_search_logs"("companyId", "resultsCount");

-- CreateIndex
CREATE INDEX "kb_search_logs_searchedAt_idx" ON "kb_search_logs"("searchedAt");

-- CreateIndex
CREATE INDEX "kb_search_logs_normalizedQuery_idx" ON "kb_search_logs"("normalizedQuery");

-- AddForeignKey
ALTER TABLE "kb_search_logs" ADD CONSTRAINT "kb_search_logs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_search_logs" ADD CONSTRAINT "kb_search_logs_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
