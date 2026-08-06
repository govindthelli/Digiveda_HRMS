CREATE TABLE "auth_mfa_challenges" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_mfa_challenges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "auth_mfa_challenges_userId_key" ON "auth_mfa_challenges"("userId");
CREATE INDEX "auth_mfa_challenges_expiresAt_idx" ON "auth_mfa_challenges"("expiresAt");

ALTER TABLE "auth_mfa_challenges"
ADD CONSTRAINT "auth_mfa_challenges_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
