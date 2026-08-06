-- CreateEnum
CREATE TYPE "SalaryStructureType" AS ENUM ('CTC_BASED', 'GROSS_BASED', 'NET_BASED', 'GRADE_TEMPLATE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "PayrollCycleType" AS ENUM ('MONTHLY', 'BI_WEEKLY', 'WEEKLY', 'CUSTOM', 'OFF_CYCLE');

-- CreateEnum
CREATE TYPE "OffCyclePayrollType" AS ENUM ('BONUS_PAYOUT', 'ARREARS', 'FULL_AND_FINAL', 'ADVANCE_SALARY', 'OTHER');

-- CreateEnum
CREATE TYPE "DisbursementStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'CASH', 'CHEQUE');

-- CreateEnum
CREATE TYPE "ReimbursementTaxTreatment" AS ENUM ('TAXABLE', 'TAX_EXEMPT');

-- CreateEnum
CREATE TYPE "ReimbursementPayoutMode" AS ENUM ('PAYROLL', 'DIRECT');

-- CreateEnum
CREATE TYPE "PfRequestType" AS ENUM ('TRANSFER_FORM13', 'WITHDRAWAL_FORM19', 'ADVANCE_FORM31');

-- CreateEnum
CREATE TYPE "PfRequestStatus" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSED');

-- AlterEnum
ALTER TYPE "StatutoryFilingType" ADD VALUE IF NOT EXISTS 'ESI_HALF_YEARLY_RETURN';
ALTER TYPE "StatutoryFilingType" ADD VALUE IF NOT EXISTS 'PT_CHALLAN';

-- AlterEnum
ALTER TYPE "LoanType" ADD VALUE IF NOT EXISTS 'FESTIVAL_ADVANCE';
ALTER TYPE "LoanType" ADD VALUE IF NOT EXISTS 'MEDICAL_ADVANCE';

-- AlterEnum
ALTER TYPE "ReimbursementType" ADD VALUE IF NOT EXISTS 'UNIFORM';

-- AlterTable
ALTER TABLE "salary_structures"
ADD COLUMN "structureType" "SalaryStructureType" NOT NULL DEFAULT 'CUSTOM';

-- AlterTable
ALTER TABLE "payroll_runs"
ADD COLUMN "cycleType" "PayrollCycleType" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN "customCycleDays" INTEGER,
ADD COLUMN "offCycleType" "OffCyclePayrollType",
ADD COLUMN "manualCorrections" JSONB,
ADD COLUMN "exceptionSummary" JSONB,
ADD COLUMN "lockedAt" TIMESTAMP(3),
ADD COLUMN "releasedAt" TIMESTAMP(3),
ADD COLUMN "paymentConfirmationImportedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "payslips"
ADD COLUMN "templateCode" TEXT,
ADD COLUMN "languageCode" TEXT NOT NULL DEFAULT 'en-IN',
ADD COLUMN "disbursementStatus" "DisbursementStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "disbursementMethod" TEXT,
ADD COLUMN "disbursementReference" TEXT,
ADD COLUMN "disbursementFailureReason" TEXT,
ADD COLUMN "paymentConfirmedAt" TIMESTAMP(3),
ADD COLUMN "emailDeliveredAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "tax_declarations"
ADD COLUMN "section80EE_HomeLoanInterest" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "section80EEA_HomeLoanInterest" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "otherDeductions" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "otherIncomeSources" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "reimbursements"
ADD COLUMN "taxTreatment" "ReimbursementTaxTreatment" NOT NULL DEFAULT 'TAXABLE',
ADD COLUMN "payoutMode" "ReimbursementPayoutMode" NOT NULL DEFAULT 'PAYROLL',
ADD COLUMN "directPaymentReference" TEXT;

-- AlterTable
ALTER TABLE "full_and_final"
ADD COLUMN "reimbursementDue" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "payoutReference" TEXT,
ADD COLUMN "completedAt" TIMESTAMP(3);

-- Drop old monthly unique to allow weekly/bi-weekly/custom cycles
ALTER TABLE "payroll_runs" DROP CONSTRAINT IF EXISTS "payroll_runs_companyId_year_month_key";
DROP INDEX IF EXISTS "payroll_runs_companyId_year_month_key";

-- CreateTable
CREATE TABLE "payslip_templates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "languageCode" TEXT NOT NULL DEFAULT 'en-IN',
    "labels" JSONB,
    "layout" JSONB,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_statutory_profiles" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "pfNumber" TEXT,
    "uanNumber" TEXT,
    "esiIpNumber" TEXT,
    "ptRegistrationNumber" TEXT,
    "lwfRegistrationNumber" TEXT,
    "pfRegisteredAt" DATE,
    "esiRegisteredAt" DATE,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_statutory_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pf_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestType" "PfRequestType" NOT NULL,
    "status" "PfRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "formData" JSONB,
    "referenceNumber" TEXT,
    "comments" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pf_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_companyId_cycleType_payPeriodStart_payPeriodEnd_key"
ON "payroll_runs"("companyId", "cycleType", "payPeriodStart", "payPeriodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_templates_companyId_code_languageCode_key"
ON "payslip_templates"("companyId", "code", "languageCode");

-- CreateIndex
CREATE INDEX "payslip_templates_companyId_isActive_idx"
ON "payslip_templates"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "employee_statutory_profiles_employeeId_key"
ON "employee_statutory_profiles"("employeeId");

-- CreateIndex
CREATE INDEX "pf_requests_employeeId_status_idx"
ON "pf_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "pf_requests_requestType_status_idx"
ON "pf_requests"("requestType", "status");

-- AddForeignKey
ALTER TABLE "payslip_templates"
ADD CONSTRAINT "payslip_templates_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_statutory_profiles"
ADD CONSTRAINT "employee_statutory_profiles_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pf_requests"
ADD CONSTRAINT "pf_requests_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;