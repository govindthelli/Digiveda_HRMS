# Payroll approval matrix (Step 1 verification)

## Prerequisites

- PostgreSQL **localhost:5434**, database **hrms_db** (`backend/.env.local` via `run-with-env-local.cjs`).
- `pnpm dev` API running (default `http://127.0.0.1:3000`).
- Org users from `prisma/seed-org-hierarchy.ts` (`*@local.hrms`).
- Passwords: `SEED_SUPER_ADMIN_PASSWORD`, `SEED_HR_ADMIN_PASSWORD`, `SEED_ORG_PASSWORD` in `.env.local`.
- Salaries: `pnpm run seed:test-salaries` with `SEED_COMPANY_ID` (includes Karnataka PT slabs).
- **Do not** use payroll run ids `2cced686-...` or `3fd5e12a-...`.

## Run

```bash
cd backend
node scripts/run-with-env.mjs PAYROLL_MATRIX_E2E=1 NODE_ENV=test -- node run-with-env-local.cjs pnpm run test:payroll-matrix
```

Optional strict mode (fail CI on any matrix mismatch):

```bash
PAYROLL_MATRIX_STRICT=1 ...
```

## Outputs

- `test/output/payroll-approval-matrix-results.md` — table
- `test/output/payroll-approval-matrix-results.json`
- `test/postman/payroll-approval-matrix.postman_collection.json`

## Known blockers (not auto-fixed)

- `payroll.run.submit` / `payroll.run.verify` may be missing from `role_permissions` for HR_MANAGER / HR_ADMIN → `/submit` and `/hr-verify` return **403** until an additive migration seeds grants.
- `@Roles` for **process** is FINANCE_ADMIN + SUPER_ADMIN only (not HR_MANAGER).
- `@Roles` for **pay** includes HR_ADMIN but seed grants `payroll.run.pay` only to SUPER_ADMIN + FINANCE_ADMIN.