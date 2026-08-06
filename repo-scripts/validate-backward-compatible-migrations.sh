#!/bin/bash
set -euo pipefail

BASE_REF="HEAD~1"
if ! git rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
  echo "No parent commit available; skipping backward-compatibility migration check."
  exit 0
fi

mapfile -t migration_files < <(git diff --diff-filter=AMR --name-only "$BASE_REF" HEAD -- 'backend/prisma/migrations/*/migration.sql')

if [ "${#migration_files[@]}" -eq 0 ]; then
  echo "No new or modified migration files detected."
  exit 0
fi

blocked_pattern='DROP[[:space:]]+TABLE|DROP[[:space:]]+COLUMN|ALTER[[:space:]]+TABLE.*DROP[[:space:]]+CONSTRAINT|ALTER[[:space:]]+TYPE.*RENAME|ALTER[[:space:]]+TABLE.*ALTER[[:space:]]+COLUMN.*TYPE|TRUNCATE[[:space:]]+TABLE|DELETE[[:space:]]+FROM'

violations=0
for file in "${migration_files[@]}"; do
  if grep -Eiq "$blocked_pattern" "$file"; then
    echo "Incompatible migration detected in $file"
    echo "Deploy workflow blocks destructive or non-backward-compatible DDL. Use expand/contract migrations instead."
    violations=1
  fi

  # Forbid `ADD COLUMN ... NOT NULL` without a DEFAULT: on a table that already has
  # rows, PostgreSQL rejects it with "column contains null values" and aborts the
  # whole migration transaction. Use add-nullable -> backfill -> SET NOT NULL, or
  # ADD COLUMN ... NOT NULL DEFAULT <value>. (F340)
  # Matches per statement (ADD COLUMN ... up to the next comma/semicolon) so a
  # sibling column's DEFAULT in the same ALTER TABLE cannot mask a missing one.
  if grep -Eioz 'ADD[[:space:]]+COLUMN[^,;]*NOT[[:space:]]+NULL[^,;]*' "$file" \
      | tr '\0' '\n' \
      | grep -Eiv 'DEFAULT|GENERATED[[:space:]]+ALWAYS[[:space:]]+AS' \
      | grep -Eiq 'NOT[[:space:]]+NULL'; then
    echo "Unsafe NOT NULL column add detected in $file"
    echo "ADD COLUMN ... NOT NULL without a DEFAULT fails on tables that already contain rows."
    echo "Use add-nullable -> backfill -> SET NOT NULL, or ADD COLUMN ... NOT NULL DEFAULT <value>."
    violations=1
  fi
done

if [ "$violations" -ne 0 ]; then
  exit 1
fi

echo "Migration compatibility check passed."
