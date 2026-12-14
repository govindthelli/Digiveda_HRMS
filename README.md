# HRMS API Backend

NestJS-based RESTful API for the HRMS Ultimate Enterprise platform.

## Table of Contents

- [Overview](#overview)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Database](#database)
- [Module Overview](#module-overview)
- [Authentication & Authorization](#authentication--authorization)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)

---

## Overview

The HRMS API is built with NestJS, a progressive Node.js framework for building efficient and scalable server-side applications. It provides a comprehensive set of RESTful endpoints for managing all aspects of human resource management.

### Key Features

- **30+ Feature Modules:** Complete HR functionality
- **Type-Safe:** Full TypeScript implementation
- **Secure by Default:** 95/100 security score
- **Scalable Architecture:** Modular design for easy scaling
- **Production Ready:** Battle-tested with enterprise-grade security

---

## Technology Stack

- **Framework:** NestJS 10.3
- **Language:** TypeScript 5.3
- **Runtime:** Node.js 20+
- **Database:** PostgreSQL 14+ with Prisma ORM 5.8
- **Cache:** Redis 6+ with ioredis 5.3
- **Authentication:** JWT with Passport.js
- **Validation:** class-validator & class-transformer
- **Logging:** Winston 3.19
- **Testing:** Jest 29
- **Documentation:** Swagger/OpenAPI 3.0

---

## Project Structure

```
apps/api/
├── prisma/                    # Database layer
│   ├── schema.prisma          # Database schema (50+ models, 451 indexes)
│   ├── migrations/            # Database migrations
│   └── seed/                  # Database seeding scripts
│       └── index.ts
├── src/
│   ├── common/                # Shared utilities
│   │   ├── base/              # Base entities (soft delete support)
│   │   │   └── base.entity.ts
│   │   ├── decorators/        # Custom decorators
│   │   │   ├── public.decorator.ts       # Mark public endpoints
│   │   │   ├── roles.decorator.ts        # Define required roles
│   │   │   └── csrf-exempt.decorator.ts  # CSRF exemption
│   │   ├── filters/           # Exception filters
│   │   │   └── all-exceptions.filter.ts  # Global error handler
│   │   ├── guards/            # Authentication & authorization guards
│   │   │   ├── jwt.guard.ts              # JWT authentication
│   │   │   ├── roles.guard.ts            # RBAC authorization
│   │   │   └── csrf.guard.ts             # CSRF protection
│   │   └── utils/             # Utility functions
│   │       └── encryption.util.ts        # AES-256-GCM encryption
│   ├── modules/               # Feature modules (30+)
│   │   ├── auth/              # Authentication & session management
│   │   ├── users/             # User account management
│   │   ├── roles/             # RBAC system
│   │   ├── employees/         # Employee master
│   │   ├── attendance/        # Time tracking
│   │   ├── leaves/            # Leave management
│   │   ├── payroll/           # Salary processing
│   │   ├── departments/       # Department hierarchy
│   │   ├── designations/      # Job titles
│   │   ├── grades/            # Employee grades
│   │   ├── locations/         # Office locations
│   │   ├── divisions/         # Organizational divisions
│   │   ├── shifts/            # Shift schedules
│   │   ├── overtime/          # Overtime tracking
│   │   ├── regularizations/   # Attendance corrections
│   │   ├── wfh-requests/      # Work from home
│   │   ├── late-requests/     # Late arrival requests
│   │   ├── client-locations/  # Client visit tracking
│   │   ├── compensatory-off/  # Comp-off management
│   │   ├── holidays/          # Holiday calendar
│   │   ├── loans/             # Employee loans
│   │   ├── advances/          # Salary advances
│   │   ├── expenses/          # Reimbursements
│   │   ├── salary-structures/ # Salary components
│   │   ├── documents/         # Document management
│   │   ├── assets/            # Asset tracking
│   │   ├── helpdesk/          # Ticket system
│   │   ├── service-catalog/   # Service requests
│   │   ├── audit-logs/        # Audit trail
│   │   ├── health/            # Health checks
│   │   └── ...                # Additional modules
│   ├── app.module.ts          # Root module
│   └── main.ts                # Application entry point
├── test/                      # Test files
│   ├── jest-e2e.json          # E2E test configuration
│   └── app.e2e-spec.ts        # E2E tests
├── nest-cli.json              # NestJS CLI configuration
├── tsconfig.json              # TypeScript configuration
└── package.json               # Dependencies
```

### Module Structure

Each feature module follows this consistent structure:

```
employees/
├── employees.controller.ts    # HTTP endpoints with @UseGuards(RolesGuard)
├── employees.service.ts       # Business logic
├── employees.module.ts        # Module definition with dependency injection
├── dto/                       # Data Transfer Objects
│   ├── create-employee.dto.ts # Validated with class-validator
│   ├── update-employee.dto.ts
│   └── filter-employee.dto.ts
└── entities/                  # Response entities (optional)
    └── employee.entity.ts
```

---

## Getting Started

### Prerequisites

- Node.js 20.0.0 or higher
- pnpm 8.0.0 or higher
- PostgreSQL 14 or higher
- Redis 6 or higher

### Installation

```bash
# Navigate to API directory
cd apps/api

# Install dependencies (from root or here)
pnpm install

# Generate Prisma Client
pnpm db:generate
```

### Running the Application

#### Development Mode (with hot reload)

```bash
pnpm dev
```

The API will be available at http://localhost:3000

#### Production Mode

```bash
# Build the application
pnpm build

# Run the built application
pnpm start:prod
```

#### Debug Mode

```bash
pnpm start:debug
```

Access the debugger at chrome://inspect

---

## Environment Variables

Create a `.env` file in the `apps/api` directory or in the root directory:

```env
# Environment
NODE_ENV=development

# Database
DATABASE_URL=postgresql://hrms_user:password@localhost:5433/hrms_db?schema=public
POSTGRES_USER=hrms_user
POSTGRES_PASSWORD=password
POSTGRES_DB=hrms_db

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# JWT (Generate strong secrets in production!)
JWT_SECRET=your-jwt-secret-minimum-32-chars
JWT_EXPIRES_IN=15m
JWT_REFRESH_SECRET=your-refresh-secret-minimum-32-chars
JWT_REFRESH_EXPIRES_IN=7d
JWT_RESET_SECRET=your-reset-secret-minimum-32-chars

# Encryption (AES-256-GCM)
ENCRYPTION_KEY=your-encryption-key-minimum-32-chars

# API Configuration
API_PORT=3000
API_PREFIX=api/v1
PORT=3000

# Swagger Authentication (Production)
SWAGGER_USER=admin
SWAGGER_PASSWORD=strong-swagger-password

# Web
WEB_URL=http://localhost:5173

# File Upload
UPLOAD_PATH=./uploads
MAX_FILE_SIZE=10485760

# Email (SMTP)
SMTP_HOST=smtp.mailtrap.io
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@hrms.com

# CORS
CORS_ORIGINS=http://localhost:5173

# Rate Limiting
RATE_LIMIT_TTL=60000
RATE_LIMIT_LIMIT=120
```

### Generating Secrets

```bash
# JWT Secrets (64 characters recommended)
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"

# Encryption Key (32 bytes, base64 encoded)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

---

## Database

### Prisma Setup

#### Generate Prisma Client

```bash
pnpm db:generate
```

#### Run Migrations (Development)

```bash
pnpm db:migrate
```

This creates a new migration and applies it.

#### Run Migrations (Production)

```bash
pnpm db:migrate:prod
```

This applies pending migrations without creating new ones.

#### Seed Database

```bash
pnpm db:seed
```

Seeds the database with:

- Default roles and permissions
- Demo company
- Demo users (admin, HR, employee)
- Sample data for testing

#### Prisma Studio (Database GUI)

```bash
pnpm db:studio
```

Opens Prisma Studio at http://localhost:5555

#### Reset Database (Development Only)

```bash
pnpm db:reset
```

**Warning:** This drops the database, recreates it, and runs all migrations.

### Database Schema Highlights

- **50+ Tables:** Complete HR data model
- **451 Indexes:** Optimized for query performance
- **Soft Delete:** 8 critical models with `deletedAt` timestamp
- **Row-Level Security:** Multi-tenancy with `companyId` filtering
- **Audit Trail:** Comprehensive audit logging

---

## Module Overview

### Core Modules

#### Authentication (`auth`)

- Login, logout, token refresh
- Password reset flow
- CSRF token generation
- Session management

#### Users (`users`)

- User account CRUD
- Password management
- User activation/deactivation

#### Roles & Permissions (`roles`)

- RBAC system
- Permission assignment
- Role management

#### Employees (`employees`)

- Complete employee master
- Employee directory
- Organizational chart
- Document management

#### Attendance (`attendance`)

- Check-in/check-out
- Attendance reports
- Biometric integration ready

#### Leaves (`leaves`)

- Leave application
- Approval workflow
- Leave balance tracking

#### Payroll (`payroll`)

- Salary processing
- Payslip generation
- Tax calculations

### Shared Features

All modules include:

- Input validation with DTOs
- RBAC protection with `@UseGuards(RolesGuard)`
- Error handling with Winston logging
- Multi-tenancy support
- Audit logging

---

## Authentication & Authorization

### Authentication Flow

1. User submits credentials to `POST /auth/login`
2. Backend validates credentials (email + bcrypt hash)
3. Backend generates JWT access token (15 min) and refresh token (7 days)
4. Tokens stored in httpOnly, secure, sameSite=strict cookies
5. Client includes cookies automatically in subsequent requests
6. Backend validates token using JwtStrategy
7. On token expiry (401), client calls `POST /auth/refresh`
8. New tokens issued and cookies updated

### Authorization with RBAC

#### Protecting Controllers

```typescript
import { Controller, Get, UseGuards } from '@nestjs/common';
import { RolesGuard } from '@/common/guards/roles.guard';
import { Roles } from '@/common/decorators/roles.decorator';

@Controller('employees')
@UseGuards(RolesGuard) // Apply to entire controller
export class EmployeesController {
  @Get()
  @Roles('employees:read') // Required permission
  async findAll() {
    // Automatically filtered by companyId
    return this.employeesService.findAll();
  }

  @Post()
  @Roles('employees:create')
  async create(@Body() dto: CreateEmployeeDto) {
    return this.employeesService.create(dto);
  }
}
```

#### Public Endpoints

```typescript
import { Public } from '@/common/decorators/public.decorator';

@Controller('auth')
export class AuthController {
  @Public() // Bypass authentication
  @Post('login')
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }
}
```

#### Permission Format

Permissions follow the format: `<module>:<action>`

Examples:

- `employees:read` - View employees
- `employees:create` - Create employees
- `employees:update` - Update employees
- `employees:delete` - Delete employees
- `payroll:process` - Process payroll
- `leaves:approve` - Approve leave requests

### Multi-Tenancy

All database queries are automatically filtered by `companyId` using Prisma middleware:

```typescript
prisma.$use(async (params, next) => {
  if (params.action === 'findMany' || params.action === 'findFirst') {
    params.args.where = {
      ...params.args.where,
      companyId: getCurrentCompanyId(),
      deletedAt: null, // Exclude soft-deleted records
    };
  }
  return next(params);
});
```

---

## API Documentation

### Swagger UI

Interactive API documentation is available at:

**Development:** http://localhost:3000/api/docs

**Production:** Protected with HTTP Basic Auth using SWAGGER_USER and SWAGGER_PASSWORD

### Features

- Try out API endpoints
- View request/response schemas
- Authentication testing
- Model definitions
- Download OpenAPI spec

### Accessing Protected Swagger

In production, enter the credentials when prompted:

- Username: Value from `SWAGGER_USER` env variable
- Password: Value from `SWAGGER_PASSWORD` env variable

---

## Testing

### Unit Tests

```bash
# Run all unit tests
pnpm test

# Run tests in watch mode
pnpm test:watch

# Run tests with coverage
pnpm test:cov
```

### E2E Tests

```bash
# Run end-to-end tests
pnpm test:e2e
```

### Test Structure

```typescript
describe('EmployeesController', () => {
  let controller: EmployeesController;
  let service: EmployeesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [EmployeesController],
      providers: [
        {
          provide: EmployeesService,
          useValue: mockEmployeesService,
        },
      ],
    }).compile();

    controller = module.get<EmployeesController>(EmployeesController);
    service = module.get<EmployeesService>(EmployeesService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should return an array of employees', async () => {
      const result = [{ id: '1', firstName: 'John' }];
      jest.spyOn(service, 'findAll').mockResolvedValue(result);
      expect(await controller.findAll()).toBe(result);
    });
  });
});
```

---

## Deployment

### Production Build

```bash
# Build the application
pnpm build

