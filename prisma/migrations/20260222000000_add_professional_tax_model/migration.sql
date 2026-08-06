-- CreateTable
CREATE TABLE "professional_tax" (
    "id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "salaryFrom" DECIMAL(12,2) NOT NULL,
    "salaryTo" DECIMAL(12,2) NOT NULL,
    "monthlyTax" DECIMAL(10,2) NOT NULL,
    "annualTax" DECIMAL(10,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "professional_tax_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "professional_tax_state_isActive_idx" ON "professional_tax"("state", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "professional_tax_state_salaryFrom_salaryTo_effectiveFrom_key" ON "professional_tax"("state", "salaryFrom", "salaryTo", "effectiveFrom");
