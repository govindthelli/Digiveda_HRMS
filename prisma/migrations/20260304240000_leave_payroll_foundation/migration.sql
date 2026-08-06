-- ============================================================
-- LEAVE & PAYROLL FOUNDATION (pre-module3/4/5 backfill)
-- Creates base tables/types referenced by later migrations.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'StatutoryFilingType'
  ) THEN
    CREATE TYPE "StatutoryFilingType" AS ENUM (
      'PF_ECR',
      'PF_CHALLAN',
      'ESI_CHALLAN',
      'PT_RETURN',
      'LWF_RETURN',
      'FORM24Q',
      'FORM16'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'LoanType'
  ) THEN
    CREATE TYPE "LoanType" AS ENUM (
      'SALARY_ADVANCE',
      'PERSONAL_LOAN',
      'EMERGENCY_LOAN',
      'TRAVEL_ADVANCE'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'ReimbursementType'
  ) THEN
    CREATE TYPE "ReimbursementType" AS ENUM (
      'TRAVEL',
      'MEDICAL',
      'MOBILE',
      'INTERNET',
      'FUEL',
      'FOOD',
      'BOOKS',
      'OTHER'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "leave_types" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "isPaid" BOOLEAN NOT NULL DEFAULT true,
  "annualQuota" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "leave_requests" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "fromDate" DATE NOT NULL,
  "toDate" DATE NOT NULL,
  "isHalfDay" BOOLEAN NOT NULL DEFAULT false,
  "halfDayPeriod" TEXT,
  "totalDays" DECIMAL(5,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "documentUrl" TEXT,
  "emergencyContact" TEXT,
  "coveringEmployeeId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "approverComments" TEXT,
  "compOffId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "leave_balances" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "openingBalance" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "accrued" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "carryForwarded" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "used" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "adjusted" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "currentBalance" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "holidays" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'PUBLIC',
  "description" TEXT,
  "isOptional" BOOLEAN NOT NULL DEFAULT false,
  "optionalLimit" INTEGER,
  "companyId" TEXT NOT NULL,
  "locationId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "comp_offs" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "earnedDate" DATE NOT NULL,
  "workReason" TEXT NOT NULL,
  "hoursWorked" DECIMAL(4,2),
  "expiryDate" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
  "utilizedAt" TIMESTAMP(3),
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "comp_offs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "salary_structures" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "gradeId" TEXT,
  "effectiveFrom" DATE NOT NULL,
  "effectiveTo" DATE,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "salary_structures_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "payroll_runs" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "payPeriodStart" DATE NOT NULL,
  "payPeriodEnd" DATE NOT NULL,
  "payDate" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "payslips" (
  "id" TEXT NOT NULL,
  "payrollRunId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "grossEarnings" DECIMAL(12,2) NOT NULL,
  "totalDeductions" DECIMAL(12,2) NOT NULL,
  "netPay" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "tax_declarations" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "financialYear" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tax_declarations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "reimbursements" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "type" "ReimbursementType" NOT NULL,
  "claimDate" DATE NOT NULL,
  "expenseDate" DATE NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "reimbursements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "full_and_final" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "lastWorkingDate" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'INITIATED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "full_and_final_pkey" PRIMARY KEY ("id")
);
