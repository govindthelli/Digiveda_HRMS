-- Enforce at most one primary bank account and one current address per employee
-- at the database level (previously app-enforced only). A bug or concurrent write
-- could otherwise leave an employee with multiple primary/current rows. (F343)

CREATE UNIQUE INDEX IF NOT EXISTS "employee_bank_accounts_one_primary"
  ON "employee_bank_accounts"("employeeId")
  WHERE "isPrimary" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "employee_addresses_one_current"
  ON "employee_addresses"("employeeId")
  WHERE "isCurrent" = true;
