ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "failedLoginAttempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastFailedLoginAt" timestamp(3),
  ADD COLUMN IF NOT EXISTS "lockedUntil" timestamp(3);

CREATE INDEX IF NOT EXISTS "users_lockedUntil_idx" ON public.users("lockedUntil");
