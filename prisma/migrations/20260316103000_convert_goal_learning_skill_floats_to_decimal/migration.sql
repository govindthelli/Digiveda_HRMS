ALTER TABLE "goals"
  ALTER COLUMN "targetValue" TYPE DECIMAL(18, 4)
  USING CASE
    WHEN "targetValue" IS NULL THEN NULL
    ELSE ROUND("targetValue"::numeric, 4)
  END,
  ALTER COLUMN "currentValue" TYPE DECIMAL(18, 4)
  USING CASE
    WHEN "currentValue" IS NULL THEN NULL
    ELSE ROUND("currentValue"::numeric, 4)
  END,
  ALTER COLUMN "currentValue" SET DEFAULT 0;

ALTER TABLE "goal_progress"
  ALTER COLUMN "previousValue" TYPE DECIMAL(18, 4)
  USING CASE
    WHEN "previousValue" IS NULL THEN NULL
    ELSE ROUND("previousValue"::numeric, 4)
  END,
  ALTER COLUMN "newValue" TYPE DECIMAL(18, 4)
  USING ROUND("newValue"::numeric, 4),
  ALTER COLUMN "percentComplete" TYPE DECIMAL(5, 2)
  USING CASE
    WHEN "percentComplete" IS NULL THEN NULL
    ELSE ROUND("percentComplete"::numeric, 2)
  END;

ALTER TABLE "course_enrollments"
  ALTER COLUMN "progressPercent" TYPE DECIMAL(5, 2)
  USING ROUND("progressPercent"::numeric, 2),
  ALTER COLUMN "progressPercent" SET DEFAULT 0;

ALTER TABLE "employee_skills"
  ALTER COLUMN "testScore" TYPE DECIMAL(5, 2)
  USING CASE
    WHEN "testScore" IS NULL THEN NULL
    ELSE ROUND("testScore"::numeric, 2)
  END;
