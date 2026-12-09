export type AuditActorField = 'createdBy' | 'updatedBy';

const TENANT_SCOPED_MODEL_NAMES = [
  'User',
  'ScimGroup',
  'ScimGroupMember',
  'Role',
  'Department',
  'Designation',
  'Grade',
  'GradeLeaveEntitlement',
  'GradeApprovalLimit',
  'GradeBenefitEligibility',
  'CareerProgressionPath',
  'Location',
  'Division',
  'OrganizationUnit',
  'Position',
  'PositionApprovalStep',
  'PositionHistory',
  'OrgChartScenario',
  'GradeChangeRequest',
  'Employee',
  'AuditLog',
  'Shift',
  'ClientLocation',
  'AttendancePolicy',
  'AttendanceAlert',
  'BiometricDevice',
  'AttendanceExportTemplate',
  'LeaveType',
  'Holiday',
  'SalaryComponent',
  'SalaryStructure',
  'StatutoryRate',
  'PayrollRun',
  'PayrollLopInput',
  'OnDutyRequest',
  'PayslipTemplate',
  'Candidate',
  // Performance models that gained a (backfilled, nullable) companyId so they are
  // now first-class tenant-scoped models (the middleware auto-injects companyId on
  // create and filters reads/writes). Keeps the deny-by-default coverage gate green.
  'ReviewCycle',
  'PerformanceReview',
  'JobRequisition',
  'ManpowerPlan',
  'JobPosting',
  'RecruitmentStageConfig',
  'ReferralPolicy',
  'RecruitmentMetricSnapshot',
  'ExpenseCustomCategory',
  'ExpensePolicy',
  'TravelPolicy',
  'PerDiemRate',
  'ExpensePayoutBatch',
  'Document',
  'DocumentShareLink',
  'LetterTemplate',
  'GeneratedLetter',
  'DocumentFormTemplate',
  'DocumentFormSubmission',
  'Ticket',
  'TicketRoutingRule',
  'TicketComment',
  'KnowledgeBaseArticle',
  'KnowledgeBaseArticleFeedback',
  'KnowledgeBaseArticleView',
  'KBSearchLog',
  'PolicyDocument',
  'PolicyAcknowledgement',
  'EmployeeConsentRecord',
  'DataSubjectRequest',
  'InternalComplianceAudit',
  'StatutoryComplianceRequirement',
  'DataBreachIncident',
  'PrivacyImpactAssessment',
  'ServiceCatalogItem',
  'ServiceRequest',
  'ReceiptScan',
  'SavedReport',
  'CustomDashboard',
  'AttritionPrediction',
  'WorkforceForecast',
  'ChatbotConversation',
  'Recommendation',
  'AnalyticsSnapshot',
  'IntegrationConfig',
  'WebhookEndpoint',
  'ApiKey',
  'ApiOauthAccessToken',
  'BenefitPlan',
  'BenefitEnrollment',
  'InsurancePolicy',
  'InsuranceClaim',
  'FlexiComponent',
  'FlexiDeclarationWindow',
  'FlexiDeclaration',
  'PerkVendor',
  'PerkCatalogItem',
  'PerkEnrollment',
  'PerkUsage',
  'EsopGrant',
  'EsopExerciseRequest',
  'RetirementBenefitProfile',
  'SuccessionPlan',
  'CareerPathPlan',
  'SuccessionNomination',
  'CareerJobFamily',
  'CareerTrackDefinition',
  'CareerLevelDefinition',
  'CareerLevelSkillRequirement',
  'EmployeeCareerInterest',
  'CompensationCycle',
  'CompensationBenchmark',
  'CompensationBudgetAllocation',
  'CompensationRecommendation',
  'CompensationCalibration',
  'CompensationApprovalStep',
  'CompensationWhatIfScenario',
  'CompensationMarketDataProvider',
  'CompensationMarketDataSyncLog',
  'CompensationJobMatch',
  'Project',
  'ProjectTask',
  'ProjectMilestone',
  'ProjectResourceAllocation',
  'ProjectBudgetAllocation',
  'TimesheetEntry',
  'TimesheetTimerSession',
  'TimesheetLockPeriod',
  'TimesheetFavorite',
  'Announcement',
  'NewsletterTemplate',
  'Newsletter',
  'NewsletterDelivery',
  'MessageThread',
  'ThreadMessage',
  'EmailOutboxJob',
  // --- Audit 2026-06-08: companyId-bearing models that had drifted off the tenant
  // allowlist, leaving them unscoped by both the Prisma middleware and DB RLS.
  // Each has a companyId column; anonymous/public read paths (calendar feed by token,
  // career-portal verification) are unaffected because the middleware skips scoping
  // when there is no tenant context (isAnonymousContext).
  'WfhLocationVerificationChallenge',
  'WfhActivitySample',
  'LocationHoliday',
  'CareerPortalApplicationVerification',
  'ExitInterviewQuestionTemplate',
  'SurveyQuestionBankItem',
  'LiveChatAgent',
  'CalendarFeedToken',
  // --- F226 (2026-06-14): confidential, relation-scoped performance/feedback models
  // brought under DB-level tenant scoping. Each gained a backfilled, NULLABLE
  // companyId (backfilled from the owning/subject employee's company, transitively
  // for the 360 cycle/response and talent calibration session) plus a tenant RLS
  // policy. Registering them here makes the Prisma tenant middleware auto-inject
  // companyId on create and AND-filter all reads/writes (defense-in-depth).
  'Goal',
  'Feedback',
  'OneOnOneMeeting',
  'PIP',
  'ThreeSixtyFeedbackCycle',
  'ThreeSixtyFeedbackRequest',
  'ThreeSixtyFeedbackResponse',
  'TalentMatrixEntry',
  'TalentCalibrationSession',
  // --- DATA-M37 note: the tenant config tables OnboardingTemplate / RewardCatalogItem /
  // WellnessProgram have a NULLable companyId (NULL = global/shared default rows that EVERY
  // tenant is meant to see) and are deliberately scoped OWN-OR-GLOBAL at the service layer
  // (`OR: [{ companyId }, { companyId: null }]`). They are intentionally NOT added to this
  // strict allowlist: the middleware here injects a hard `{ companyId }` AND-filter, which
  // would AND-override that OR and hide the global rows from every tenant. Their
  // defense-in-depth DB isolation is provided instead by the OWN-OR-GLOBAL RLS policy in
  // migration 20260609000000_rls_tenant_config_tables (reads see own + global rows; writes
  // are tenant-strict), which preserves the intended global-defaults behaviour.
] as const;

