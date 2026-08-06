#!/usr/bin/env python3
"""
Script to add onDelete behaviors to all Prisma relations
Strategy:
- Cascade: Child data that should be deleted with parent (addresses, documents, etc.)
- Restrict: Prevent deletion if dependent records exist (company->employees, etc.)
- SetNull: Allow deletion by nullifying reference (optional foreign keys)
"""

# Define the mapping of relation fixes (all 32 relations)
# Format: (line_number, old_text, new_text, reason)
fixes = [
    # User relations
    (27, '@relation(fields: [roleId], references: [id])',
     '@relation(fields: [roleId], references: [id], onDelete: Restrict)',
     'Cannot delete role if users exist'),

    # Designation relations
    (252, '@relation(fields: [gradeId], references: [id])',
     '@relation(fields: [gradeId], references: [id], onDelete: SetNull)',
     'Optional field - allow grade deletion'),

    # Employee relations (core)
    (477, '@relation(fields: [userId], references: [id])',
     '@relation(fields: [userId], references: [id], onDelete: SetNull)',
     'Not all employees have users'),

    (507, '@relation(fields: [companyId], references: [id])',
     '@relation(fields: [companyId], references: [id], onDelete: Restrict)',
     'Cannot delete company with active employees'),

    (510, '@relation(fields: [departmentId], references: [id])',
     '@relation(fields: [departmentId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (513, '@relation(fields: [designationId], references: [id])',
     '@relation(fields: [designationId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (516, '@relation(fields: [gradeId], references: [id])',
     '@relation(fields: [gradeId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (519, '@relation(fields: [locationId], references: [id])',
     '@relation(fields: [locationId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (522, '@relation(fields: [divisionId], references: [id])',
     '@relation(fields: [divisionId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (525, '@relation(fields: [costCenterId], references: [id])',
     '@relation(fields: [costCenterId], references: [id], onDelete: SetNull)',
     'Optional field'),

    # AuditLog
    (873, '@relation(fields: [userId], references: [id])',
     '@relation(fields: [userId], references: [id], onDelete: SetNull)',
     'Keep audit logs even if user deleted'),

    # Attendance
    (1011, '@relation(fields: [shiftId], references: [id])',
     '@relation(fields: [shiftId], references: [id], onDelete: SetNull)',
     'Optional field'),

    # Leave relations
    (1500, '@relation(fields: [leaveTypeId], references: [id])',
     '@relation(fields: [leaveTypeId], references: [id], onDelete: Restrict)',
     'Cannot delete leave type with active requests'),

    (1531, '@relation(fields: [compOffId], references: [id])',
     '@relation(fields: [compOffId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (1558, '@relation(fields: [leaveTypeId], references: [id])',
     '@relation(fields: [leaveTypeId], references: [id], onDelete: Restrict)',
     'Cannot delete leave type with balances'),

    # Holiday
    (1612, '@relation(fields: [locationId], references: [id])',
     '@relation(fields: [locationId], references: [id], onDelete: SetNull)',
     'Optional field - applies to all locations if null'),

    # Salary relations
    (1758, '@relation(fields: [gradeId], references: [id])',
     '@relation(fields: [gradeId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (1792, '@relation(fields: [componentId], references: [id])',
     '@relation(fields: [componentId], references: [id], onDelete: Restrict)',
     'Cannot delete component if in salary structure'),

    (1816, '@relation(fields: [structureId], references: [id])',
     '@relation(fields: [structureId], references: [id], onDelete: SetNull)',
     'Optional field'),

    (1849, '@relation(fields: [componentId], references: [id])',
     '@relation(fields: [componentId], references: [id], onDelete: Restrict)',
     'Cannot delete component if in employee salary'),

    # Payslip relations
    (1935, '@relation(fields: [employeeId], references: [id])',
     '@relation(fields: [employeeId], references: [id], onDelete: Restrict)',
     'Cannot delete employee with payslips - historical data'),

    (1993, '@relation(fields: [componentId], references: [id])',
     '@relation(fields: [componentId], references: [id], onDelete: Restrict)',
     'Cannot delete component if in payslip - historical data'),

    # FullAndFinal
    (2253, '@relation(fields: [employeeId], references: [id])',
     '@relation(fields: [employeeId], references: [id], onDelete: Restrict)',
     'Preserve F&F records - prevent employee deletion'),

    # JobRequisition
    (2436, '@relation(fields: [companyId], references: [id])',
     '@relation(fields: [companyId], references: [id], onDelete: Restrict)',
     'Cannot delete company with open requisitions'),

    (2438, '@relation(fields: [departmentId], references: [id])',
     '@relation(fields: [departmentId], references: [id], onDelete: Restrict)',
     'Cannot delete department with open requisitions'),

    (2440, '@relation(fields: [locationId], references: [id])',
     '@relation(fields: [locationId], references: [id], onDelete: Restrict)',
     'Cannot delete location with open requisitions'),

    # EmployeeReferral
    (2681, '@relation(fields: [candidateId], references: [id])',
     '@relation(fields: [candidateId], references: [id], onDelete: Cascade)',
     'Referral depends on candidate - cascade delete'),

    (2684, '@relation(fields: [requisitionId], references: [id])',
     '@relation(fields: [requisitionId], references: [id], onDelete: SetNull)',
     'Optional field - requisition can be closed'),

    # Onboarding
    (2825, '@relation(fields: [templateId], references: [id])',
     '@relation(fields: [templateId], references: [id], onDelete: SetNull)',
     'Optional field - onboarding can proceed without template'),

    # Resignation
    (2942, '@relation(fields: [employeeId], references: [id])',
     '@relation(fields: [employeeId], references: [id], onDelete: Restrict)',
     'Preserve resignation records - prevent employee deletion'),

    # ExpenseClaim
    (4865, '@relation(fields: [travelRequestId], references: [id])',
     '@relation(fields: [travelRequestId], references: [id], onDelete: SetNull)',
     'Optional field - claim can exist without travel request'),

    # GeneratedLetter
    (5450, '@relation(fields: [templateId], references: [id])',
     '@relation(fields: [templateId], references: [id], onDelete: Restrict)',
     'Cannot delete template with generated letters - legal documents'),
]

def apply_fixes(schema_path):
    """Read schema, apply fixes, write back"""
    with open(schema_path, 'r', encoding='utf-8') as f:
        lines = f.readlines()

    print(f"Read {len(lines)} lines from schema")

    # Apply fixes (in reverse order to maintain line numbers)
    fixes_sorted = sorted(fixes, key=lambda x: x[0], reverse=True)

    applied_count = 0
    for line_num, old_text, new_text, reason in fixes_sorted:
        idx = line_num - 1  # Convert to 0-indexed

        if idx >= len(lines):
            print(f"WARNING: Line {line_num} out of range")
            continue

        line = lines[idx]

        if old_text in line:
            lines[idx] = line.replace(old_text, new_text)
            applied_count += 1
            print(f"[OK] Line {line_num}: {reason}")
        else:
            print(f"[SKIP] Line {line_num}: Pattern not found - {old_text[:50]}...")

    # Write back
    with open(schema_path, 'w', encoding='utf-8') as f:
        f.writelines(lines)

    print(f"\n[SUCCESS] Applied {applied_count}/{len(fixes)} fixes to schema")
    return applied_count

if __name__ == '__main__':
    schema_path = r'c:\Users\Kapil singh\OneDrive\Desktop\HRMS\apps\api\prisma\schema.prisma'
    apply_fixes(schema_path)
