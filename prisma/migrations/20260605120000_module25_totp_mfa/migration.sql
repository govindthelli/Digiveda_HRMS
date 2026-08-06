-- Module 25.1: per-user TOTP (authenticator app) MFA enrollment
ALTER TABLE "users" ADD COLUMN "totpEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "totpSecret" TEXT;
ALTER TABLE "users" ADD COLUMN "totpPendingSecret" TEXT;
ALTER TABLE "users" ADD COLUMN "totpEnrolledAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "totpRecoveryCodes" JSONB;
