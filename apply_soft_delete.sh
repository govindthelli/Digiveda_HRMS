#!/usr/bin/env bash
#
# Script to add soft delete (deletedAt field) to critical models in Prisma schema
# Usage: ./apply_soft_delete.sh
#

SCHEMA_FILE="prisma/schema.prisma"

# Backup the original schema
cp "$SCHEMA_FILE" "$SCHEMA_FILE.backup.$(date +%Y%m%d_%H%M%S)"

echo "📦 Adding soft delete to Prisma schema models..."

# Function to add deletedAt field and index to a model
# Usage: add_soft_delete "ModelName" "map_name" "has_company_id"
add_soft_delete() {
    local model=$1
    local map_name=$2
    local has_company_id=${3:-false}

    echo "  Processing $model..."

    # Add deletedAt field after updatedAt
    sed -i "/^model $model {/,/^}/{
        /updatedAt DateTime @updatedAt/a\\
\\  deletedAt DateTime? // Soft delete timestamp
    }" "$SCHEMA_FILE"

    # Add deletedAt index before @@map
    sed -i "/^model $model {/,/^}/{
        /@@map(\"$map_name\")/i\\
\\  @@index([deletedAt])
    }" "$SCHEMA_FILE"

    # Add composite index with companyId if applicable
    if [ "$has_company_id" = "true" ]; then
        sed -i "/^model $model {/,/^}/{
            /@@map(\"$map_name\")/i\\
\\  @@index([companyId, deletedAt])
        }" "$SCHEMA_FILE"
    fi
}

# Core models
add_soft_delete "User" "users" "false"
add_soft_delete "Employee" "employees" "true"

# Organization models
add_soft_delete "Department" "departments" "true"
add_soft_delete "Designation" "designations" "true"
add_soft_delete "Division" "divisions" "true"
add_soft_delete "Location" "locations" "true"
add_soft_delete "Grade" "grades" "true"
add_soft_delete "CostCenter" "cost_centers" "true"

# Attendance models
add_soft_delete "Attendance" "attendances" "false"
add_soft_delete "AttendanceRegularization" "attendance_regularizations" "false"
add_soft_delete "LateArrivalRequest" "late_arrival_requests" "false"
add_soft_delete "WfhRequest" "wfh_requests" "false"
add_soft_delete "OvertimeRequest" "overtime_requests" "false"
add_soft_delete "ClientLocation" "client_locations" "true"
add_soft_delete "ClientVisit" "client_visits" "false"

# Leave models
add_soft_delete "LeaveType" "leave_types" "true"
add_soft_delete "LeaveRequest" "leave_requests" "false"
add_soft_delete "LeaveBalance" "leave_balances" "false"
add_soft_delete "CompOff" "comp_offs" "false"

# Payroll models
add_soft_delete "EmployeeSalary" "employee_salaries" "false"
add_soft_delete "PayrollRun" "payroll_runs" "true"
add_soft_delete "Payslip" "payslips" "false"
add_soft_delete "Loan" "loans" "false"
add_soft_delete "Reimbursement" "reimbursements" "false"
add_soft_delete "TaxDeclaration" "tax_declarations" "false"

# Performance models
add_soft_delete "PerformanceReview" "performance_reviews" "false"
add_soft_delete "ReviewCycle" "review_cycles" "true"
add_soft_delete "Goal" "goals" "false"
add_soft_delete "OneOnOneMeeting" "one_on_one_meetings" "false"

# Training models
add_soft_delete "TrainingSession" "training_sessions" "false"
add_soft_delete "TrainingNomination" "training_nominations" "false"
add_soft_delete "Course" "courses" "false"
add_soft_delete "CourseEnrollment" "course_enrollments" "false"

echo "✅ Schema updates complete!"
echo ""
echo "📋 Next steps:"
echo "  1. Review the changes: git diff $SCHEMA_FILE"
echo "  2. Generate migration: pnpm prisma migrate dev --name add_soft_delete"
echo "  3. Update service files with soft delete methods"
echo ""
echo "💾 Backup saved to: $SCHEMA_FILE.backup.*"