const SOFT_DELETE_MODEL_NAMES = [
  'User',
  'Department',
  'Designation',
  // DATA-M36: Division has deletedAt + writes deletedAt on delete but was absent
  // here, so the soft-delete middleware never intercepted its deletes/reads.
  'Division',
  'EmployeeEducation',
  'EmployeeExperience',
  'Attendance',
  'LeaveRequest',
  'Payslip',
  'Loan',
  'JobApplication',
  'Resignation',
] as const;

const AUDIT_ACTOR_FIELD_ENTRIES = [
  ['User', ['createdBy', 'updatedBy']],
  ['Department', ['createdBy', 'updatedBy']],
  ['Designation', ['createdBy', 'updatedBy']],
  ['Grade', ['createdBy', 'updatedBy']],
  ['Employee', ['createdBy', 'updatedBy']],
  ['Attendance', ['createdBy', 'updatedBy']],
  ['LeaveType', ['createdBy', 'updatedBy']],
  ['LeaveRequest', ['createdBy', 'updatedBy']],
  ['SalaryComponent', ['createdBy', 'updatedBy']],
  ['SalaryStructure', ['createdBy', 'updatedBy']],
  ['Payslip', ['createdBy', 'updatedBy']],
  ['Loan', ['createdBy', 'updatedBy']],
  // NOTE: Only models with SCALAR `createdBy`/`updatedBy` string columns belong here.
  // CorporateCard, DocumentFormTemplate, TicketRoutingRule, PolicyDocument,
  // ServiceCatalogItem, SavedReport and ScheduledReport expose `createdBy` as a Prisma
  // RELATION (scalar FK is `createdById`, an Employee reference), so stamping a scalar
  // `createdBy = <userId>` made Prisma throw "Unknown argument createdBy" -> 500 on every
  // create. Their services already set `createdById` to the correct employee, so they are
  // intentionally NOT audit-stamped by this middleware.
] as const satisfies readonly (readonly [string, readonly AuditActorField[]])[];

export const MULTI_TENANT_MODELS = new Set<string>(TENANT_SCOPED_MODEL_NAMES);
export const SOFT_DELETE_MODELS = new Set<string>(SOFT_DELETE_MODEL_NAMES);
export const AUDIT_ACTOR_FIELDS_BY_MODEL = new Map<string, ReadonlySet<AuditActorField>>(
  AUDIT_ACTOR_FIELD_ENTRIES.map(([modelName, fieldNames]) => [
    modelName,
    new Set<AuditActorField>(fieldNames),
  ])
);
