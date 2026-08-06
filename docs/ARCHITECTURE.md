# HRMS Ultimate Enterprise - Architecture Documentation

## Table of Contents

- [System Overview](#system-overview)
- [Technology Stack](#technology-stack)
- [Monorepo Structure](#monorepo-structure)
- [Module Organization](#module-organization)
- [Database Schema Overview](#database-schema-overview)
- [API Design Patterns](#api-design-patterns)
- [Authentication & Authorization Flow](#authentication--authorization-flow)
- [Integration Architecture](#integration-architecture)
- [Security Architecture](#security-architecture)
- [Scalability Considerations](#scalability-considerations)
- [Performance Considerations](#performance-considerations)

## System Overview

HRMS Ultimate Enterprise is a comprehensive, production-grade Human Resource Management System designed for enterprise-scale organizations. The system follows a modern, cloud-native architecture with multi-tenancy support, covering the complete employee lifecycle from hire to retire.

### Key Characteristics

- **Multi-tenant**: Application-enforced company scoping across supported models
- **Modular**: 76+ independent feature modules
- **Scalable**: Horizontal scaling capability with stateless services
- **Secure**: Enterprise-grade security with SSO, MFA, and RBAC
- **Extensible**: Plugin architecture with webhooks and REST APIs
- **Cloud-native**: Container-ready with Kubernetes support

### Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                        Client Applications                       │
├─────────────────┬─────────────────┬────────────────────────────┤
│   Web App       │   Mobile App    │   Third-party Integrations │
│   (React)       │   (React Native)│   (REST/Webhooks)          │
└────────┬────────┴────────┬────────┴────────────┬───────────────┘
         │                 │                      │
         └─────────────────┴──────────────────────┘
                           │
                    ┌──────▼──────┐
                    │  API Gateway │
                    │  (NestJS)    │
                    └──────┬───────┘
                           │
         ┌─────────────────┼─────────────────┐
         │                 │                 │
    ┌────▼────┐     ┌─────▼──────┐    ┌────▼─────┐
    │ Auth &  │     │  Business  │    │  Admin   │
    │ Security│     │  Modules   │    │ Services │
    └────┬────┘     └─────┬──────┘    └────┬─────┘
         │                │                 │
         └────────────────┼─────────────────┘
                          │
         ┌────────────────┼────────────────┐
         │                │                │
    ┌────▼─────┐    ┌────▼────┐    ┌─────▼──────┐
    │PostgreSQL│    │  Redis  │    │  Storage   │
    │    DB    │    │  Cache  │    │   (S3)     │
    └──────────┘    └─────────┘    └────────────┘
```

## Technology Stack

### Backend

| Component         | Technology      | Version  | Purpose                        |
| ----------------- | --------------- | -------- | ------------------------------ |
| Runtime           | Node.js         | 20.x LTS | Server runtime                 |
| Framework         | NestJS          | 10.3+    | Backend framework              |
| Language          | TypeScript      | 5.3+     | Type-safe development          |
| ORM               | Prisma          | 5.8+     | Database modeling & migrations |
| Database          | PostgreSQL      | 16.x     | Primary data store             |
| Cache             | Redis           | 7.x      | Caching & session management   |
| Authentication    | JWT + Passport  | -        | User authentication            |
| Validation        | class-validator | 0.14+    | Input validation               |
| API Documentation | Swagger/OpenAPI | 3.0      | API specification              |

### Frontend (Web)

| Component        | Technology      | Version | Purpose                |
| ---------------- | --------------- | ------- | ---------------------- |
| Framework        | React           | 18.x    | UI library             |
| Build Tool       | Vite            | 5.x     | Fast build tooling     |
| Language         | TypeScript      | 5.3+    | Type-safe development  |
| Styling          | Tailwind CSS    | 3.x     | Utility-first CSS      |
| State Management | Zustand         | 4.x     | Client state           |
| Server State     | TanStack Query  | 5.x     | Server state & caching |
| Routing          | React Router    | 6.x     | Client-side routing    |
| Forms            | React Hook Form | 7.x     | Form management        |
| Validation       | Zod             | 3.x     | Schema validation      |

### Mobile (React Native)

| Component    | Technology       | Version | Purpose                   |
| ------------ | ---------------- | ------- | ------------------------- |
| Framework    | React Native     | 0.73+   | Mobile framework          |
| Platform     | Expo             | 50+     | Development platform      |
| Navigation   | React Navigation | 6.x     | Mobile navigation         |
| Server State | TanStack Query   | 5.x     | Server state & caching    |
| Storage      | Expo SecureStore | -       | Secure credential storage |

### Infrastructure

| Component        | Technology           | Purpose                 |
| ---------------- | -------------------- | ----------------------- |
| Containerization | Docker               | Application packaging   |
| Orchestration    | Kubernetes           | Container orchestration |
| CI/CD            | GitHub Actions       | Automated pipelines     |
| Monitoring       | Prometheus + Grafana | Metrics & dashboards    |
| Logging          | Winston + ELK Stack  | Centralized logging     |
| Storage          | AWS S3 / MinIO       | File storage            |

## Monorepo Structure

The project uses a monorepo structure managed by **pnpm workspaces** and **Turborepo** for efficient builds.

```
HRMS/
├── apps/
│   ├── api/                    # NestJS Backend API
│   │   ├── src/
│   │   │   ├── common/         # Shared utilities, guards, decorators
│   │   │   ├── config/         # Configuration modules
│   │   │   └── modules/        # Feature modules (76+)
│   │   ├── prisma/
│   │   │   ├── schema.prisma   # Database schema
│   │   │   ├── migrations/     # Database migrations
│   │   │   └── seed/           # Database seeders
│   │   ├── test/               # E2E tests
│   │   └── package.json
│   │
│   ├── web/                    # React Web Application
│   │   ├── src/
│   │   │   ├── components/     # Reusable components
│   │   │   ├── layouts/        # Page layouts
│   │   │   ├── pages/          # Page components
│   │   │   ├── store/          # State management
│   │   │   ├── lib/            # Utilities & API client
│   │   │   └── hooks/          # Custom React hooks
│   │   └── package.json
│   │
│   └── mobile/                 # React Native Mobile App
│       ├── src/
│       │   ├── components/     # Mobile components
│       │   ├── screens/        # Mobile screens
│       │   ├── navigation/     # Navigation setup
│       │   └── services/       # API services
│       └── package.json
│
├── packages/                   # Shared packages (optional)
│   └── shared/                 # Shared types, utilities
│
├── infrastructure/             # Infrastructure as Code
│   ├── docker/                 # Dockerfiles
│   ├── kubernetes/             # K8s manifests
│   └── terraform/              # Cloud infrastructure
│
├── docs/                       # Documentation
├── docker-compose.yml          # Local development
├── turbo.json                  # Turborepo configuration
├── pnpm-workspace.yaml         # PNPM workspace config
└── package.json                # Root package.json
```

### Build System

- **pnpm**: Fast, disk-efficient package manager
- **Turborepo**: Intelligent build caching and parallelization
- Build commands run from root: `pnpm build`, `pnpm test`, `pnpm lint`

## Module Organization

The API backend consists of 76+ feature modules organized by domain:

### Core Modules (Foundation)

1. **auth** - Authentication (JWT, SSO, MFA)
2. **users** - User management
3. **roles** - Role-based access control
4. **companies** - Multi-tenant company management
5. **employees** - Employee master data
6. **departments** - Department hierarchy
7. **designations** - Job titles and positions
8. **grades** - Employee grade/level system
9. **locations** - Office locations
10. **divisions** - Business divisions
11. **audit-logs** - Change tracking

### Time & Attendance (Phase 2)

12. **attendance** - Clock in/out, geo-fencing
13. **shifts** - Shift scheduling
14. **late-requests** - Late arrival requests
15. **regularizations** - Attendance regularization
16. **overtime** - Overtime tracking
17. **wfh-requests** - Work from home requests
18. **client-locations** - Client site locations

### Leave Management (Phase 2)

19. **leaves** - Leave applications
20. **holidays** - Holiday calendar
21. **compensatory-off** - Comp-off management

### Payroll & Compensation (Phase 4)

22. **payroll** - Payroll processing
23. **salary-structures** - Salary structure templates
24. **salary-components** - Salary components
25. **tax-declarations** - Tax declaration forms
26. **reimbursements** - Expense reimbursements
27. **loans** - Employee loans
28. **advances** - Salary advances

### Recruitment & ATS (Phase 5)

29. **job-requisitions** - Job opening management
30. **candidates** - Candidate database
31. **job-applications** - Application tracking
32. **interviews** - Interview scheduling
33. **offers** - Offer letter management
34. **background-verification** - Background checks
35. **employee-referrals** - Employee referral program

### Onboarding & Offboarding (Phase 5)

36. **onboarding-templates** - Onboarding workflows
37. **onboarding** - New hire onboarding
38. **resignations** - Resignation management
39. **exit-interviews** - Exit interview forms
40. **exit-clearances** - Exit clearance process
41. **exit-documents** - Exit document management

### Performance Management (Phase 6)

42. **goals** - Goal setting and OKRs
43. **performance-reviews** - Performance review cycles
44. **one-on-ones** - 1:1 meeting tracking
45. **feedback** - Continuous feedback
46. **three-sixty-feedback** - 360-degree feedback
47. **pip** - Performance improvement plans
48. **talent-matrix** - 9-box talent assessment

### Learning & Development (Phase 6)

49. **courses** - Training courses
50. **training** - Training enrollment
51. **learning-paths** - Career learning paths
52. **certifications** - Professional certifications
53. **learning-analytics** - Learning insights
54. **skills** - Skill matrix

### Employee Engagement (Phase 7)

55. **recognition** - Employee recognition & rewards
56. **surveys** - Employee surveys
57. **mood-wellness** - Mood tracking & wellness
58. **ideas** - Employee suggestion box
59. **social** - Social feed & collaboration

### Document & Asset Management (Phase 8)

60. **documents** - Document management
61. **letters** - Letter generation
62. **assets** - Asset allocation & tracking
63. **corporate-cards** - Corporate card management

### IT Service Management (Phase 8)

64. **helpdesk** - IT helpdesk tickets
65. **service-catalog** - IT service catalog
66. **policy-management** - Policy documentation

### Expense Management (Phase 9)

67. **expenses** - Expense claim management

### Analytics & Reporting (Phase 11)

68. **reports** - Report generation
69. **dashboards** - Custom dashboards
70. **analytics** - Advanced analytics
71. **ai-recommendations** - AI-powered insights
72. **predictive-analytics** - Predictive models
73. **chatbot** - AI chatbot assistant

### Enterprise Features (Phase 12)

74. **multi-entity** - Multi-entity management
75. **integrations** - Third-party integrations
76. **webhooks** - Webhook management
77. **api-platform** - API key management
78. **sso** - Single Sign-On (SAML, OAuth)

### Module Structure Pattern

Each module follows a consistent structure:

```
module-name/
├── dto/                        # Data Transfer Objects
│   ├── create-*.dto.ts
│   ├── update-*.dto.ts
│   └── query-*.dto.ts
├── entities/                   # TypeORM/Prisma entities
│   └── *.entity.ts
├── module-name.controller.ts   # REST API controller
├── module-name.service.ts      # Business logic
├── module-name.module.ts       # NestJS module
└── module-name.spec.ts         # Unit tests
```

## Database Schema Overview

The database uses **PostgreSQL 16** with **Prisma ORM** for type-safe database access.

### Schema Highlights

#### Multi-tenancy

Every tenant-specific table includes `companyId` for data isolation:

```prisma
model Employee {
  id        String  @id @default(uuid())
  companyId String
  company   Company @relation(fields: [companyId], references: [id])
  // ...
}
```

#### Soft Deletes

Critical tables use soft deletes with `deletedAt`:

```prisma
model Employee {
  deletedAt DateTime?
  @@map("employees")
}
```

#### Audit Trail

All mutations are logged in `audit_logs` table:

```prisma
model AuditLog {
  id         String   @id @default(uuid())
  userId     String
  action     String   // CREATE, UPDATE, DELETE
  entity     String   // Table name
  entityId   String   // Record ID
  changes    Json     // Before/after snapshot
  ipAddress  String?
  userAgent  String?
  createdAt  DateTime @default(now())
}
```

### Key Models (76+ total)

**Authentication & Authorization**

- User, Role, Permission, RolePermission, RefreshToken

**Organization**

- Company, Department, Designation, Grade, Location, Division, CostCenter

**Employee Lifecycle**

- Employee, EmployeeDocument, EmployeeDependent, EmployeeQualification

**Time & Attendance**

- Attendance, Shift, ShiftAssignment, LateRequest, Regularization, Overtime

**Leave Management**

- Leave, LeaveType, LeaveBalance, Holiday, CompensatoryOff

**Payroll**

- PayrollRun, Payslip, SalaryStructure, SalaryComponent, TaxDeclaration, Loan, Advance, Reimbursement

**Recruitment**

- JobRequisition, Candidate, JobApplication, Interview, Offer, BackgroundVerification

**Onboarding & Offboarding**

- OnboardingTemplate, Onboarding, Resignation, ExitInterview, ExitClearance

**Performance**

- Goal, PerformanceReview, OneOnOne, Feedback, ThreeSixtyFeedback, PIP, TalentMatrix

**Learning**

- Course, Training, LearningPath, Certification, Skill

**Engagement**

- Recognition, Survey, SurveyResponse, Mood, Idea, SocialPost

**Documents & Assets**

- Document, Letter, Asset, AssetAssignment, CorporateCard

**IT Services**

- HelpdeskTicket, ServiceCatalog, Policy

**Analytics & AI**

- SavedReport, CustomDashboard, AnalyticsSnapshot, AttritionPrediction, WorkforceForecast, Recommendation, ChatbotConversation

**Enterprise**

- IntegrationConfig, WebhookEndpoint, WebhookLog, ApiKey, EntityTransfer, SSOConfig

### Database Indexing Strategy

```sql
-- Performance-critical indexes
CREATE INDEX idx_employees_company ON employees(company_id);
CREATE INDEX idx_attendance_employee_date ON attendance(employee_id, attendance_date);
CREATE INDEX idx_leaves_employee_status ON leaves(employee_id, status);
CREATE INDEX idx_audit_logs_entity ON audit_logs(entity, entity_id);
CREATE INDEX idx_users_email ON users(email);

-- Composite indexes for common queries
CREATE INDEX idx_employees_company_active ON employees(company_id, is_active);
CREATE INDEX idx_payslips_employee_period ON payslips(employee_id, pay_period_start, pay_period_end);
```

## API Design Patterns

### RESTful API Standards

**Base URL**: `https://api.hrms.com/api/v1`

**HTTP Methods**:

- `GET` - Retrieve resources
- `POST` - Create resources
- `PUT/PATCH` - Update resources
- `DELETE` - Delete resources

**Response Format**:

```json
{
  "data": { ... },
  "meta": {
    "timestamp": "2026-02-22T10:30:00Z",
    "version": "1.0.0"
  }
}
```

**Pagination**:

```json
GET /employees?page=1&limit=20

{
  "data": [...],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 150,
    "totalPages": 8
  }
}
```

**Error Format**:

```json
{
  "statusCode": 400,
  "message": "Validation failed",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email format"
    }
  ],
  "timestamp": "2026-02-22T10:30:00Z",
  "path": "/api/v1/employees"
}
```

### API Versioning

Version is included in the URL path: `/api/v1/`, `/api/v2/`

### Common Patterns

**DTO Validation**:

```typescript
export class CreateEmployeeDto {
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsEmail()
  email: string;

  @IsUUID()
  companyId: string;
}
```

**Service Layer**:

```typescript
@Injectable()
export class EmployeeService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateEmployeeDto, user: User) {
    // Multi-tenancy enforcement
    const employee = await this.prisma.employee.create({
      data: { ...dto, companyId: user.employee.companyId },
    });

    // Audit logging
    await this.auditLog.log('CREATE', 'Employee', employee.id);

    return employee;
  }
}
```

## Authentication & Authorization Flow

### Authentication Flow

```
┌────────┐                                        ┌────────┐
│ Client │                                        │  API   │
└───┬────┘                                        └───┬────┘
    │                                                 │
    │  POST /auth/login                              │
    │  { email, password }                           │
    ├────────────────────────────────────────────────►
    │                                                 │
    │                                    Validate credentials
    │                                    Generate JWT tokens
    │                                                 │
    │  { accessToken, refreshToken }                 │
    ◄────────────────────────────────────────────────┤
    │                                                 │
    │  GET /employees (with Authorization header)    │
    ├────────────────────────────────────────────────►
    │                                                 │
    │                                    Verify JWT token
    │                                    Extract user context
    │                                    Apply RBAC
    │                                                 │
    │  { data: [...] }                               │
    ◄────────────────────────────────────────────────┤
    │                                                 │
```

### JWT Token Structure

**Access Token** (15 minutes):

```json
{
  "sub": "user-uuid",
  "email": "user@company.com",
  "roleId": "role-uuid",
  "companyId": "company-uuid",
  "iat": 1708600000,
  "exp": 1708600900
}
```

**Refresh Token** (7 days):

- Stored in database with expiry
- Can be revoked for security
- Used to obtain new access tokens

### Authorization (RBAC)

**Permission Model**:

```typescript
{
  module: "employees",     // Resource
  action: "create"         // Operation (create, read, update, delete)
}
```

**Guard Implementation**:

```typescript
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('employees:create')
@Post()
async create(@Body() dto: CreateEmployeeDto) {
  // Only users with 'employees:create' permission can access
}
```

**Role Hierarchy**:

1. **Super Admin** - Platform-wide access
2. **Company Admin** - Full company access
3. **HR Admin** - HR module access
4. **Manager** - Team member access
5. **Employee** - Self-service access

### SSO Integration (Phase 12)

Supports:

- **SAML 2.0** (e.g., Okta, Azure AD)
- **OAuth 2.0** (e.g., Google, Microsoft)
- **LDAP** (e.g., Active Directory)

## Integration Architecture

### Webhook System

**Event-driven architecture**:

```typescript
// Webhook events
employee.created;
employee.updated;
leave.approved;
attendance.marked;
payroll.processed;
```

**Webhook Delivery**:

```
Event Occurs → Queue (Redis) → Webhook Worker → HTTP POST → External System
```

**Retry Strategy**:

- Initial attempt immediately
- Exponential backoff: 1m, 5m, 15m, 1h, 6h
- Maximum 5 retry attempts
- Logs all attempts

### REST API Platform

**API Key Authentication**:

```http
GET /api/v1/employees
X-API-Key: sk_live_abc123xyz
X-API-Secret: abc123def456
```

**Rate Limiting**:

- 1000 requests per hour per API key
- 60 requests per minute burst

### Third-party Integrations

Supported integrations:

- **Slack** - Notifications
- **Microsoft Teams** - Notifications
- **Google Workspace** - Calendar, Drive
- **Zoom** - Video interviews
- **DocuSign** - Document signing
- **SAP SuccessFactors** - Data sync
- **Workday** - Data sync
- **QuickBooks** - Payroll export
- **Razorpay/Stripe** - Payment processing

## Security Architecture

### Defense in Depth

**Layer 1: Network Security**

- HTTPS/TLS 1.3 only
- CORS with whitelist
- Rate limiting & DDoS protection
- IP whitelisting (optional)

**Layer 2: Application Security**

- JWT token authentication
- API key authentication
- Password hashing (bcrypt, salt rounds: 10)
- SQL injection prevention (Prisma parameterized queries)
- XSS prevention (input sanitization)
- CSRF protection

**Layer 3: Data Security**

- Encryption at rest (AES-256)
- Encryption in transit (TLS 1.3)
- Column-level encryption (PII data)
- Data masking for sensitive fields

**Layer 4: Access Control**

- RBAC with fine-grained permissions
- Multi-tenancy data isolation
- Row-level security
- Audit logging

### Compliance

- **GDPR** - Data privacy, right to be forgotten
- **DPDP (India)** - Data protection compliance
- **SOC 2** - Security controls
- **ISO 27001** - Information security

### Security Headers

```typescript
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
  })
);
```

## Scalability Considerations

### Horizontal Scaling

**Stateless API Design**:

- No session state in application memory
- Session stored in Redis
- JWT tokens are self-contained

**Load Balancing**:

```
                    ┌───────────────┐
Client ────────────►│ Load Balancer │
                    └───────┬───────┘
                            │
              ┌─────────────┼─────────────┐
              │             │             │
         ┌────▼────┐   ┌────▼────┐   ┌────▼────┐
         │  API 1  │   │  API 2  │   │  API 3  │
         └────┬────┘   └────┬────┘   └────┬────┘
              │             │             │
              └─────────────┼─────────────┘
                            │
                    ┌───────▼───────┐
                    │   PostgreSQL  │
                    │   (Primary)   │
                    └───────────────┘
```

### Database Scaling

**Read Replicas**:

- Master for writes
- Read replicas for read queries
- Automatic failover

**Connection Pooling**:

```typescript
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
  pool_size = 20        // Max connections
}
```

**Sharding Strategy** (future):

- Shard by `companyId` for large deployments
- Each shard handles subset of companies

### Caching Strategy

**Redis Cache Layers**:

1. **Session Cache** (TTL: 15 minutes)
   - User sessions
   - JWT token blacklist

2. **Data Cache** (TTL: 5 minutes)
   - Employee directory
   - Organization hierarchy
   - Leave balances

3. **Query Cache** (TTL: 1 hour)
   - Reports
   - Analytics
   - Dashboards

**Cache Invalidation**:

```typescript
// On employee update
await this.cacheManager.del(`employee:${id}`);
await this.cacheManager.del(`company:${companyId}:employees`);
```

### Background Jobs

**Job Queue (Bull/BullMQ with Redis)**:

- Email notifications
- Report generation
- Payroll processing
- Webhook delivery
- Data exports

```typescript
@Process('email')
async sendEmail(job: Job) {
  const { to, subject, body } = job.data;
  await this.emailService.send(to, subject, body);
}
```

## Performance Considerations

### Performance Goals

| Metric                  | Target  | Critical Threshold |
| ----------------------- | ------- | ------------------ |
| API Response Time (p95) | < 200ms | < 500ms            |
| API Response Time (p99) | < 500ms | < 1s               |
| Page Load Time          | < 3s    | < 5s               |
| Database Query Time     | < 50ms  | < 200ms            |
| Cache Hit Rate          | > 80%   | > 60%              |
| Concurrent Users        | 10,000+ | -                  |

### Database Optimization

**Indexing**:

- All foreign keys indexed
- Composite indexes for common queries
- Partial indexes for filtered queries

**Query Optimization**:

```typescript
// Bad: N+1 queries
const employees = await prisma.employee.findMany();
for (const emp of employees) {
  emp.department = await prisma.department.findUnique({
    where: { id: emp.departmentId },
  });
}

// Good: Single query with joins
const employees = await prisma.employee.findMany({
  include: { department: true },
});
```

**Pagination**:

```typescript
// Cursor-based pagination for large datasets
const employees = await prisma.employee.findMany({
  take: 20,
  skip: 1,
  cursor: { id: lastId },
  orderBy: { createdAt: 'desc' },
});
```

### API Optimization

**Response Compression**:

```typescript
app.use(compression());
```

**Field Selection**:

```typescript
GET /employees?fields=id,firstName,lastName,email
// Returns only requested fields
```

**Batch Endpoints**:

```typescript
POST /employees/batch
{
  "ids": ["id1", "id2", "id3"]
}
// Returns multiple employees in single request
```

### Frontend Optimization

**Code Splitting**:

```typescript
const EmployeeModule = lazy(() => import('./pages/Employees'));
```

**Virtual Scrolling**:

- For large tables (1000+ rows)
- React Window / TanStack Virtual

**Memoization**:

```typescript
const employeeList = useMemo(() => employees.filter(e => e.isActive), [employees]);
```

### CDN & Asset Optimization

- **Static Assets**: Served via CDN (CloudFront, Cloudflare)
- **Image Optimization**: WebP format, lazy loading
- **Bundle Size**: < 200KB initial bundle

### Monitoring

**Metrics Collection**:

- **APM**: New Relic / Datadog
- **Logs**: ELK Stack (Elasticsearch, Logstash, Kibana)
- **Metrics**: Prometheus + Grafana

**Key Metrics**:

- Request rate (RPS)
- Error rate
- Response time (p50, p95, p99)
- Database query time
- Cache hit rate
- CPU & memory usage

---

## Summary

HRMS Ultimate Enterprise is built on a modern architecture with several enterprise-oriented patterns. Treat the following as design goals that still require environment-specific verification and operational hardening:

- **Microservices-ready** modular design
- **Multi-tenant** architecture with application-enforced company scoping
- **Cloud-native** containerized deployment
- **API-first** design with comprehensive documentation
- **Enterprise security** with SSO, MFA, and RBAC
- **High performance** with caching, indexing, and optimization
- **Extensible** through webhooks and REST APIs

For specific implementation details, refer to the individual documentation files:

- [Deployment Guide](./DEPLOYMENT.md)
- [API Documentation](./API.md)
- [Security Guide](./SECURITY.md)
- [Performance Guide](./PERFORMANCE.md)
