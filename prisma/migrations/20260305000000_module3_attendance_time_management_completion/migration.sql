-- Module 3 Attendance & Time Management completion migration

-- Enums
CREATE TYPE "ShiftType" AS ENUM ('FIXED', 'ROTATING', 'SPLIT', 'FLEXIBLE', 'NIGHT');
CREATE TYPE "AttendanceAlertType" AS ENUM (
  'MISSING_CHECK_IN',
  'MISSING_CHECK_OUT',
  'INCOMPLETE_ATTENDANCE',
  'REPEAT_LATE',
  'LIMIT_EXHAUSTED',
  'AUTO_CHECKOUT_REMINDER',
  'LATE_PATTERN_DETECTED',
  'REGULARIZATION_ABUSE',
  'WFH_POLICY_VIOLATION',
  'WFH_TAX_ALERT',
  'OVERTIME_LIMIT_EXCEEDED',
  'BIOMETRIC_DEVICE_OFFLINE',
  'CLIENT_VISIT_ANOMALY'
);
CREATE TYPE "AlertSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE "BiometricDeviceType" AS ENUM ('FINGERPRINT', 'FACE_RECOGNITION', 'IRIS', 'ACCESS_CARD', 'PALM_VEIN');
CREATE TYPE "BiometricSyncMode" AS ENUM ('REAL_TIME', 'BATCH');
CREATE TYPE "BiometricHealthStatus" AS ENUM ('ONLINE', 'OFFLINE', 'DEGRADED');
CREATE TYPE "BiometricEnrollmentType" AS ENUM ('FINGERPRINT', 'FACE', 'IRIS', 'CARD', 'PALM');

-- Alter existing core tables
ALTER TABLE "locations"
  ADD COLUMN "polygonGeoJson" JSONB,
  ADD COLUMN "floorZones" JSONB,
  ADD COLUMN "locationGroup" TEXT,
  ADD COLUMN "workingHours" JSONB,
  ADD COLUMN "gracePeriodMinutes" INTEGER;

ALTER TABLE "shifts"
  ADD COLUMN "shiftType" "ShiftType" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "isFlexible" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "splitShiftConfig" JSONB,
  ADD COLUMN "rotationPattern" JSONB,
  ADD COLUMN "shiftDifferentialMultiplier" DECIMAL(4,2),
  ADD COLUMN "weekendPremiumMultiplier" DECIMAL(4,2),
  ADD COLUMN "holidayPremiumMultiplier" DECIMAL(4,2),
  ADD COLUMN "weekendRule" JSONB;

ALTER TABLE "attendances"
  ADD COLUMN "activeBreakStart" TIMESTAMP(3),
  ADD COLUMN "locationVerificationLogs" JSONB,
  ADD COLUMN "checkInQrToken" TEXT,
  ADD COLUMN "checkInNfcToken" TEXT,
  ADD COLUMN "checkInBeaconId" TEXT,
  ADD COLUMN "checkOutQrToken" TEXT,
  ADD COLUMN "checkOutNfcToken" TEXT,
  ADD COLUMN "checkOutBeaconId" TEXT;

ALTER TABLE "late_arrival_requests"
  ADD COLUMN "escalationLevel" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "escalatedAt" TIMESTAMP(3),
  ADD COLUMN "autoDeductedMinutes" INTEGER,
  ADD COLUMN "penaltyAmount" DECIMAL(10,2);

ALTER TABLE "client_visits"
  ADD COLUMN "travelStartTime" TIMESTAMP(3),
  ADD COLUMN "travelEndTime" TIMESTAMP(3),
  ADD COLUMN "travelMinutes" INTEGER,
  ADD COLUMN "officeDistanceKm" DECIMAL(8,2),
  ADD COLUMN "expenseClaimId" TEXT;

ALTER TABLE "attendance_regularizations"
  ADD COLUMN "autoRejected" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isHrOverride" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "patternScore" DECIMAL(5,2);

ALTER TABLE "wfh_requests"
  ADD COLUMN "workFromAnywhere" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isInternational" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "destinationCountry" TEXT,
  ADD COLUMN "taxImplicationAlerted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "equipmentRequests" JSONB,
  ADD COLUMN "agreementAccepted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "periodicVerificationIntervalMinutes" INTEGER,
  ADD COLUMN "activityTrackingEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "overtime_requests"
  ADD COLUMN "requiresHrApproval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "hrApproverId" TEXT,
  ADD COLUMN "hrApprovedAt" TIMESTAMP(3),
  ADD COLUMN "calculationMethod" TEXT,
  ADD COLUMN "rateMultiplier" DECIMAL(4,2),
  ADD COLUMN "payoutProcessed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payoutReference" TEXT;