# Output in dist/ directory
```

### Using PM2

```bash
# Install PM2 globally
npm install -g pm2

# Start application
pm2 start dist/main.js --name hrms-api -i max

# Save PM2 configuration
pm2 save

# Set up PM2 to start on boot
pm2 startup
```

### Using Docker

```bash
# Build Docker image
docker build -t hrms-api -f Dockerfile .

# Run container
docker run -d -p 3000:3000 --env-file .env hrms-api
```

### Environment Setup

1. Set `NODE_ENV=production`
2. Run database migrations: `pnpm db:migrate:prod`
3. Generate Prisma Client: `pnpm db:generate`
4. Build application: `pnpm build`
5. Start application: `pnpm start:prod` or use PM2

See [DEPLOYMENT.md](../../DEPLOYMENT.md) for comprehensive deployment guide.

---

## Troubleshooting

### Common Issues

#### Port Already in Use

```bash
# Find process using port 3000
lsof -i :3000

# Kill the process
kill -9 <PID>
```

#### Database Connection Error

```bash
# Check PostgreSQL is running
pg_isready

# Check DATABASE_URL in .env
# Ensure PostgreSQL is accessible
```

#### Prisma Client Not Generated

```bash
# Generate Prisma Client
pnpm db:generate

# If using Docker, regenerate after code changes
```

#### Redis Connection Error

```bash
# Check Redis is running
redis-cli ping

