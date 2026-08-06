-- Module 25 password policy metadata
ALTER TABLE "users"
ADD COLUMN "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN "passwordHistory" JSONB;
