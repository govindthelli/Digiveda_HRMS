ALTER TABLE "payslip_templates" ALTER COLUMN "languageCode" SET DEFAULT 'en-US';
ALTER TABLE "payslips" ALTER COLUMN "languageCode" SET DEFAULT 'en-US';
ALTER TABLE "letter_templates" ALTER COLUMN "language" SET DEFAULT 'en-US';
ALTER TABLE "generated_letters" ALTER COLUMN "language" SET DEFAULT 'en-US';
ALTER TABLE "document_form_templates" ALTER COLUMN "language" SET DEFAULT 'en-US';