-- New policy and alerting tables
CREATE TABLE "attendance_policies" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "departmentGraceMinutes" JSONB,
  "gradeGraceMinutes" JSONB,
  "employeeGraceMinutes" JSONB,
  "latePenaltyRules" JSONB,
  "autoDeductionEnabled" BOOLEAN NOT NULL DEFAULT false,
  "lateMonthlyLimit" INTEGER,
  "lateYearlyLimit" INTEGER,
  "regularizationMonthlyLimit" INTEGER,
  "regularizationAutoRejectBeyondLimit" BOOLEAN NOT NULL DEFAULT false,
  "wfhEligibilityRules" JSONB,
  "maxWfhDaysPerWeek" INTEGER,
  "maxWfhDaysPerMonth" INTEGER,
  "wfhAgreementUrl" TEXT,
  "overtimeEligibilityRules" JSONB,
  "overtimeMaxHoursPerDay" DECIMAL(4,2),
  "overtimeMaxHoursPerWeek" DECIMAL(5,2),
  "overtimeMaxHoursPerMonth" DECIMAL(6,2),
  "overtimeApprovalThresholdHours" DECIMAL(4,2),
  "autoEscalationRules" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "attendance_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "attendance_alerts" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT,
  "alertType" "AttendanceAlertType" NOT NULL,
  "severity" "AlertSeverity" NOT NULL DEFAULT 'MEDIUM',
  "alertDate" DATE NOT NULL,
  "message" TEXT NOT NULL,
  "metadata" JSONB,
  "isResolved" BOOLEAN NOT NULL DEFAULT false,
  "resolvedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "attendance_alerts_pkey" PRIMARY KEY ("id")
);

-- Shift swap and bidding
CREATE TABLE "shift_swap_requests" (
  "id" TEXT NOT NULL,
  "requesterEmployeeId" TEXT NOT NULL,
  "targetEmployeeId" TEXT,
  "fromShiftId" TEXT NOT NULL,
  "toShiftId" TEXT NOT NULL,
  "swapDate" DATE NOT NULL,
  "reason" TEXT,
  "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "approverComments" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shift_swap_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "shift_bid_requests" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "shiftId" TEXT NOT NULL,
  "bidDate" DATE NOT NULL,
  "bidPriority" INTEGER NOT NULL DEFAULT 1,
  "reason" TEXT,
  "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "approverComments" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shift_bid_requests_pkey" PRIMARY KEY ("id")
);

-- Biometric integration entities
CREATE TABLE "biometric_devices" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "deviceType" "BiometricDeviceType" NOT NULL,
  "provider" TEXT,
  "locationId" TEXT,
  "config" JSONB,
  "fallbackMethods" JSONB,
  "syncMode" "BiometricSyncMode" NOT NULL DEFAULT 'REAL_TIME',
  "healthStatus" "BiometricHealthStatus" NOT NULL DEFAULT 'ONLINE',
  "lastHeartbeatAt" TIMESTAMP(3),
  "lastSyncAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "biometric_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "biometric_sync_logs" (
  "id" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "syncType" "BiometricSyncMode" NOT NULL,
  "status" TEXT NOT NULL,
  "recordsTotal" INTEGER NOT NULL DEFAULT 0,
  "recordsSuccess" INTEGER NOT NULL DEFAULT 0,
  "recordsFailed" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "biometric_sync_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "biometric_enrollments" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "deviceId" TEXT,
  "enrollmentType" "BiometricEnrollmentType" NOT NULL,
  "templateReference" TEXT,
  "privacyConsent" JSONB,
  "retentionUntil" TIMESTAMP(3),
  "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "biometric_enrollments_pkey" PRIMARY KEY ("id")
);

-- Export templates
CREATE TABLE "attendance_export_templates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "templateConfig" JSONB NOT NULL,
  "isPayrollFormat" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "attendance_export_templates_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX "attendance_policies_companyId_key" ON "attendance_policies"("companyId");
CREATE INDEX "attendance_policies_companyId_idx" ON "attendance_policies"("companyId");

CREATE INDEX "attendance_alerts_companyId_idx" ON "attendance_alerts"("companyId");
CREATE INDEX "attendance_alerts_employeeId_idx" ON "attendance_alerts"("employeeId");
CREATE INDEX "attendance_alerts_alertType_idx" ON "attendance_alerts"("alertType");
CREATE INDEX "attendance_alerts_isResolved_idx" ON "attendance_alerts"("isResolved");
CREATE INDEX "attendance_alerts_alertDate_idx" ON "attendance_alerts"("alertDate");

