-- Module 9 learning and development gap closure:
-- learner-safe persistence for quiz attempts, assignment submissions, module progress,
-- per-day training attendance, certification-course template linkage, and scheduled reminders.

ALTER TABLE "certifications" ADD COLUMN IF NOT EXISTS "courseId" TEXT;

CREATE TABLE IF NOT EXISTS "course_module_progress" (
  "id" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  "progressPercent" DECIMAL(5, 2) NOT NULL DEFAULT 0,
  "timeSpentMinutes" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "lastAccessedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "course_module_progress_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "quiz_attempts" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "totalPoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "earnedPoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "passed" BOOLEAN NOT NULL DEFAULT false,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "quiz_answers" (
  "id" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "answer" JSONB,
  "isCorrect" BOOLEAN NOT NULL DEFAULT false,
  "pointsAwarded" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quiz_answers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "assignment_submissions" (
  "id" TEXT NOT NULL,
  "assignmentModuleId" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "submissionText" TEXT,
  "submissionUrl" TEXT,
  "attachments" JSONB,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "score" DOUBLE PRECISION,
  "feedback" TEXT,
  "gradedById" TEXT,
  "gradedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "assignment_submissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "training_attendance_records" (
  "id" TEXT NOT NULL,
  "nominationId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "attendanceDate" TIMESTAMP(3) NOT NULL,
  "attended" BOOLEAN NOT NULL DEFAULT false,
  "checkInAt" TIMESTAMP(3),
  "checkOutAt" TIMESTAMP(3),
  "markedById" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_attendance_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "course_module_progress_enrollmentId_moduleId_key"
  ON "course_module_progress"("enrollmentId", "moduleId");
CREATE INDEX IF NOT EXISTS "course_module_progress_employeeId_idx" ON "course_module_progress"("employeeId");
CREATE INDEX IF NOT EXISTS "course_module_progress_moduleId_idx" ON "course_module_progress"("moduleId");
CREATE INDEX IF NOT EXISTS "course_module_progress_status_idx" ON "course_module_progress"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "quiz_attempts_quizId_employeeId_attemptNumber_key"
  ON "quiz_attempts"("quizId", "employeeId", "attemptNumber");
CREATE INDEX IF NOT EXISTS "quiz_attempts_quizId_idx" ON "quiz_attempts"("quizId");
CREATE INDEX IF NOT EXISTS "quiz_attempts_employeeId_idx" ON "quiz_attempts"("employeeId");
CREATE INDEX IF NOT EXISTS "quiz_attempts_enrollmentId_idx" ON "quiz_attempts"("enrollmentId");

CREATE UNIQUE INDEX IF NOT EXISTS "quiz_answers_attemptId_questionId_key"
  ON "quiz_answers"("attemptId", "questionId");
CREATE INDEX IF NOT EXISTS "quiz_answers_questionId_idx" ON "quiz_answers"("questionId");

CREATE UNIQUE INDEX IF NOT EXISTS "assignment_submissions_assignmentModuleId_employeeId_key"
  ON "assignment_submissions"("assignmentModuleId", "employeeId");
CREATE INDEX IF NOT EXISTS "assignment_submissions_enrollmentId_idx" ON "assignment_submissions"("enrollmentId");
CREATE INDEX IF NOT EXISTS "assignment_submissions_employeeId_idx" ON "assignment_submissions"("employeeId");
CREATE INDEX IF NOT EXISTS "assignment_submissions_status_idx" ON "assignment_submissions"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "training_attendance_records_nominationId_attendanceDate_key"
  ON "training_attendance_records"("nominationId", "attendanceDate");
CREATE INDEX IF NOT EXISTS "training_attendance_records_sessionId_idx" ON "training_attendance_records"("sessionId");
CREATE INDEX IF NOT EXISTS "training_attendance_records_employeeId_idx" ON "training_attendance_records"("employeeId");
CREATE INDEX IF NOT EXISTS "training_attendance_records_attendanceDate_idx" ON "training_attendance_records"("attendanceDate");

CREATE INDEX IF NOT EXISTS "certifications_courseId_idx" ON "certifications"("courseId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'certifications_courseId_fkey') THEN
    ALTER TABLE "certifications"
      ADD CONSTRAINT "certifications_courseId_fkey"
      FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'course_module_progress_enrollmentId_fkey') THEN
    ALTER TABLE "course_module_progress"
      ADD CONSTRAINT "course_module_progress_enrollmentId_fkey"
      FOREIGN KEY ("enrollmentId") REFERENCES "course_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'course_module_progress_moduleId_fkey') THEN
    ALTER TABLE "course_module_progress"
      ADD CONSTRAINT "course_module_progress_moduleId_fkey"
      FOREIGN KEY ("moduleId") REFERENCES "course_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'course_module_progress_employeeId_fkey') THEN
    ALTER TABLE "course_module_progress"
      ADD CONSTRAINT "course_module_progress_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_attempts_quizId_fkey') THEN
    ALTER TABLE "quiz_attempts"
      ADD CONSTRAINT "quiz_attempts_quizId_fkey"
      FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_attempts_enrollmentId_fkey') THEN
    ALTER TABLE "quiz_attempts"
      ADD CONSTRAINT "quiz_attempts_enrollmentId_fkey"
      FOREIGN KEY ("enrollmentId") REFERENCES "course_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_attempts_employeeId_fkey') THEN
    ALTER TABLE "quiz_attempts"
      ADD CONSTRAINT "quiz_attempts_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_answers_attemptId_fkey') THEN
    ALTER TABLE "quiz_answers"
      ADD CONSTRAINT "quiz_answers_attemptId_fkey"
      FOREIGN KEY ("attemptId") REFERENCES "quiz_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_answers_questionId_fkey') THEN
    ALTER TABLE "quiz_answers"
      ADD CONSTRAINT "quiz_answers_questionId_fkey"
      FOREIGN KEY ("questionId") REFERENCES "quiz_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignment_submissions_assignmentModuleId_fkey') THEN
    ALTER TABLE "assignment_submissions"
      ADD CONSTRAINT "assignment_submissions_assignmentModuleId_fkey"
      FOREIGN KEY ("assignmentModuleId") REFERENCES "course_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignment_submissions_enrollmentId_fkey') THEN
    ALTER TABLE "assignment_submissions"
      ADD CONSTRAINT "assignment_submissions_enrollmentId_fkey"
      FOREIGN KEY ("enrollmentId") REFERENCES "course_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignment_submissions_employeeId_fkey') THEN
    ALTER TABLE "assignment_submissions"
      ADD CONSTRAINT "assignment_submissions_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignment_submissions_gradedById_fkey') THEN
    ALTER TABLE "assignment_submissions"
      ADD CONSTRAINT "assignment_submissions_gradedById_fkey"
      FOREIGN KEY ("gradedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_attendance_records_nominationId_fkey') THEN
    ALTER TABLE "training_attendance_records"
      ADD CONSTRAINT "training_attendance_records_nominationId_fkey"
      FOREIGN KEY ("nominationId") REFERENCES "training_nominations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_attendance_records_sessionId_fkey') THEN
    ALTER TABLE "training_attendance_records"
      ADD CONSTRAINT "training_attendance_records_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "training_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_attendance_records_employeeId_fkey') THEN
    ALTER TABLE "training_attendance_records"
      ADD CONSTRAINT "training_attendance_records_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'training_attendance_records_markedById_fkey') THEN
    ALTER TABLE "training_attendance_records"
      ADD CONSTRAINT "training_attendance_records_markedById_fkey"
      FOREIGN KEY ("markedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
