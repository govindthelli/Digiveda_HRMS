# Soft Delete Implementation Guide

This guide provides complete instructions for implementing soft delete functionality across the HRMS platform.

## Overview

Soft delete is a data safety pattern that prevents accidental data loss by marking records as deleted instead of permanently removing them from the database. This implementation adds a `deletedAt` timestamp field to critical models.

## Benefits

- **Data Safety**: Prevents accidental data loss
- **Audit Trail**: Maintains historical records for compliance
- **Recoverability**: Ability to restore mistakenly deleted records
- **Compliance**: Meets regulatory requirements for data retention
- **Debugging**: Helps investigate issues with historical data

## Implementation Steps

### Step 1: Update Prisma Schema

Add `deletedAt` field and indexes to critical models:

```prisma
model Employee {
  // ... existing fields ...

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  deletedAt DateTime? // Soft delete timestamp

  // ... existing indexes ...
  @@index([deletedAt])
  @@index([companyId, deletedAt])
  @@map("employees")
}
```

#### Automated Approach

Use the provided shell script:

```bash
cd apps/api
chmod +x apply_soft_delete.sh
./apply_soft_delete.sh
```

#### Manual Approach

Follow the instructions in `soft_delete_schema_changes.txt` to add fields manually.

### Models to Update

**Critical Models (Must Have Soft Delete):**

- User
- Employee
- Department
- Designation
- Division
- Location
- Grade
- CostCenter
- Attendance
- LeaveRequest
- LeaveBalance
- PayrollRun
- Payslip
- PerformanceReview
- TrainingSession

**Secondary Models (Recommended):**

- AttendanceRegularization
- LateArrivalRequest
- WfhRequest
- OvertimeRequest
- LeaveType
- CompOff
- EmployeeSalary
- Loan
- Reimbursement
- TaxDeclaration
- TrainingNomination

### Step 2: Run Migration

After updating the schema:

```bash
cd apps/api
pnpm prisma migrate dev --name add_soft_delete
```

Verify the migration:

```bash
pnpm prisma migrate status
```

### Step 3: Update Services

#### Option A: Extend Base Service (Recommended)

The base service class provides common soft delete methods:

```typescript
import { SoftDeleteService } from '../../common/base/soft-delete.service';
import { Employee } from '@prisma/client';

export class EmployeesService extends SoftDeleteService<Employee> {
  protected readonly modelName = 'Employee';

  constructor(protected prisma: PrismaService) {
    super();
  }

  protected getModel() {
    return this.prisma.employee;
  }

  // Your existing methods...
}
```

#### Option B: Add Methods Manually

See `employees.service.soft-delete-example.ts` for implementation examples.

#### Key Methods to Implement

1. **softDelete(id: string)** - Mark record as deleted
2. **restore(id: string)** - Restore deleted record
3. **findDeleted()** - List all deleted records
4. **hardDelete(id: string)** - Permanently delete (use with caution)

#### Update Existing Query Methods

**Before:**

```typescript
async findAll() {
  return this.prisma.employee.findMany();
}
```

**After:**

```typescript
async findAll(options: SoftDeleteOptions = {}) {
  return this.prisma.employee.findMany({
    where: {
      deletedAt: options.includeDeleted ? undefined : null,
    },
  });
}
```

### Step 4: Update Controllers

Add soft delete endpoints to controllers:

```typescript
@Delete(':id')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
async softDelete(@Param('id') id: string) {
  return this.service.softDelete(id);
}

@Patch(':id/restore')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
async restore(@Param('id') id: string) {
  return this.service.restore(id);
}

@Get('deleted')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'ADMIN')
async findDeleted() {
  return this.service.findDeleted();
}
```

See `employees.controller.soft-delete-example.ts` for complete examples.

### Step 5: Add DTOs (Optional)

Create DTOs for soft delete operations:

```typescript
// soft-delete-options.dto.ts
export class SoftDeleteOptionsDto {
  @IsOptional()
  @IsBoolean()
  includeDeleted?: boolean = false;
}

// bulk-soft-delete.dto.ts
export class BulkSoftDeleteDto {
  @IsArray()
  @IsString({ each: true })
  ids: string[];
}
```

