-- Step 3: pay safeguard flag + ON_DUTY attendance status (additive).
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "bankFileGeneratedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'AttendanceStatus'
      AND e.enumlabel = 'ON_DUTY'
  ) THEN
    ALTER TYPE "AttendanceStatus" ADD VALUE 'ON_DUTY';
  END IF;
END $$;