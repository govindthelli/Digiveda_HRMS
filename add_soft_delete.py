#!/usr/bin/env python3
"""
Script to add soft delete functionality (deletedAt field) to critical models in Prisma schema.
"""

import re
from pathlib import Path

# Models that need soft delete
MODELS_TO_UPDATE = [
    "User",
    "Employee",
    "Department",
    "Designation",
    "Division",
    "Location",
    "Grade",
    "CostCenter",
    "Attendance",
    "AttendanceRegularization",
    "LateArrivalRequest",
    "WfhRequest",
    "OvertimeRequest",
    "LeaveType",
    "LeaveRequest",
    "LeaveBalance",
    "CompOff",
    "EmployeeSalary",
    "PayrollRun",
    "Payslip",
    "Loan",
    "Reimbursement",
    "TaxDeclaration",
    "PerformanceReview",
    "TrainingSession",
    "TrainingNomination",
]

def add_soft_delete_to_model(content: str, model_name: str) -> str:
    """Add deletedAt field and indexes to a specific model."""

    # Pattern to find the model and its closing brace
    model_pattern = rf'(model {model_name}\s*{{[\s\S]*?)(  createdAt DateTime @default\(now\)\)\s+  updatedAt DateTime @updatedAt)([\s\S]*?)(  @@map\("[\w_]+"\)\s*}})'

    def replacer(match):
        before_timestamps = match.group(1)
        timestamps = match.group(2)
        between = match.group(3)
        closing = match.group(4)

        # Check if deletedAt already exists
        if 'deletedAt' in before_timestamps or 'deletedAt' in between or 'deletedAt' in closing:
            print(f"  ⚠️  {model_name} already has deletedAt field, skipping...")
            return match.group(0)

        # Add deletedAt field after updatedAt
        new_timestamps = timestamps + "\n  deletedAt DateTime? // Soft delete timestamp"

        # Add indexes before @@map if not already present
        if '@@index([deletedAt])' not in between:
            # Find where to insert - before @@map
            # Extract existing indexes and @@map
            lines = between.split('\n')
            insert_pos = -1
            for i, line in enumerate(lines):
                if '@@map' in line:
                    insert_pos = i
                    break

            if insert_pos == -1:
                # No @@map found, this shouldn't happen
                return match.group(0)

            # Insert the deletedAt index before @@map
            new_index = '  @@index([deletedAt])'
            lines.insert(insert_pos, new_index)

            # Add composite index with companyId if companyId exists in the model
            if 'companyId' in before_timestamps or 'companyId' in between:
                composite_index = '  @@index([companyId, deletedAt])'
                lines.insert(insert_pos + 1, composite_index)

            new_between = '\n'.join(lines)
        else:
            new_between = between

        return before_timestamps + new_timestamps + new_between + closing

    new_content = re.sub(model_pattern, replacer, content, count=1)

    if new_content != content:
        print(f"  ✓ Added soft delete to {model_name}")
        return new_content
    else:
        print(f"  ⚠️  Could not update {model_name} (pattern not matched)")
        return content

def main():
    schema_path = Path("c:/Users/Kapil singh/OneDrive/Desktop/HRMS/apps/api/prisma/schema.prisma")

    if not schema_path.exists():
        print(f"❌ Schema file not found: {schema_path}")
        return

    print(f"📖 Reading schema from: {schema_path}")
    content = schema_path.read_text(encoding='utf-8')

    print(f"\n🔧 Adding soft delete to {len(MODELS_TO_UPDATE)} models...\n")

    updated_content = content
    for model_name in MODELS_TO_UPDATE:
        updated_content = add_soft_delete_to_model(updated_content, model_name)

    if updated_content != content:
        # Create backup
        backup_path = schema_path.with_suffix('.prisma.backup')
        backup_path.write_text(content, encoding='utf-8')
        print(f"\n💾 Backup created: {backup_path}")

        # Write updated content
        schema_path.write_text(updated_content, encoding='utf-8')
        print(f"✅ Schema updated successfully!")
        print(f"\nNext steps:")
        print(f"  cd apps/api")
        print(f"  pnpm prisma migrate dev --name add_soft_delete")
    else:
        print(f"\n⚠️  No changes made to schema")

if __name__ == "__main__":
    main()
