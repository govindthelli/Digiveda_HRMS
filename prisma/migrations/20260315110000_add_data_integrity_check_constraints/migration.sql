DO $$
DECLARE
  invalid_count bigint;
BEGIN
  SELECT COUNT(*) INTO invalid_count
  FROM "grades"
  WHERE ("minSalary" IS NOT NULL AND "minSalary" < 0)
     OR ("maxSalary" IS NOT NULL AND "maxSalary" < 0)
     OR ("minSalary" IS NOT NULL AND "maxSalary" IS NOT NULL AND "maxSalary" < "minSalary");

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in grades violate salary bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "leave_requests"
  WHERE "toDate" < "fromDate"
     OR "totalDays" <= 0
     OR ("hours" IS NOT NULL AND ("hours" < 0.50 OR "hours" > 8.00));

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in leave_requests violate date or duration bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "overtime_requests"
  WHERE "plannedHours" <= 0
     OR "plannedHours" > 24
     OR ("actualHours" IS NOT NULL AND ("actualHours" < 0 OR "actualHours" > 24));

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in overtime_requests violate hour bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "loans"
  WHERE "amount" <= 0
     OR "interestRate" < 0
     OR "tenure" <= 0
     OR "emiAmount" < 0
     OR "totalRepaid" < 0
     OR "remainingAmount" < 0;

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in loans violate financial bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "reimbursements"
  WHERE "amount" <= 0
     OR ("approvedAmount" IS NOT NULL AND ("approvedAmount" < 0 OR "approvedAmount" > "amount"));

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in reimbursements violate amount bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "payslips"
  WHERE "grossEarnings" < 0
     OR "totalDeductions" < 0;

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in payslips violate amount bounds.',
      invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "expense_advances"
  WHERE "requestedAmount" <= 0
     OR ("approvedAmount" IS NOT NULL AND ("approvedAmount" < 0 OR "approvedAmount" > "requestedAmount"))
     OR ("disbursedAmount" IS NOT NULL AND ("disbursedAmount" < 0 OR "disbursedAmount" > COALESCE("approvedAmount", "requestedAmount")))
     OR "settledAmount" < 0
     OR "recoveredAmount" < 0
     OR "balanceAmount" < 0
     OR ("settledAmount" + "recoveredAmount") > COALESCE("disbursedAmount", 0);

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply integrity checks: % rows in expense_advances violate amount bounds.',
      invalid_count;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'grades_salary_bounds_chk'
      AND conrelid = 'grades'::regclass
  ) THEN
    ALTER TABLE "grades"
      ADD CONSTRAINT "grades_salary_bounds_chk"
      CHECK (
        ("minSalary" IS NULL OR "minSalary" >= 0)
        AND ("maxSalary" IS NULL OR "maxSalary" >= 0)
        AND ("minSalary" IS NULL OR "maxSalary" IS NULL OR "maxSalary" >= "minSalary")
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'leave_requests_date_range_chk'
      AND conrelid = 'leave_requests'::regclass
  ) THEN
    ALTER TABLE "leave_requests"
      ADD CONSTRAINT "leave_requests_date_range_chk"
      CHECK ("toDate" >= "fromDate");
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'leave_requests_total_days_chk'
      AND conrelid = 'leave_requests'::regclass
  ) THEN
    ALTER TABLE "leave_requests"
      ADD CONSTRAINT "leave_requests_total_days_chk"
      CHECK ("totalDays" > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'leave_requests_hours_chk'
      AND conrelid = 'leave_requests'::regclass
  ) THEN
    ALTER TABLE "leave_requests"
      ADD CONSTRAINT "leave_requests_hours_chk"
      CHECK ("hours" IS NULL OR ("hours" >= 0.50 AND "hours" <= 8.00));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'overtime_requests_planned_hours_chk'
      AND conrelid = 'overtime_requests'::regclass
  ) THEN
    ALTER TABLE "overtime_requests"
      ADD CONSTRAINT "overtime_requests_planned_hours_chk"
      CHECK ("plannedHours" > 0 AND "plannedHours" <= 24);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'overtime_requests_actual_hours_chk'
      AND conrelid = 'overtime_requests'::regclass
  ) THEN
    ALTER TABLE "overtime_requests"
      ADD CONSTRAINT "overtime_requests_actual_hours_chk"
      CHECK ("actualHours" IS NULL OR ("actualHours" >= 0 AND "actualHours" <= 24));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'loans_financial_bounds_chk'
      AND conrelid = 'loans'::regclass
  ) THEN
    ALTER TABLE "loans"
      ADD CONSTRAINT "loans_financial_bounds_chk"
      CHECK (
        "amount" > 0
        AND "interestRate" >= 0
        AND "tenure" > 0
        AND "emiAmount" >= 0
        AND "totalRepaid" >= 0
        AND "remainingAmount" >= 0
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'reimbursements_amount_bounds_chk'
      AND conrelid = 'reimbursements'::regclass
  ) THEN
    ALTER TABLE "reimbursements"
      ADD CONSTRAINT "reimbursements_amount_bounds_chk"
      CHECK (
        "amount" > 0
        AND ("approvedAmount" IS NULL OR ("approvedAmount" >= 0 AND "approvedAmount" <= "amount"))
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payslips_amount_bounds_chk'
      AND conrelid = 'payslips'::regclass
  ) THEN
    ALTER TABLE "payslips"
      ADD CONSTRAINT "payslips_amount_bounds_chk"
      CHECK ("grossEarnings" >= 0 AND "totalDeductions" >= 0);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'expense_advances_amount_bounds_chk'
      AND conrelid = 'expense_advances'::regclass
  ) THEN
    ALTER TABLE "expense_advances"
      ADD CONSTRAINT "expense_advances_amount_bounds_chk"
      CHECK (
        "requestedAmount" > 0
        AND ("approvedAmount" IS NULL OR ("approvedAmount" >= 0 AND "approvedAmount" <= "requestedAmount"))
        AND ("disbursedAmount" IS NULL OR ("disbursedAmount" >= 0 AND "disbursedAmount" <= COALESCE("approvedAmount", "requestedAmount")))
        AND "settledAmount" >= 0
        AND "recoveredAmount" >= 0
        AND "balanceAmount" >= 0
        AND ("settledAmount" + "recoveredAmount") <= COALESCE("disbursedAmount", 0)
      );
  END IF;
END $$;
