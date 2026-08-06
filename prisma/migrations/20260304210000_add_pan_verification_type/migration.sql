-- Ensure EmployeeVerificationType exists and includes PAN_VERIFICATION
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'EmployeeVerificationType'
  ) THEN
    CREATE TYPE "EmployeeVerificationType" AS ENUM (
      'FACE_MATCH',
      'AADHAR_UIDAI',
      'BANK_ACCOUNT',
      'ADDRESS',
      'PAN_VERIFICATION'
    );
  END IF;
END $$;

DO $$
BEGIN
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'PAN_VERIFICATION';
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;
