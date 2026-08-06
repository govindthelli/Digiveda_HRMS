CREATE TABLE "statutory_rates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "category" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "statutory_rates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "statutory_rates_companyId_country_category_effectiveFrom_key"
    ON "statutory_rates"("companyId", "country", "category", "effectiveFrom");

CREATE INDEX "statutory_rates_companyId_country_category_isActive_idx"
    ON "statutory_rates"("companyId", "country", "category", "isActive");

CREATE INDEX "statutory_rates_category_effectiveFrom_idx"
    ON "statutory_rates"("category", "effectiveFrom");

ALTER TABLE "statutory_rates"
    ADD CONSTRAINT "statutory_rates_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
