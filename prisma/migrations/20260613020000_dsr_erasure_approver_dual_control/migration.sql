-- Persist the approving actor on a data subject request so that irreversible
-- ERASURE completion can be enforced as dual-control (four-eyes): the employee
-- who completes the erasure must differ from the employee who approved it.
ALTER TABLE "data_subject_requests" ADD COLUMN IF NOT EXISTS "approvedByEmployeeId" TEXT;