## API Endpoints

After implementation, each module will have these endpoints:

### Employee Module

- `DELETE /api/employees/:id` - Soft delete employee
- `PATCH /api/employees/:id/restore` - Restore employee
- `GET /api/employees/deleted/list` - List deleted employees
- `DELETE /api/employees/:id/permanent` - Hard delete (SUPER_ADMIN only)

### Department Module

- `DELETE /api/departments/:id` - Soft delete department
- `PATCH /api/departments/:id/restore` - Restore department
- `GET /api/departments/deleted` - List deleted departments

### Leave Module

- `DELETE /api/leaves/requests/:id` - Soft delete leave request
- `PATCH /api/leaves/requests/:id/restore` - Restore leave request

### Attendance Module

- `DELETE /api/attendance/:id` - Soft delete attendance
- `PATCH /api/attendance/:id/restore` - Restore attendance

### Payroll Module

- `DELETE /api/payroll/runs/:id` - Soft delete payroll run
- `PATCH /api/payroll/runs/:id/restore` - Restore payroll run

## Testing

### Unit Tests

```typescript
describe('EmployeesService - Soft Delete', () => {
  it('should soft delete an employee', async () => {
    const result = await service.softDelete(employeeId);
    expect(result.deletedAt).not.toBeNull();
  });

  it('should not find soft deleted employee in findAll', async () => {
    await service.softDelete(employeeId);
    const employees = await service.findAll();
    expect(employees.find(e => e.id === employeeId)).toBeUndefined();
  });

  it('should restore a soft deleted employee', async () => {
    await service.softDelete(employeeId);
    const result = await service.restore(employeeId);
    expect(result.deletedAt).toBeNull();
  });

  it('should find soft deleted employee in findDeleted', async () => {
    await service.softDelete(employeeId);
    const deleted = await service.findDeleted();
    expect(deleted.find(e => e.id === employeeId)).toBeDefined();
  });
});
```

### Integration Tests

```typescript
describe('Employees API - Soft Delete', () => {
  it('DELETE /employees/:id should soft delete', async () => {
    const response = await request(app)
      .delete(`/employees/${employeeId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.deletedAt).not.toBeNull();
  });

  it('PATCH /employees/:id/restore should restore', async () => {
    await request(app).delete(`/employees/${employeeId}`).set('Authorization', `Bearer ${token}`);

    const response = await request(app)
      .patch(`/employees/${employeeId}/restore`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.deletedAt).toBeNull();
  });
});
```

## Best Practices

### 1. Default Behavior

Always exclude deleted records by default:

```typescript
// Good
const employees = await this.prisma.employee.findMany({
  where: { deletedAt: null },
});

