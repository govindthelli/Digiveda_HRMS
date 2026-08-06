# HRMS Ultimate Enterprise - Database Guide

## Table of Contents

- [Database Schema Overview](#database-schema-overview)
- [Prisma Models](#prisma-models)
- [Migration Workflow](#migration-workflow)
- [Seeding Data](#seeding-data)
- [Backup Strategies](#backup-strategies)
- [Query Optimization](#query-optimization)
- [Indexing Strategy](#indexing-strategy)
- [Data Retention Policies](#data-retention-policies)
- [Database Scaling](#database-scaling)

## Database Schema Overview

HRMS Ultimate Enterprise uses **PostgreSQL 16** as the primary database with **Prisma ORM** for type-safe database access and migrations.

### Database Architecture

```
┌─────────────────────────────────────────────┐
│           Application Layer                  │
│         (NestJS + Prisma Client)            │
└──────────────────┬──────────────────────────┘
                   │
┌──────────────────▼──────────────────────────┐
│              Prisma ORM                      │
│  • Type-safe queries                        │
│  • Automated migrations                     │
│  • Connection pooling                       │
└──────────────────┬──────────────────────────┘
                   │
┌──────────────────▼──────────────────────────┐
│         PostgreSQL 16 Database              │
│  • ACID compliant                           │
│  • Advanced indexing                        │
│  • Full-text search                         │
│  • JSON support                             │
└─────────────────────────────────────────────┘
```

### Key Database Features

- **Multi-tenancy**: Data isolation by `companyId`
- **Soft Deletes**: `deletedAt` timestamp for recoverable deletes
- **Audit Trail**: Complete change history in `audit_logs`
- **UUID Primary Keys**: Distributed-friendly identifiers
- **Timestamps**: Auto-managed `createdAt` and `updatedAt`
- **Cascading Deletes**: Maintain referential integrity
- **Indexes**: Optimized for common queries

## Prisma Models

### Authentication & Authorization (5 models)

#### User

```prisma
model User {
  id          String    @id @default(uuid())
  email       String    @unique
  password    String
  isActive    Boolean   @default(true)
  isVerified  Boolean   @default(false)
  lastLoginAt DateTime?

  // Relations
  roleId   String
  role     Role      @relation(fields: [roleId], references: [id])
  employee Employee?

  refreshTokens RefreshToken[]
  auditLogs     AuditLog[]

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("users")
}
```

#### Role

```prisma
model Role {
  id          String  @id @default(uuid())
  name        String  @unique
  code        String  @unique
  description String?
  isSystem    Boolean @default(false)
  isActive    Boolean @default(true)

  users       User[]
  permissions RolePermission[]

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("roles")
}
```

#### Permission

```prisma
model Permission {
  id          String  @id @default(uuid())
  name        String  @unique
  code        String  @unique
  module      String
  action      String
  description String?

  roles RolePermission[]

  createdAt DateTime @default(now())

  @@map("permissions")
}
```

#### RolePermission (Join Table)

```prisma
model RolePermission {
  roleId       String
  permissionId String

  role       Role       @relation(fields: [roleId], references: [id], onDelete: Cascade)
  permission Permission @relation(fields: [permissionId], references: [id], onDelete: Cascade)

  createdAt DateTime @default(now())

  @@id([roleId, permissionId])
  @@map("role_permissions")
}
```

#### RefreshToken

```prisma
model RefreshToken {
  id        String   @id @default(uuid())
  token     String   @unique
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime
  isRevoked Boolean  @default(false)

  createdAt DateTime @default(now())

  @@map("refresh_tokens")
}
```

### Organization (10 models)

#### Company

```prisma
model Company {
  id        String  @id @default(uuid())
  name      String
  code      String  @unique
  legalName String?
  logo      String?

  // Registration
  registeredAddress String?
  gstin             String?
  pan               String?
  cin               String?
  tan               String?

  // Contact
  email   String?
  phone   String?
  website String?

  // Configuration
  fiscalYearStart Int    @default(4)
  timezone        String @default("Asia/Kolkata")
  currency        String @default("INR")
  dateFormat      String @default("DD/MM/YYYY")

  settings Json?
  isActive Boolean @default(true)

  // Relations
  departments       Department[]
  designations      Designation[]
  grades            Grade[]
  locations         Location[]
  divisions         Division[]
  costCenters       CostCenter[]
  employees         Employee[]
  shifts            Shift[]
  clientLocations   ClientLocation[]
  leaveTypes        LeaveType[]
  holidays          Holiday[]
  salaryComponents  SalaryComponent[]
  salaryStructures  SalaryStructure[]
  payrollRuns       PayrollRun[]
  jobRequisitions   JobRequisition[]

  // Phase 11 & 12
  savedReports          SavedReport[]
  customDashboards      CustomDashboard[]
  attritionPredictions  AttritionPrediction[]
  workforceForecasts    WorkforceForecast[]
  chatbotConversations  ChatbotConversation[]
  recommendations       Recommendation[]
  analyticsSnapshots    AnalyticsSnapshot[]
  integrationConfigs    IntegrationConfig[]
  webhookEndpoints      WebhookEndpoint[]
  apiKeys               ApiKey[]

  // Multi-entity
  parentCompanyId String?
  parentCompany   Company?  @relation("CompanyHierarchy", fields: [parentCompanyId], references: [id])
  childCompanies  Company[] @relation("CompanyHierarchy")

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("companies")
}
```

#### Department

```prisma
model Department {
  id          String  @id @default(uuid())
  name        String
  code        String
  description String?

  // Hierarchy
  parentId String?
  parent   Department?  @relation("DepartmentHierarchy", fields: [parentId], references: [id])
  children Department[] @relation("DepartmentHierarchy")

  // Head
  headId String?
  head   Employee? @relation("DepartmentHead", fields: [headId], references: [id])

  companyId String
  company   Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  employees Employee[]
  isActive  Boolean    @default(true)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([companyId, code])
  @@index([companyId])
  @@map("departments")
}
```

#### Employee (Core Model)

```prisma
model Employee {
  id           String  @id @default(uuid())
  employeeCode String
  firstName    String
  middleName   String?
  lastName     String
  email        String  @unique
  phone        String?

  // Personal Details
  dateOfBirth      DateTime?
  gender           String?
  maritalStatus    String?
  bloodGroup       String?
  nationality      String?
  personalEmail    String?
  alternatePhone   String?

  // Address
  currentAddress   String?
  permanentAddress String?
  city             String?
  state            String?
  country          String?
  pincode          String?

  // Employment Details
  joiningDate      DateTime
  confirmationDate DateTime?
  probationPeriod  Int?      @default(6)
  employmentType   String    @default("full_time")
  status           String    @default("active")

  // Organizational Relations
  companyId      String
  company        Company     @relation(fields: [companyId], references: [id], onDelete: Cascade)
  departmentId   String?
  department     Department? @relation(fields: [departmentId], references: [id])
  designationId  String?
  designation    Designation? @relation(fields: [designationId], references: [id])
  gradeId        String?
  grade          Grade?      @relation(fields: [gradeId], references: [id])
  locationId     String?
  location       Location?   @relation(fields: [locationId], references: [id])
  divisionId     String?
  division       Division?   @relation(fields: [divisionId], references: [id])
  costCenterId   String?
  costCenter     CostCenter? @relation(fields: [costCenterId], references: [id])

  // Reporting
  managerId String?
  manager   Employee?  @relation("ManagerSubordinates", fields: [managerId], references: [id])
  subordinates Employee[] @relation("ManagerSubordinates")

  // User Account
  userId String? @unique
  user   User?   @relation(fields: [userId], references: [id])

  // Department Head
  headOfDepartments Department[] @relation("DepartmentHead")

  // Related Data
  documents         EmployeeDocument[]
  dependents        EmployeeDependent[]
  qualifications    EmployeeQualification[]
  workExperiences   WorkExperience[]
  attendances       Attendance[]
  leaves            Leave[]
  payslips          Payslip[]
  assets            AssetAssignment[]
  expenses          Expense[]
  letters           Letter[]

  // Lifecycle
  deletedAt DateTime?
  createdAt DateTime  @default(now())
  updatedAt DateTime  @updatedAt

  @@unique([companyId, employeeCode])
  @@index([companyId, isActive])
  @@index([companyId, departmentId])
  @@index([companyId, status])
  @@map("employees")
}
```

### Time & Attendance (7 models)

#### Attendance

```prisma
model Attendance {
  id             String    @id @default(uuid())
  employeeId     String
  employee       Employee  @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  attendanceDate DateTime

  // Check In/Out
  checkIn          DateTime?
  checkOut         DateTime?
  checkInLocation  Json?
  checkOutLocation Json?

  // Work Hours
  totalHours        Float?
  regularHours      Float?
  overtimeHours     Float?
  breakHours        Float?

  // Status
  status            String  @default("present")
  isLate            Boolean @default(false)
  isEarlyOut        Boolean @default(false)
  isWorkFromHome    Boolean @default(false)
  isClientLocation  Boolean @default(false)

  // Related
  shiftId          String?
  shift            Shift?          @relation(fields: [shiftId], references: [id])
  clientLocationId String?
  clientLocation   ClientLocation? @relation(fields: [clientLocationId], references: [id])

  // Regularization
  isRegularized    Boolean @default(false)
  regularizedBy    String?
  regularizedAt    DateTime?
  regularizationId String?

  // Approval
  approvedBy String?
  approvedAt DateTime?

  remarks   String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([employeeId, attendanceDate])
  @@index([employeeId, attendanceDate])
  @@index([attendanceDate])
  @@map("attendances")
}
```

### Leave Management (4 models)

#### Leave

```prisma
model Leave {
  id         String   @id @default(uuid())
  employeeId String
  employee   Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)

  leaveTypeId String
  leaveType   LeaveType @relation(fields: [leaveTypeId], references: [id])

  startDate   DateTime
  endDate     DateTime
  totalDays   Float
  isHalfDay   Boolean  @default(false)
  halfDayDate DateTime?

  reason           String
  status           String   @default("pending")
  appliedDate      DateTime @default(now())

  // Approval
  approverId       String?
  approverComments String?
  approvedDate     DateTime?

  // Rejection
  rejectedBy       String?
  rejectionReason  String?
  rejectedDate     DateTime?

  // Cancellation
  isCancelled      Boolean   @default(false)
  cancelledBy      String?
  cancellationDate DateTime?

  // Attachments
  attachments Json?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([employeeId, status])
  @@index([startDate, endDate])
  @@map("leaves")
}
```

### Payroll (8 models)

#### PayrollRun

```prisma
model PayrollRun {
  id              String   @id @default(uuid())
  companyId       String
  company         Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)

  payPeriodStart  DateTime
  payPeriodEnd    DateTime
  paymentDate     DateTime?

  status          String   @default("draft")
  totalEmployees  Int
  totalGross      Float
  totalDeductions Float
  totalNet        Float

  processedBy     String?
  processedAt     DateTime?
  approvedBy      String?
  approvedAt      DateTime?

  payslips        Payslip[]

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([companyId, payPeriodStart, payPeriodEnd])
  @@index([companyId, payPeriodStart])
  @@map("payroll_runs")
}
```

#### Payslip

```prisma
model Payslip {
  id           String   @id @default(uuid())
  employeeId   String
  employee     Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)

  payrollRunId String?
  payrollRun   PayrollRun? @relation(fields: [payrollRunId], references: [id])

  payPeriodStart DateTime
  payPeriodEnd   DateTime
  paymentDate    DateTime?

  // Salary Components
  basicSalary       Float
  hra               Float
  allowances        Json
  bonuses           Json
  totalEarnings     Float

  // Deductions
  providentFund     Float
  professionalTax   Float
  incomeTax         Float
  otherDeductions   Json
  totalDeductions   Float

  // Net
  netSalary         Float

  // Days
  workingDays       Int
  presentDays       Float
  absentDays        Float
  paidLeaveDays     Float
  unpaidLeaveDays   Float

  status            String  @default("generated")
  pdfUrl            String?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([employeeId, payPeriodStart, payPeriodEnd])
  @@index([employeeId, payPeriodStart, payPeriodEnd])
  @@map("payslips")
}
```

### Analytics & AI (8 models from Phase 11)

#### SavedReport

```prisma
model SavedReport {
  id          String  @id @default(uuid())
  name        String
  description String?
  reportType  String
  filters     Json
  schedule    Json?

  companyId String
  company   Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  createdBy String
  isPublic  Boolean @default(false)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("saved_reports")
}
```

#### AttritionPrediction

```prisma
model AttritionPrediction {
  id               String   @id @default(uuid())
  employeeId       String
  predictionDate   DateTime @default(now())
  attritionRisk    String
  riskScore        Float
  factors          Json
  recommendations  String?

  companyId String
  company   Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  createdAt DateTime @default(now())

  @@index([employeeId, predictionDate])
  @@map("attrition_predictions")
}
```

### Enterprise Features (6 models from Phase 12)

#### IntegrationConfig

```prisma
model IntegrationConfig {
  id            String  @id @default(uuid())
  companyId     String
  company       Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  integrationType String
  isEnabled       Boolean @default(true)
  config          Json
  credentials     Json

  lastSyncAt DateTime?
  syncStatus String?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([companyId, integrationType])
  @@map("integration_configs")
}
```

#### WebhookEndpoint

```prisma
model WebhookEndpoint {
  id        String  @id @default(uuid())
  companyId String
  company   Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  url       String
  events    String[]
  secret    String
  isActive  Boolean  @default(true)

  webhookLogs WebhookLog[]

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("webhook_endpoints")
}
```

#### ApiKey

```prisma
model ApiKey {
  id          String  @id @default(uuid())
  companyId   String
  company     Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  key         String  @unique
  secret      String
  name        String
  permissions String[]

  lastUsedAt DateTime?
  expiresAt  DateTime?
  isActive   Boolean   @default(true)

  createdBy String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("api_keys")
}
```

## Migration Workflow

### Create Migration

```bash
# Navigate to API directory
cd backend

# Create a new migration
npx prisma migrate dev --name add_employee_benefits

# This will:
# 1. Generate SQL migration file
# 2. Apply migration to database
# 3. Regenerate Prisma Client
```

### Migration Files

Migrations are stored in `backend/prisma/migrations/`:

```
migrations/
├── 20240101120000_init/
│   └── migration.sql
├── 20240115100000_add_employee_benefits/
│   └── migration.sql
└── migration_lock.toml
```

### Deploy Migration to Production

```bash
# Production migrations (no prompts)
npx prisma migrate deploy

# This only applies pending migrations
# Does NOT generate new migrations
```

### Rollback Migration

```bash
# Reset database (DANGER: loses all data)
npx prisma migrate reset

# For production, manually run SQL to revert
psql -h localhost -U hrms_user -d hrms_db -f rollback.sql
```

### View Migration Status

```bash
# Check which migrations have been applied
npx prisma migrate status
```

## Seeding Data

### Seed Script

```typescript
// backend/prisma/seed.ts
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding database...');

  // Create Super Admin Role
  const superAdminRole = await prisma.role.create({
    data: {
      name: 'Super Admin',
      code: 'SUPER_ADMIN',
      description: 'Full system access',
      isSystem: true,
    },
  });

  // Create Admin User
  const hashedPassword = await bcrypt.hash('Admin@123', 10);
  const adminUser = await prisma.user.create({
    data: {
      email: 'admin@hrms.com',
      password: hashedPassword,
      isActive: true,
      isVerified: true,
      roleId: superAdminRole.id,
    },
  });

  // Create Demo Company
  const demoCompany = await prisma.company.create({
    data: {
      name: 'Demo Company',
      code: 'DEMO',
      email: 'info@democompany.com',
      phone: '+1234567890',
    },
  });

  // Create Departments
  const engineering = await prisma.department.create({
    data: {
      name: 'Engineering',
      code: 'ENG',
      companyId: demoCompany.id,
    },
  });

  const hr = await prisma.department.create({
    data: {
      name: 'Human Resources',
      code: 'HR',
      companyId: demoCompany.id,
    },
  });

  // Create Leave Types
  await prisma.leaveType.createMany({
    data: [
      {
        name: 'Annual Leave',
        code: 'AL',
        maxDays: 20,
        companyId: demoCompany.id,
      },
      {
        name: 'Sick Leave',
        code: 'SL',
        maxDays: 10,
        companyId: demoCompany.id,
      },
    ],
  });

  console.log('✅ Database seeded successfully!');
}

main()
  .catch(e => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
```

### Run Seed

```bash
# Seed database
pnpm db:seed

# Or directly
npx ts-node prisma/seed/index.ts
```

## Backup Strategies

### Automated Daily Backups

```bash
#!/bin/bash
# backup.sh - Daily database backup script

BACKUP_DIR="/var/backups/postgres/hrms"
DATE=$(date +%Y%m%d_%H%M%S)
FILENAME="hrms_backup_$DATE.sql.gz"
S3_BUCKET="s3://hrms-backups/database"

# Create backup directory
mkdir -p $BACKUP_DIR

# Dump database
pg_dump -U hrms_user -h localhost hrms_db | gzip > $BACKUP_DIR/$FILENAME

# Upload to S3
aws s3 cp $BACKUP_DIR/$FILENAME $S3_BUCKET/

# Keep only last 30 days locally
find $BACKUP_DIR -name "*.sql.gz" -mtime +30 -delete

echo "Backup completed: $FILENAME"
```

### Cron Schedule

```bash
# Add to crontab
# Daily backup at 2 AM
0 2 * * * /opt/scripts/backup.sh >> /var/log/backup.log 2>&1
```

### Restore from Backup

```bash
# Download from S3
aws s3 cp s3://hrms-backups/database/hrms_backup_20240122.sql.gz .

# Restore
gunzip hrms_backup_20240122.sql.gz
psql -U hrms_user -h localhost hrms_db < hrms_backup_20240122.sql
```

## Query Optimization

See [PERFORMANCE.md](./PERFORMANCE.md#database-optimization) for detailed query optimization strategies.

## Indexing Strategy

See [PERFORMANCE.md](./PERFORMANCE.md#database-optimization) for indexing strategies.

## Data Retention Policies

| Data Type               | Retention Period | Action After     |
| ----------------------- | ---------------- | ---------------- |
| Active Employee Records | Indefinite       | -                |
| Former Employee Records | 7 years          | Archive          |
| Attendance Records      | 3 years          | Archive          |
| Payroll Records         | 7 years          | Archive          |
| Leave Records           | 3 years          | Archive          |
| Audit Logs              | 90 days          | Delete           |
| Session Tokens          | 7 days           | Auto-expire      |
| Deleted Records (Soft)  | 30 days          | Permanent delete |
| Backup Files            | 1 year           | Delete           |

### Archival Process

```typescript
// Archive old records to separate table
async function archiveOldRecords() {
  const threeYearsAgo = new Date();
  threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);

  // Move to archive table
  await prisma.$executeRaw`
    INSERT INTO attendance_archive
    SELECT * FROM attendances
    WHERE attendance_date < ${threeYearsAgo}
  `;

  // Delete from main table
  await prisma.attendance.deleteMany({
    where: {
      attendanceDate: {
        lt: threeYearsAgo,
      },
    },
  });
}
```

## Database Scaling

### Read Replicas

```prisma
// Configure read replica
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
  shadowDatabaseUrl = env("SHADOW_DATABASE_URL")
}

// In application code
const readPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.READ_REPLICA_URL
    }
  }
});

// Use read replica for queries
const employees = await readPrisma.employee.findMany();
```

### Sharding Strategy

For very large deployments, shard by company:

```
Shard 1: Companies A-M
Shard 2: Companies N-Z
```

Route queries based on `companyId` hash.

---

## Database Utilities

### Prisma Studio

```bash
# Open database GUI
pnpm db:studio

# Access at http://localhost:5555
```

### Reset Database (Development Only)

```bash
# WARNING: Deletes all data
pnpm db:reset
```

### Generate Prisma Client

```bash
# After schema changes
pnpm db:generate
```

## Resources

- Prisma Documentation: https://www.prisma.io/docs
- PostgreSQL Documentation: https://www.postgresql.org/docs/
- Database Design Best Practices: https://www.prisma.io/dataguide
