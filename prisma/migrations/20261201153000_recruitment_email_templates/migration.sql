INSERT INTO "email_content_templates" (
    "id", "templateKey", "templateName", "subject", "htmlContent", "description", "variables", "isActive", "createdAt", "updatedAt"
) VALUES
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567811',
    'application-received',
    'Application received',
    'Application received: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>We received your application for {{jobTitle}}.</p>',
    'Sent after an application is stored. Inactive rows use the file template.',
    '["candidateName","jobTitle"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567812',
    'interview-rescheduled',
    'Interview rescheduled',
    'Interview rescheduled: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Your interview for {{jobTitle}} is now {{interviewDate}} at {{interviewTime}} with {{interviewerName}}.</p>',
    'Uses the updated interview time. Inactive rows use the file template.',
    '["candidateName","jobTitle","interviewDate","interviewTime","interviewerName"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567813',
    'interview-cancelled',
    'Interview cancelled',
    'Interview cancelled: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Your interview for {{jobTitle}} on {{interviewDate}} with {{interviewerName}} has been cancelled.</p>',
    'Sent only after the interview status is cancelled.',
    '["candidateName","jobTitle","interviewDate","interviewerName"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567814',
    'interview-reminder',
    'Interview reminder',
    'Interview reminder: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Reminder: {{jobTitle}} on {{interviewDate}} at {{interviewTime}} with {{interviewerName}}.</p>',
    'Automatic reminders use INTERVIEW_REMINDER_HOURS. Inactive rows use the file template.',
    '["candidateName","jobTitle","interviewDate","interviewTime","interviewerName"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567815',
    'offer-released',
    'Offer released',
    'Offer released: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Your offer for {{jobTitle}} is released. Joining date: {{joiningDate}}.</p>',
    'The approved offer letter PDF is attached by the offer service.',
    '["candidateName","jobTitle","joiningDate"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'b1b2c3d4-e5f6-7890-abcd-ef1234567816',
    'offer-accepted',
    'Offer accepted',
    'Offer accepted: {jobTitle}',
    '<p>Hello {{candidateName}},</p><p>Your acceptance for {{jobTitle}} is recorded. Joining date: {{joiningDate}}.</p>',
    'The approved offer letter PDF is attached by the offer service.',
    '["candidateName","jobTitle","joiningDate"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("templateKey") DO NOTHING;
