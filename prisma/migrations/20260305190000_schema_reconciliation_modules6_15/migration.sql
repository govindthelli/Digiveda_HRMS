-- CreateEnum
CREATE TYPE "AccrualMethod" AS ENUM ('MONTHLY', 'QUARTERLY', 'YEARLY', 'FRONT_LOADED');

-- CreateEnum
CREATE TYPE "GenderApplicability" AS ENUM ('ALL', 'MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "HalfDayPeriod" AS ENUM ('FIRST_HALF', 'SECOND_HALF');

-- CreateEnum
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'COMPANY', 'OPTIONAL', 'RESTRICTED', 'FLOATING');

-- CreateEnum
CREATE TYPE "CompOffStatus" AS ENUM ('AVAILABLE', 'UTILIZED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ComponentType" AS ENUM ('EARNING', 'DEDUCTION', 'REIMBURSEMENT');

-- CreateEnum
CREATE TYPE "CalculationType" AS ENUM ('FIXED', 'PERCENTAGE_OF_BASIC', 'PERCENTAGE_OF_GROSS', 'PERCENTAGE_OF_CTC', 'FORMULA');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'PROCESSING', 'PROCESSED', 'APPROVED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StatutoryFilingStatus" AS ENUM ('DRAFT', 'GENERATED', 'FILED', 'FAILED');

-- CreateEnum
CREATE TYPE "DeclarationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TaxRegime" AS ENUM ('OLD_REGIME', 'NEW_REGIME');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'DISBURSED', 'REPAYING', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReimbursementStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FnFStatus" AS ENUM ('INITIATED', 'PROCESSING', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'COMPLETED');

-- CreateEnum
CREATE TYPE "RequisitionType" AS ENUM ('NEW_POSITION', 'REPLACEMENT', 'EXPANSION', 'CONTRACT', 'TEMPORARY');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "RequisitionStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'OPEN', 'ON_HOLD', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CandidateSource" AS ENUM ('CAREER_PORTAL', 'REFERRAL', 'LINKEDIN', 'FACEBOOK', 'TWITTER', 'NAUKRI', 'INDEED', 'MONSTER', 'GLASSDOOR', 'ANGELLIST', 'CAMPUS', 'DATABASE', 'VENDOR', 'AGENCY', 'WALK_IN', 'INTERNAL', 'OTHER');

-- CreateEnum
CREATE TYPE "ApplicationStage" AS ENUM ('APPLIED', 'SCREENING', 'PHONE_SCREEN', 'TECHNICAL', 'MANAGER_ROUND', 'HR_ROUND', 'FINAL_ROUND', 'OFFER', 'HIRED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'REJECTED', 'ON_HOLD', 'HIRED');

-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'RESCHEDULED');

-- CreateEnum
CREATE TYPE "InterviewRecommendation" AS ENUM ('STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE');

-- CreateEnum
CREATE TYPE "AssessmentType" AS ENUM ('APTITUDE', 'TECHNICAL', 'CODING', 'PERSONALITY', 'PSYCHOMETRIC', 'VIDEO', 'BEHAVIORAL', 'CULTURAL_FIT', 'LANGUAGE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'EVALUATED', 'PASSED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "VerificationType" AS ENUM ('IDENTITY', 'ADDRESS', 'EDUCATION', 'EMPLOYMENT', 'CRIMINAL', 'CREDIT', 'DRUG_TEST', 'REFERENCE');

-- CreateEnum
CREATE TYPE "BGVStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BGVResult" AS ENUM ('CLEAR', 'DISCREPANCY', 'FAILED');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('SUBMITTED', 'SCREENING', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEWING', 'HIRED', 'REJECTED', 'NOT_SELECTED', 'REWARDED');

-- CreateEnum
CREATE TYPE "ManpowerPlanStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "JobPostingStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "OnboardingStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "TaskAssigneeType" AS ENUM ('HR', 'MANAGER', 'IT', 'ADMIN', 'BUDDY', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "OnboardingReminderType" AS ENUM ('PENDING_DOCUMENTS', 'OVERDUE_TASKS', 'DAY_ONE_WELCOME', 'PREBOARDING_REMINDER');

-- CreateEnum
CREATE TYPE "OnboardingEscalationStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "MilestoneType" AS ENUM ('DAY_30', 'DAY_60', 'DAY_90');

-- CreateEnum
CREATE TYPE "MilestoneStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'MISSED');

-- CreateEnum
CREATE TYPE "ResignationStatus" AS ENUM ('SUBMITTED', 'PENDING_APPROVAL', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "OffboardingTaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'WAIVED');

-- CreateEnum
CREATE TYPE "AlumniStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'UNSUBSCRIBED');

-- CreateEnum
CREATE TYPE "ClearanceStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'CLEARED', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "ClearanceDepartment" AS ENUM ('HR', 'IT', 'FINANCE', 'ADMIN', 'MANAGER');

-- CreateEnum
CREATE TYPE "ExitDocumentType" AS ENUM ('EXPERIENCE_LETTER', 'RELIEVING_LETTER', 'SALARY_CERTIFICATE', 'FORM_16', 'PF_FORM', 'REFERENCE_LETTER', 'NO_DUES_CERTIFICATE');

-- CreateEnum
CREATE TYPE "GoalType" AS ENUM ('INDIVIDUAL', 'TEAM', 'DEPARTMENT', 'COMPANY', 'OKR', 'KPI', 'MBO');

-- CreateEnum
CREATE TYPE "GoalStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "GoalPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "FeedbackType" AS ENUM ('APPRECIATION', 'CONSTRUCTIVE', 'DEVELOPMENT', 'PROJECT', 'SKILL_BASED');

-- CreateEnum
CREATE TYPE "ReviewCycleType" AS ENUM ('ANNUAL', 'SEMI_ANNUAL', 'QUARTERLY', 'PROBATION', 'PROJECT_END');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('NOT_STARTED', 'SELF_ASSESSMENT', 'MANAGER_ASSESSMENT', 'PEER_REVIEW', 'CALIBRATION', 'COMPLETED', 'ACKNOWLEDGED');

-- CreateEnum
CREATE TYPE "PIPStatus" AS ENUM ('ACTIVE', 'EXTENDED', 'PASSED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TalentCategory" AS ENUM ('HIGH_POTENTIAL', 'SOLID_PERFORMER', 'RISING_STAR', 'KEY_PLAYER', 'UNDER_PERFORMER', 'NEW_TO_ROLE', 'AT_RISK');

-- CreateEnum
CREATE TYPE "CourseType" AS ENUM ('E_LEARNING', 'VIDEO', 'CLASSROOM_ILT', 'VIRTUAL_ILT', 'BLENDED', 'EXTERNAL', 'WEBINAR');

-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED', 'DISCONTINUED');

-- CreateEnum
CREATE TYPE "DifficultyLevel" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT');

-- CreateEnum
CREATE TYPE "LearningPathType" AS ENUM ('ROLE_BASED', 'SKILL_BASED', 'CERTIFICATION', 'COMPLIANCE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ENROLLED', 'IN_PROGRESS', 'COMPLETED', 'DROPPED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "TrainingStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'POSTPONED');

-- CreateEnum
CREATE TYPE "SkillProficiency" AS ENUM ('NOVICE', 'BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT');

-- CreateEnum
CREATE TYPE "CertificationStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REVOKED', 'PENDING_RENEWAL');

-- CreateEnum
CREATE TYPE "RecognitionType" AS ENUM ('PEER_TO_PEER', 'MANAGER', 'SPOT_AWARD', 'MONTHLY_AWARD', 'QUARTERLY_AWARD', 'ANNUAL_AWARD', 'MILESTONE', 'BIRTHDAY', 'WORK_ANNIVERSARY');

-- CreateEnum
CREATE TYPE "AwardFrequency" AS ENUM ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "SurveyType" AS ENUM ('ENGAGEMENT', 'PULSE', 'ENPS', 'EXIT', 'ONBOARDING', 'EVENT_FEEDBACK', 'CUSTOM');

-- CreateEnum
CREATE TYPE "SurveyStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'RATING_SCALE', 'TEXT', 'NPS', 'YES_NO', 'DROPDOWN', 'MATRIX');

-- CreateEnum
CREATE TYPE "MoodLevel" AS ENUM ('VERY_HAPPY', 'HAPPY', 'NEUTRAL', 'SAD', 'VERY_SAD');

-- CreateEnum
CREATE TYPE "PostType" AS ENUM ('UPDATE', 'PHOTO', 'VIDEO', 'POLL', 'EVENT', 'ANNOUNCEMENT');

-- CreateEnum
CREATE TYPE "IdeaStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'IMPLEMENTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('TRAVEL', 'MEALS', 'CLIENT_ENTERTAINMENT', 'OFFICE_SUPPLIES', 'PROFESSIONAL_DEVELOPMENT', 'MOBILE_INTERNET', 'FUEL', 'PARKING', 'ACCOMMODATION', 'TRANSPORT', 'MISCELLANEOUS');

-- CreateEnum
CREATE TYPE "BudgetCheckStatus" AS ENUM ('NOT_APPLICABLE', 'PASSED', 'WARNING', 'FAILED');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PROCESSING', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TravelRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TravelClass" AS ENUM ('ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST_CLASS');

-- CreateEnum
CREATE TYPE "AdvanceType" AS ENUM ('TRAVEL', 'PROJECT', 'PETTY_CASH');

-- CreateEnum
CREATE TYPE "AdvanceStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'DISBURSED', 'PARTIALLY_SETTLED', 'SETTLED', 'RECOVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CorporateCardStatus" AS ENUM ('REQUESTED', 'ACTIVE', 'BLOCKED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CardTransactionStatus" AS ENUM ('IMPORTED', 'CATEGORIZED', 'RECONCILED', 'FLAGGED');

-- CreateEnum
CREATE TYPE "StatementStatus" AS ENUM ('OPEN', 'RECONCILED', 'CLOSED');

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('LAPTOP', 'DESKTOP', 'MONITOR', 'KEYBOARD_MOUSE', 'HEADPHONES', 'MOBILE_PHONE', 'TABLET', 'SOFTWARE_LICENSE', 'ACCESS_CARD', 'SECURITY_TOKEN', 'FURNITURE', 'PARKING_SLOT', 'LOCKER', 'KEY', 'OTHER');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('AVAILABLE', 'ALLOCATED', 'IN_MAINTENANCE', 'DAMAGED', 'LOST', 'DISPOSED', 'RETIRED');

-- CreateEnum
CREATE TYPE "AssetRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'FULFILLED', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AssetMaintenanceStatus" AS ENUM ('OPEN', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AssetMaintenancePriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "AssetLifecycleEventType" AS ENUM ('PROCURED', 'REGISTERED', 'UPDATED', 'STATUS_CHANGED', 'ALLOCATED', 'HANDOVER', 'ACKNOWLEDGED', 'RETURNED', 'REQUEST_CREATED', 'REQUEST_APPROVED', 'REQUEST_REJECTED', 'REQUEST_FULFILLED', 'MAINTENANCE_REQUESTED', 'MAINTENANCE_APPROVED', 'MAINTENANCE_REJECTED', 'MAINTENANCE_STARTED', 'MAINTENANCE_COMPLETED', 'MAINTENANCE_CANCELLED', 'DISPOSED', 'RETIRED');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('PERSONAL', 'EMPLOYMENT', 'PAYROLL', 'TAX', 'POLICY', 'TRAINING', 'LETTER', 'CONTRACT', 'COMPLIANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "TicketCategory" AS ENUM ('PAYROLL', 'LEAVE', 'BENEFITS', 'POLICY', 'IT_SUPPORT', 'FACILITIES', 'GENERAL_HR', 'ONBOARDING', 'OFFBOARDING', 'COMPLIANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_ON_REQUESTER', 'WAITING_ON_THIRD_PARTY', 'RESOLVED', 'CLOSED', 'REOPENED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ConsentType" AS ENUM ('DATA_PROCESSING', 'MARKETING', 'BACKGROUND_CHECK', 'BIOMETRIC', 'POLICY_ACKNOWLEDGEMENT', 'COOKIES', 'OTHER');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('GRANTED', 'WITHDRAWN', 'EXPIRED');

-- CreateEnum
CREATE TYPE "DataRequestType" AS ENUM ('ACCESS', 'RECTIFICATION', 'ERASURE', 'PORTABILITY', 'RESTRICTION', 'OBJECTION');

-- CreateEnum
CREATE TYPE "DataRequestStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "InternalAuditStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED');

-- CreateEnum
CREATE TYPE "InternalAuditSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ComplianceArea" AS ENUM ('LABOUR_LAWS', 'TAX_REGULATIONS', 'PF_ESI_COMPLIANCE', 'MINIMUM_WAGES', 'WORKING_HOURS_REGULATIONS', 'LEAVE_REGULATIONS', 'MATERNITY_PATERNITY_BENEFITS', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplianceFrequency" AS ENUM ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ComplianceRequirementStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'WAIVED');

-- CreateEnum
CREATE TYPE "BreachIncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'REPORTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "PrivacyRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "PrivacyAssessmentStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ServiceItemStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'FULFILLED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('TABLE', 'CHART_BAR', 'CHART_LINE', 'CHART_PIE', 'CHART_DOUGHNUT', 'CHART_AREA', 'CHART_SCATTER', 'HEATMAP', 'KPI_CARD', 'GEO_MAP');

-- CreateEnum
CREATE TYPE "ReportExportFormat" AS ENUM ('EXCEL', 'PDF', 'CSV', 'JSON');

-- CreateEnum
CREATE TYPE "ScheduleFrequency" AS ENUM ('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "PredictionType" AS ENUM ('ATTRITION_RISK', 'PERFORMANCE_TRAJECTORY', 'WORKFORCE_DEMAND', 'ABSENTEEISM_PATTERN', 'ENGAGEMENT_TREND', 'HIRING_NEED', 'COMPENSATION_OPTIMIZATION', 'SKILL_GAP');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('VERY_LOW', 'LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH');

-- CreateEnum
CREATE TYPE "ChatbotIntent" AS ENUM ('LEAVE_BALANCE', 'PAYSLIP_QUERY', 'POLICY_QUERY', 'ATTENDANCE_QUERY', 'PROFILE_UPDATE', 'HOLIDAY_LIST', 'GENERAL_FAQ', 'BENEFITS_QUERY', 'HELPDESK_REQUEST', 'LEARNING_QUERY', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "RecommendationType" AS ENUM ('LEARNING_COURSE', 'CAREER_PATH', 'SKILL_DEVELOPMENT', 'RETENTION_ACTION', 'PERFORMANCE_ACTION', 'WELLNESS_SUGGESTION', 'INTERNAL_JOB', 'MENTORSHIP', 'RECOGNITION');

-- CreateEnum
CREATE TYPE "IntegrationProvider" AS ENUM ('AZURE_AD', 'GOOGLE_WORKSPACE', 'OKTA', 'SAML', 'LDAP', 'SLACK', 'MS_TEAMS', 'WHATSAPP', 'TWILIO', 'SENDGRID', 'AWS_SES', 'ZOOM', 'GOOGLE_MEET', 'JIRA', 'SAP', 'ORACLE', 'TALLY', 'QUICKBOOKS', 'XERO', 'STRIPE', 'RAZORPAY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "IntegrationCategory" AS ENUM ('SSO_AUTH', 'COMMUNICATION', 'FINANCE_ACCOUNTING', 'PRODUCTIVITY', 'BIOMETRIC_ACCESS', 'BACKGROUND_VERIFICATION', 'BANKING', 'GOVERNMENT_PORTAL', 'PAYROLL', 'STORAGE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "IntegrationStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ERROR', 'PENDING_SETUP', 'EXPIRED');

-- CreateEnum
CREATE TYPE "WebhookEventType" AS ENUM ('EMPLOYEE_CREATED', 'EMPLOYEE_UPDATED', 'EMPLOYEE_TERMINATED', 'ATTENDANCE_MARKED', 'LEAVE_APPLIED', 'LEAVE_APPROVED', 'LEAVE_REJECTED', 'PAYROLL_PROCESSED', 'PAYSLIP_GENERATED', 'EXPENSE_SUBMITTED', 'EXPENSE_APPROVED', 'JOB_REQUISITION_CREATED', 'CANDIDATE_APPLIED', 'OFFER_EXTENDED', 'ONBOARDING_STARTED', 'RESIGNATION_SUBMITTED', 'GOAL_CREATED', 'REVIEW_COMPLETED', 'TRAINING_COMPLETED', 'RECOGNITION_GIVEN', 'TICKET_CREATED', 'TICKET_RESOLVED', 'CUSTOM');

-- CreateEnum
CREATE TYPE "TransferType" AS ENUM ('INTER_COMPANY', 'INTER_LOCATION', 'INTER_DEPARTMENT', 'SECONDMENT', 'DEPUTATION');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InsurancePolicyType" AS ENUM ('GMC', 'GPA', 'GTL', 'PARENTAL', 'CRITICAL_ILLNESS', 'OPD');

-- CreateEnum
CREATE TYPE "InsuranceClaimStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SETTLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FlexiDeclarationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "FlexiProofStatus" AS ENUM ('SUBMITTED', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PerkType" AS ENUM ('CORPORATE_DISCOUNT', 'PARTNER_OFFER', 'WELLNESS', 'FOOD_CAFETERIA', 'TRANSPORT', 'GYM_MEMBERSHIP', 'CHILDCARE', 'OTHER');

-- CreateEnum
CREATE TYPE "PerkEnrollmentStatus" AS ENUM ('PENDING', 'ACTIVE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EsopExerciseStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RetirementContributionType" AS ENUM ('PF', 'VPF', 'NPS', 'GRATUITY', 'SUPERANNUATION');

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "requestMethod" TEXT,
ADD COLUMN     "requestPath" TEXT,
ADD COLUMN     "sessionId" TEXT;

-- AlterTable
ALTER TABLE "comp_offs" DROP COLUMN "status",
ADD COLUMN     "status" "CompOffStatus" NOT NULL DEFAULT 'AVAILABLE';

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "parentCompanyId" TEXT;

-- AlterTable
ALTER TABLE "full_and_final" ADD COLUMN     "advanceRecovery" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "approverComments" TEXT,
ADD COLUMN     "assetRecovery" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "bonusDue" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "gratuityAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "grossAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "leaveBalance" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "leaveEncashmentAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "loanRecovery" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "netPayable" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "noticePeriodDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noticePeriodServed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noticeRecoveryAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "otherDeductions" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "resignationDate" DATE,
ADD COLUMN     "salaryDue" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "settlementLetterUrl" TEXT,
ADD COLUMN     "tdsDeduction" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
DROP COLUMN "status",
ADD COLUMN     "status" "FnFStatus" NOT NULL DEFAULT 'INITIATED';

-- AlterTable
ALTER TABLE "generated_letters" ADD COLUMN     "language" TEXT NOT NULL DEFAULT 'en-IN';

-- AlterTable
ALTER TABLE "holidays" DROP COLUMN "type",
ADD COLUMN     "type" "HolidayType" NOT NULL DEFAULT 'PUBLIC';

-- AlterTable
ALTER TABLE "leave_balances" ADD COLUMN     "encashed" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "lapsed" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "leave_requests" DROP COLUMN "halfDayPeriod",
ADD COLUMN     "halfDayPeriod" "HalfDayPeriod",
DROP COLUMN "status",
ADD COLUMN     "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "accrualFrequency" INTEGER,
ADD COLUMN     "accrualMethod" "AccrualMethod" NOT NULL DEFAULT 'YEARLY',
ADD COLUMN     "allowCarryForward" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowEncashment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowHalfDay" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "allowHourlyLeave" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowNegativeBalance" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "applicableGrades" JSONB,
ADD COLUMN     "carryForwardExpiryMonths" INTEGER,
ADD COLUMN     "documentRequiredDays" INTEGER,
ADD COLUMN     "genderApplicability" "GenderApplicability" NOT NULL DEFAULT 'ALL',
ADD COLUMN     "maxCarryForwardDays" DECIMAL(5,2),
ADD COLUMN     "maxConsecutiveDays" INTEGER,
ADD COLUMN     "maxEncashmentDays" DECIMAL(5,2),
ADD COLUMN     "maxNegativeDays" DECIMAL(5,2),
ADD COLUMN     "minAdvanceNoticeDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "minBalanceAfterEncash" DECIMAL(5,2),
ADD COLUMN     "minConsecutiveDays" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "requiresDocument" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tenureRequirementMonths" INTEGER;

-- AlterTable
ALTER TABLE "letter_templates" ADD COLUMN     "language" TEXT NOT NULL DEFAULT 'en-IN';

-- AlterTable
ALTER TABLE "payroll_runs" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "processedById" TEXT,
ADD COLUMN     "totalDeductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalESI" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalEmployees" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "totalGross" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalNet" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalPF" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalPT" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalTDS" DECIMAL(12,2) NOT NULL DEFAULT 0,
DROP COLUMN "status",
ADD COLUMN     "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "accountNumber" TEXT,
ADD COLUMN     "bankName" TEXT,
ADD COLUMN     "esiEmployee" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "esiEmployer" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "ifscCode" TEXT,
ADD COLUMN     "leaveDays" DECIMAL(4,1) NOT NULL DEFAULT 0,
ADD COLUMN     "lopDays" DECIMAL(4,1) NOT NULL DEFAULT 0,
ADD COLUMN     "pdfUrl" TEXT,
ADD COLUMN     "pfEmployee" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "pfEmployer" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "presentDays" DECIMAL(4,1) NOT NULL,
ADD COLUMN     "professionalTax" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tds" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalDays" INTEGER NOT NULL;

-- AlterTable
ALTER TABLE "reimbursements" ADD COLUMN     "approvedAmount" DECIMAL(10,2),
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approverComments" TEXT,
ADD COLUMN     "approverId" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paidInPayrollId" TEXT,
ADD COLUMN     "receiptUrls" JSONB,
DROP COLUMN "status",
ADD COLUMN     "status" "ReimbursementStatus" NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "tax_declarations" ADD COLUMN     "homeLoanInterest" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "homeLoanLenderName" TEXT,
ADD COLUMN     "homeLoanLenderPAN" TEXT,
ADD COLUMN     "hraLandlordPAN" TEXT,
ADD COLUMN     "hraMetroCity" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "hraRentPaid" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "isNewRegime" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "prevEmployerIncome" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "prevEmployerTDS" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "proofDocuments" JSONB,
ADD COLUMN     "section80CCD_NPS" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_ELSS" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_HomeLoan" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_LIC" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_NSC" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_Other" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_PPF" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80C_TuitionFee" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80D_Parents" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80D_Preventive" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80D_Self" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80E_Education" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80G_Donations" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "section80TTA_Savings" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "verificationComments" TEXT,
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedById" TEXT,
DROP COLUMN "status",
ADD COLUMN     "status" "DeclarationStatus" NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE "salary_components" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "componentType" "ComponentType" NOT NULL,
    "calculationType" "CalculationType" NOT NULL DEFAULT 'FIXED',
    "percentageValue" DECIMAL(5,2),
    "formulaExpression" TEXT,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "taxExemptLimit" DECIMAL(12,2),
    "isStatutory" BOOLEAN NOT NULL DEFAULT false,
    "isPFApplicable" BOOLEAN NOT NULL DEFAULT false,
    "isESIApplicable" BOOLEAN NOT NULL DEFAULT false,
    "isPTApplicable" BOOLEAN NOT NULL DEFAULT false,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "showInPayslip" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_structure_components" (
    "id" TEXT NOT NULL,
    "structureId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "calculationType" "CalculationType",
    "percentageValue" DECIMAL(5,2),
    "fixedAmount" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_structure_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salaries" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "structureId" TEXT,
    "annualCTC" DECIMAL(12,2) NOT NULL,
    "monthlyGross" DECIMAL(12,2) NOT NULL,
    "monthlyNet" DECIMAL(12,2),
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "revisionReason" TEXT,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_salaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salary_components" (
    "id" TEXT NOT NULL,
    "employeeSalaryId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "monthlyAmount" DECIMAL(12,2) NOT NULL,
    "annualAmount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_salary_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_statutory_filings" (
    "id" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "filingType" "StatutoryFilingType" NOT NULL,
    "filingStatus" "StatutoryFilingStatus" NOT NULL DEFAULT 'DRAFT',
    "filingMonth" INTEGER NOT NULL,
    "filingYear" INTEGER NOT NULL,
    "dueDate" DATE,
    "amount" DECIMAL(12,2),
    "generatedAt" TIMESTAMP(3),
    "filedAt" TIMESTAMP(3),
    "referenceNumber" TEXT,
    "fileUrl" TEXT,
    "payload" JSONB,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_statutory_filings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_items" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "componentType" "ComponentType" NOT NULL,
    "componentName" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_slabs" (
    "id" TEXT NOT NULL,
    "financialYear" TEXT NOT NULL,
    "regime" "TaxRegime" NOT NULL,
    "minIncome" DECIMAL(12,2) NOT NULL,
    "maxIncome" DECIMAL(12,2),
    "taxRate" DECIMAL(5,4) NOT NULL,
    "baseTax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "surchargeRate" DECIMAL(5,4) NOT NULL DEFAULT 0,
    "cessRate" DECIMAL(5,4) NOT NULL DEFAULT 0.04,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "loanType" "LoanType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "interestRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tenure" INTEGER NOT NULL,
    "emiAmount" DECIMAL(10,2) NOT NULL,
    "disbursementDate" DATE,
    "repaymentStartDate" DATE,
    "reason" TEXT NOT NULL,
    "totalRepaid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "remainingAmount" DECIMAL(12,2) NOT NULL,
    "status" "LoanStatus" NOT NULL DEFAULT 'PENDING',
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_requisitions" (
    "id" TEXT NOT NULL,
    "requisitionCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "hiringReason" TEXT,
    "recruiterId" TEXT,
    "companyId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "requiredSkills" TEXT[],
    "minExperience" INTEGER NOT NULL DEFAULT 0,
    "maxExperience" INTEGER,
    "qualifications" TEXT[],
    "minSalary" DECIMAL(12,2) NOT NULL,
    "maxSalary" DECIMAL(12,2) NOT NULL,
    "positions" INTEGER NOT NULL DEFAULT 1,
    "expectedCost" DECIMAL(12,2),
    "requisitionType" "RequisitionType" NOT NULL,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "targetJoinDate" DATE,
    "internalPostingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "status" "RequisitionStatus" NOT NULL DEFAULT 'DRAFT',
    "budgetValidationStatus" TEXT,
    "budgetValidationMessage" TEXT,
    "workflow" JSONB,
    "sourcingPlan" JSONB,
    "postingData" JSONB,
    "closedAt" TIMESTAMP(3),
    "manpowerPlanId" TEXT,
    "recruiterNotes" TEXT,
    "requesterId" TEXT NOT NULL,
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_requisitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidates" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "gender" "Gender",
    "additionalEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "resumeUrl" TEXT,
    "portfolioUrl" TEXT,
    "linkedInUrl" TEXT,
    "socialProfiles" JSONB,
    "resumes" JSONB,
    "workSamples" JSONB,
    "skills" TEXT[],
    "totalExperience" INTEGER,
    "currentCompany" TEXT,
    "currentTitle" TEXT,
    "currentSalary" DECIMAL(12,2),
    "expectedSalary" DECIMAL(12,2),
    "noticePeriod" INTEGER,
    "source" "CandidateSource" NOT NULL DEFAULT 'CAREER_PORTAL',
    "tags" TEXT[],
    "notes" TEXT,
    "activityLog" JSONB,
    "duplicateOfId" TEXT,
    "sourceDetail" TEXT,
    "gdprRetentionUntil" TIMESTAMP(3),
    "consentMetadata" JSONB,
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidate_saved_searches" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_saved_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_applications" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "stage" "ApplicationStage" NOT NULL DEFAULT 'APPLIED',
    "screeningScore" DECIMAL(5,2),
    "overallRating" DECIMAL(3,2),
    "applicationScore" DECIMAL(5,2),
    "status" "ApplicationStatus" NOT NULL DEFAULT 'ACTIVE',
    "rejectionReason" TEXT,
    "knockoutFailed" BOOLEAN NOT NULL DEFAULT false,
    "knockoutReason" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "hiredAt" TIMESTAMP(3),
    "remarks" TEXT,
    "screeningResponses" JSONB,
    "stageHistory" JSONB,
    "stageConfigVersion" TEXT,
    "scheduledCalendarEvents" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidate_assessments" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "assessmentType" "AssessmentType" NOT NULL,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "provider" TEXT,
    "externalId" TEXT,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "maxScore" DECIMAL(6,2),
    "score" DECIMAL(6,2),
    "passingScore" DECIMAL(6,2),
    "percentage" DECIMAL(5,2),
    "scheduledAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "evaluatedAt" TIMESTAMP(3),
    "autoInviteSentAt" TIMESTAMP(3),
    "scoreImportedAt" TIMESTAMP(3),
    "evaluatorId" TEXT,
    "resultNotes" TEXT,
    "resultDetail" JSONB,
    "benchmarkScore" DECIMAL(6,2),
    "benchmarkPercentile" DECIMAL(5,2),
    "proctoringStatus" TEXT,
    "providerResponse" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "candidate_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interviews" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "round" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "location" TEXT,
    "meetingLink" TEXT,
    "videoProvider" TEXT,
    "calendarEventId" TEXT,
    "recordingUrl" TEXT,
    "interviewerId" TEXT NOT NULL,
    "status" "InterviewStatus" NOT NULL DEFAULT 'SCHEDULED',
    "rating" DECIMAL(3,2),
    "recommendation" "InterviewRecommendation",
    "feedback" TEXT,
    "strengths" TEXT[],
    "weaknesses" TEXT[],
    "rubric" JSONB,
    "scorecard" JSONB,
    "competencyRatings" JSONB,
    "panelMembers" JSONB,
    "roomBooking" JSONB,
    "selfScheduleToken" TEXT,
    "selfScheduleEnabled" BOOLEAN NOT NULL DEFAULT false,
    "candidateSelfScheduledAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "interviewerTrainingVerified" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "joiningDate" DATE NOT NULL,
    "ctc" DECIMAL(12,2) NOT NULL,
    "basicSalary" DECIMAL(12,2) NOT NULL,
    "variables" DECIMAL(12,2),
    "bonus" DECIMAL(12,2),
    "status" "OfferStatus" NOT NULL DEFAULT 'DRAFT',
    "validUntil" DATE,
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "letterUrl" TEXT,
    "templateId" TEXT,
    "templateVariables" JSONB,
    "revisions" JSONB,
    "workflow" JSONB,
    "counterOffers" JSONB,
    "documentsRequired" JSONB,
    "documentsReceived" JSONB,
    "eSignatureProvider" TEXT,
    "eSignatureEnvelopeId" TEXT,
    "eSignatureStatus" TEXT,
    "expiredAt" TIMESTAMP(3),
    "backgroundVerificationTriggeredAt" TIMESTAMP(3),
    "onboardingInitiatedAt" TIMESTAMP(3),
    "withdrawnReason" TEXT,
    "candidateExperienceScore" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "background_verifications" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "verificationType" "VerificationType" NOT NULL,
    "status" "BGVStatus" NOT NULL DEFAULT 'PENDING',
    "result" "BGVResult",
    "vendorName" TEXT,
    "reportUrl" TEXT,
    "comments" TEXT,
    "vendorReferenceId" TEXT,
    "reportData" JSONB,
    "verificationScope" JSONB,
    "flagSeverity" TEXT,
    "adverseActionStatus" TEXT,
    "adverseActionDetails" JSONB,
    "initiatedFromOfferId" TEXT,
    "initiatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "background_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_referrals" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "requisitionId" TEXT,
    "status" "ReferralStatus" NOT NULL DEFAULT 'SUBMITTED',
    "bonusAmount" DECIMAL(10,2),
    "bonusPaidAt" TIMESTAMP(3),
    "referralCode" TEXT,
    "rewardTier" TEXT,
    "currentMilestone" TEXT,
    "policySnapshot" JSONB,
    "milestones" JSONB,
    "statusHistory" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manpower_plans" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "ManpowerPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "totalBudget" DECIMAL(14,2),
    "planningData" JSONB,
    "approvedByEmployeeId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "manpower_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manpower_plan_departments" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "plannedHeadcount" INTEGER NOT NULL,
    "approvedHeadcount" INTEGER,
    "allocatedBudget" DECIMAL(14,2),
    "currentHeadcount" INTEGER,
    "vacancies" INTEGER,
    "forecastedAttrition" INTEGER,
    "gapCount" INTEGER,
    "metrics" JSONB,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "manpower_plan_departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_postings" (
    "id" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "JobPostingStatus" NOT NULL DEFAULT 'DRAFT',
    "careerPortalEnabled" BOOLEAN NOT NULL DEFAULT true,
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "applicationFormSchema" JSONB,
    "branding" JSONB,
    "sourceChannels" JSONB,
    "boardSyncStatus" JSONB,
    "publishedAt" TIMESTAMP(3),
    "unpublishedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_stage_configs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "stageCode" TEXT NOT NULL,
    "stageLabel" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "automationRules" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_stage_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_policies" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "bonusPolicy" JSONB,
    "tierRules" JSONB,
    "milestoneRules" JSONB,
    "leaderboardEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "approvedByEmployeeId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_metric_snapshots" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "snapshotDate" DATE NOT NULL,
    "metrics" JSONB NOT NULL,
    "reports" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_metric_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "durationDays" INTEGER NOT NULL DEFAULT 90,
    "departmentId" TEXT,
    "designationId" TEXT,
    "welcomePageContent" TEXT,
    "companyInformation" TEXT,
    "teamIntroduction" TEXT,
    "formSchema" JSONB,
    "policyDocuments" JSONB,
    "requiredDocuments" JSONB,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_template_tasks" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "assigneeType" "TaskAssigneeType" NOT NULL,
    "dueDay" INTEGER NOT NULL DEFAULT 1,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_template_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboardings" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "templateId" TEXT,
    "status" "OnboardingStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startDate" DATE NOT NULL,
    "expectedEndDate" DATE,
    "completedAt" TIMESTAMP(3),
    "completionPercentage" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboardings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_tasks" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "assigneeType" "TaskAssigneeType" NOT NULL,
    "assigneeId" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "dueDate" DATE NOT NULL,
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "remarks" TEXT,
    "attachments" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_documents" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "documentName" TEXT NOT NULL,
    "fileName" TEXT,
    "fileUrl" TEXT,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "isSubmitted" BOOLEAN NOT NULL DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buddy_assignments" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "buddyId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "buddy_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_policy_acknowledgments" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "policyName" TEXT NOT NULL,
    "policyVersion" TEXT,
    "isAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "isAccepted" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_policy_acknowledgments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_form_submissions" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "formType" TEXT NOT NULL,
    "formData" JSONB NOT NULL,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isApproved" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_form_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_reminder_logs" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "reminderType" "OnboardingReminderType" NOT NULL,
    "channel" TEXT NOT NULL,
    "recipientEmail" TEXT,
    "recipientPhone" TEXT,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveryMeta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_reminder_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_escalations" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "taskId" TEXT,
    "reason" TEXT NOT NULL,
    "escalatedToId" TEXT,
    "escalatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "OnboardingEscalationStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "resolutionNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_milestones" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "milestoneType" "MilestoneType" NOT NULL,
    "targetDate" DATE NOT NULL,
    "status" "MilestoneStatus" NOT NULL DEFAULT 'PLANNED',
    "ownerId" TEXT,
    "goalSetting" TEXT,
    "checkInDate" TIMESTAMP(3),
    "checkInNotes" TEXT,
    "progressReview" TEXT,
    "earlyFeedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_feedback" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "milestoneType" "MilestoneType",
    "employeeId" TEXT,
    "rating" INTEGER,
    "comments" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "onboarding_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resignations" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "submissionDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "reasonCategory" TEXT,
    "noticePeriodDays" INTEGER NOT NULL DEFAULT 30,
    "requestedLWD" DATE NOT NULL,
    "approvedLWD" DATE,
    "isNoticeBuyout" BOOLEAN NOT NULL DEFAULT false,
    "noticeBuyoutAmount" DECIMAL(10,2),
    "isNoticeWaived" BOOLEAN NOT NULL DEFAULT false,
    "status" "ResignationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resignations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exit_interviews" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "scheduledDate" TIMESTAMP(3) NOT NULL,
    "conductedAt" TIMESTAMP(3),
    "interviewerId" TEXT NOT NULL,
    "feedback" JSONB,
    "notes" TEXT,
    "overallExperience" INTEGER,
    "managementRating" INTEGER,
    "growthOpportunities" INTEGER,
    "workLifeBalance" INTEGER,
    "compensationRating" INTEGER,
    "wouldRecommend" BOOLEAN,
    "isRehireEligible" BOOLEAN NOT NULL DEFAULT true,
    "rehireComments" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exit_interviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exit_clearances" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "department" "ClearanceDepartment" NOT NULL,
    "status" "ClearanceStatus" NOT NULL DEFAULT 'PENDING',
    "clearedById" TEXT,
    "clearedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "pendingItems" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exit_clearances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exit_documents" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "documentType" "ExitDocumentType" NOT NULL,
    "fileName" TEXT,
    "fileUrl" TEXT,
    "generatedAt" TIMESTAMP(3),
    "isGenerated" BOOLEAN NOT NULL DEFAULT false,
    "isDelivered" BOOLEAN NOT NULL DEFAULT false,
    "deliveredAt" TIMESTAMP(3),
    "deliveryMode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exit_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_transfer_plans" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "summary" TEXT,
    "planDetails" JSONB,
    "ownerId" TEXT,
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "status" "OffboardingTaskStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_transfer_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handover_tasks" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "department" "ClearanceDepartment",
    "assigneeId" TEXT,
    "status" "OffboardingTaskStatus" NOT NULL DEFAULT 'PENDING',
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "handover_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exit_surveys" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "responses" JSONB,
    "overallSatisfaction" INTEGER,
    "wouldRecommendCompany" BOOLEAN,
    "additionalComments" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exit_surveys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alumni_profiles" (
    "id" TEXT NOT NULL,
    "resignationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "networkOptIn" BOOLEAN NOT NULL DEFAULT true,
    "communicationEmail" TEXT,
    "rehireEligible" BOOLEAN NOT NULL DEFAULT true,
    "status" "AlumniStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastContactedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alumni_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alumni_communications" (
    "id" TEXT NOT NULL,
    "alumniProfileId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveryMeta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alumni_communications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goals" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" "GoalType" NOT NULL,
    "status" "GoalStatus" NOT NULL DEFAULT 'DRAFT',
    "priority" "GoalPriority" NOT NULL DEFAULT 'MEDIUM',
    "metricType" TEXT,
    "targetValue" DOUBLE PRECISION,
    "currentValue" DOUBLE PRECISION DEFAULT 0,
    "unit" TEXT,
    "weight" DOUBLE PRECISION DEFAULT 1.0,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "parentGoalId" TEXT,
    "alignedCompanyGoalId" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "selfRating" DOUBLE PRECISION,
    "managerRating" DOUBLE PRECISION,
    "finalRating" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_progress" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "previousValue" DOUBLE PRECISION,
    "newValue" DOUBLE PRECISION NOT NULL,
    "percentComplete" DOUBLE PRECISION,
    "notes" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goal_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback" (
    "id" TEXT NOT NULL,
    "fromEmployeeId" TEXT NOT NULL,
    "toEmployeeId" TEXT NOT NULL,
    "type" "FeedbackType" NOT NULL,
    "title" TEXT,
    "content" TEXT NOT NULL,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
    "tags" JSONB,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "one_on_one_meetings" (
    "id" TEXT NOT NULL,
    "managerId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "title" TEXT,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "duration" INTEGER NOT NULL DEFAULT 30,
    "location" TEXT,
    "meetingLink" TEXT,
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "isCancelled" BOOLEAN NOT NULL DEFAULT false,
    "cancelReason" TEXT,
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "recurringPattern" TEXT,
    "agenda" TEXT,
    "privateNotes" TEXT,
    "sharedNotes" TEXT,
    "goalsDiscussed" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "one_on_one_meetings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "one_on_one_action_items" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "assignedTo" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3),
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "one_on_one_action_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_cycles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "ReviewCycleType" NOT NULL,
    "year" INTEGER NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "selfAssessmentStart" TIMESTAMP(3),
    "selfAssessmentEnd" TIMESTAMP(3),
    "managerAssessmentStart" TIMESTAMP(3),
    "managerAssessmentEnd" TIMESTAMP(3),
    "calibrationStart" TIMESTAMP(3),
    "calibrationEnd" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "includeSelfAssessment" BOOLEAN NOT NULL DEFAULT true,
    "includeManagerAssessment" BOOLEAN NOT NULL DEFAULT true,
    "includePeerReview" BOOLEAN NOT NULL DEFAULT false,
    "include360Feedback" BOOLEAN NOT NULL DEFAULT false,
    "ratingScale" JSONB,
    "competencies" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "performance_reviews" (
    "id" TEXT NOT NULL,
    "reviewCycleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "managerId" TEXT NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "selfAssessment" TEXT,
    "selfRating" DOUBLE PRECISION,
    "selfCompetencyRatings" JSONB,
    "selfSubmittedAt" TIMESTAMP(3),
    "managerAssessment" TEXT,
    "managerRating" DOUBLE PRECISION,
    "managerCompetencyRatings" JSONB,
    "managerSubmittedAt" TIMESTAMP(3),
    "goalAchievementScore" DOUBLE PRECISION,
    "goalsReviewed" JSONB,
    "finalRating" DOUBLE PRECISION,
    "overallComments" TEXT,
    "developmentAreas" JSONB,
    "strengths" JSONB,
    "promotionRecommendation" BOOLEAN NOT NULL DEFAULT false,
    "salaryIncreaseRecommendation" DOUBLE PRECISION,
    "pipRecommendation" BOOLEAN NOT NULL DEFAULT false,
    "employeeAcknowledgedAt" TIMESTAMP(3),
    "managerFinalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_competencies" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "competencyName" TEXT NOT NULL,
    "competencyCode" TEXT,
    "description" TEXT,
    "selfRating" DOUBLE PRECISION,
    "managerRating" DOUBLE PRECISION,
    "peerRating" DOUBLE PRECISION,
    "finalRating" DOUBLE PRECISION,
    "selfComments" TEXT,
    "managerComments" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_competencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "360_feedback_cycles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "year" INTEGER NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT true,
    "minResponses" INTEGER NOT NULL DEFAULT 3,
    "questionnaireId" TEXT,
    "questionnaire" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "360_feedback_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "360_feedback_requests" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "subjectEmployeeId" TEXT NOT NULL,
    "reviewerEmployeeId" TEXT NOT NULL,
    "reviewerType" TEXT NOT NULL,
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "isDeclined" BOOLEAN NOT NULL DEFAULT false,
    "declineReason" TEXT,
    "nominatedById" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "360_feedback_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "360_feedback_responses" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "rating" DOUBLE PRECISION,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "360_feedback_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pips" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "managerId" TEXT NOT NULL,
    "hrPartnerId" TEXT,
    "status" "PIPStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT NOT NULL,
    "performanceGaps" JSONB,
    "improvementAreas" JSONB NOT NULL,
    "supportPlan" TEXT,
    "resources" JSONB,
    "startDate" TIMESTAMP(3) NOT NULL,
    "originalEndDate" TIMESTAMP(3) NOT NULL,
    "currentEndDate" TIMESTAMP(3) NOT NULL,
    "extensionCount" INTEGER NOT NULL DEFAULT 0,
    "checkInFrequency" TEXT,
    "outcome" TEXT,
    "outcomeNotes" TEXT,
    "outcomeDate" TIMESTAMP(3),
    "reviewId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pip_check_ins" (
    "id" TEXT NOT NULL,
    "pipId" TEXT NOT NULL,
    "checkInDate" TIMESTAMP(3) NOT NULL,
    "conductedById" TEXT NOT NULL,
    "progressNotes" TEXT NOT NULL,
    "areasImproved" JSONB,
    "areasNeedingWork" JSONB,
    "overallProgress" TEXT,
    "nextSteps" TEXT,
    "nextCheckInDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pip_check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_matrix_entries" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "assessmentYear" INTEGER NOT NULL,
    "assessmentQuarter" INTEGER,
    "performanceScore" INTEGER NOT NULL,
    "potentialScore" INTEGER NOT NULL,
    "category" "TalentCategory" NOT NULL,
    "performanceRating" DOUBLE PRECISION,
    "reviewCycleId" TEXT,
    "assessedById" TEXT NOT NULL,
    "justification" TEXT,
    "developmentPlan" JSONB,
    "retentionRisk" TEXT,
    "successorFor" JSONB,
    "readinessLevel" TEXT,
    "careerAspirations" TEXT,
    "mobilityWillingness" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "talent_matrix_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "thumbnail" TEXT,
    "courseType" "CourseType" NOT NULL,
    "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
    "difficultyLevel" "DifficultyLevel" NOT NULL DEFAULT 'BEGINNER',
    "category" TEXT,
    "tags" JSONB,
    "durationMinutes" INTEGER,
    "creditHours" DOUBLE PRECISION,
    "cost" DECIMAL(12,2),
    "currency" TEXT DEFAULT 'INR',
    "prerequisites" JSONB,
    "validityDays" INTEGER,
    "contentUrl" TEXT,
    "syllabus" TEXT,
    "instructorName" TEXT,
    "maxEnrollments" INTEGER,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "isMandatory" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_modules" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "content" TEXT,
    "contentUrl" TEXT,
    "contentType" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "durationMinutes" INTEGER,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_enrollments" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ENROLLED',
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "progressPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastAccessedAt" TIMESTAMP(3),
    "timeSpentMinutes" INTEGER NOT NULL DEFAULT 0,
    "score" DOUBLE PRECISION,
    "grade" TEXT,
    "certificateUrl" TEXT,
    "rating" INTEGER,
    "feedbackText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quizzes" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "passingScore" DOUBLE PRECISION NOT NULL DEFAULT 70,
    "timeLimitMinutes" INTEGER,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "shuffleQuestions" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "questionType" TEXT NOT NULL DEFAULT 'MULTIPLE_CHOICE',
    "options" JSONB,
    "correctAnswer" TEXT,
    "explanation" TEXT,
    "points" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_paths" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "thumbnail" TEXT,
    "pathType" "LearningPathType" NOT NULL,
    "category" TEXT,
    "tags" JSONB,
    "isSequential" BOOLEAN NOT NULL DEFAULT true,
    "totalCredits" DOUBLE PRECISION,
    "estimatedDays" INTEGER,
    "completionCriteria" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_paths_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_courses" (
    "id" TEXT NOT NULL,
    "learningPathId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learning_path_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_sessions" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "courseId" TEXT,
    "sessionType" TEXT NOT NULL DEFAULT 'ILT',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "locationType" TEXT,
    "venue" TEXT,
    "meetingUrl" TEXT,
    "trainerName" TEXT,
    "trainerEmail" TEXT,
    "trainerBio" TEXT,
    "maxCapacity" INTEGER NOT NULL DEFAULT 30,
    "minCapacity" INTEGER NOT NULL DEFAULT 5,
    "costPerPerson" DECIMAL(12,2),
    "totalBudget" DECIMAL(12,2),
    "status" "TrainingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "feedbackFormUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_nominations" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "nominatedById" TEXT,
    "nominationDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "approvalDate" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "attended" BOOLEAN NOT NULL DEFAULT false,
    "attendanceDate" TIMESTAMP(3),
    "feedbackRating" INTEGER,
    "feedbackText" TEXT,
    "effectiveness" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_nominations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skill_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skills" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "proficiencyDefinitions" JSONB,
    "roleMapping" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_skills" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "selfRating" "SkillProficiency",
    "selfAssessmentDate" TIMESTAMP(3),
    "managerRating" "SkillProficiency",
    "managerAssessmentDate" TIMESTAMP(3),
    "assessedById" TEXT,
    "testScore" DOUBLE PRECISION,
    "certificationId" TEXT,
    "targetProficiency" "SkillProficiency",
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certifications" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "issuingBody" TEXT,
    "category" TEXT,
    "isInternal" BOOLEAN NOT NULL DEFAULT false,
    "prerequisites" JSONB,
    "assessmentCriteria" TEXT,
    "validityMonths" INTEGER,
    "renewalRequired" BOOLEAN NOT NULL DEFAULT false,
    "renewalPeriodMonths" INTEGER,
    "cost" DECIMAL(12,2),
    "currency" TEXT DEFAULT 'INR',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_certifications" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "certificationId" TEXT NOT NULL,
    "certificationNumber" TEXT,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "expiryDate" TIMESTAMP(3),
    "status" "CertificationStatus" NOT NULL DEFAULT 'ACTIVE',
    "proofUrl" TEXT,
    "certificateUrl" TEXT,
    "costIncurred" DECIMAL(12,2),
    "reimbursed" BOOLEAN NOT NULL DEFAULT false,
    "renewalReminderSent" BOOLEAN NOT NULL DEFAULT false,
    "renewedFromId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_certifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recognitions" (
    "id" TEXT NOT NULL,
    "giverId" TEXT NOT NULL,
    "receiverId" TEXT NOT NULL,
    "type" "RecognitionType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "badges" JSONB,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "pointsAwarded" INTEGER NOT NULL DEFAULT 0,
    "hashtags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recognitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recognition_reactions" (
    "id" TEXT NOT NULL,
    "recognitionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recognition_reactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recognition_comments" (
    "id" TEXT NOT NULL,
    "recognitionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recognition_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_points" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT,
    "referenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_catalog_items" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "pointsCost" INTEGER NOT NULL,
    "imageUrl" TEXT,
    "vendor" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "quantity" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_redemptions" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "pointsSpent" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "fulfilledAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "surveys" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" "SurveyType" NOT NULL,
    "status" "SurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "isAnonymous" BOOLEAN NOT NULL DEFAULT true,
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "targetAudience" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "surveys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_questions" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "questionType" "QuestionType" NOT NULL,
    "options" JSONB,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "skipLogic" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "survey_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_responses" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "employeeId" TEXT,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "survey_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_answers" (
    "id" TEXT NOT NULL,
    "responseId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "answerText" TEXT,
    "answerValue" INTEGER,
    "selectedOptions" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "survey_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mood_check_ins" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "mood" "MoodLevel" NOT NULL,
    "comment" TEXT,
    "date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mood_check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wellness_programs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "imageUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "targetValue" INTEGER,
    "targetUnit" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wellness_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wellness_enrollments" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ENROLLED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wellness_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_posts" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "postType" "PostType" NOT NULL DEFAULT 'UPDATE',
    "mediaUrls" JSONB,
    "hashtags" JSONB,
    "mentions" JSONB,
    "pollOptions" JSONB,
    "pollEndsAt" TIMESTAMP(3),
    "eventDate" TIMESTAMP(3),
    "eventLocation" TEXT,
    "groupId" TEXT,
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_comments" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "parentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_likes" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL DEFAULT '👍',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_likes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_groups" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "imageUrl" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_group_members" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ideas" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT,
    "tags" JSONB,
    "status" "IdeaStatus" NOT NULL DEFAULT 'SUBMITTED',
    "evaluatorId" TEXT,
    "evaluationNotes" TEXT,
    "evaluatedAt" TIMESTAMP(3),
    "implementationPlan" TEXT,
    "implementedAt" TIMESTAMP(3),
    "impactDescription" TEXT,
    "pointsAwarded" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ideas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_votes" (
    "id" TEXT NOT NULL,
    "ideaId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_comments" (
    "id" TEXT NOT NULL,
    "ideaId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idea_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_claims" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "claimNumber" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "ExpenseCategory" NOT NULL,
    "customCategoryId" TEXT,
    "expenseDate" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "receiptUrls" JSONB,
    "merchantName" TEXT,
    "invoiceNumber" TEXT,
    "travelRequestId" TEXT,
    "distanceKm" DECIMAL(8,2),
    "ratePerKm" DECIMAL(6,2),
    "mileageAmount" DECIMAL(12,2),
    "perDiemDays" INTEGER,
    "perDiemRate" DECIMAL(12,2),
    "perDiemAmount" DECIMAL(12,2),
    "foreignAmount" DECIMAL(12,2),
    "foreignCurrency" TEXT,
    "exchangeRate" DECIMAL(10,4),
    "policyViolation" BOOLEAN NOT NULL DEFAULT false,
    "violationNote" TEXT,
    "budgetCheckStatus" "BudgetCheckStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "budgetCheckNote" TEXT,
    "policyValidatedAt" TIMESTAMP(3),
    "status" "ExpenseStatus" NOT NULL DEFAULT 'DRAFT',
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "approvedAmount" DECIMAL(12,2),
    "paidAt" TIMESTAMP(3),
    "paymentReference" TEXT,
    "payoutBatchId" TEXT,
    "financeVerifierEmployeeId" TEXT,
    "financeVerifiedAt" TIMESTAMP(3),
    "financeVerificationNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "travel_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tripType" TEXT NOT NULL DEFAULT 'DOMESTIC',
    "departureDate" DATE NOT NULL,
    "returnDate" DATE NOT NULL,
    "fromCity" TEXT NOT NULL,
    "toCity" TEXT NOT NULL,
    "itinerary" JSONB,
    "travelClass" "TravelClass" NOT NULL DEFAULT 'ECONOMY',
    "needsHotel" BOOLEAN NOT NULL DEFAULT false,
    "hotelBudget" DECIMAL(12,2),
    "needsTransport" BOOLEAN NOT NULL DEFAULT false,
    "bookingAssistanceRequired" BOOLEAN NOT NULL DEFAULT false,
    "preferredVendor" TEXT,
    "bookingReference" TEXT,
    "estimatedCost" DECIMAL(12,2) NOT NULL,
    "advanceAmount" DECIMAL(12,2),
    "advancePaidAt" TIMESTAMP(3),
    "forexRequired" BOOLEAN NOT NULL DEFAULT false,
    "forexAmount" DECIMAL(12,2),
    "forexCurrency" TEXT,
    "policyViolation" BOOLEAN NOT NULL DEFAULT false,
    "violationNote" TEXT,
    "policyValidatedAt" TIMESTAMP(3),
    "status" "TravelRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "actualCost" DECIMAL(12,2),
    "settlementStatus" TEXT,
    "reconciliationNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "travel_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_advances" (
    "id" TEXT NOT NULL,
    "advanceNumber" TEXT NOT NULL,
    "type" "AdvanceType" NOT NULL,
    "purpose" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "requestedAmount" DECIMAL(12,2) NOT NULL,
    "approvedAmount" DECIMAL(12,2),
    "disbursedAmount" DECIMAL(12,2),
    "settledAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "recoveredAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "balanceAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "employeeId" TEXT NOT NULL,
    "travelRequestId" TEXT,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'DRAFT',
    "approverId" TEXT,
    "approverComments" TEXT,
    "approvedAt" TIMESTAMP(3),
    "disbursedById" TEXT,
    "disbursementReference" TEXT,
    "disbursedAt" TIMESTAMP(3),
    "settlementNotes" TEXT,
    "settledAt" TIMESTAMP(3),
    "balanceRecoveryReference" TEXT,
    "recoveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_custom_categories" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_custom_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_policies" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "ExpenseCategory",
    "customCategoryId" TEXT,
    "gradeId" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "maxAmountPerClaim" DECIMAL(12,2),
    "monthlyBudgetLimit" DECIMAL(12,2),
    "minReceiptAmount" DECIMAL(12,2),
    "perDiemLimit" DECIMAL(12,2),
    "mileageRate" DECIMAL(12,2),
    "allowForeignCurrency" BOOLEAN NOT NULL DEFAULT true,
    "requiresReceipt" BOOLEAN NOT NULL DEFAULT false,
    "requiresManagerApproval" BOOLEAN NOT NULL DEFAULT true,
    "requiresFinanceVerification" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "travel_policies" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gradeId" TEXT,
    "tripType" TEXT,
    "allowedTravelClass" "TravelClass",
    "maxTripBudget" DECIMAL(12,2),
    "hotelNightlyLimit" DECIMAL(12,2),
    "dailyMealPerDiem" DECIMAL(12,2),
    "maxAdvanceAmount" DECIMAL(12,2),
    "bookingAdvanceNoticeDays" INTEGER,
    "preferredVendors" JSONB,
    "requiresBookingAssistance" BOOLEAN NOT NULL DEFAULT false,
    "requiresAdvanceApproval" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "travel_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "per_diem_rates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gradeId" TEXT,
    "tripType" TEXT,
    "city" TEXT,
    "country" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "amountPerDay" DECIMAL(12,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "per_diem_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_payout_batches" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "payoutReference" TEXT,
    "payoutDate" TIMESTAMP(3),
    "remarks" TEXT,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_payout_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corporate_cards" (
    "id" TEXT NOT NULL,
    "cardNumberMasked" TEXT NOT NULL,
    "cardToken" TEXT,
    "issuer" TEXT NOT NULL,
    "cardType" TEXT,
    "creditLimit" DECIMAL(12,2) NOT NULL,
    "availableLimit" DECIMAL(12,2),
    "billingCycleDay" INTEGER,
    "issuedDate" DATE,
    "expiryDate" DATE,
    "status" "CorporateCardStatus" NOT NULL DEFAULT 'ACTIVE',
    "isVirtual" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "cardholderId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "corporate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corporate_card_transactions" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "transactionDate" TIMESTAMP(3) NOT NULL,
    "postedDate" TIMESTAMP(3),
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "merchantName" TEXT NOT NULL,
    "merchantCategory" TEXT,
    "description" TEXT,
    "externalReference" TEXT,
    "expenseCategory" "ExpenseCategory",
    "status" "CardTransactionStatus" NOT NULL DEFAULT 'IMPORTED',
    "isPersonal" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "importBatchId" TEXT,
    "relatedExpenseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "corporate_card_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corporate_card_statements" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "statementMonth" INTEGER NOT NULL,
    "statementYear" INTEGER NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "statementDate" DATE NOT NULL,
    "dueDate" DATE,
    "openingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "closingBalance" DECIMAL(12,2) NOT NULL,
    "totalDebits" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalCredits" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "StatementStatus" NOT NULL DEFAULT 'OPEN',
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "corporate_card_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "assetCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "assetType" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'AVAILABLE',
    "brand" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "specifications" JSONB,
    "purchaseDate" DATE,
    "purchasePrice" DECIMAL(12,2),
    "vendor" TEXT,
    "invoiceNumber" TEXT,
    "invoiceUrl" TEXT,
    "warrantyExpiry" DATE,
    "warrantyVendor" TEXT,
    "amcExpiry" DATE,
    "amcVendor" TEXT,
    "locationId" TEXT,
    "currentLocation" TEXT,
    "licenseKey" TEXT,
    "licenseExpiry" DATE,
    "licensedSeats" INTEGER,
    "depreciationRate" DECIMAL(5,2),
    "currentValue" DECIMAL(12,2),
    "condition" TEXT,
    "conditionNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_allocations" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "allocatedDate" DATE NOT NULL,
    "returnDate" DATE,
    "expectedReturn" DATE,
    "allocatedById" TEXT,
    "handoverNotes" TEXT,
    "acknowledgement" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedAt" TIMESTAMP(3),
    "returnCondition" TEXT,
    "returnNotes" TEXT,
    "returnAcceptedById" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "assetType" "AssetType" NOT NULL,
    "justification" TEXT NOT NULL,
    "urgency" TEXT NOT NULL DEFAULT 'NORMAL',
    "specifications" TEXT,
    "status" "AssetRequestStatus" NOT NULL DEFAULT 'PENDING',
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "fulfilledAssetId" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_maintenance_requests" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "approverId" TEXT,
    "resolvedById" TEXT,
    "status" "AssetMaintenanceStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "AssetMaintenancePriority" NOT NULL DEFAULT 'NORMAL',
    "issueType" TEXT,
    "description" TEXT NOT NULL,
    "requestedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scheduledDate" DATE,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "resolutionNotes" TEXT,
    "vendorName" TEXT,
    "maintenanceCost" DECIMAL(12,2),
    "conditionBefore" TEXT,
    "conditionAfter" TEXT,
    "resultingAssetStatus" "AssetStatus",
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_maintenance_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_lifecycle_events" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "eventType" "AssetLifecycleEventType" NOT NULL,
    "actorEmployeeId" TEXT,
    "allocationId" TEXT,
    "assetRequestId" TEXT,
    "maintenanceRequestId" TEXT,
    "notes" TEXT,
    "metadata" JSONB,
    "eventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_lifecycle_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "DocumentCategory" NOT NULL,
    "documentType" TEXT,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "fileSize" INTEGER,
    "mimeType" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "parentId" TEXT,
    "tags" JSONB,
    "metadata" JSONB,
    "expiryDate" DATE,
    "expiryAlertSent" BOOLEAN NOT NULL DEFAULT false,
    "isConfidential" BOOLEAN NOT NULL DEFAULT false,
    "accessLevel" TEXT NOT NULL DEFAULT 'EMPLOYEE',
    "uploadedById" TEXT,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "isESigned" BOOLEAN NOT NULL DEFAULT false,
    "signedById" TEXT,
    "signedAt" TIMESTAMP(3),
    "signatureProvider" TEXT,
    "signatureReference" TEXT,
    "signatureMetadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_share_links" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "recipientEmails" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "maxDownloads" INTEGER,
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "lastAccessedAt" TIMESTAMP(3),
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_share_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "ticketNumber" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "TicketCategory" NOT NULL,
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "assigneeId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "slaDeadline" TIMESTAMP(3),
    "slaBreached" BOOLEAN NOT NULL DEFAULT false,
    "firstResponseAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "satisfactionRating" INTEGER,
    "satisfactionComment" TEXT,
    "isEscalated" BOOLEAN NOT NULL DEFAULT false,
    "escalatedToId" TEXT,
    "escalatedAt" TIMESTAMP(3),
    "escalationReason" TEXT,
    "attachments" JSONB,
    "tags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_comments" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "isInternal" BOOLEAN NOT NULL DEFAULT false,
    "attachments" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ticket_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_base_articles" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "excerpt" TEXT,
    "category" TEXT NOT NULL,
    "subcategory" TEXT,
    "tags" JSONB,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "authorId" TEXT,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "helpfulCount" INTEGER NOT NULL DEFAULT 0,
    "notHelpfulCount" INTEGER NOT NULL DEFAULT 0,
    "metaTitle" TEXT,
    "metaDescription" TEXT,
    "relatedArticles" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_base_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_documents" (
    "id" TEXT NOT NULL,
    "policyCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "PolicyStatus" NOT NULL DEFAULT 'DRAFT',
    "content" TEXT,
    "fileUrl" TEXT,
    "tags" JSONB,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "effectiveDate" DATE,
    "publishedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "notificationSentAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "publishedById" TEXT,
    "parentPolicyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "policy_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_acknowledgements" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_acknowledgements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_consent_records" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "consentType" "ConsentType" NOT NULL,
    "status" "ConsentStatus" NOT NULL DEFAULT 'GRANTED',
    "purpose" TEXT NOT NULL,
    "source" TEXT,
    "grantedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_consent_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_subject_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestType" "DataRequestType" NOT NULL,
    "status" "DataRequestStatus" NOT NULL DEFAULT 'OPEN',
    "details" TEXT,
    "evidenceUrls" JSONB,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "resolutionNotes" TEXT,
    "assignedToId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_subject_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "internal_compliance_audits" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "auditCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "scope" TEXT,
    "status" "InternalAuditStatus" NOT NULL DEFAULT 'PLANNED',
    "severity" "InternalAuditSeverity" NOT NULL DEFAULT 'MEDIUM',
    "scheduledDate" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "ownerId" TEXT,
    "findingsSummary" TEXT,
    "checklistItems" JSONB,
    "findings" JSONB,
    "correctiveActions" JSONB,
    "actionItems" JSONB,
    "evidenceUrls" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "internal_compliance_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statutory_compliance_requirements" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "complianceCode" TEXT NOT NULL,
    "area" "ComplianceArea" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "frequency" "ComplianceFrequency" NOT NULL DEFAULT 'MONTHLY',
    "status" "ComplianceRequirementStatus" NOT NULL DEFAULT 'PENDING',
    "dueDate" DATE NOT NULL,
    "nextDueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "ownerEmployeeId" TEXT,
    "createdByEmployeeId" TEXT,
    "reminderDaysBefore" INTEGER NOT NULL DEFAULT 7,
    "lastReminderSentAt" TIMESTAMP(3),
    "documentUrls" JSONB,
    "referenceNumber" TEXT,
    "remarks" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "statutory_compliance_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_breach_incidents" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "incidentCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "BreachIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "riskLevel" "PrivacyRiskLevel" NOT NULL DEFAULT 'MEDIUM',
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reportedAt" TIMESTAMP(3),
    "authorityNotifiedAt" TIMESTAMP(3),
    "dataSubjectsNotifiedAt" TIMESTAMP(3),
    "affectedRecords" INTEGER,
    "ownerEmployeeId" TEXT,
    "rootCause" TEXT,
    "mitigationPlan" TEXT,
    "remediationStatus" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_breach_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacy_impact_assessments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "assessmentCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "processingActivity" TEXT NOT NULL,
    "status" "PrivacyAssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "riskLevel" "PrivacyRiskLevel" NOT NULL DEFAULT 'MEDIUM',
    "assessorEmployeeId" TEXT,
    "assessmentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewDueDate" TIMESTAMP(3),
    "findingsSummary" TEXT,
    "recommendations" JSONB,
    "controls" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "privacy_impact_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_catalog_items" (
    "id" TEXT NOT NULL,
    "serviceCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "requestFormSchema" JSONB,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "slaHours" INTEGER,
    "status" "ServiceItemStatus" NOT NULL DEFAULT 'ACTIVE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "ownerId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_requests" (
    "id" TEXT NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "formData" JSONB,
    "serviceId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approverComments" TEXT,
    "assignedToId" TEXT,
    "startedAt" TIMESTAMP(3),
    "fulfilledAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "slaDeadline" TIMESTAMP(3),
    "slaBreached" BOOLEAN NOT NULL DEFAULT false,
    "resolutionNotes" TEXT,
    "satisfactionRating" INTEGER,
    "satisfactionFeedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_scans" (
    "id" TEXT NOT NULL,
    "expenseClaimId" TEXT,
    "scannedById" TEXT NOT NULL,
    "imageUrl" TEXT,
    "rawText" TEXT,
    "merchantName" TEXT,
    "invoiceNumber" TEXT,
    "expenseDate" DATE,
    "totalAmount" DECIMAL(12,2),
    "currency" TEXT DEFAULT 'INR',
    "provider" TEXT NOT NULL DEFAULT 'OCR_SPACE',
    "confidence" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "receipt_scans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_reports" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "queryConfig" JSONB NOT NULL,
    "columns" JSONB NOT NULL,
    "filters" JSONB,
    "sortConfig" JSONB,
    "groupBy" TEXT,
    "aggregations" JSONB,
    "visualizations" JSONB,
    "defaultFormat" "ReportFormat" NOT NULL DEFAULT 'TABLE',
    "exportFormats" "ReportExportFormat"[],
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "companyId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_reports" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "frequency" "ScheduleFrequency" NOT NULL,
    "dayOfWeek" INTEGER,
    "dayOfMonth" INTEGER,
    "timeOfDay" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "exportFormat" "ReportExportFormat" NOT NULL DEFAULT 'EXCEL',
    "recipientEmails" TEXT[],
    "recipientEmployeeIds" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_dashboards" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "layout" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "companyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_dashboards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dashboard_widgets" (
    "id" TEXT NOT NULL,
    "dashboardId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "widgetType" TEXT NOT NULL,
    "dataSource" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "position" JSONB NOT NULL,
    "size" JSONB NOT NULL,
    "refreshInterval" INTEGER DEFAULT 300,
    "isVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_widgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attrition_predictions" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "predictionType" "PredictionType" NOT NULL DEFAULT 'ATTRITION_RISK',
    "riskLevel" "RiskLevel" NOT NULL,
    "riskScore" DECIMAL(5,2) NOT NULL,
    "confidence" DECIMAL(5,2) NOT NULL,
    "factors" JSONB NOT NULL,
    "recommendations" JSONB,
    "predictionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "modelVersion" TEXT NOT NULL DEFAULT '1.0',
    "isAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "actionTaken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attrition_predictions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workforce_forecasts" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "departmentId" TEXT,
    "forecastDate" DATE NOT NULL,
    "forecastPeriod" TEXT NOT NULL,
    "currentHeadcount" INTEGER NOT NULL,
    "projectedAttrition" INTEGER NOT NULL,
    "projectedHiring" INTEGER NOT NULL,
    "projectedHeadcount" INTEGER NOT NULL,
    "demandForecast" INTEGER NOT NULL,
    "supplyGap" INTEGER NOT NULL,
    "assumptions" JSONB,
    "factors" JSONB,
    "modelVersion" TEXT NOT NULL DEFAULT '1.0',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workforce_forecasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chatbot_conversations" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "satisfactionRating" INTEGER,
    "feedbackText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chatbot_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chatbot_messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "intent" "ChatbotIntent",
    "confidence" DECIMAL(5,2),
    "metadata" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chatbot_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendations" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" "RecommendationType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "reasoning" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 5,
    "confidence" DECIMAL(5,2) NOT NULL,
    "actionUrl" TEXT,
    "actionLabel" TEXT,
    "metadata" JSONB,
    "isViewed" BOOLEAN NOT NULL DEFAULT false,
    "viewedAt" TIMESTAMP(3),
    "isDismissed" BOOLEAN NOT NULL DEFAULT false,
    "dismissedAt" TIMESTAMP(3),
    "isActedUpon" BOOLEAN NOT NULL DEFAULT false,
    "actedUponAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "modelVersion" TEXT NOT NULL DEFAULT '1.0',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_snapshots" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "snapshotDate" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_configs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "category" "IntegrationCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "config" JSONB NOT NULL,
    "metadata" JSONB,
    "status" "IntegrationStatus" NOT NULL DEFAULT 'PENDING_SETUP',
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "ssoEnabled" BOOLEAN NOT NULL DEFAULT false,
    "ssoMetadata" JSONB,
    "syncEnabled" BOOLEAN NOT NULL DEFAULT false,
    "syncDirection" TEXT,
    "syncSchedule" TEXT,
    "syncMapping" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_sync_logs" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "recordsTotal" INTEGER NOT NULL DEFAULT 0,
    "recordsOk" INTEGER NOT NULL DEFAULT 0,
    "recordsFail" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "errors" JSONB,
    "summary" JSONB,

    CONSTRAINT "integration_sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_endpoints" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "integrationId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "url" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "events" "WebhookEventType"[],
    "headers" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "retryCount" INTEGER NOT NULL DEFAULT 3,
    "timeoutMs" INTEGER NOT NULL DEFAULT 30000,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "lastTriggeredAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastFailureAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "eventType" "WebhookEventType" NOT NULL,
    "payload" JSONB NOT NULL,
    "statusCode" INTEGER,
    "responseBody" TEXT,
    "duration" INTEGER,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "success" BOOLEAN NOT NULL DEFAULT false,
    "errorMessage" TEXT,
    "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "keyHash" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "scopes" TEXT[],
    "ipWhitelist" TEXT[],
    "rateLimit" INTEGER NOT NULL DEFAULT 1000,
    "rateLimitUnit" TEXT NOT NULL DEFAULT 'hour',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "usageCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_key_usage_logs" (
    "id" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "duration" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_key_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_transfers" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "fromCompanyId" TEXT NOT NULL,
    "toCompanyId" TEXT NOT NULL,
    "fromDepartmentId" TEXT,
    "toDepartmentId" TEXT,
    "fromLocationId" TEXT,
    "toLocationId" TEXT,
    "fromDesignationId" TEXT,
    "toDesignationId" TEXT,
    "transferType" "TransferType" NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'DRAFT',
    "effectiveDate" DATE NOT NULL,
    "completedDate" TIMESTAMP(3),
    "reason" TEXT,
    "notes" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "salaryRevision" BOOLEAN NOT NULL DEFAULT false,
    "newCompensation" JSONB,
    "clearanceCompleted" BOOLEAN NOT NULL DEFAULT false,
    "assetsReturned" BOOLEAN NOT NULL DEFAULT false,
    "accessTransferred" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "entity_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "currency_exchange_rates" (
    "id" TEXT NOT NULL,
    "fromCurrency" TEXT NOT NULL,
    "toCurrency" TEXT NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "currency_exchange_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "externalId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiry" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sso_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_policies" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "InsurancePolicyType" NOT NULL,
    "provider" TEXT NOT NULL,
    "policyNumber" TEXT NOT NULL,
    "description" TEXT,
    "sumInsured" DECIMAL(14,2),
    "premiumAmount" DECIMAL(14,2),
    "premiumDeductionEnabled" BOOLEAN NOT NULL DEFAULT false,
    "policyStartDate" DATE,
    "policyEndDate" DATE,
    "contactDetails" JSONB,
    "policyDetails" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_dependents" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "dateOfBirth" DATE,
    "gender" TEXT,
    "memberCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_dependents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_ecards" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "dependentId" TEXT,
    "cardNumber" TEXT NOT NULL,
    "downloadUrl" TEXT NOT NULL,
    "validFrom" DATE,
    "validTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_ecards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_claims" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "dependentId" TEXT,
    "claimNumber" TEXT NOT NULL,
    "status" "InsuranceClaimStatus" NOT NULL DEFAULT 'SUBMITTED',
    "treatmentDate" DATE,
    "hospitalName" TEXT,
    "claimAmount" DECIMAL(14,2),
    "approvedAmount" DECIMAL(14,2),
    "settledAmount" DECIMAL(14,2),
    "claimDetails" JSONB,
    "remarks" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_network_hospitals" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT,
    "pincode" TEXT,
    "address" TEXT,
    "contactNumber" TEXT,
    "isCashless" BOOLEAN NOT NULL DEFAULT true,
    "specialties" JSONB,
    "metadata" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_network_hospitals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flexi_components" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "annualLimit" DECIMAL(14,2),
    "monthlyLimit" DECIMAL(14,2),
    "taxExemptLimit" DECIMAL(14,2),
    "isProofRequired" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flexi_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flexi_declaration_windows" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flexi_declaration_windows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flexi_declarations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "windowId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "FlexiDeclarationStatus" NOT NULL DEFAULT 'DRAFT',
    "selectedComponents" JSONB,
    "totalDeclaredAmount" DECIMAL(14,2),
    "estimatedTaxSaving" DECIMAL(14,2),
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "payrollSyncedAt" TIMESTAMP(3),
    "reviewerEmployeeId" TEXT,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flexi_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flexi_proof_submissions" (
    "id" TEXT NOT NULL,
    "declarationId" TEXT NOT NULL,
    "componentCode" TEXT NOT NULL,
    "documentUrl" TEXT NOT NULL,
    "status" "FlexiProofStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "verifierEmployeeId" TEXT,
    "remarks" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flexi_proof_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perk_vendors" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "website" TEXT,
    "metadata" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perk_vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perk_catalog_items" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendorId" TEXT,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "PerkType" NOT NULL,
    "description" TEXT,
    "eligibility" JSONB,
    "discountDetails" JSONB,
    "enrollmentRequired" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perk_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perk_enrollments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "perkId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "PerkEnrollmentStatus" NOT NULL DEFAULT 'PENDING',
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "remarks" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perk_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perk_usages" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "perkId" TEXT NOT NULL,
    "enrollmentId" TEXT,
    "employeeId" TEXT NOT NULL,
    "usageDate" DATE NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "amountSaved" DECIMAL(14,2),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perk_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "esop_grants" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "grantCode" TEXT NOT NULL,
    "grantDate" DATE NOT NULL,
    "totalOptions" INTEGER NOT NULL,
    "strikePrice" DECIMAL(14,2) NOT NULL,
    "vestingStartDate" DATE NOT NULL,
    "vestingCliffMonths" INTEGER NOT NULL DEFAULT 12,
    "vestingFrequencyMonths" INTEGER NOT NULL DEFAULT 3,
    "exerciseWindowStart" TIMESTAMP(3),
    "exerciseWindowEnd" TIMESTAMP(3),
    "expirationDate" TIMESTAMP(3),
    "taxRate" DECIMAL(5,2),
    "metadata" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "esop_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "esop_vesting_events" (
    "id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "vestDate" DATE NOT NULL,
    "optionsVested" INTEGER NOT NULL,
    "optionsExercised" INTEGER NOT NULL DEFAULT 0,
    "optionsLapsed" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "esop_vesting_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "esop_exercise_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "optionsToExercise" INTEGER NOT NULL,
    "exercisePrice" DECIMAL(14,2) NOT NULL,
    "status" "EsopExerciseStatus" NOT NULL DEFAULT 'PENDING',
    "approvedByEmployeeId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "remarks" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "esop_exercise_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retirement_benefit_profiles" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "pfUan" TEXT,
    "pfNumber" TEXT,
    "pfContributionEmployee" DECIMAL(14,2),
    "pfContributionEmployer" DECIMAL(14,2),
    "vpfEnabled" BOOLEAN NOT NULL DEFAULT false,
    "vpfPercentage" DECIMAL(5,2),
    "npsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "npsPran" TEXT,
    "npsContributionEmployee" DECIMAL(14,2),
    "npsContributionEmployer" DECIMAL(14,2),
    "gratuityEligibleDate" DATE,
    "gratuityLastDrawnSalary" DECIMAL(14,2),
    "superannuationEnabled" BOOLEAN NOT NULL DEFAULT false,
    "superannuationProvider" TEXT,
    "superannuationContribution" DECIMAL(14,2),
    "metadata" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retirement_benefit_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retirement_contributions" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "type" "RetirementContributionType" NOT NULL,
    "contributionDate" DATE NOT NULL,
    "employeeContribution" DECIMAL(14,2),
    "employerContribution" DECIMAL(14,2),
    "referenceNumber" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retirement_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "salary_components_companyId_idx" ON "salary_components"("companyId");

-- CreateIndex
CREATE INDEX "salary_components_componentType_idx" ON "salary_components"("componentType");

-- CreateIndex
CREATE INDEX "salary_components_isActive_idx" ON "salary_components"("isActive");

-- CreateIndex
CREATE INDEX "salary_components_isStatutory_idx" ON "salary_components"("isStatutory");

-- CreateIndex
CREATE INDEX "salary_components_companyId_componentType_idx" ON "salary_components"("companyId", "componentType");

-- CreateIndex
CREATE INDEX "salary_components_companyId_isActive_idx" ON "salary_components"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "salary_components_code_companyId_key" ON "salary_components"("code", "companyId");

-- CreateIndex
CREATE INDEX "salary_structure_components_structureId_idx" ON "salary_structure_components"("structureId");

-- CreateIndex
CREATE INDEX "salary_structure_components_componentId_idx" ON "salary_structure_components"("componentId");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_components_structureId_componentId_key" ON "salary_structure_components"("structureId", "componentId");

-- CreateIndex
CREATE INDEX "employee_salaries_employeeId_isCurrent_idx" ON "employee_salaries"("employeeId", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_components_employeeSalaryId_componentId_key" ON "employee_salary_components"("employeeSalaryId", "componentId");

-- CreateIndex
CREATE INDEX "payroll_statutory_filings_payrollRunId_idx" ON "payroll_statutory_filings"("payrollRunId");

-- CreateIndex
CREATE INDEX "payroll_statutory_filings_filingType_filingStatus_idx" ON "payroll_statutory_filings"("filingType", "filingStatus");

-- CreateIndex
CREATE INDEX "payroll_statutory_filings_filingYear_filingMonth_idx" ON "payroll_statutory_filings"("filingYear", "filingMonth");

-- CreateIndex
CREATE INDEX "payslip_items_payslipId_idx" ON "payslip_items"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_items_componentId_idx" ON "payslip_items"("componentId");

-- CreateIndex
CREATE INDEX "tax_slabs_financialYear_regime_isActive_idx" ON "tax_slabs"("financialYear", "regime", "isActive");

-- CreateIndex
CREATE INDEX "tax_slabs_effectiveFrom_effectiveTo_idx" ON "tax_slabs"("effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "tax_slabs_financialYear_regime_minIncome_key" ON "tax_slabs"("financialYear", "regime", "minIncome");

-- CreateIndex
CREATE INDEX "loans_employeeId_idx" ON "loans"("employeeId");

-- CreateIndex
CREATE INDEX "loans_status_idx" ON "loans"("status");

-- CreateIndex
CREATE INDEX "loans_loanType_idx" ON "loans"("loanType");

-- CreateIndex
CREATE INDEX "loans_approverId_idx" ON "loans"("approverId");

-- CreateIndex
CREATE INDEX "loans_disbursementDate_idx" ON "loans"("disbursementDate");

-- CreateIndex
CREATE INDEX "loans_employeeId_status_idx" ON "loans"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "job_requisitions_requisitionCode_key" ON "job_requisitions"("requisitionCode");

-- CreateIndex
CREATE INDEX "job_requisitions_companyId_idx" ON "job_requisitions"("companyId");

-- CreateIndex
CREATE INDEX "job_requisitions_status_idx" ON "job_requisitions"("status");

-- CreateIndex
CREATE INDEX "job_requisitions_departmentId_idx" ON "job_requisitions"("departmentId");

-- CreateIndex
CREATE INDEX "job_requisitions_locationId_idx" ON "job_requisitions"("locationId");

-- CreateIndex
CREATE INDEX "job_requisitions_requesterId_idx" ON "job_requisitions"("requesterId");

-- CreateIndex
CREATE INDEX "job_requisitions_approverId_idx" ON "job_requisitions"("approverId");

-- CreateIndex
CREATE INDEX "job_requisitions_requisitionType_idx" ON "job_requisitions"("requisitionType");

-- CreateIndex
CREATE INDEX "job_requisitions_priority_idx" ON "job_requisitions"("priority");

-- CreateIndex
CREATE INDEX "job_requisitions_companyId_status_idx" ON "job_requisitions"("companyId", "status");

-- CreateIndex
CREATE INDEX "job_requisitions_companyId_departmentId_idx" ON "job_requisitions"("companyId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "candidates_email_key" ON "candidates"("email");

-- CreateIndex
CREATE INDEX "candidates_email_idx" ON "candidates"("email");

-- CreateIndex
CREATE INDEX "candidates_source_idx" ON "candidates"("source");

-- CreateIndex
CREATE INDEX "candidates_createdAt_idx" ON "candidates"("createdAt");

-- CreateIndex
CREATE INDEX "candidate_saved_searches_employeeId_idx" ON "candidate_saved_searches"("employeeId");

-- CreateIndex
CREATE INDEX "job_applications_candidateId_idx" ON "job_applications"("candidateId");

-- CreateIndex
CREATE INDEX "job_applications_requisitionId_idx" ON "job_applications"("requisitionId");

-- CreateIndex
CREATE INDEX "job_applications_stage_idx" ON "job_applications"("stage");

-- CreateIndex
CREATE INDEX "job_applications_status_idx" ON "job_applications"("status");

-- CreateIndex
CREATE INDEX "job_applications_requisitionId_stage_idx" ON "job_applications"("requisitionId", "stage");

-- CreateIndex
CREATE INDEX "job_applications_requisitionId_status_idx" ON "job_applications"("requisitionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "job_applications_candidateId_requisitionId_key" ON "job_applications"("candidateId", "requisitionId");

-- CreateIndex
CREATE INDEX "candidate_assessments_applicationId_idx" ON "candidate_assessments"("applicationId");

-- CreateIndex
CREATE INDEX "candidate_assessments_candidateId_idx" ON "candidate_assessments"("candidateId");

-- CreateIndex
CREATE INDEX "candidate_assessments_assessmentType_status_idx" ON "candidate_assessments"("assessmentType", "status");

-- CreateIndex
CREATE INDEX "candidate_assessments_scheduledAt_idx" ON "candidate_assessments"("scheduledAt");

-- CreateIndex
CREATE INDEX "interviews_applicationId_idx" ON "interviews"("applicationId");

-- CreateIndex
CREATE INDEX "interviews_interviewerId_idx" ON "interviews"("interviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "offers_applicationId_key" ON "offers"("applicationId");

-- CreateIndex
CREATE INDEX "background_verifications_candidateId_idx" ON "background_verifications"("candidateId");

-- CreateIndex
CREATE INDEX "employee_referrals_referrerId_idx" ON "employee_referrals"("referrerId");

-- CreateIndex
CREATE UNIQUE INDEX "employee_referrals_referrerId_candidateId_key" ON "employee_referrals"("referrerId", "candidateId");

-- CreateIndex
CREATE INDEX "manpower_plans_companyId_fiscalYear_idx" ON "manpower_plans"("companyId", "fiscalYear");

-- CreateIndex
CREATE INDEX "manpower_plans_status_idx" ON "manpower_plans"("status");

-- CreateIndex
CREATE UNIQUE INDEX "manpower_plans_companyId_fiscalYear_title_key" ON "manpower_plans"("companyId", "fiscalYear", "title");

-- CreateIndex
CREATE INDEX "manpower_plan_departments_departmentId_idx" ON "manpower_plan_departments"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "manpower_plan_departments_planId_departmentId_key" ON "manpower_plan_departments"("planId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "job_postings_slug_key" ON "job_postings"("slug");

-- CreateIndex
CREATE INDEX "job_postings_requisitionId_idx" ON "job_postings"("requisitionId");

-- CreateIndex
CREATE INDEX "job_postings_companyId_status_idx" ON "job_postings"("companyId", "status");

-- CreateIndex
CREATE INDEX "recruitment_stage_configs_companyId_sequence_idx" ON "recruitment_stage_configs"("companyId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_stage_configs_companyId_stageCode_key" ON "recruitment_stage_configs"("companyId", "stageCode");

-- CreateIndex
CREATE INDEX "referral_policies_companyId_isActive_idx" ON "referral_policies"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "recruitment_metric_snapshots_companyId_snapshotDate_idx" ON "recruitment_metric_snapshots"("companyId", "snapshotDate");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_metric_snapshots_companyId_snapshotDate_key" ON "recruitment_metric_snapshots"("companyId", "snapshotDate");

-- CreateIndex
CREATE UNIQUE INDEX "onboardings_employeeId_key" ON "onboardings"("employeeId");

-- CreateIndex
CREATE INDEX "onboarding_tasks_onboardingId_idx" ON "onboarding_tasks"("onboardingId");

-- CreateIndex
CREATE INDEX "onboarding_tasks_status_idx" ON "onboarding_tasks"("status");

-- CreateIndex
CREATE INDEX "buddy_assignments_employeeId_idx" ON "buddy_assignments"("employeeId");

-- CreateIndex
CREATE INDEX "buddy_assignments_buddyId_idx" ON "buddy_assignments"("buddyId");

-- CreateIndex
CREATE INDEX "buddy_assignments_isActive_idx" ON "buddy_assignments"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "buddy_assignments_employeeId_buddyId_key" ON "buddy_assignments"("employeeId", "buddyId");

-- CreateIndex
CREATE INDEX "onboarding_policy_acknowledgments_onboardingId_idx" ON "onboarding_policy_acknowledgments"("onboardingId");

-- CreateIndex
CREATE UNIQUE INDEX "onboarding_policy_acknowledgments_onboardingId_policyName_key" ON "onboarding_policy_acknowledgments"("onboardingId", "policyName");

-- CreateIndex
CREATE INDEX "onboarding_form_submissions_onboardingId_idx" ON "onboarding_form_submissions"("onboardingId");

-- CreateIndex
CREATE UNIQUE INDEX "onboarding_form_submissions_onboardingId_formType_key" ON "onboarding_form_submissions"("onboardingId", "formType");

-- CreateIndex
CREATE INDEX "onboarding_reminder_logs_onboardingId_reminderType_idx" ON "onboarding_reminder_logs"("onboardingId", "reminderType");

-- CreateIndex
CREATE INDEX "onboarding_reminder_logs_sentAt_idx" ON "onboarding_reminder_logs"("sentAt");

-- CreateIndex
CREATE INDEX "onboarding_escalations_onboardingId_status_idx" ON "onboarding_escalations"("onboardingId", "status");

-- CreateIndex
CREATE INDEX "onboarding_escalations_taskId_idx" ON "onboarding_escalations"("taskId");

-- CreateIndex
CREATE INDEX "onboarding_milestones_onboardingId_idx" ON "onboarding_milestones"("onboardingId");

-- CreateIndex
CREATE UNIQUE INDEX "onboarding_milestones_onboardingId_milestoneType_key" ON "onboarding_milestones"("onboardingId", "milestoneType");

-- CreateIndex
CREATE INDEX "onboarding_feedback_onboardingId_idx" ON "onboarding_feedback"("onboardingId");

-- CreateIndex
CREATE INDEX "onboarding_feedback_milestoneType_idx" ON "onboarding_feedback"("milestoneType");

-- CreateIndex
CREATE UNIQUE INDEX "resignations_employeeId_key" ON "resignations"("employeeId");

-- CreateIndex
CREATE INDEX "resignations_employeeId_idx" ON "resignations"("employeeId");

-- CreateIndex
CREATE INDEX "resignations_status_idx" ON "resignations"("status");

-- CreateIndex
CREATE INDEX "resignations_submissionDate_idx" ON "resignations"("submissionDate");

-- CreateIndex
CREATE INDEX "resignations_approvedLWD_idx" ON "resignations"("approvedLWD");

-- CreateIndex
CREATE INDEX "resignations_approvedById_idx" ON "resignations"("approvedById");

-- CreateIndex
CREATE UNIQUE INDEX "exit_interviews_resignationId_key" ON "exit_interviews"("resignationId");

-- CreateIndex
CREATE UNIQUE INDEX "exit_clearances_resignationId_department_key" ON "exit_clearances"("resignationId", "department");

-- CreateIndex
CREATE UNIQUE INDEX "exit_documents_resignationId_documentType_key" ON "exit_documents"("resignationId", "documentType");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_transfer_plans_resignationId_key" ON "knowledge_transfer_plans"("resignationId");

-- CreateIndex
CREATE INDEX "knowledge_transfer_plans_status_idx" ON "knowledge_transfer_plans"("status");

-- CreateIndex
CREATE INDEX "handover_tasks_resignationId_status_idx" ON "handover_tasks"("resignationId", "status");

-- CreateIndex
CREATE INDEX "handover_tasks_department_idx" ON "handover_tasks"("department");

-- CreateIndex
CREATE UNIQUE INDEX "exit_surveys_resignationId_key" ON "exit_surveys"("resignationId");

-- CreateIndex
CREATE UNIQUE INDEX "alumni_profiles_resignationId_key" ON "alumni_profiles"("resignationId");

-- CreateIndex
CREATE UNIQUE INDEX "alumni_profiles_employeeId_key" ON "alumni_profiles"("employeeId");

-- CreateIndex
CREATE INDEX "alumni_profiles_status_idx" ON "alumni_profiles"("status");

-- CreateIndex
CREATE INDEX "alumni_communications_alumniProfileId_sentAt_idx" ON "alumni_communications"("alumniProfileId", "sentAt");

-- CreateIndex
CREATE INDEX "goals_employeeId_idx" ON "goals"("employeeId");

-- CreateIndex
CREATE INDEX "goals_status_idx" ON "goals"("status");

-- CreateIndex
CREATE INDEX "goal_progress_goalId_idx" ON "goal_progress"("goalId");

-- CreateIndex
CREATE INDEX "feedback_fromEmployeeId_idx" ON "feedback"("fromEmployeeId");

-- CreateIndex
CREATE INDEX "feedback_toEmployeeId_idx" ON "feedback"("toEmployeeId");

-- CreateIndex
CREATE INDEX "one_on_one_meetings_managerId_idx" ON "one_on_one_meetings"("managerId");

-- CreateIndex
CREATE INDEX "one_on_one_meetings_employeeId_idx" ON "one_on_one_meetings"("employeeId");

-- CreateIndex
CREATE INDEX "one_on_one_action_items_meetingId_idx" ON "one_on_one_action_items"("meetingId");

-- CreateIndex
CREATE INDEX "review_cycles_year_idx" ON "review_cycles"("year");

-- CreateIndex
CREATE INDEX "performance_reviews_employeeId_idx" ON "performance_reviews"("employeeId");

-- CreateIndex
CREATE INDEX "performance_reviews_status_idx" ON "performance_reviews"("status");

-- CreateIndex
CREATE UNIQUE INDEX "performance_reviews_reviewCycleId_employeeId_key" ON "performance_reviews"("reviewCycleId", "employeeId");

-- CreateIndex
CREATE INDEX "review_competencies_reviewId_idx" ON "review_competencies"("reviewId");

-- CreateIndex
CREATE INDEX "360_feedback_requests_subjectEmployeeId_idx" ON "360_feedback_requests"("subjectEmployeeId");

-- CreateIndex
CREATE INDEX "360_feedback_requests_reviewerEmployeeId_idx" ON "360_feedback_requests"("reviewerEmployeeId");

-- CreateIndex
CREATE UNIQUE INDEX "360_feedback_requests_cycleId_subjectEmployeeId_reviewerEmp_key" ON "360_feedback_requests"("cycleId", "subjectEmployeeId", "reviewerEmployeeId");

-- CreateIndex
CREATE INDEX "360_feedback_responses_requestId_idx" ON "360_feedback_responses"("requestId");

-- CreateIndex
CREATE INDEX "pips_employeeId_idx" ON "pips"("employeeId");

-- CreateIndex
CREATE INDEX "pips_status_idx" ON "pips"("status");

-- CreateIndex
CREATE INDEX "pip_check_ins_pipId_idx" ON "pip_check_ins"("pipId");

-- CreateIndex
CREATE INDEX "talent_matrix_entries_employeeId_idx" ON "talent_matrix_entries"("employeeId");

-- CreateIndex
CREATE INDEX "talent_matrix_entries_category_idx" ON "talent_matrix_entries"("category");

-- CreateIndex
CREATE UNIQUE INDEX "talent_matrix_entries_employeeId_assessmentYear_assessmentQ_key" ON "talent_matrix_entries"("employeeId", "assessmentYear", "assessmentQuarter");

-- CreateIndex
CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

-- CreateIndex
CREATE INDEX "courses_courseType_idx" ON "courses"("courseType");

-- CreateIndex
CREATE INDEX "courses_status_idx" ON "courses"("status");

-- CreateIndex
CREATE INDEX "courses_isMandatory_idx" ON "courses"("isMandatory");

-- CreateIndex
CREATE INDEX "courses_status_courseType_idx" ON "courses"("status", "courseType");

-- CreateIndex
CREATE INDEX "course_modules_courseId_idx" ON "course_modules"("courseId");

-- CreateIndex
CREATE INDEX "course_enrollments_employeeId_idx" ON "course_enrollments"("employeeId");

-- CreateIndex
CREATE INDEX "course_enrollments_courseId_idx" ON "course_enrollments"("courseId");

-- CreateIndex
CREATE INDEX "course_enrollments_status_idx" ON "course_enrollments"("status");

-- CreateIndex
CREATE INDEX "course_enrollments_completedAt_idx" ON "course_enrollments"("completedAt");

-- CreateIndex
CREATE INDEX "course_enrollments_employeeId_status_idx" ON "course_enrollments"("employeeId", "status");

-- CreateIndex
CREATE INDEX "course_enrollments_courseId_status_idx" ON "course_enrollments"("courseId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "course_enrollments_employeeId_courseId_key" ON "course_enrollments"("employeeId", "courseId");

-- CreateIndex
CREATE INDEX "quizzes_courseId_idx" ON "quizzes"("courseId");

-- CreateIndex
CREATE INDEX "quiz_questions_quizId_idx" ON "quiz_questions"("quizId");

-- CreateIndex
CREATE UNIQUE INDEX "learning_paths_code_key" ON "learning_paths"("code");

-- CreateIndex
CREATE INDEX "learning_paths_pathType_idx" ON "learning_paths"("pathType");

-- CreateIndex
CREATE INDEX "learning_path_courses_learningPathId_idx" ON "learning_path_courses"("learningPathId");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_courses_learningPathId_courseId_key" ON "learning_path_courses"("learningPathId", "courseId");

-- CreateIndex
CREATE INDEX "training_sessions_status_idx" ON "training_sessions"("status");

-- CreateIndex
CREATE INDEX "training_sessions_startDate_idx" ON "training_sessions"("startDate");

-- CreateIndex
CREATE INDEX "training_nominations_sessionId_idx" ON "training_nominations"("sessionId");

-- CreateIndex
CREATE INDEX "training_nominations_employeeId_idx" ON "training_nominations"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "training_nominations_sessionId_employeeId_key" ON "training_nominations"("sessionId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "skill_categories_name_key" ON "skill_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "skills_code_key" ON "skills"("code");

-- CreateIndex
CREATE INDEX "skills_categoryId_idx" ON "skills"("categoryId");

-- CreateIndex
CREATE INDEX "employee_skills_employeeId_idx" ON "employee_skills"("employeeId");

-- CreateIndex
CREATE INDEX "employee_skills_skillId_idx" ON "employee_skills"("skillId");

-- CreateIndex
CREATE UNIQUE INDEX "employee_skills_employeeId_skillId_key" ON "employee_skills"("employeeId", "skillId");

-- CreateIndex
CREATE UNIQUE INDEX "certifications_code_key" ON "certifications"("code");

-- CreateIndex
CREATE INDEX "employee_certifications_employeeId_idx" ON "employee_certifications"("employeeId");

-- CreateIndex
CREATE INDEX "employee_certifications_certificationId_idx" ON "employee_certifications"("certificationId");

-- CreateIndex
CREATE INDEX "employee_certifications_status_idx" ON "employee_certifications"("status");

-- CreateIndex
CREATE INDEX "employee_certifications_expiryDate_idx" ON "employee_certifications"("expiryDate");

-- CreateIndex
CREATE INDEX "recognitions_giverId_idx" ON "recognitions"("giverId");

-- CreateIndex
CREATE INDEX "recognitions_receiverId_idx" ON "recognitions"("receiverId");

-- CreateIndex
CREATE INDEX "recognitions_type_idx" ON "recognitions"("type");

-- CreateIndex
CREATE INDEX "recognition_reactions_recognitionId_idx" ON "recognition_reactions"("recognitionId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_reactions_recognitionId_employeeId_key" ON "recognition_reactions"("recognitionId", "employeeId");

-- CreateIndex
CREATE INDEX "recognition_comments_recognitionId_idx" ON "recognition_comments"("recognitionId");

-- CreateIndex
CREATE INDEX "reward_points_employeeId_idx" ON "reward_points"("employeeId");

-- CreateIndex
CREATE INDEX "reward_redemptions_employeeId_idx" ON "reward_redemptions"("employeeId");

-- CreateIndex
CREATE INDEX "surveys_type_idx" ON "surveys"("type");

-- CreateIndex
CREATE INDEX "surveys_status_idx" ON "surveys"("status");

-- CreateIndex
CREATE INDEX "survey_questions_surveyId_idx" ON "survey_questions"("surveyId");

-- CreateIndex
CREATE INDEX "survey_responses_surveyId_idx" ON "survey_responses"("surveyId");

-- CreateIndex
CREATE INDEX "survey_responses_employeeId_idx" ON "survey_responses"("employeeId");

-- CreateIndex
CREATE INDEX "survey_answers_responseId_idx" ON "survey_answers"("responseId");

-- CreateIndex
CREATE INDEX "survey_answers_questionId_idx" ON "survey_answers"("questionId");

-- CreateIndex
CREATE INDEX "mood_check_ins_employeeId_idx" ON "mood_check_ins"("employeeId");

-- CreateIndex
CREATE INDEX "mood_check_ins_date_idx" ON "mood_check_ins"("date");

-- CreateIndex
CREATE UNIQUE INDEX "mood_check_ins_employeeId_date_key" ON "mood_check_ins"("employeeId", "date");

-- CreateIndex
CREATE INDEX "wellness_enrollments_programId_idx" ON "wellness_enrollments"("programId");

-- CreateIndex
CREATE INDEX "wellness_enrollments_employeeId_idx" ON "wellness_enrollments"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "wellness_enrollments_programId_employeeId_key" ON "wellness_enrollments"("programId", "employeeId");

-- CreateIndex
CREATE INDEX "social_posts_authorId_idx" ON "social_posts"("authorId");

-- CreateIndex
CREATE INDEX "social_posts_groupId_idx" ON "social_posts"("groupId");

-- CreateIndex
CREATE INDEX "social_posts_postType_idx" ON "social_posts"("postType");

-- CreateIndex
CREATE INDEX "social_comments_postId_idx" ON "social_comments"("postId");

-- CreateIndex
CREATE INDEX "social_comments_authorId_idx" ON "social_comments"("authorId");

-- CreateIndex
CREATE INDEX "social_likes_postId_idx" ON "social_likes"("postId");

-- CreateIndex
CREATE UNIQUE INDEX "social_likes_postId_employeeId_key" ON "social_likes"("postId", "employeeId");

-- CreateIndex
CREATE INDEX "social_group_members_groupId_idx" ON "social_group_members"("groupId");

-- CreateIndex
CREATE INDEX "social_group_members_employeeId_idx" ON "social_group_members"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "social_group_members_groupId_employeeId_key" ON "social_group_members"("groupId", "employeeId");

-- CreateIndex
CREATE INDEX "ideas_authorId_idx" ON "ideas"("authorId");

-- CreateIndex
CREATE INDEX "ideas_status_idx" ON "ideas"("status");

-- CreateIndex
CREATE INDEX "ideas_category_idx" ON "ideas"("category");

-- CreateIndex
CREATE INDEX "idea_votes_ideaId_idx" ON "idea_votes"("ideaId");

-- CreateIndex
CREATE UNIQUE INDEX "idea_votes_ideaId_employeeId_key" ON "idea_votes"("ideaId", "employeeId");

-- CreateIndex
CREATE INDEX "idea_comments_ideaId_idx" ON "idea_comments"("ideaId");

-- CreateIndex
CREATE INDEX "idea_comments_authorId_idx" ON "idea_comments"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_claimNumber_key" ON "expense_claims"("claimNumber");

-- CreateIndex
CREATE INDEX "expense_claims_employeeId_idx" ON "expense_claims"("employeeId");

-- CreateIndex
CREATE INDEX "expense_claims_status_idx" ON "expense_claims"("status");

-- CreateIndex
CREATE INDEX "expense_claims_category_idx" ON "expense_claims"("category");

-- CreateIndex
CREATE INDEX "expense_claims_approverId_idx" ON "expense_claims"("approverId");

-- CreateIndex
CREATE INDEX "expense_claims_travelRequestId_idx" ON "expense_claims"("travelRequestId");

-- CreateIndex
CREATE INDEX "expense_claims_customCategoryId_idx" ON "expense_claims"("customCategoryId");

-- CreateIndex
CREATE INDEX "expense_claims_budgetCheckStatus_idx" ON "expense_claims"("budgetCheckStatus");

-- CreateIndex
CREATE INDEX "expense_claims_payoutBatchId_idx" ON "expense_claims"("payoutBatchId");

-- CreateIndex
CREATE INDEX "expense_claims_expenseDate_idx" ON "expense_claims"("expenseDate");

-- CreateIndex
CREATE INDEX "expense_claims_employeeId_status_idx" ON "expense_claims"("employeeId", "status");

-- CreateIndex
CREATE INDEX "expense_claims_employeeId_category_idx" ON "expense_claims"("employeeId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "travel_requests_requestNumber_key" ON "travel_requests"("requestNumber");

-- CreateIndex
CREATE INDEX "travel_requests_employeeId_idx" ON "travel_requests"("employeeId");

-- CreateIndex
CREATE INDEX "travel_requests_status_idx" ON "travel_requests"("status");

-- CreateIndex
CREATE INDEX "travel_requests_approverId_idx" ON "travel_requests"("approverId");

-- CreateIndex
CREATE INDEX "travel_requests_departureDate_idx" ON "travel_requests"("departureDate");

-- CreateIndex
CREATE INDEX "travel_requests_returnDate_idx" ON "travel_requests"("returnDate");

-- CreateIndex
CREATE INDEX "travel_requests_tripType_idx" ON "travel_requests"("tripType");

-- CreateIndex
CREATE INDEX "travel_requests_employeeId_status_idx" ON "travel_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "travel_requests_departureDate_returnDate_idx" ON "travel_requests"("departureDate", "returnDate");

-- CreateIndex
CREATE UNIQUE INDEX "expense_advances_advanceNumber_key" ON "expense_advances"("advanceNumber");

-- CreateIndex
CREATE INDEX "expense_advances_employeeId_idx" ON "expense_advances"("employeeId");

-- CreateIndex
CREATE INDEX "expense_advances_status_idx" ON "expense_advances"("status");

-- CreateIndex
CREATE INDEX "expense_advances_type_idx" ON "expense_advances"("type");

-- CreateIndex
CREATE INDEX "expense_advances_approverId_idx" ON "expense_advances"("approverId");

-- CreateIndex
CREATE INDEX "expense_advances_disbursedById_idx" ON "expense_advances"("disbursedById");

-- CreateIndex
CREATE INDEX "expense_advances_travelRequestId_idx" ON "expense_advances"("travelRequestId");

-- CreateIndex
CREATE INDEX "expense_advances_employeeId_status_idx" ON "expense_advances"("employeeId", "status");

-- CreateIndex
CREATE INDEX "expense_custom_categories_companyId_idx" ON "expense_custom_categories"("companyId");

-- CreateIndex
CREATE INDEX "expense_custom_categories_isActive_idx" ON "expense_custom_categories"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "expense_custom_categories_companyId_code_key" ON "expense_custom_categories"("companyId", "code");

-- CreateIndex
CREATE INDEX "expense_policies_companyId_idx" ON "expense_policies"("companyId");

-- CreateIndex
CREATE INDEX "expense_policies_category_idx" ON "expense_policies"("category");

-- CreateIndex
CREATE INDEX "expense_policies_customCategoryId_idx" ON "expense_policies"("customCategoryId");

-- CreateIndex
CREATE INDEX "expense_policies_gradeId_idx" ON "expense_policies"("gradeId");

-- CreateIndex
CREATE INDEX "expense_policies_isActive_idx" ON "expense_policies"("isActive");

-- CreateIndex
CREATE INDEX "travel_policies_companyId_idx" ON "travel_policies"("companyId");

-- CreateIndex
CREATE INDEX "travel_policies_gradeId_idx" ON "travel_policies"("gradeId");

-- CreateIndex
CREATE INDEX "travel_policies_tripType_idx" ON "travel_policies"("tripType");

-- CreateIndex
CREATE INDEX "travel_policies_isActive_idx" ON "travel_policies"("isActive");

-- CreateIndex
CREATE INDEX "per_diem_rates_companyId_idx" ON "per_diem_rates"("companyId");

-- CreateIndex
CREATE INDEX "per_diem_rates_gradeId_idx" ON "per_diem_rates"("gradeId");

-- CreateIndex
CREATE INDEX "per_diem_rates_tripType_idx" ON "per_diem_rates"("tripType");

-- CreateIndex
CREATE INDEX "per_diem_rates_city_idx" ON "per_diem_rates"("city");

-- CreateIndex
CREATE INDEX "per_diem_rates_country_idx" ON "per_diem_rates"("country");

-- CreateIndex
CREATE INDEX "per_diem_rates_isActive_idx" ON "per_diem_rates"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "expense_payout_batches_batchNumber_key" ON "expense_payout_batches"("batchNumber");

-- CreateIndex
CREATE INDEX "expense_payout_batches_companyId_idx" ON "expense_payout_batches"("companyId");

-- CreateIndex
CREATE INDEX "expense_payout_batches_status_idx" ON "expense_payout_batches"("status");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_cards_cardToken_key" ON "corporate_cards"("cardToken");

-- CreateIndex
CREATE INDEX "corporate_cards_cardholderId_idx" ON "corporate_cards"("cardholderId");

-- CreateIndex
CREATE INDEX "corporate_cards_status_idx" ON "corporate_cards"("status");

-- CreateIndex
CREATE INDEX "corporate_card_transactions_cardId_idx" ON "corporate_card_transactions"("cardId");

-- CreateIndex
CREATE INDEX "corporate_card_transactions_transactionDate_idx" ON "corporate_card_transactions"("transactionDate");

-- CreateIndex
CREATE INDEX "corporate_card_transactions_status_idx" ON "corporate_card_transactions"("status");

-- CreateIndex
CREATE INDEX "corporate_card_statements_status_idx" ON "corporate_card_statements"("status");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_card_statements_cardId_statementMonth_statementYe_key" ON "corporate_card_statements"("cardId", "statementMonth", "statementYear");

-- CreateIndex
CREATE UNIQUE INDEX "assets_assetCode_key" ON "assets"("assetCode");

-- CreateIndex
CREATE INDEX "assets_assetType_idx" ON "assets"("assetType");

-- CreateIndex
CREATE INDEX "assets_status_idx" ON "assets"("status");

-- CreateIndex
CREATE INDEX "assets_assetCode_idx" ON "assets"("assetCode");

-- CreateIndex
CREATE INDEX "assets_locationId_idx" ON "assets"("locationId");

-- CreateIndex
CREATE INDEX "assets_warrantyExpiry_idx" ON "assets"("warrantyExpiry");

-- CreateIndex
CREATE INDEX "assets_status_assetType_idx" ON "assets"("status", "assetType");

-- CreateIndex
CREATE INDEX "asset_allocations_assetId_idx" ON "asset_allocations"("assetId");

-- CreateIndex
CREATE INDEX "asset_allocations_employeeId_idx" ON "asset_allocations"("employeeId");

-- CreateIndex
CREATE INDEX "asset_allocations_isActive_idx" ON "asset_allocations"("isActive");

-- CreateIndex
CREATE INDEX "asset_allocations_allocatedDate_idx" ON "asset_allocations"("allocatedDate");

-- CreateIndex
CREATE INDEX "asset_allocations_returnDate_idx" ON "asset_allocations"("returnDate");

-- CreateIndex
CREATE INDEX "asset_allocations_employeeId_isActive_idx" ON "asset_allocations"("employeeId", "isActive");

-- CreateIndex
CREATE INDEX "asset_allocations_assetId_isActive_idx" ON "asset_allocations"("assetId", "isActive");

-- CreateIndex
CREATE INDEX "asset_requests_employeeId_idx" ON "asset_requests"("employeeId");

-- CreateIndex
CREATE INDEX "asset_requests_status_idx" ON "asset_requests"("status");

-- CreateIndex
CREATE INDEX "asset_maintenance_requests_assetId_idx" ON "asset_maintenance_requests"("assetId");

-- CreateIndex
CREATE INDEX "asset_maintenance_requests_requesterId_idx" ON "asset_maintenance_requests"("requesterId");

-- CreateIndex
CREATE INDEX "asset_maintenance_requests_status_idx" ON "asset_maintenance_requests"("status");

-- CreateIndex
CREATE INDEX "asset_maintenance_requests_priority_idx" ON "asset_maintenance_requests"("priority");

-- CreateIndex
CREATE INDEX "asset_maintenance_requests_requestedDate_idx" ON "asset_maintenance_requests"("requestedDate");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_assetId_eventAt_idx" ON "asset_lifecycle_events"("assetId", "eventAt");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_eventType_eventAt_idx" ON "asset_lifecycle_events"("eventType", "eventAt");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_actorEmployeeId_idx" ON "asset_lifecycle_events"("actorEmployeeId");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_allocationId_idx" ON "asset_lifecycle_events"("allocationId");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_assetRequestId_idx" ON "asset_lifecycle_events"("assetRequestId");

-- CreateIndex
CREATE INDEX "asset_lifecycle_events_maintenanceRequestId_idx" ON "asset_lifecycle_events"("maintenanceRequestId");

-- CreateIndex
CREATE INDEX "documents_employeeId_idx" ON "documents"("employeeId");

-- CreateIndex
CREATE INDEX "documents_category_idx" ON "documents"("category");

-- CreateIndex
CREATE INDEX "documents_isConfidential_accessLevel_idx" ON "documents"("isConfidential", "accessLevel");

-- CreateIndex
CREATE INDEX "documents_isESigned_idx" ON "documents"("isESigned");

-- CreateIndex
CREATE UNIQUE INDEX "document_share_links_token_key" ON "document_share_links"("token");

-- CreateIndex
CREATE INDEX "document_share_links_documentId_idx" ON "document_share_links"("documentId");

-- CreateIndex
CREATE INDEX "document_share_links_createdById_idx" ON "document_share_links"("createdById");

-- CreateIndex
CREATE INDEX "document_share_links_expiresAt_idx" ON "document_share_links"("expiresAt");

-- CreateIndex
CREATE INDEX "document_share_links_isRevoked_idx" ON "document_share_links"("isRevoked");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_ticketNumber_key" ON "tickets"("ticketNumber");

-- CreateIndex
CREATE INDEX "tickets_requesterId_idx" ON "tickets"("requesterId");

-- CreateIndex
CREATE INDEX "tickets_assigneeId_idx" ON "tickets"("assigneeId");

-- CreateIndex
CREATE INDEX "tickets_status_idx" ON "tickets"("status");

-- CreateIndex
CREATE INDEX "tickets_category_idx" ON "tickets"("category");

-- CreateIndex
CREATE INDEX "tickets_priority_idx" ON "tickets"("priority");

-- CreateIndex
CREATE INDEX "ticket_comments_ticketId_idx" ON "ticket_comments"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_base_articles_slug_key" ON "knowledge_base_articles"("slug");

-- CreateIndex
CREATE INDEX "knowledge_base_articles_category_idx" ON "knowledge_base_articles"("category");

-- CreateIndex
CREATE INDEX "knowledge_base_articles_isPublished_idx" ON "knowledge_base_articles"("isPublished");

-- CreateIndex
CREATE INDEX "policy_documents_status_idx" ON "policy_documents"("status");

-- CreateIndex
CREATE INDEX "policy_documents_category_idx" ON "policy_documents"("category");

-- CreateIndex
CREATE INDEX "policy_documents_effectiveDate_idx" ON "policy_documents"("effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "policy_documents_policyCode_version_key" ON "policy_documents"("policyCode", "version");

-- CreateIndex
CREATE INDEX "policy_acknowledgements_employeeId_idx" ON "policy_acknowledgements"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "policy_acknowledgements_policyId_employeeId_key" ON "policy_acknowledgements"("policyId", "employeeId");

-- CreateIndex
CREATE INDEX "employee_consent_records_employeeId_consentType_idx" ON "employee_consent_records"("employeeId", "consentType");

-- CreateIndex
CREATE INDEX "employee_consent_records_status_idx" ON "employee_consent_records"("status");

-- CreateIndex
CREATE INDEX "employee_consent_records_createdAt_idx" ON "employee_consent_records"("createdAt");

-- CreateIndex
CREATE INDEX "data_subject_requests_employeeId_status_idx" ON "data_subject_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "data_subject_requests_assignedToId_idx" ON "data_subject_requests"("assignedToId");

-- CreateIndex
CREATE INDEX "data_subject_requests_submittedAt_idx" ON "data_subject_requests"("submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "internal_compliance_audits_auditCode_key" ON "internal_compliance_audits"("auditCode");

-- CreateIndex
CREATE INDEX "internal_compliance_audits_companyId_status_idx" ON "internal_compliance_audits"("companyId", "status");

-- CreateIndex
CREATE INDEX "internal_compliance_audits_ownerId_idx" ON "internal_compliance_audits"("ownerId");

-- CreateIndex
CREATE INDEX "internal_compliance_audits_scheduledDate_idx" ON "internal_compliance_audits"("scheduledDate");

-- CreateIndex
CREATE UNIQUE INDEX "statutory_compliance_requirements_complianceCode_key" ON "statutory_compliance_requirements"("complianceCode");

-- CreateIndex
CREATE INDEX "statutory_compliance_requirements_companyId_status_idx" ON "statutory_compliance_requirements"("companyId", "status");

-- CreateIndex
CREATE INDEX "statutory_compliance_requirements_companyId_dueDate_idx" ON "statutory_compliance_requirements"("companyId", "dueDate");

-- CreateIndex
CREATE INDEX "statutory_compliance_requirements_area_idx" ON "statutory_compliance_requirements"("area");

-- CreateIndex
CREATE INDEX "statutory_compliance_requirements_ownerEmployeeId_idx" ON "statutory_compliance_requirements"("ownerEmployeeId");

-- CreateIndex
CREATE UNIQUE INDEX "data_breach_incidents_incidentCode_key" ON "data_breach_incidents"("incidentCode");

-- CreateIndex
CREATE INDEX "data_breach_incidents_companyId_status_idx" ON "data_breach_incidents"("companyId", "status");

-- CreateIndex
CREATE INDEX "data_breach_incidents_riskLevel_idx" ON "data_breach_incidents"("riskLevel");

-- CreateIndex
CREATE INDEX "data_breach_incidents_detectedAt_idx" ON "data_breach_incidents"("detectedAt");

-- CreateIndex
CREATE INDEX "data_breach_incidents_ownerEmployeeId_idx" ON "data_breach_incidents"("ownerEmployeeId");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_impact_assessments_assessmentCode_key" ON "privacy_impact_assessments"("assessmentCode");

-- CreateIndex
CREATE INDEX "privacy_impact_assessments_companyId_status_idx" ON "privacy_impact_assessments"("companyId", "status");

-- CreateIndex
CREATE INDEX "privacy_impact_assessments_riskLevel_idx" ON "privacy_impact_assessments"("riskLevel");

-- CreateIndex
CREATE INDEX "privacy_impact_assessments_reviewDueDate_idx" ON "privacy_impact_assessments"("reviewDueDate");

-- CreateIndex
CREATE INDEX "privacy_impact_assessments_assessorEmployeeId_idx" ON "privacy_impact_assessments"("assessorEmployeeId");

-- CreateIndex
CREATE UNIQUE INDEX "service_catalog_items_serviceCode_key" ON "service_catalog_items"("serviceCode");

-- CreateIndex
CREATE INDEX "service_catalog_items_category_idx" ON "service_catalog_items"("category");

-- CreateIndex
CREATE INDEX "service_catalog_items_status_idx" ON "service_catalog_items"("status");

-- CreateIndex
CREATE INDEX "service_catalog_items_isActive_idx" ON "service_catalog_items"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "service_requests_requestNumber_key" ON "service_requests"("requestNumber");

-- CreateIndex
CREATE INDEX "service_requests_serviceId_idx" ON "service_requests"("serviceId");

-- CreateIndex
CREATE INDEX "service_requests_requesterId_idx" ON "service_requests"("requesterId");

-- CreateIndex
CREATE INDEX "service_requests_status_idx" ON "service_requests"("status");

-- CreateIndex
CREATE INDEX "service_requests_approverId_idx" ON "service_requests"("approverId");

-- CreateIndex
CREATE INDEX "service_requests_slaDeadline_idx" ON "service_requests"("slaDeadline");

-- CreateIndex
CREATE INDEX "receipt_scans_expenseClaimId_idx" ON "receipt_scans"("expenseClaimId");

-- CreateIndex
CREATE INDEX "receipt_scans_scannedById_idx" ON "receipt_scans"("scannedById");

-- CreateIndex
CREATE INDEX "saved_reports_companyId_idx" ON "saved_reports"("companyId");

-- CreateIndex
CREATE INDEX "saved_reports_createdById_idx" ON "saved_reports"("createdById");

-- CreateIndex
CREATE INDEX "saved_reports_category_idx" ON "saved_reports"("category");

-- CreateIndex
CREATE INDEX "saved_reports_module_idx" ON "saved_reports"("module");

-- CreateIndex
CREATE INDEX "scheduled_reports_reportId_idx" ON "scheduled_reports"("reportId");

-- CreateIndex
CREATE INDEX "scheduled_reports_isActive_idx" ON "scheduled_reports"("isActive");

-- CreateIndex
CREATE INDEX "scheduled_reports_nextRunAt_idx" ON "scheduled_reports"("nextRunAt");

-- CreateIndex
CREATE INDEX "custom_dashboards_companyId_idx" ON "custom_dashboards"("companyId");

-- CreateIndex
CREATE INDEX "custom_dashboards_ownerId_idx" ON "custom_dashboards"("ownerId");

-- CreateIndex
CREATE INDEX "dashboard_widgets_dashboardId_idx" ON "dashboard_widgets"("dashboardId");

-- CreateIndex
CREATE INDEX "attrition_predictions_employeeId_idx" ON "attrition_predictions"("employeeId");

-- CreateIndex
CREATE INDEX "attrition_predictions_companyId_idx" ON "attrition_predictions"("companyId");

-- CreateIndex
CREATE INDEX "attrition_predictions_riskLevel_idx" ON "attrition_predictions"("riskLevel");

-- CreateIndex
CREATE INDEX "attrition_predictions_predictionDate_idx" ON "attrition_predictions"("predictionDate");

-- CreateIndex
CREATE INDEX "workforce_forecasts_companyId_idx" ON "workforce_forecasts"("companyId");

-- CreateIndex
CREATE INDEX "workforce_forecasts_departmentId_idx" ON "workforce_forecasts"("departmentId");

-- CreateIndex
CREATE INDEX "workforce_forecasts_forecastDate_idx" ON "workforce_forecasts"("forecastDate");

-- CreateIndex
CREATE UNIQUE INDEX "chatbot_conversations_sessionId_key" ON "chatbot_conversations"("sessionId");

-- CreateIndex
CREATE INDEX "chatbot_conversations_employeeId_idx" ON "chatbot_conversations"("employeeId");

-- CreateIndex
CREATE INDEX "chatbot_conversations_companyId_idx" ON "chatbot_conversations"("companyId");

-- CreateIndex
CREATE INDEX "chatbot_conversations_sessionId_idx" ON "chatbot_conversations"("sessionId");

-- CreateIndex
CREATE INDEX "chatbot_messages_conversationId_idx" ON "chatbot_messages"("conversationId");

-- CreateIndex
CREATE INDEX "chatbot_messages_intent_idx" ON "chatbot_messages"("intent");

-- CreateIndex
CREATE INDEX "recommendations_employeeId_idx" ON "recommendations"("employeeId");

-- CreateIndex
CREATE INDEX "recommendations_companyId_idx" ON "recommendations"("companyId");

-- CreateIndex
CREATE INDEX "recommendations_type_idx" ON "recommendations"("type");

-- CreateIndex
CREATE INDEX "recommendations_isViewed_idx" ON "recommendations"("isViewed");

-- CreateIndex
CREATE INDEX "recommendations_expiresAt_idx" ON "recommendations"("expiresAt");

-- CreateIndex
CREATE INDEX "analytics_snapshots_companyId_idx" ON "analytics_snapshots"("companyId");

-- CreateIndex
CREATE INDEX "analytics_snapshots_snapshotDate_idx" ON "analytics_snapshots"("snapshotDate");

-- CreateIndex
CREATE INDEX "analytics_snapshots_category_idx" ON "analytics_snapshots"("category");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_snapshots_companyId_snapshotDate_category_key" ON "analytics_snapshots"("companyId", "snapshotDate", "category");

-- CreateIndex
CREATE INDEX "integration_configs_companyId_idx" ON "integration_configs"("companyId");

-- CreateIndex
CREATE INDEX "integration_configs_provider_idx" ON "integration_configs"("provider");

-- CreateIndex
CREATE INDEX "integration_configs_category_idx" ON "integration_configs"("category");

-- CreateIndex
CREATE INDEX "integration_configs_status_idx" ON "integration_configs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "integration_configs_companyId_provider_name_key" ON "integration_configs"("companyId", "provider", "name");

-- CreateIndex
CREATE INDEX "integration_sync_logs_integrationId_idx" ON "integration_sync_logs"("integrationId");

-- CreateIndex
CREATE INDEX "integration_sync_logs_startedAt_idx" ON "integration_sync_logs"("startedAt");

-- CreateIndex
CREATE INDEX "webhook_endpoints_companyId_idx" ON "webhook_endpoints"("companyId");

-- CreateIndex
CREATE INDEX "webhook_endpoints_isActive_idx" ON "webhook_endpoints"("isActive");

-- CreateIndex
CREATE INDEX "webhook_deliveries_endpointId_idx" ON "webhook_deliveries"("endpointId");

-- CreateIndex
CREATE INDEX "webhook_deliveries_eventType_idx" ON "webhook_deliveries"("eventType");

-- CreateIndex
CREATE INDEX "webhook_deliveries_deliveredAt_idx" ON "webhook_deliveries"("deliveredAt");

-- CreateIndex
CREATE INDEX "webhook_deliveries_success_idx" ON "webhook_deliveries"("success");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_keyHash_key" ON "api_keys"("keyHash");

-- CreateIndex
CREATE INDEX "api_keys_companyId_idx" ON "api_keys"("companyId");

-- CreateIndex
CREATE INDEX "api_keys_keyHash_idx" ON "api_keys"("keyHash");

-- CreateIndex
CREATE INDEX "api_keys_isActive_idx" ON "api_keys"("isActive");

-- CreateIndex
CREATE INDEX "api_key_usage_logs_apiKeyId_idx" ON "api_key_usage_logs"("apiKeyId");

-- CreateIndex
CREATE INDEX "api_key_usage_logs_createdAt_idx" ON "api_key_usage_logs"("createdAt");

-- CreateIndex
CREATE INDEX "entity_transfers_employeeId_idx" ON "entity_transfers"("employeeId");

-- CreateIndex
CREATE INDEX "entity_transfers_fromCompanyId_idx" ON "entity_transfers"("fromCompanyId");

-- CreateIndex
CREATE INDEX "entity_transfers_toCompanyId_idx" ON "entity_transfers"("toCompanyId");

-- CreateIndex
CREATE INDEX "entity_transfers_status_idx" ON "entity_transfers"("status");

-- CreateIndex
CREATE INDEX "entity_transfers_effectiveDate_idx" ON "entity_transfers"("effectiveDate");

-- CreateIndex
CREATE INDEX "currency_exchange_rates_fromCurrency_toCurrency_idx" ON "currency_exchange_rates"("fromCurrency", "toCurrency");

-- CreateIndex
CREATE INDEX "currency_exchange_rates_effectiveDate_idx" ON "currency_exchange_rates"("effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "currency_exchange_rates_fromCurrency_toCurrency_effectiveDa_key" ON "currency_exchange_rates"("fromCurrency", "toCurrency", "effectiveDate");

-- CreateIndex
CREATE INDEX "sso_sessions_userId_idx" ON "sso_sessions"("userId");

-- CreateIndex
CREATE INDEX "sso_sessions_provider_idx" ON "sso_sessions"("provider");

-- CreateIndex
CREATE INDEX "sso_sessions_externalId_idx" ON "sso_sessions"("externalId");

-- CreateIndex
CREATE INDEX "insurance_policies_companyId_idx" ON "insurance_policies"("companyId");

-- CreateIndex
CREATE INDEX "insurance_policies_type_idx" ON "insurance_policies"("type");

-- CreateIndex
CREATE INDEX "insurance_policies_isActive_idx" ON "insurance_policies"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_policies_companyId_code_key" ON "insurance_policies"("companyId", "code");

-- CreateIndex
CREATE INDEX "insurance_dependents_policyId_idx" ON "insurance_dependents"("policyId");

-- CreateIndex
CREATE INDEX "insurance_dependents_employeeId_idx" ON "insurance_dependents"("employeeId");

-- CreateIndex
CREATE INDEX "insurance_dependents_isActive_idx" ON "insurance_dependents"("isActive");

-- CreateIndex
CREATE INDEX "insurance_ecards_policyId_idx" ON "insurance_ecards"("policyId");

-- CreateIndex
CREATE INDEX "insurance_ecards_employeeId_idx" ON "insurance_ecards"("employeeId");

-- CreateIndex
CREATE INDEX "insurance_ecards_dependentId_idx" ON "insurance_ecards"("dependentId");

-- CreateIndex
CREATE INDEX "insurance_ecards_isActive_idx" ON "insurance_ecards"("isActive");

-- CreateIndex
CREATE INDEX "insurance_claims_companyId_idx" ON "insurance_claims"("companyId");

-- CreateIndex
CREATE INDEX "insurance_claims_policyId_idx" ON "insurance_claims"("policyId");

-- CreateIndex
CREATE INDEX "insurance_claims_employeeId_idx" ON "insurance_claims"("employeeId");

-- CreateIndex
CREATE INDEX "insurance_claims_status_idx" ON "insurance_claims"("status");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_claims_companyId_claimNumber_key" ON "insurance_claims"("companyId", "claimNumber");

-- CreateIndex
CREATE INDEX "insurance_network_hospitals_policyId_idx" ON "insurance_network_hospitals"("policyId");

-- CreateIndex
CREATE INDEX "insurance_network_hospitals_city_idx" ON "insurance_network_hospitals"("city");

-- CreateIndex
CREATE INDEX "insurance_network_hospitals_isActive_idx" ON "insurance_network_hospitals"("isActive");

-- CreateIndex
CREATE INDEX "flexi_components_companyId_idx" ON "flexi_components"("companyId");

-- CreateIndex
CREATE INDEX "flexi_components_isActive_idx" ON "flexi_components"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "flexi_components_companyId_code_key" ON "flexi_components"("companyId", "code");

-- CreateIndex
CREATE INDEX "flexi_declaration_windows_companyId_idx" ON "flexi_declaration_windows"("companyId");

-- CreateIndex
CREATE INDEX "flexi_declaration_windows_fiscalYear_idx" ON "flexi_declaration_windows"("fiscalYear");

-- CreateIndex
CREATE INDEX "flexi_declaration_windows_isActive_idx" ON "flexi_declaration_windows"("isActive");

-- CreateIndex
CREATE INDEX "flexi_declarations_companyId_idx" ON "flexi_declarations"("companyId");

-- CreateIndex
CREATE INDEX "flexi_declarations_employeeId_idx" ON "flexi_declarations"("employeeId");

-- CreateIndex
CREATE INDEX "flexi_declarations_status_idx" ON "flexi_declarations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "flexi_declarations_windowId_employeeId_key" ON "flexi_declarations"("windowId", "employeeId");

-- CreateIndex
CREATE INDEX "flexi_proof_submissions_declarationId_idx" ON "flexi_proof_submissions"("declarationId");

-- CreateIndex
CREATE INDEX "flexi_proof_submissions_status_idx" ON "flexi_proof_submissions"("status");

-- CreateIndex
CREATE INDEX "perk_vendors_companyId_idx" ON "perk_vendors"("companyId");

-- CreateIndex
CREATE INDEX "perk_vendors_isActive_idx" ON "perk_vendors"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "perk_vendors_companyId_code_key" ON "perk_vendors"("companyId", "code");

-- CreateIndex
CREATE INDEX "perk_catalog_items_companyId_idx" ON "perk_catalog_items"("companyId");

-- CreateIndex
CREATE INDEX "perk_catalog_items_type_idx" ON "perk_catalog_items"("type");

-- CreateIndex
CREATE INDEX "perk_catalog_items_isActive_idx" ON "perk_catalog_items"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "perk_catalog_items_companyId_code_key" ON "perk_catalog_items"("companyId", "code");

-- CreateIndex
CREATE INDEX "perk_enrollments_companyId_idx" ON "perk_enrollments"("companyId");

-- CreateIndex
CREATE INDEX "perk_enrollments_employeeId_idx" ON "perk_enrollments"("employeeId");

-- CreateIndex
CREATE INDEX "perk_enrollments_status_idx" ON "perk_enrollments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "perk_enrollments_perkId_employeeId_key" ON "perk_enrollments"("perkId", "employeeId");

-- CreateIndex
CREATE INDEX "perk_usages_companyId_idx" ON "perk_usages"("companyId");

-- CreateIndex
CREATE INDEX "perk_usages_perkId_idx" ON "perk_usages"("perkId");

-- CreateIndex
CREATE INDEX "perk_usages_employeeId_idx" ON "perk_usages"("employeeId");

-- CreateIndex
CREATE INDEX "perk_usages_usageDate_idx" ON "perk_usages"("usageDate");

-- CreateIndex
CREATE INDEX "esop_grants_companyId_idx" ON "esop_grants"("companyId");

-- CreateIndex
CREATE INDEX "esop_grants_employeeId_idx" ON "esop_grants"("employeeId");

-- CreateIndex
CREATE INDEX "esop_grants_isActive_idx" ON "esop_grants"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "esop_grants_companyId_grantCode_key" ON "esop_grants"("companyId", "grantCode");

-- CreateIndex
CREATE INDEX "esop_vesting_events_grantId_idx" ON "esop_vesting_events"("grantId");

-- CreateIndex
CREATE INDEX "esop_vesting_events_vestDate_idx" ON "esop_vesting_events"("vestDate");

-- CreateIndex
CREATE INDEX "esop_exercise_requests_companyId_idx" ON "esop_exercise_requests"("companyId");

-- CreateIndex
CREATE INDEX "esop_exercise_requests_employeeId_idx" ON "esop_exercise_requests"("employeeId");

-- CreateIndex
CREATE INDEX "esop_exercise_requests_status_idx" ON "esop_exercise_requests"("status");

-- CreateIndex
CREATE INDEX "retirement_benefit_profiles_companyId_idx" ON "retirement_benefit_profiles"("companyId");

-- CreateIndex
CREATE INDEX "retirement_benefit_profiles_employeeId_idx" ON "retirement_benefit_profiles"("employeeId");

-- CreateIndex
CREATE INDEX "retirement_benefit_profiles_isActive_idx" ON "retirement_benefit_profiles"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "retirement_benefit_profiles_companyId_employeeId_key" ON "retirement_benefit_profiles"("companyId", "employeeId");

-- CreateIndex
CREATE INDEX "retirement_contributions_profileId_idx" ON "retirement_contributions"("profileId");

-- CreateIndex
CREATE INDEX "retirement_contributions_type_idx" ON "retirement_contributions"("type");

-- CreateIndex
CREATE INDEX "retirement_contributions_contributionDate_idx" ON "retirement_contributions"("contributionDate");

-- CreateIndex
CREATE INDEX "attendance_regularizations_employeeId_idx" ON "attendance_regularizations"("employeeId");

-- CreateIndex
CREATE INDEX "attendance_regularizations_date_idx" ON "attendance_regularizations"("date");

-- CreateIndex
CREATE INDEX "attendance_regularizations_status_idx" ON "attendance_regularizations"("status");

-- CreateIndex
CREATE INDEX "attendance_regularizations_approverId_idx" ON "attendance_regularizations"("approverId");

-- CreateIndex
CREATE INDEX "attendance_regularizations_type_idx" ON "attendance_regularizations"("type");

-- CreateIndex
CREATE INDEX "attendance_regularizations_employeeId_date_idx" ON "attendance_regularizations"("employeeId", "date");

-- CreateIndex
CREATE INDEX "attendance_regularizations_employeeId_status_idx" ON "attendance_regularizations"("employeeId", "status");

-- CreateIndex
CREATE INDEX "attendance_regularizations_date_status_idx" ON "attendance_regularizations"("date", "status");

-- CreateIndex
CREATE INDEX "attendances_employeeId_idx" ON "attendances"("employeeId");

-- CreateIndex
CREATE INDEX "attendances_shiftId_idx" ON "attendances"("shiftId");

-- CreateIndex
CREATE INDEX "attendances_isLateArrival_idx" ON "attendances"("isLateArrival");

-- CreateIndex
CREATE INDEX "attendances_isRegularized_idx" ON "attendances"("isRegularized");

-- CreateIndex
CREATE INDEX "attendances_employeeId_date_idx" ON "attendances"("employeeId", "date");

-- CreateIndex
CREATE INDEX "attendances_employeeId_status_idx" ON "attendances"("employeeId", "status");

-- CreateIndex
CREATE INDEX "attendances_date_status_idx" ON "attendances"("date", "status");

-- CreateIndex
CREATE INDEX "attendances_employeeId_date_status_idx" ON "attendances"("employeeId", "date", "status");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- CreateIndex
CREATE INDEX "audit_logs_userId_createdAt_idx" ON "audit_logs"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_sessionId_idx" ON "audit_logs"("sessionId");

-- CreateIndex
CREATE INDEX "audit_logs_requestMethod_idx" ON "audit_logs"("requestMethod");

-- CreateIndex
CREATE INDEX "client_locations_companyId_idx" ON "client_locations"("companyId");

-- CreateIndex
CREATE INDEX "client_locations_isActive_idx" ON "client_locations"("isActive");

-- CreateIndex
CREATE INDEX "client_locations_isApproved_idx" ON "client_locations"("isApproved");

-- CreateIndex
CREATE INDEX "client_locations_approvedById_idx" ON "client_locations"("approvedById");

-- CreateIndex
CREATE INDEX "client_locations_companyId_isActive_idx" ON "client_locations"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "client_locations_companyId_isApproved_idx" ON "client_locations"("companyId", "isApproved");

-- CreateIndex
CREATE INDEX "client_visits_employeeId_idx" ON "client_visits"("employeeId");

-- CreateIndex
CREATE INDEX "client_visits_clientLocationId_idx" ON "client_visits"("clientLocationId");

-- CreateIndex
CREATE INDEX "client_visits_visitDate_idx" ON "client_visits"("visitDate");

-- CreateIndex
CREATE INDEX "client_visits_status_idx" ON "client_visits"("status");

-- CreateIndex
CREATE INDEX "client_visits_approverId_idx" ON "client_visits"("approverId");

-- CreateIndex
CREATE INDEX "client_visits_employeeId_visitDate_idx" ON "client_visits"("employeeId", "visitDate");

-- CreateIndex
CREATE INDEX "client_visits_employeeId_status_idx" ON "client_visits"("employeeId", "status");

-- CreateIndex
CREATE INDEX "client_visits_visitDate_status_idx" ON "client_visits"("visitDate", "status");

-- CreateIndex
CREATE INDEX "comp_offs_employeeId_idx" ON "comp_offs"("employeeId");

-- CreateIndex
CREATE INDEX "comp_offs_status_idx" ON "comp_offs"("status");

-- CreateIndex
CREATE INDEX "companies_isActive_idx" ON "companies"("isActive");

-- CreateIndex
CREATE INDEX "companies_code_idx" ON "companies"("code");

-- CreateIndex
CREATE INDEX "companies_parentCompanyId_idx" ON "companies"("parentCompanyId");

-- CreateIndex
CREATE INDEX "cost_centers_companyId_idx" ON "cost_centers"("companyId");

-- CreateIndex
CREATE INDEX "cost_centers_isActive_idx" ON "cost_centers"("isActive");

-- CreateIndex
CREATE INDEX "cost_centers_companyId_isActive_idx" ON "cost_centers"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "departments_companyId_idx" ON "departments"("companyId");

-- CreateIndex
CREATE INDEX "departments_parentId_idx" ON "departments"("parentId");

-- CreateIndex
CREATE INDEX "departments_headId_idx" ON "departments"("headId");

-- CreateIndex
CREATE INDEX "departments_isActive_idx" ON "departments"("isActive");

-- CreateIndex
CREATE INDEX "departments_companyId_isActive_idx" ON "departments"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "designations_companyId_idx" ON "designations"("companyId");

-- CreateIndex
CREATE INDEX "designations_gradeId_idx" ON "designations"("gradeId");

-- CreateIndex
CREATE INDEX "designations_isActive_idx" ON "designations"("isActive");

-- CreateIndex
CREATE INDEX "designations_companyId_isActive_idx" ON "designations"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "divisions_companyId_idx" ON "divisions"("companyId");

-- CreateIndex
CREATE INDEX "divisions_parentId_idx" ON "divisions"("parentId");

-- CreateIndex
CREATE INDEX "divisions_headId_idx" ON "divisions"("headId");

-- CreateIndex
CREATE INDEX "divisions_isActive_idx" ON "divisions"("isActive");

-- CreateIndex
CREATE INDEX "divisions_companyId_isActive_idx" ON "divisions"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "employee_shifts_employeeId_idx" ON "employee_shifts"("employeeId");

-- CreateIndex
CREATE INDEX "employee_shifts_shiftId_idx" ON "employee_shifts"("shiftId");

-- CreateIndex
CREATE INDEX "employee_shifts_effectiveFrom_idx" ON "employee_shifts"("effectiveFrom");

-- CreateIndex
CREATE INDEX "employee_shifts_effectiveTo_idx" ON "employee_shifts"("effectiveTo");

-- CreateIndex
CREATE INDEX "employee_shifts_isActive_idx" ON "employee_shifts"("isActive");

-- CreateIndex
CREATE INDEX "employee_shifts_employeeId_isActive_idx" ON "employee_shifts"("employeeId", "isActive");

-- CreateIndex
CREATE INDEX "employee_shifts_employeeId_effectiveFrom_effectiveTo_idx" ON "employee_shifts"("employeeId", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE INDEX "employees_employeeCode_idx" ON "employees"("employeeCode");

-- CreateIndex
CREATE INDEX "employees_companyId_idx" ON "employees"("companyId");

-- CreateIndex
CREATE INDEX "employees_workEmail_idx" ON "employees"("workEmail");

-- CreateIndex
CREATE INDEX "employees_personalEmail_idx" ON "employees"("personalEmail");

-- CreateIndex
CREATE INDEX "employees_departmentId_idx" ON "employees"("departmentId");

-- CreateIndex
CREATE INDEX "employees_designationId_idx" ON "employees"("designationId");

-- CreateIndex
CREATE INDEX "employees_gradeId_idx" ON "employees"("gradeId");

-- CreateIndex
CREATE INDEX "employees_locationId_idx" ON "employees"("locationId");

-- CreateIndex
CREATE INDEX "employees_divisionId_idx" ON "employees"("divisionId");

-- CreateIndex
CREATE INDEX "employees_reportingManagerId_idx" ON "employees"("reportingManagerId");

-- CreateIndex
CREATE INDEX "employees_hrPartnerId_idx" ON "employees"("hrPartnerId");

-- CreateIndex
CREATE INDEX "employees_employmentStatus_idx" ON "employees"("employmentStatus");

-- CreateIndex
CREATE INDEX "employees_employmentType_idx" ON "employees"("employmentType");

-- CreateIndex
CREATE INDEX "employees_isActive_idx" ON "employees"("isActive");

-- CreateIndex
CREATE INDEX "employees_companyId_employmentStatus_idx" ON "employees"("companyId", "employmentStatus");

-- CreateIndex
CREATE INDEX "employees_companyId_departmentId_idx" ON "employees"("companyId", "departmentId");

-- CreateIndex
CREATE INDEX "employees_companyId_isActive_idx" ON "employees"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "employees_companyId_employmentStatus_isActive_idx" ON "employees"("companyId", "employmentStatus", "isActive");

-- CreateIndex
CREATE INDEX "employees_reportingManagerId_isActive_idx" ON "employees"("reportingManagerId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "full_and_final_employeeId_key" ON "full_and_final"("employeeId");

-- CreateIndex
CREATE INDEX "grades_companyId_idx" ON "grades"("companyId");

-- CreateIndex
CREATE INDEX "grades_isActive_idx" ON "grades"("isActive");

-- CreateIndex
CREATE INDEX "grades_level_idx" ON "grades"("level");

-- CreateIndex
CREATE INDEX "grades_companyId_isActive_idx" ON "grades"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "holidays_date_idx" ON "holidays"("date");

-- CreateIndex
CREATE INDEX "holidays_companyId_idx" ON "holidays"("companyId");

-- CreateIndex
CREATE INDEX "holidays_locationId_idx" ON "holidays"("locationId");

-- CreateIndex
CREATE INDEX "holidays_type_idx" ON "holidays"("type");

-- CreateIndex
CREATE INDEX "holidays_isActive_idx" ON "holidays"("isActive");

-- CreateIndex
CREATE INDEX "holidays_companyId_date_idx" ON "holidays"("companyId", "date");

-- CreateIndex
CREATE INDEX "holidays_companyId_isActive_idx" ON "holidays"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_date_companyId_locationId_key" ON "holidays"("date", "companyId", "locationId");

-- CreateIndex
CREATE INDEX "late_arrival_requests_employeeId_idx" ON "late_arrival_requests"("employeeId");

-- CreateIndex
CREATE INDEX "late_arrival_requests_date_idx" ON "late_arrival_requests"("date");

-- CreateIndex
CREATE INDEX "late_arrival_requests_status_idx" ON "late_arrival_requests"("status");

-- CreateIndex
CREATE INDEX "late_arrival_requests_approverId_idx" ON "late_arrival_requests"("approverId");

-- CreateIndex
CREATE INDEX "late_arrival_requests_employeeId_status_idx" ON "late_arrival_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "late_arrival_requests_employeeId_date_idx" ON "late_arrival_requests"("employeeId", "date");

-- CreateIndex
CREATE INDEX "late_arrival_requests_date_status_idx" ON "late_arrival_requests"("date", "status");

-- CreateIndex
CREATE INDEX "leave_balances_employeeId_idx" ON "leave_balances"("employeeId");

-- CreateIndex
CREATE INDEX "leave_balances_leaveTypeId_idx" ON "leave_balances"("leaveTypeId");

-- CreateIndex
CREATE INDEX "leave_balances_year_idx" ON "leave_balances"("year");

-- CreateIndex
CREATE INDEX "leave_balances_employeeId_year_idx" ON "leave_balances"("employeeId", "year");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balances_employeeId_leaveTypeId_year_key" ON "leave_balances"("employeeId", "leaveTypeId", "year");

-- CreateIndex
CREATE INDEX "leave_requests_employeeId_idx" ON "leave_requests"("employeeId");

-- CreateIndex
CREATE INDEX "leave_requests_leaveTypeId_idx" ON "leave_requests"("leaveTypeId");

-- CreateIndex
CREATE INDEX "leave_requests_status_idx" ON "leave_requests"("status");

-- CreateIndex
CREATE INDEX "leave_requests_fromDate_idx" ON "leave_requests"("fromDate");

-- CreateIndex
CREATE INDEX "leave_requests_toDate_idx" ON "leave_requests"("toDate");

-- CreateIndex
CREATE INDEX "leave_requests_approverId_idx" ON "leave_requests"("approverId");

-- CreateIndex
CREATE INDEX "leave_requests_employeeId_status_idx" ON "leave_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "leave_requests_employeeId_fromDate_toDate_idx" ON "leave_requests"("employeeId", "fromDate", "toDate");

-- CreateIndex
CREATE INDEX "leave_requests_fromDate_toDate_idx" ON "leave_requests"("fromDate", "toDate");

-- CreateIndex
CREATE INDEX "leave_requests_status_fromDate_idx" ON "leave_requests"("status", "fromDate");

-- CreateIndex
CREATE INDEX "leave_types_companyId_idx" ON "leave_types"("companyId");

-- CreateIndex
CREATE INDEX "leave_types_isActive_idx" ON "leave_types"("isActive");

-- CreateIndex
CREATE INDEX "leave_types_isPaid_idx" ON "leave_types"("isPaid");

-- CreateIndex
CREATE INDEX "leave_types_companyId_isActive_idx" ON "leave_types"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_code_companyId_key" ON "leave_types"("code", "companyId");

-- CreateIndex
CREATE INDEX "locations_companyId_idx" ON "locations"("companyId");

-- CreateIndex
CREATE INDEX "locations_isActive_idx" ON "locations"("isActive");

-- CreateIndex
CREATE INDEX "locations_city_idx" ON "locations"("city");

-- CreateIndex
CREATE INDEX "locations_state_idx" ON "locations"("state");

-- CreateIndex
CREATE INDEX "locations_companyId_isActive_idx" ON "locations"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "overtime_requests_employeeId_idx" ON "overtime_requests"("employeeId");

-- CreateIndex
CREATE INDEX "overtime_requests_date_idx" ON "overtime_requests"("date");

-- CreateIndex
CREATE INDEX "overtime_requests_status_idx" ON "overtime_requests"("status");

-- CreateIndex
CREATE INDEX "overtime_requests_approverId_idx" ON "overtime_requests"("approverId");

-- CreateIndex
CREATE INDEX "overtime_requests_compOffGranted_idx" ON "overtime_requests"("compOffGranted");

-- CreateIndex
CREATE INDEX "overtime_requests_employeeId_status_idx" ON "overtime_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "overtime_requests_employeeId_date_idx" ON "overtime_requests"("employeeId", "date");

-- CreateIndex
CREATE INDEX "overtime_requests_date_status_idx" ON "overtime_requests"("date", "status");

-- CreateIndex
CREATE INDEX "payroll_runs_companyId_idx" ON "payroll_runs"("companyId");

-- CreateIndex
CREATE INDEX "payroll_runs_status_idx" ON "payroll_runs"("status");

-- CreateIndex
CREATE INDEX "payroll_runs_year_idx" ON "payroll_runs"("year");

-- CreateIndex
CREATE INDEX "payroll_runs_month_idx" ON "payroll_runs"("month");

-- CreateIndex
CREATE INDEX "payroll_runs_payDate_idx" ON "payroll_runs"("payDate");

-- CreateIndex
CREATE INDEX "payroll_runs_companyId_status_idx" ON "payroll_runs"("companyId", "status");

-- CreateIndex
CREATE INDEX "payroll_runs_companyId_year_month_idx" ON "payroll_runs"("companyId", "year", "month");

-- CreateIndex
CREATE INDEX "payslips_employeeId_idx" ON "payslips"("employeeId");

-- CreateIndex
CREATE INDEX "payslips_payrollRunId_idx" ON "payslips"("payrollRunId");

-- CreateIndex
CREATE INDEX "payslips_year_idx" ON "payslips"("year");

-- CreateIndex
CREATE INDEX "payslips_month_idx" ON "payslips"("month");

-- CreateIndex
CREATE INDEX "payslips_employeeId_year_idx" ON "payslips"("employeeId", "year");

-- CreateIndex
CREATE INDEX "payslips_employeeId_month_idx" ON "payslips"("employeeId", "month");

-- CreateIndex
CREATE INDEX "payslips_employeeId_year_month_idx" ON "payslips"("employeeId", "year", "month");

-- CreateIndex
CREATE INDEX "payslips_year_month_idx" ON "payslips"("year", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_payrollRunId_employeeId_key" ON "payslips"("payrollRunId", "employeeId");

-- CreateIndex
CREATE INDEX "permissions_module_idx" ON "permissions"("module");

-- CreateIndex
CREATE INDEX "permissions_module_action_idx" ON "permissions"("module", "action");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE INDEX "refresh_tokens_expiresAt_idx" ON "refresh_tokens"("expiresAt");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_expiresAt_idx" ON "refresh_tokens"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "reimbursements_employeeId_idx" ON "reimbursements"("employeeId");

-- CreateIndex
CREATE INDEX "reimbursements_status_idx" ON "reimbursements"("status");

-- CreateIndex
CREATE INDEX "reimbursements_type_idx" ON "reimbursements"("type");

-- CreateIndex
CREATE INDEX "reimbursements_approverId_idx" ON "reimbursements"("approverId");

-- CreateIndex
CREATE INDEX "reimbursements_claimDate_idx" ON "reimbursements"("claimDate");

-- CreateIndex
CREATE INDEX "reimbursements_expenseDate_idx" ON "reimbursements"("expenseDate");

-- CreateIndex
CREATE INDEX "reimbursements_employeeId_status_idx" ON "reimbursements"("employeeId", "status");

-- CreateIndex
CREATE INDEX "reimbursements_employeeId_type_idx" ON "reimbursements"("employeeId", "type");

-- CreateIndex
CREATE INDEX "roles_isActive_idx" ON "roles"("isActive");

-- CreateIndex
CREATE INDEX "roles_code_idx" ON "roles"("code");

-- CreateIndex
CREATE INDEX "salary_structures_companyId_idx" ON "salary_structures"("companyId");

-- CreateIndex
CREATE INDEX "salary_structures_gradeId_idx" ON "salary_structures"("gradeId");

-- CreateIndex
CREATE INDEX "salary_structures_isActive_idx" ON "salary_structures"("isActive");

-- CreateIndex
CREATE INDEX "salary_structures_isDefault_idx" ON "salary_structures"("isDefault");

-- CreateIndex
CREATE INDEX "salary_structures_effectiveFrom_idx" ON "salary_structures"("effectiveFrom");

-- CreateIndex
CREATE INDEX "salary_structures_effectiveTo_idx" ON "salary_structures"("effectiveTo");

-- CreateIndex
CREATE INDEX "salary_structures_companyId_isActive_idx" ON "salary_structures"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "salary_structures_companyId_gradeId_idx" ON "salary_structures"("companyId", "gradeId");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structures_code_companyId_key" ON "salary_structures"("code", "companyId");

-- CreateIndex
CREATE INDEX "shifts_companyId_idx" ON "shifts"("companyId");

-- CreateIndex
CREATE INDEX "shifts_isActive_idx" ON "shifts"("isActive");

-- CreateIndex
CREATE INDEX "shifts_companyId_isActive_idx" ON "shifts"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "tax_declarations_employeeId_financialYear_key" ON "tax_declarations"("employeeId", "financialYear");

-- CreateIndex
CREATE INDEX "users_roleId_idx" ON "users"("roleId");

-- CreateIndex
CREATE INDEX "users_isActive_idx" ON "users"("isActive");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_isActive_roleId_idx" ON "users"("isActive", "roleId");

-- CreateIndex
CREATE INDEX "wfh_requests_employeeId_idx" ON "wfh_requests"("employeeId");

-- CreateIndex
CREATE INDEX "wfh_requests_fromDate_idx" ON "wfh_requests"("fromDate");

-- CreateIndex
CREATE INDEX "wfh_requests_toDate_idx" ON "wfh_requests"("toDate");

-- CreateIndex
CREATE INDEX "wfh_requests_status_idx" ON "wfh_requests"("status");

-- CreateIndex
CREATE INDEX "wfh_requests_approverId_idx" ON "wfh_requests"("approverId");

-- CreateIndex
CREATE INDEX "wfh_requests_requestType_idx" ON "wfh_requests"("requestType");

-- CreateIndex
CREATE INDEX "wfh_requests_employeeId_status_idx" ON "wfh_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "wfh_requests_employeeId_fromDate_toDate_idx" ON "wfh_requests"("employeeId", "fromDate", "toDate");

-- CreateIndex
CREATE INDEX "wfh_requests_fromDate_toDate_idx" ON "wfh_requests"("fromDate", "toDate");

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_parentCompanyId_fkey" FOREIGN KEY ("parentCompanyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_coveringEmployeeId_fkey" FOREIGN KEY ("coveringEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_compOffId_fkey" FOREIGN KEY ("compOffId") REFERENCES "comp_offs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_offs" ADD CONSTRAINT "comp_offs_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_offs" ADD CONSTRAINT "comp_offs_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structures" ADD CONSTRAINT "salary_structures_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structures" ADD CONSTRAINT "salary_structures_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "grades"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure_components" ADD CONSTRAINT "salary_structure_components_structureId_fkey" FOREIGN KEY ("structureId") REFERENCES "salary_structures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure_components" ADD CONSTRAINT "salary_structure_components_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_structureId_fkey" FOREIGN KEY ("structureId") REFERENCES "salary_structures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_components" ADD CONSTRAINT "employee_salary_components_employeeSalaryId_fkey" FOREIGN KEY ("employeeSalaryId") REFERENCES "employee_salaries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_components" ADD CONSTRAINT "employee_salary_components_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_statutory_filings" ADD CONSTRAINT "payroll_statutory_filings_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_items" ADD CONSTRAINT "payslip_items_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_items" ADD CONSTRAINT "payslip_items_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "full_and_final" ADD CONSTRAINT "full_and_final_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requisitions" ADD CONSTRAINT "job_requisitions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requisitions" ADD CONSTRAINT "job_requisitions_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requisitions" ADD CONSTRAINT "job_requisitions_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requisitions" ADD CONSTRAINT "job_requisitions_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requisitions" ADD CONSTRAINT "job_requisitions_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_saved_searches" ADD CONSTRAINT "candidate_saved_searches_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "job_requisitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_assessments" ADD CONSTRAINT "candidate_assessments_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_assessments" ADD CONSTRAINT "candidate_assessments_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_interviewerId_fkey" FOREIGN KEY ("interviewerId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "background_verifications" ADD CONSTRAINT "background_verifications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_referrals" ADD CONSTRAINT "employee_referrals_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_referrals" ADD CONSTRAINT "employee_referrals_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_referrals" ADD CONSTRAINT "employee_referrals_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "job_requisitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manpower_plan_departments" ADD CONSTRAINT "manpower_plan_departments_planId_fkey" FOREIGN KEY ("planId") REFERENCES "manpower_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_template_tasks" ADD CONSTRAINT "onboarding_template_tasks_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "onboarding_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboardings" ADD CONSTRAINT "onboardings_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboardings" ADD CONSTRAINT "onboardings_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "onboarding_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_tasks" ADD CONSTRAINT "onboarding_tasks_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_documents" ADD CONSTRAINT "onboarding_documents_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_policy_acknowledgments" ADD CONSTRAINT "onboarding_policy_acknowledgments_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_form_submissions" ADD CONSTRAINT "onboarding_form_submissions_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_reminder_logs" ADD CONSTRAINT "onboarding_reminder_logs_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_escalations" ADD CONSTRAINT "onboarding_escalations_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_escalations" ADD CONSTRAINT "onboarding_escalations_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "onboarding_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_milestones" ADD CONSTRAINT "onboarding_milestones_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_feedback" ADD CONSTRAINT "onboarding_feedback_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resignations" ADD CONSTRAINT "resignations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exit_interviews" ADD CONSTRAINT "exit_interviews_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exit_clearances" ADD CONSTRAINT "exit_clearances_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exit_documents" ADD CONSTRAINT "exit_documents_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_transfer_plans" ADD CONSTRAINT "knowledge_transfer_plans_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_tasks" ADD CONSTRAINT "handover_tasks_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exit_surveys" ADD CONSTRAINT "exit_surveys_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alumni_profiles" ADD CONSTRAINT "alumni_profiles_resignationId_fkey" FOREIGN KEY ("resignationId") REFERENCES "resignations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alumni_communications" ADD CONSTRAINT "alumni_communications_alumniProfileId_fkey" FOREIGN KEY ("alumniProfileId") REFERENCES "alumni_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals" ADD CONSTRAINT "goals_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals" ADD CONSTRAINT "goals_parentGoalId_fkey" FOREIGN KEY ("parentGoalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_progress" ADD CONSTRAINT "goal_progress_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "one_on_one_meetings" ADD CONSTRAINT "one_on_one_meetings_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "one_on_one_action_items" ADD CONSTRAINT "one_on_one_action_items_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "one_on_one_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_reviewCycleId_fkey" FOREIGN KEY ("reviewCycleId") REFERENCES "review_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_competencies" ADD CONSTRAINT "review_competencies_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "performance_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "360_feedback_requests" ADD CONSTRAINT "360_feedback_requests_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "360_feedback_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "360_feedback_responses" ADD CONSTRAINT "360_feedback_responses_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "360_feedback_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pips" ADD CONSTRAINT "pips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pip_check_ins" ADD CONSTRAINT "pip_check_ins_pipId_fkey" FOREIGN KEY ("pipId") REFERENCES "pips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_matrix_entries" ADD CONSTRAINT "talent_matrix_entries_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_modules" ADD CONSTRAINT "course_modules_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_enrollments" ADD CONSTRAINT "course_enrollments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_enrollments" ADD CONSTRAINT "course_enrollments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_courses" ADD CONSTRAINT "learning_path_courses_learningPathId_fkey" FOREIGN KEY ("learningPathId") REFERENCES "learning_paths"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_courses" ADD CONSTRAINT "learning_path_courses_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_nominations" ADD CONSTRAINT "training_nominations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "training_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_nominations" ADD CONSTRAINT "training_nominations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skills" ADD CONSTRAINT "skills_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "skill_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_certifications" ADD CONSTRAINT "employee_certifications_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_certifications" ADD CONSTRAINT "employee_certifications_certificationId_fkey" FOREIGN KEY ("certificationId") REFERENCES "certifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recognitions" ADD CONSTRAINT "recognitions_giverId_fkey" FOREIGN KEY ("giverId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recognitions" ADD CONSTRAINT "recognitions_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recognition_reactions" ADD CONSTRAINT "recognition_reactions_recognitionId_fkey" FOREIGN KEY ("recognitionId") REFERENCES "recognitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recognition_comments" ADD CONSTRAINT "recognition_comments_recognitionId_fkey" FOREIGN KEY ("recognitionId") REFERENCES "recognitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_points" ADD CONSTRAINT "reward_points_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_redemptions" ADD CONSTRAINT "reward_redemptions_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_redemptions" ADD CONSTRAINT "reward_redemptions_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "reward_catalog_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_questions" ADD CONSTRAINT "survey_questions_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "survey_responses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "survey_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mood_check_ins" ADD CONSTRAINT "mood_check_ins_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wellness_enrollments" ADD CONSTRAINT "wellness_enrollments_programId_fkey" FOREIGN KEY ("programId") REFERENCES "wellness_programs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wellness_enrollments" ADD CONSTRAINT "wellness_enrollments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "social_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_postId_fkey" FOREIGN KEY ("postId") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_likes" ADD CONSTRAINT "social_likes_postId_fkey" FOREIGN KEY ("postId") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_likes" ADD CONSTRAINT "social_likes_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_group_members" ADD CONSTRAINT "social_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "social_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_group_members" ADD CONSTRAINT "social_group_members_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_votes" ADD CONSTRAINT "idea_votes_ideaId_fkey" FOREIGN KEY ("ideaId") REFERENCES "ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_votes" ADD CONSTRAINT "idea_votes_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_ideaId_fkey" FOREIGN KEY ("ideaId") REFERENCES "ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_customCategoryId_fkey" FOREIGN KEY ("customCategoryId") REFERENCES "expense_custom_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_travelRequestId_fkey" FOREIGN KEY ("travelRequestId") REFERENCES "travel_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_payoutBatchId_fkey" FOREIGN KEY ("payoutBatchId") REFERENCES "expense_payout_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "travel_requests" ADD CONSTRAINT "travel_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "travel_requests" ADD CONSTRAINT "travel_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_advances" ADD CONSTRAINT "expense_advances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_advances" ADD CONSTRAINT "expense_advances_travelRequestId_fkey" FOREIGN KEY ("travelRequestId") REFERENCES "travel_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_advances" ADD CONSTRAINT "expense_advances_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_advances" ADD CONSTRAINT "expense_advances_disbursedById_fkey" FOREIGN KEY ("disbursedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_policies" ADD CONSTRAINT "expense_policies_customCategoryId_fkey" FOREIGN KEY ("customCategoryId") REFERENCES "expense_custom_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_cards" ADD CONSTRAINT "corporate_cards_cardholderId_fkey" FOREIGN KEY ("cardholderId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_cards" ADD CONSTRAINT "corporate_cards_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_card_transactions" ADD CONSTRAINT "corporate_card_transactions_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "corporate_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_card_transactions" ADD CONSTRAINT "corporate_card_transactions_relatedExpenseId_fkey" FOREIGN KEY ("relatedExpenseId") REFERENCES "expense_claims"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_card_statements" ADD CONSTRAINT "corporate_card_statements_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "corporate_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_card_statements" ADD CONSTRAINT "corporate_card_statements_reconciledById_fkey" FOREIGN KEY ("reconciledById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_allocations" ADD CONSTRAINT "asset_allocations_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_allocations" ADD CONSTRAINT "asset_allocations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_requests" ADD CONSTRAINT "asset_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_requests" ADD CONSTRAINT "asset_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_maintenance_requests" ADD CONSTRAINT "asset_maintenance_requests_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_maintenance_requests" ADD CONSTRAINT "asset_maintenance_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_maintenance_requests" ADD CONSTRAINT "asset_maintenance_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_maintenance_requests" ADD CONSTRAINT "asset_maintenance_requests_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_lifecycle_events" ADD CONSTRAINT "asset_lifecycle_events_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_lifecycle_events" ADD CONSTRAINT "asset_lifecycle_events_actorEmployeeId_fkey" FOREIGN KEY ("actorEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_lifecycle_events" ADD CONSTRAINT "asset_lifecycle_events_allocationId_fkey" FOREIGN KEY ("allocationId") REFERENCES "asset_allocations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_lifecycle_events" ADD CONSTRAINT "asset_lifecycle_events_assetRequestId_fkey" FOREIGN KEY ("assetRequestId") REFERENCES "asset_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_lifecycle_events" ADD CONSTRAINT "asset_lifecycle_events_maintenanceRequestId_fkey" FOREIGN KEY ("maintenanceRequestId") REFERENCES "asset_maintenance_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_share_links" ADD CONSTRAINT "document_share_links_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_escalatedToId_fkey" FOREIGN KEY ("escalatedToId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_base_articles" ADD CONSTRAINT "knowledge_base_articles_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_documents" ADD CONSTRAINT "policy_documents_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_documents" ADD CONSTRAINT "policy_documents_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_documents" ADD CONSTRAINT "policy_documents_parentPolicyId_fkey" FOREIGN KEY ("parentPolicyId") REFERENCES "policy_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_acknowledgements" ADD CONSTRAINT "policy_acknowledgements_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "policy_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_acknowledgements" ADD CONSTRAINT "policy_acknowledgements_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_consent_records" ADD CONSTRAINT "employee_consent_records_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_compliance_audits" ADD CONSTRAINT "internal_compliance_audits_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_compliance_audits" ADD CONSTRAINT "internal_compliance_audits_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_catalog_items" ADD CONSTRAINT "service_catalog_items_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_catalog_items" ADD CONSTRAINT "service_catalog_items_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service_catalog_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_scans" ADD CONSTRAINT "receipt_scans_expenseClaimId_fkey" FOREIGN KEY ("expenseClaimId") REFERENCES "expense_claims"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_scans" ADD CONSTRAINT "receipt_scans_scannedById_fkey" FOREIGN KEY ("scannedById") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "saved_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_reports" ADD CONSTRAINT "scheduled_reports_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_dashboards" ADD CONSTRAINT "custom_dashboards_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_dashboards" ADD CONSTRAINT "custom_dashboards_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dashboard_widgets" ADD CONSTRAINT "dashboard_widgets_dashboardId_fkey" FOREIGN KEY ("dashboardId") REFERENCES "custom_dashboards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attrition_predictions" ADD CONSTRAINT "attrition_predictions_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attrition_predictions" ADD CONSTRAINT "attrition_predictions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attrition_predictions" ADD CONSTRAINT "attrition_predictions_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workforce_forecasts" ADD CONSTRAINT "workforce_forecasts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workforce_forecasts" ADD CONSTRAINT "workforce_forecasts_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chatbot_conversations" ADD CONSTRAINT "chatbot_conversations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chatbot_conversations" ADD CONSTRAINT "chatbot_conversations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chatbot_messages" ADD CONSTRAINT "chatbot_messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "chatbot_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_configs" ADD CONSTRAINT "integration_configs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_sync_logs" ADD CONSTRAINT "integration_sync_logs_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "integration_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "integration_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_key_usage_logs" ADD CONSTRAINT "api_key_usage_logs_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "api_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_transfers" ADD CONSTRAINT "entity_transfers_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_transfers" ADD CONSTRAINT "entity_transfers_fromCompanyId_fkey" FOREIGN KEY ("fromCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_transfers" ADD CONSTRAINT "entity_transfers_toCompanyId_fkey" FOREIGN KEY ("toCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_dependents" ADD CONSTRAINT "insurance_dependents_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "insurance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_ecards" ADD CONSTRAINT "insurance_ecards_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "insurance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_ecards" ADD CONSTRAINT "insurance_ecards_dependentId_fkey" FOREIGN KEY ("dependentId") REFERENCES "insurance_dependents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "insurance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_dependentId_fkey" FOREIGN KEY ("dependentId") REFERENCES "insurance_dependents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_network_hospitals" ADD CONSTRAINT "insurance_network_hospitals_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "insurance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flexi_declarations" ADD CONSTRAINT "flexi_declarations_windowId_fkey" FOREIGN KEY ("windowId") REFERENCES "flexi_declaration_windows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flexi_proof_submissions" ADD CONSTRAINT "flexi_proof_submissions_declarationId_fkey" FOREIGN KEY ("declarationId") REFERENCES "flexi_declarations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perk_catalog_items" ADD CONSTRAINT "perk_catalog_items_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "perk_vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perk_enrollments" ADD CONSTRAINT "perk_enrollments_perkId_fkey" FOREIGN KEY ("perkId") REFERENCES "perk_catalog_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perk_usages" ADD CONSTRAINT "perk_usages_perkId_fkey" FOREIGN KEY ("perkId") REFERENCES "perk_catalog_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perk_usages" ADD CONSTRAINT "perk_usages_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "perk_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "esop_vesting_events" ADD CONSTRAINT "esop_vesting_events_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "esop_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "esop_exercise_requests" ADD CONSTRAINT "esop_exercise_requests_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "esop_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retirement_contributions" ADD CONSTRAINT "retirement_contributions_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "retirement_benefit_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "payroll_runs_companyId_cycleType_payPeriodStart_payPeriodEnd_ke" RENAME TO "payroll_runs_companyId_cycleType_payPeriodStart_payPeriodEn_key";

