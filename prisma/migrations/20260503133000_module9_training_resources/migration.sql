-- Module 9 training resource management:
-- Adds managed trainer and location catalogs, then links training sessions to those
-- catalogs while preserving existing denormalized trainer/location fields for history.

CREATE TABLE IF NOT EXISTS "training_locations" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "locationType" TEXT NOT NULL,
  "venue" TEXT,
  "meetingUrl" TEXT,
  "address" TEXT,
  "capacity" INTEGER,
  "notes" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_locations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "training_trainers" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT,
  "bio" TEXT,
  "expertise" JSONB,
  "phone" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_trainers_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "training_sessions"
  ADD COLUMN IF NOT EXISTS "locationId" TEXT,
  ADD COLUMN IF NOT EXISTS "trainerId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "training_locations_name_key" ON "training_locations"("name");
CREATE INDEX IF NOT EXISTS "training_locations_locationType_idx" ON "training_locations"("locationType");
CREATE INDEX IF NOT EXISTS "training_locations_isActive_idx" ON "training_locations"("isActive");

CREATE UNIQUE INDEX IF NOT EXISTS "training_trainers_email_key" ON "training_trainers"("email");
CREATE INDEX IF NOT EXISTS "training_trainers_isActive_idx" ON "training_trainers"("isActive");

CREATE INDEX IF NOT EXISTS "training_sessions_locationId_idx" ON "training_sessions"("locationId");
CREATE INDEX IF NOT EXISTS "training_sessions_trainerId_idx" ON "training_sessions"("trainerId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_sessions_locationId_fkey') THEN
    ALTER TABLE "training_sessions"
      ADD CONSTRAINT "training_sessions_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "training_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_sessions_trainerId_fkey') THEN
    ALTER TABLE "training_sessions"
      ADD CONSTRAINT "training_sessions_trainerId_fkey"
      FOREIGN KEY ("trainerId") REFERENCES "training_trainers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
