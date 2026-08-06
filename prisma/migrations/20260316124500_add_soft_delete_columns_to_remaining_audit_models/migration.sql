ALTER TABLE "attendances"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "leave_requests"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "payslips"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "job_applications"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "resignations"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "employee_education"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "employee_experience"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "attendances_deletedAt_idx" ON "attendances"("deletedAt");
CREATE INDEX IF NOT EXISTS "attendances_employeeId_deletedAt_idx" ON "attendances"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "leave_requests_deletedAt_idx" ON "leave_requests"("deletedAt");
CREATE INDEX IF NOT EXISTS "leave_requests_employeeId_deletedAt_idx" ON "leave_requests"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "payslips_deletedAt_idx" ON "payslips"("deletedAt");
CREATE INDEX IF NOT EXISTS "payslips_employeeId_deletedAt_idx" ON "payslips"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "loans_deletedAt_idx" ON "loans"("deletedAt");
CREATE INDEX IF NOT EXISTS "loans_employeeId_deletedAt_idx" ON "loans"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "job_applications_deletedAt_idx" ON "job_applications"("deletedAt");
CREATE INDEX IF NOT EXISTS "job_applications_candidateId_deletedAt_idx" ON "job_applications"("candidateId", "deletedAt");
CREATE INDEX IF NOT EXISTS "job_applications_requisitionId_deletedAt_idx" ON "job_applications"("requisitionId", "deletedAt");

CREATE INDEX IF NOT EXISTS "resignations_deletedAt_idx" ON "resignations"("deletedAt");
CREATE INDEX IF NOT EXISTS "resignations_employeeId_deletedAt_idx" ON "resignations"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "employee_education_deletedAt_idx" ON "employee_education"("deletedAt");
CREATE INDEX IF NOT EXISTS "employee_education_employeeId_deletedAt_idx" ON "employee_education"("employeeId", "deletedAt");

CREATE INDEX IF NOT EXISTS "employee_experience_deletedAt_idx" ON "employee_experience"("deletedAt");
CREATE INDEX IF NOT EXISTS "employee_experience_employeeId_deletedAt_idx" ON "employee_experience"("employeeId", "deletedAt");