// Bad - includes deleted records
const employees = await this.prisma.employee.findMany();
```

### 2. Cascade Considerations

When soft deleting a parent record, consider:

**Option A: Cascade Soft Delete**

```typescript
async softDeleteEmployee(id: string) {
  await this.prisma.$transaction(async (tx) => {
    // Soft delete employee
    await tx.employee.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    // Cascade to user
    await tx.user.update({
      where: { employee: { id } },
      data: { deletedAt: new Date() },
    });
  });
}
```

**Option B: Prevent Delete if Has Active Children**

```typescript
async softDeleteDepartment(id: string) {
  const activeEmployees = await this.prisma.employee.count({
    where: { departmentId: id, deletedAt: null },
  });

  if (activeEmployees > 0) {
    throw new BadRequestException(
      'Cannot delete department with active employees'
    );
  }

  return this.prisma.department.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
```

### 3. Indexes

Always add indexes on `deletedAt` for performance:

```prisma
@@index([deletedAt])
@@index([companyId, deletedAt]) // For multi-tenant
```

### 4. Unique Constraints

Handle unique constraints with soft delete:

```prisma
// Before
@@unique([email])

// After - allow same email for deleted records
@@unique([email, deletedAt])
```

Or use a partial unique index in migrations:

```sql
CREATE UNIQUE INDEX unique_email_not_deleted
ON users(email)
WHERE deleted_at IS NULL;
```

### 5. Audit Trail

Log soft delete operations:

```typescript
async softDelete(id: string) {
  const result = await this.prisma.employee.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  await this.auditService.log({
    action: 'SOFT_DELETE',
    entity: 'Employee',
    entityId: id,
    userId: currentUser.id,
  });

  return result;
}
```

### 6. Permissions

Restrict soft delete and restore to specific roles:

- **Soft Delete**: SUPER_ADMIN, ADMIN, HR_MANAGER
- **Restore**: SUPER_ADMIN only
- **Hard Delete**: SUPER_ADMIN only (use very sparingly)

## Common Issues and Solutions

### Issue 1: Unique Constraint Violations

**Problem**: Can't create new record with same unique value as deleted record.

**Solution**: Update unique constraints to include `deletedAt`:

```prisma
@@unique([employeeCode, companyId, deletedAt])
```

### Issue 2: Foreign Key References

**Problem**: Related records still reference deleted entities.

**Solution**: Filter related queries by `deletedAt`:

```typescript
const employees = await this.prisma.employee.findMany({
  where: {
    deletedAt: null,
    department: {
      deletedAt: null, // Exclude if department is deleted
    },
  },
});
```

### Issue 3: Performance

**Problem**: Queries slow down with many deleted records.

**Solution**:

1. Add proper indexes
2. Archive old deleted records to separate table
3. Use database partitioning

```typescript
// Archive records deleted >90 days ago
async archiveOldDeleted() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);

  const old = await this.prisma.employee.findMany({
    where: {
      deletedAt: { lt: cutoff },
    },
  });

  // Move to archive table
  await this.prisma.employeeArchive.createMany({
    data: old,
  });

  // Hard delete from main table
  await this.prisma.employee.deleteMany({
    where: {
      deletedAt: { lt: cutoff },
    },
  });
}
```

## Migration Rollback

If you need to rollback:

```bash
cd apps/api
pnpm prisma migrate reset
```

Or create a down migration:

```sql
-- Drop deletedAt columns and indexes
ALTER TABLE employees DROP COLUMN deleted_at;
DROP INDEX IF EXISTS employees_deleted_at_idx;
DROP INDEX IF EXISTS employees_company_id_deleted_at_idx;
-- Repeat for all tables...
```

## Monitoring

Add metrics for soft delete operations:

```typescript
@Injectable()
export class SoftDeleteMetrics {
  constructor(
    private prisma: PrismaService,
    private metricsService: MetricsService
  ) {}

  async trackSoftDelete(entity: string) {
    await this.metricsService.increment(`soft_delete.${entity}.count`);
  }

  async trackRestore(entity: string) {
    await this.metricsService.increment(`soft_delete.${entity}.restore_count`);
  }

  async getDeletedCounts() {
    return {
      employees: await this.prisma.employee.count({
        where: { deletedAt: { not: null } },
      }),
      departments: await this.prisma.department.count({
        where: { deletedAt: { not: null } },
      }),
      // Add more...
    };
  }
}
```

## Files Created

- `src/common/base/soft-delete.service.ts` - Base service class
- `src/modules/employees/employees.service.soft-delete-example.ts` - Service examples
- `src/modules/employees/employees.controller.soft-delete-example.ts` - Controller examples
- `soft_delete_schema_changes.txt` - Schema change instructions
- `apply_soft_delete.sh` - Automated schema update script
- `SOFT_DELETE_IMPLEMENTATION_GUIDE.md` - This guide

## Next Steps

1. ✅ Update Prisma schema (add deletedAt fields)
2. ⬜ Run migration (`pnpm prisma migrate dev --name add_soft_delete`)
3. ⬜ Update service files with soft delete methods
4. ⬜ Update controller files with soft delete endpoints
5. ⬜ Add unit tests
6. ⬜ Add integration tests
7. ⬜ Update API documentation
8. ⬜ Update frontend to handle soft delete

## Support

For questions or issues:

1. Check this guide
2. Review example files
3. Consult the Prisma documentation: https://www.prisma.io/docs
4. Review NestJS documentation: https://docs.nestjs.com
