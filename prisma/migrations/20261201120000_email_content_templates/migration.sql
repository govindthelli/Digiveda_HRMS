-- Catalog of Handlebars email templates. Existing rows are not updated on re-run.
CREATE TABLE "email_content_templates" (
    "id" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "htmlContent" TEXT NOT NULL,
    "description" TEXT,
    "variables" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_content_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_content_templates_templateKey_key" ON "email_content_templates"("templateKey");

INSERT INTO "email_content_templates" (
    "id", "templateKey", "templateName", "subject", "htmlContent", "description", "variables", "isActive", "createdAt", "updatedAt"
) VALUES
(
    'a1b2c3d4-e5f6-7890-abcd-ef1234567801',
    'welcome',
    'Welcome',
    'Welcome to {companyName}!',
    '<p>Hi {{name}},</p><p>Your account at {{companyName}} is ready.</p><p>Email: {{email}}</p><p>Employee code: {{employeeCode}}</p>',
    'Matches the welcome.hbs file. The styled file is used while this row is inactive.',
    '["name","companyName","email","employeeCode"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'a1b2c3d4-e5f6-7890-abcd-ef1234567802',
    'password-reset',
    'Password reset',
    'Reset Your Password',
    '<p>Hi {{name}},</p><p>Use this link to reset your password: {{resetLink}}</p>',
    'Matches the password-reset.hbs file. The styled file is used while this row is inactive.',
    '["name","resetLink"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'a1b2c3d4-e5f6-7890-abcd-ef1234567803',
    'leave-approval',
    'Leave approval',
    'Leave Request Approved',
    '<p>Hi {{employeeName}},</p><p>Your {{leaveType}} leave from {{startDate}} to {{endDate}} was approved.</p>',
    'Matches the leave-approval.hbs file. The styled file is used while this row is inactive.',
    '["employeeName","leaveType","startDate","endDate"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'a1b2c3d4-e5f6-7890-abcd-ef1234567804',
    'interview-scheduled',
    'Interview scheduled',
    'Interview Invitation - {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Your interview for {{jobTitle}} is on {{interviewDate}} at {{interviewTime}}.</p><p>Interviewer: {{interviewerName}}</p>{{#if meetingLink}}<p>Meeting link: {{meetingLink}}</p>{{/if}}',
    'Recruitment passes these fields. It does not build the HTML.',
    '["candidateName","jobTitle","interviewDate","interviewTime","interviewerName"]',
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("templateKey") DO NOTHING;
