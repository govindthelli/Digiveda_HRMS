DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'ONELOGIN';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'OAUTH2_GENERIC';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'SMTP';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'MSG91';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'FCM';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'APNS';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'MICROSOFT_365';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'CONFLUENCE';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'NOTION';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'NETSUITE';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'CUSTOM_ERP';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'ZKTECO';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'BIOMAX';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'HID_ACCESS';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'CUSTOM_BIOMETRIC';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'AUTHBRIDGE';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'SPRINGVERIFY';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'FIRST_ADVANTAGE';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'HIRERIGHT';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'IDFY';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'HDFC_BANK';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'ICICI_BANK';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'SBI_BANK';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'AXIS_BANK';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'CUSTOM_BANK';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'NEFT_RTGS_IMPS';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'SWIFT';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'EPFO';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'ESIC';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'INCOME_TAX';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'GST';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "IntegrationProvider" ADD VALUE 'MCA';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ApiEnvironment" AS ENUM ('SANDBOX', 'PRODUCTION');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "api_keys"
ADD COLUMN IF NOT EXISTS "environment" "ApiEnvironment" NOT NULL DEFAULT 'PRODUCTION';

CREATE INDEX IF NOT EXISTS "api_keys_companyId_environment_idx"
ON "api_keys"("companyId", "environment");

CREATE INDEX IF NOT EXISTS "api_keys_environment_idx"
ON "api_keys"("environment");