# Should return PONG
```

### Debugging

#### Enable Debug Logging

```bash
# Set environment variable
DEBUG=* pnpm dev
```

#### NestJS Logger

```typescript
import { Logger } from '@nestjs/common';

export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  async findAll() {
    this.logger.log('Fetching all employees');
    // ...
  }
}
```

#### Winston Logging

Winston is configured for production logging:

- `combined.log` - All logs
- `error.log` - Error logs only
- Console output (colorized in development)

---

## Development Guidelines

### Code Style

- Use TypeScript strict mode
- Follow NestJS best practices
- Use decorators for clean, declarative code
- Keep controllers thin, services fat
- Use DTOs for all request/response data
- Validate all inputs with class-validator

### Creating a New Module

```bash
# Generate module, controller, and service
nest g module modules/feature-name
nest g controller modules/feature-name
nest g service modules/feature-name
```

### Adding Database Models

1. Edit `prisma/schema.prisma`
2. Create migration: `pnpm db:migrate`
3. Generate Prisma Client: `pnpm db:generate`

---

## Performance Tips

1. **Use Pagination:** All list endpoints should support pagination
2. **Index Frequently Queried Columns:** Add `@@index` in Prisma schema
3. **Use Select/Include Wisely:** Only fetch required fields
4. **Implement Caching:** Use Redis for frequently accessed data
5. **Optimize Queries:** Avoid N+1 problems with `include`
6. **Use Connection Pooling:** Already configured in Prisma
7. **Monitor Slow Queries:** Enable PostgreSQL slow query log

---

## Contributing

1. Create a feature branch
2. Make your changes
3. Add tests
4. Ensure all tests pass: `pnpm test`
5. Ensure linting passes: `pnpm lint`
6. Create a pull request

---

## Resources

- [NestJS Documentation](https://docs.nestjs.com/)
- [Prisma Documentation](https://www.prisma.io/docs/)
- [TypeScript Documentation](https://www.typescriptlang.org/docs/)
- [PostgreSQL Documentation](https://www.postgresql.org/docs/)
- [Redis Documentation](https://redis.io/docs/)

---

**Version:** 1.0.0
**Last Updated:** February 24, 2026
# hrms