CREATE INDEX "shift_swap_requests_requesterEmployeeId_idx" ON "shift_swap_requests"("requesterEmployeeId");
CREATE INDEX "shift_swap_requests_targetEmployeeId_idx" ON "shift_swap_requests"("targetEmployeeId");
CREATE INDEX "shift_swap_requests_swapDate_idx" ON "shift_swap_requests"("swapDate");
CREATE INDEX "shift_swap_requests_status_idx" ON "shift_swap_requests"("status");
CREATE INDEX "shift_swap_requests_approverId_idx" ON "shift_swap_requests"("approverId");

CREATE UNIQUE INDEX "shift_bid_requests_employeeId_shiftId_bidDate_key" ON "shift_bid_requests"("employeeId", "shiftId", "bidDate");
CREATE INDEX "shift_bid_requests_employeeId_idx" ON "shift_bid_requests"("employeeId");
CREATE INDEX "shift_bid_requests_shiftId_idx" ON "shift_bid_requests"("shiftId");
CREATE INDEX "shift_bid_requests_bidDate_idx" ON "shift_bid_requests"("bidDate");
CREATE INDEX "shift_bid_requests_status_idx" ON "shift_bid_requests"("status");
CREATE INDEX "shift_bid_requests_approverId_idx" ON "shift_bid_requests"("approverId");

CREATE UNIQUE INDEX "biometric_devices_code_companyId_key" ON "biometric_devices"("code", "companyId");
CREATE INDEX "biometric_devices_companyId_idx" ON "biometric_devices"("companyId");
CREATE INDEX "biometric_devices_deviceType_idx" ON "biometric_devices"("deviceType");
CREATE INDEX "biometric_devices_healthStatus_idx" ON "biometric_devices"("healthStatus");
CREATE INDEX "biometric_devices_isActive_idx" ON "biometric_devices"("isActive");

CREATE INDEX "biometric_sync_logs_deviceId_idx" ON "biometric_sync_logs"("deviceId");
CREATE INDEX "biometric_sync_logs_syncType_idx" ON "biometric_sync_logs"("syncType");
CREATE INDEX "biometric_sync_logs_status_idx" ON "biometric_sync_logs"("status");
CREATE INDEX "biometric_sync_logs_startedAt_idx" ON "biometric_sync_logs"("startedAt");

CREATE INDEX "biometric_enrollments_employeeId_idx" ON "biometric_enrollments"("employeeId");
CREATE INDEX "biometric_enrollments_deviceId_idx" ON "biometric_enrollments"("deviceId");
CREATE INDEX "biometric_enrollments_enrollmentType_idx" ON "biometric_enrollments"("enrollmentType");
CREATE INDEX "biometric_enrollments_isActive_idx" ON "biometric_enrollments"("isActive");

CREATE UNIQUE INDEX "attendance_export_templates_code_companyId_key" ON "attendance_export_templates"("code", "companyId");
CREATE INDEX "attendance_export_templates_companyId_idx" ON "attendance_export_templates"("companyId");
CREATE INDEX "attendance_export_templates_isActive_idx" ON "attendance_export_templates"("isActive");
CREATE INDEX "attendance_export_templates_isPayrollFormat_idx" ON "attendance_export_templates"("isPayrollFormat");

CREATE INDEX "client_visits_expenseClaimId_idx" ON "client_visits"("expenseClaimId");
CREATE INDEX "overtime_requests_hrApproverId_idx" ON "overtime_requests"("hrApproverId");

-- Foreign keys
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_hrApproverId_fkey" FOREIGN KEY ("hrApproverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_swap_requests" ADD CONSTRAINT "shift_swap_requests_requesterEmployeeId_fkey" FOREIGN KEY ("requesterEmployeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_swap_requests" ADD CONSTRAINT "shift_swap_requests_targetEmployeeId_fkey" FOREIGN KEY ("targetEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shift_swap_requests" ADD CONSTRAINT "shift_swap_requests_fromShiftId_fkey" FOREIGN KEY ("fromShiftId") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_swap_requests" ADD CONSTRAINT "shift_swap_requests_toShiftId_fkey" FOREIGN KEY ("toShiftId") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_swap_requests" ADD CONSTRAINT "shift_swap_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_bid_requests" ADD CONSTRAINT "shift_bid_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_bid_requests" ADD CONSTRAINT "shift_bid_requests_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_bid_requests" ADD CONSTRAINT "shift_bid_requests_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "biometric_devices" ADD CONSTRAINT "biometric_devices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "biometric_sync_logs" ADD CONSTRAINT "biometric_sync_logs_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "biometric_enrollments" ADD CONSTRAINT "biometric_enrollments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "biometric_enrollments" ADD CONSTRAINT "biometric_enrollments_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "biometric_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_export_templates" ADD CONSTRAINT "attendance_export_templates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
