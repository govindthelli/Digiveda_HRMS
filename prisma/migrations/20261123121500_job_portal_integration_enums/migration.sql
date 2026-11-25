-- Additive enum values for job-portal integration catalog entries.
ALTER TYPE "IntegrationCategory" ADD VALUE IF NOT EXISTS 'JOB_PORTAL';
ALTER TYPE "IntegrationProvider" ADD VALUE IF NOT EXISTS 'LINKEDIN';
ALTER TYPE "IntegrationProvider" ADD VALUE IF NOT EXISTS 'ZWAYAM_AMPLIFY';
