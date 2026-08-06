# HRMS Ultimate Enterprise - Testing Guide

## Table of Contents

- [Testing Strategy](#testing-strategy)
- [Unit Testing](#unit-testing)
- [Integration Testing](#integration-testing)
- [E2E Testing](#e2e-testing)
- [API Testing](#api-testing)
- [Test Coverage](#test-coverage)
- [CI/CD Testing](#cicd-testing)
- [Performance Testing](#performance-testing)
- [Security Testing](#security-testing)
- [Load Testing](#load-testing)
- [Example Test Files](#example-test-files)

## Testing Strategy

HRMS Ultimate Enterprise follows a comprehensive testing pyramid approach:

```
           ┌─────────────────┐
           /   E2E Tests      /    ← 10% (Critical user journeys)
          /   (Playwright browser smoke + API E2E)   /
         ┌─────────────────┐
       /  Integration     /       ← 20% (API contracts, DB)
      /   Tests (Jest)   /
     ┌─────────────────┐
    /   Unit Tests     /          ← Repository-enforced thresholds (see package.json)
   /   (Jest)         /
  └─────────────────┘
```

### Testing Philosophy

1. **Test Behavior, Not Implementation** - Focus on what, not how
2. **Write Tests First** (TDD when possible)
3. **Fast Feedback** - Unit tests run in milliseconds
4. **Isolation** - Tests should not depend on each other
5. **Repeatability** - Same results every time
6. **Coverage Goals** - Follow the thresholds enforced in package.json and require explicit sign-off for critical-path gaps

### Test Types

| Type        | Framework              | Coverage     | Speed        | When to Use                          |
| ----------- | ---------------------- | ------------ | ------------ | ------------------------------------ |
| Unit        | Jest/Vitest            | package.json | Fast (ms)    | Business logic, utilities            |
| Integration | Jest + Supertest       | scenario     | Medium (sec) | API endpoints, DB operations         |
| E2E         | Playwright + Supertest | scenario     | Slow (s)     | Browser auth smoke and API workflows |
| API         | Supertest              | -            | Medium       | API contracts                        |
| Performance | k6                     | -            | Variable     | Load testing                         |

## Unit Testing

### Setup

```bash
# Run unit tests
pnpm test

# Run in watch mode
pnpm test:watch

# Run with coverage
pnpm test:cov
```

### Configuration

```javascript
// apps/api/jest.config.js
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  collectCoverageFrom: ['**/*.(t|j)s', '!**/*.module.ts', '!**/*.interface.ts', '!**/main.ts'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
  coverageThresholds: {
    global: {
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    },
  },
};
```

### Service Unit Test Example

```typescript
// apps/api/src/modules/employees/employees.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { EmployeesService } from './employees.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { NotFoundException } from '@nestjs/common';

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: PrismaService;

  const mockPrismaService = {
    employee: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployeesService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<EmployeesService>(EmployeesService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('should create a new employee', async () => {
      const createDto: CreateEmployeeDto = {
        firstName: 'John',
        lastName: 'Doe',
        email: 'john.doe@company.com',
        departmentId: 'dept-uuid',
        designationId: 'desig-uuid',
        joiningDate: '2024-01-01',
      };

      const mockEmployee = {
        id: 'emp-uuid',
        ...createDto,
        createdAt: new Date(),
      };

      mockPrismaService.employee.create.mockResolvedValue(mockEmployee);

      const result = await service.create(createDto);

      expect(result).toEqual(mockEmployee);
      expect(prisma.employee.create).toHaveBeenCalledWith({
        data: createDto,
      });
    });

    it('should throw error if email already exists', async () => {
      const createDto: CreateEmployeeDto = {
        firstName: 'John',
        lastName: 'Doe',
        email: 'existing@company.com',
        departmentId: 'dept-uuid',
        designationId: 'desig-uuid',
        joiningDate: '2024-01-01',
      };

      mockPrismaService.employee.create.mockRejectedValue({
        code: 'P2002', // Prisma unique constraint error
        meta: { target: ['email'] },
      });

      await expect(service.create(createDto)).rejects.toThrow('Email already exists');
    });
  });

  describe('findAll', () => {
    it('should return paginated employees', async () => {
      const mockEmployees = [
        { id: '1', firstName: 'John', lastName: 'Doe' },
        { id: '2', firstName: 'Jane', lastName: 'Smith' },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);

      const result = await service.findAll({ page: 1, limit: 20 });

      expect(result).toEqual(mockEmployees);
      expect(prisma.employee.findMany).toHaveBeenCalledWith({
        skip: 0,
        take: 20,
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
      });
    });

    it('should filter by department', async () => {
      const departmentId = 'dept-uuid';
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      await service.findAll({ page: 1, limit: 20, departmentId });

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deletedAt: null,
            departmentId,
          },
        })
      );
    });
  });

  describe('findOne', () => {
    it('should return employee by id', async () => {
      const mockEmployee = {
        id: 'emp-uuid',
        firstName: 'John',
        lastName: 'Doe',
      };

      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);

      const result = await service.findOne('emp-uuid');

      expect(result).toEqual(mockEmployee);
    });

    it('should throw NotFoundException if employee not found', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.findOne('invalid-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update employee', async () => {
      const updateDto = { firstName: 'Jane' };
      const mockEmployee = {
        id: 'emp-uuid',
        firstName: 'Jane',
        lastName: 'Doe',
      };

      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);
      mockPrismaService.employee.update.mockResolvedValue({
        ...mockEmployee,
        ...updateDto,
      });

      const result = await service.update('emp-uuid', updateDto);

      expect(result.firstName).toBe('Jane');
      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-uuid' },
        data: updateDto,
      });
    });
  });

  describe('delete', () => {
    it('should soft delete employee', async () => {
      const mockEmployee = { id: 'emp-uuid', deletedAt: null };

      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);
      mockPrismaService.employee.update.mockResolvedValue({
        ...mockEmployee,
        deletedAt: new Date(),
      });

      await service.delete('emp-uuid');

      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-uuid' },
        data: { deletedAt: expect.any(Date) },
      });
    });
  });
});
```

### Controller Unit Test Example

```typescript
// apps/api/src/modules/employees/employees.controller.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

describe('EmployeesController', () => {
  let controller: EmployeesController;
  let service: EmployeesService;

  const mockEmployeesService = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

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
      const result = [
        { id: '1', firstName: 'John' },
        { id: '2', firstName: 'Jane' },
      ];

      mockEmployeesService.findAll.mockResolvedValue(result);

      expect(await controller.findAll({ page: 1, limit: 20 })).toBe(result);
      expect(service.findAll).toHaveBeenCalledWith({ page: 1, limit: 20 });
    });
  });

  describe('findOne', () => {
    it('should return a single employee', async () => {
      const result = { id: '1', firstName: 'John' };

      mockEmployeesService.findOne.mockResolvedValue(result);

      expect(await controller.findOne('1')).toBe(result);
      expect(service.findOne).toHaveBeenCalledWith('1');
    });
  });
});
```

## Integration Testing

Integration tests verify that multiple components work together correctly.

### API Endpoint Integration Test

```typescript
// apps/api/test/employees.e2e-spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Employees (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authToken: string;
  let companyId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);

    // Setup test data
    await setupTestData();

    // Get auth token
    const loginResponse = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: 'admin@test.com',
      password: 'Admin@123',
    });

    authToken = loginResponse.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupTestData();
    await app.close();
  });

  async function setupTestData() {
    // Create test company
    const company = await prisma.company.create({
      data: {
        name: 'Test Company',
        code: 'TEST',
      },
    });
    companyId = company.id;

    // Create test user, roles, etc.
    // ...
  }

  async function cleanupTestData() {
    await prisma.employee.deleteMany();
    await prisma.company.deleteMany();
    // ...
  }

  describe('/api/v1/employees (GET)', () => {
    it('should return employees list', () => {
      return request(app.getHttpServer())
        .get('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200)
        .expect(res => {
          expect(res.body.data).toBeInstanceOf(Array);
          expect(res.body.meta).toHaveProperty('page');
          expect(res.body.meta).toHaveProperty('total');
        });
    });

    it('should return 401 without auth token', () => {
      return request(app.getHttpServer()).get('/api/v1/employees').expect(401);
    });

    it('should filter by department', () => {
      return request(app.getHttpServer())
        .get('/api/v1/employees?department=dept-id')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200)
        .expect(res => {
          res.body.data.forEach(emp => {
            expect(emp.departmentId).toBe('dept-id');
          });
        });
    });
  });

  describe('/api/v1/employees (POST)', () => {
    it('should create a new employee', () => {
      const createDto = {
        firstName: 'John',
        lastName: 'Doe',
        email: 'john.doe@test.com',
        departmentId: 'dept-uuid',
        designationId: 'desig-uuid',
        joiningDate: '2024-01-01',
      };

      return request(app.getHttpServer())
        .post('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .send(createDto)
        .expect(201)
        .expect(res => {
          expect(res.body.data).toHaveProperty('id');
          expect(res.body.data.firstName).toBe(createDto.firstName);
          expect(res.body.data.email).toBe(createDto.email);
        });
    });

    it('should return 400 for invalid data', () => {
      return request(app.getHttpServer())
        .post('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ firstName: 'John' }) // Missing required fields
        .expect(400);
    });

    it('should return 409 for duplicate email', async () => {
      const createDto = {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'existing@test.com',
        departmentId: 'dept-uuid',
        designationId: 'desig-uuid',
        joiningDate: '2024-01-01',
      };

      // Create first employee
      await request(app.getHttpServer())
        .post('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .send(createDto)
        .expect(201);

      // Try to create duplicate
      return request(app.getHttpServer())
        .post('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .send(createDto)
        .expect(409);
    });
  });

  describe('/api/v1/employees/:id (GET)', () => {
    it('should return employee by id', async () => {
      // Create employee first
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/employees')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          firstName: 'Test',
          lastName: 'User',
          email: 'test@test.com',
          departmentId: 'dept-uuid',
          designationId: 'desig-uuid',
          joiningDate: '2024-01-01',
        });

      const employeeId = createRes.body.data.id;

      return request(app.getHttpServer())
        .get(`/api/v1/employees/${employeeId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200)
        .expect(res => {
          expect(res.body.data.id).toBe(employeeId);
        });
    });

    it('should return 404 for non-existent employee', () => {
      return request(app.getHttpServer())
        .get('/api/v1/employees/non-existent-id')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404);
    });
  });
});
```

## E2E Testing

Current end-to-end coverage includes API flows with Jest + Supertest and a browser smoke suite with Playwright under `apps/web/e2e`.

### Setup

```bash
# Browser E2E tooling
cd apps/web
npm install -D @playwright/test

# Install browsers
npx playwright install
```

### Configuration

```typescript
// apps/web/playwright.config.ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
});
```

### E2E Test Example

```typescript
// apps/web/e2e/employee-management.spec.ts
import { test, expect } from '@playwright/test';

test.describe('Employee Management', () => {
  test.beforeEach(async ({ page }) => {
    // Login before each test
    await page.goto('/login');
    await page.fill('input[name="email"]', 'admin@hrms.com');
    await page.fill('input[name="password"]', 'Admin@123');
    await page.click('button[type="submit"]');
    await page.waitForURL('/dashboard');
  });

  test('should display employees list', async ({ page }) => {
    await page.goto('/employees');
    await expect(page.locator('h1')).toContainText('Employees');
    await expect(page.locator('table tbody tr')).toHaveCount.greaterThan(0);
  });

  test('should create new employee', async ({ page }) => {
    await page.goto('/employees');
    await page.click('button:has-text("Add Employee")');

    // Fill form
    await page.fill('input[name="firstName"]', 'John');
    await page.fill('input[name="lastName"]', 'Doe');
    await page.fill('input[name="email"]', 'john.doe@company.com');
    await page.fill('input[name="phone"]', '+1234567890');
    await page.selectOption('select[name="department"]', 'dept-id');
    await page.selectOption('select[name="designation"]', 'desig-id');
    await page.fill('input[name="joiningDate"]', '2024-01-01');

    // Submit
    await page.click('button[type="submit"]');

    // Verify success
    await expect(page.locator('.success-message')).toContainText('Employee created successfully');
    await expect(page.locator('table')).toContainText('John Doe');
  });

  test('should search employees', async ({ page }) => {
    await page.goto('/employees');
    await page.fill('input[placeholder="Search employees..."]', 'John');
    await page.waitForTimeout(500); // Debounce

    const rows = page.locator('table tbody tr');
    await expect(rows).toHaveCount.greaterThan(0);

    // All visible rows should contain "John"
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      await expect(rows.nth(i)).toContainText('John', { ignoreCase: true });
    }
  });

  test('should edit employee', async ({ page }) => {
    await page.goto('/employees');
    await page.click('table tbody tr:first-child button:has-text("Edit")');

    // Update fields
    await page.fill('input[name="firstName"]', 'Jane');
    await page.click('button[type="submit"]');

    // Verify update
    await expect(page.locator('.success-message')).toContainText('Employee updated successfully');
    await expect(page.locator('table')).toContainText('Jane');
  });

  test('should delete employee', async ({ page }) => {
    await page.goto('/employees');

    // Click delete button
    await page.click('table tbody tr:first-child button:has-text("Delete")');

    // Confirm deletion
    await page.click('button:has-text("Confirm")');

    // Verify deletion
    await expect(page.locator('.success-message')).toContainText('Employee deleted successfully');
  });
});

test.describe('Attendance', () => {
  test('should mark attendance', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[name="email"]', 'employee@company.com');
    await page.fill('input[name="password"]', 'Employee@123');
    await page.click('button[type="submit"]');

    await page.goto('/attendance');

    // Check in
    await page.click('button:has-text("Check In")');

    // Allow geolocation if prompted
    await page.context().grantPermissions(['geolocation']);

    await expect(page.locator('.status')).toContainText('Checked In');

    // Check out
    await page.click('button:has-text("Check Out")');
    await expect(page.locator('.status')).toContainText('Checked Out');
  });
});
```

## API Testing

API tests verify API contracts using Supertest.

```typescript
// apps/api/test/api/auth.spec.ts
import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';

describe('Auth API', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Setup app
  });

  describe('POST /auth/login', () => {
    it('should login with valid credentials', () => {
      return request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: 'admin@hrms.com',
          password: 'Admin@123',
        })
        .expect(200)
        .expect(res => {
          expect(res.body.data).toHaveProperty('accessToken');
          expect(res.body.data).toHaveProperty('refreshToken');
          expect(res.body.data.accessToken).toMatch(/^eyJ/); // JWT format
        });
    });

    it('should reject invalid credentials', () => {
      return request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: 'admin@hrms.com',
          password: 'WrongPassword',
        })
        .expect(401)
        .expect(res => {
          expect(res.body.message).toBe('Invalid credentials');
        });
    });

    it('should validate email format', () => {
      return request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: 'invalid-email',
          password: 'Admin@123',
        })
        .expect(400)
        .expect(res => {
          expect(res.body.message).toContain('email');
        });
    });
  });

  describe('POST /auth/refresh', () => {
    it('should refresh access token', async () => {
      // First login
      const loginRes = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
        email: 'admin@hrms.com',
        password: 'Admin@123',
      });

      const { refreshToken } = loginRes.body.data;

      // Then refresh
      return request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken })
        .expect(200)
        .expect(res => {
          expect(res.body.data).toHaveProperty('accessToken');
          expect(res.body.data.accessToken).not.toBe(loginRes.body.data.accessToken);
        });
    });
  });
});
```

## Test Coverage

### Coverage Goals

| Component   | Minimum           | Target            | Critical               |
| ----------- | ----------------- | ----------------- | ---------------------- |
| Overall     | repository config | risk-based target | critical-path sign-off |
| Services    | 80%               | 90%               | 100%                   |
| Controllers | repository config | risk-based target | N/A                    |
| Utilities   | 90%               | 95%               | 100%                   |

### Generate Coverage Report

```bash
# Unit test coverage
pnpm test:cov

# View HTML report
open coverage/index.html

# View coverage in terminal
pnpm test:cov -- --coverage --coverageReporters=text
```

### Coverage Report Example

```
--------------------|---------|----------|---------|---------|-------------------
File                | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
--------------------|---------|----------|---------|---------|-------------------
All files           |   82.14 |    75.32 |   85.71 |   82.45 |
 employees          |   95.23 |    88.88 |     100 |   95.45 |
  employees.service |   96.15 |    90.90 |     100 |   96.29 | 145,167
  employees.controller | 93.75 |    85.71 |     100 |   94.11 | 78
 attendance         |   78.26 |    70.00 |   83.33 |   78.94 |
  attendance.service |   80.00 |    72.72 |   85.71 |   80.95 | 89-92,145-150
 auth               |   88.88 |    81.81 |   90.90 |   89.47 |
  auth.service      |   91.66 |    85.71 |     100 |   92.30 | 67,123
--------------------|---------|----------|---------|---------|-------------------
```

## CI/CD Testing

### GitHub Actions Workflow

```yaml
# .github/workflows/test.yml
name: Test

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main, develop]

jobs:
  test:
    runs-on: ubuntu-latest

    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_USER: test_user
          POSTGRES_PASSWORD: test_pass
          POSTGRES_DB: test_db
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
        ports:
          - 5432:5432

      redis:
        image: redis:7-alpine
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
        ports:
          - 6379:6379

    steps:
      - uses: actions/checkout@v3

      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '20'

      - name: Install pnpm
        run: npm install -g pnpm@8.14.0

      - name: Install dependencies
        run: pnpm install

      - name: Run linter
        run: pnpm lint

      - name: Run unit tests
        run: pnpm test:cov
        env:
          DATABASE_URL: postgresql://test_user:test_pass@localhost:5432/test_db
          REDIS_HOST: localhost

      - name: Run e2e tests
        run: pnpm test:e2e
        env:
          DATABASE_URL: postgresql://test_user:test_pass@localhost:5432/test_db
          REDIS_HOST: localhost

      - name: Upload coverage to Codecov
        uses: codecov/codecov-action@v3
        with:
          files: ./coverage/lcov.info

      - name: Build application
        run: pnpm build
```

## Performance Testing

### Load Testing with k6

```javascript
// tests/load/employees.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 20 }, // Ramp up to 20 users
    { duration: '1m', target: 20 }, // Stay at 20 users
    { duration: '10s', target: 0 }, // Ramp down to 0 users
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'], // 95% of requests must complete below 500ms
    http_req_failed: ['rate<0.01'], // Error rate must be below 1%
  },
};

const BASE_URL = 'https://api.hrms.com/api/v1';
let authToken;

export function setup() {
  // Login once to get token
  const loginRes = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({
      email: 'admin@hrms.com',
      password: 'Admin@123',
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  return { token: loginRes.json('data.accessToken') };
}

export default function (data) {
  const headers = {
    Authorization: `Bearer ${data.token}`,
    'Content-Type': 'application/json',
  };

  // Get employees list
  let res = http.get(`${BASE_URL}/employees?page=1&limit=20`, { headers });
  check(res, {
    'status is 200': r => r.status === 200,
    'response time < 200ms': r => r.timings.duration < 200,
  });

  sleep(1);
}
```

Run load test:

```bash
docker run --rm --network host -v $(pwd):/work -w /work grafana/k6:0.48.0 \
  run apps/api/test/performance/load-test.js
```

## Security Testing

### OWASP ZAP Automation

```yaml
# tests/security/zap-scan.yml
env:
  contexts:
    - name: hrms-context
      urls:
        - https://api.hrms.com
      includePaths:
        - https://api.hrms.com/api/v1/.*
      excludePaths:
        - https://api.hrms.com/api/v1/auth/logout

jobs:
  - type: spider
    parameters:
      maxDuration: 10
      maxDepth: 5

  - type: passiveScan-wait

  - type: activeScan
    parameters:
      maxRuleDuration: 10
      maxScanDuration: 30
```

Run security scan:

```bash
docker run -v $(pwd):/zap/wrk/:rw owasp/zap2docker-stable \
  zap-cli quick-scan --self-contained \
  --start-options '-config api.disablekey=true' \
  https://api.hrms.com
```

## Load Testing

See [PERFORMANCE.md](./PERFORMANCE.md) for detailed load testing strategies.

## Example Test Files

All test files follow these naming conventions:

- Unit tests: `*.spec.ts`
- Integration tests: `*.e2e-spec.ts`
- E2E tests: `*.spec.ts` (in e2e directory)

---

## Best Practices

1. **Test Naming**: Use descriptive test names (should/when/then pattern)
2. **Test Isolation**: Each test should be independent
3. **Mocking**: Mock external dependencies (database, APIs)
4. **Data Cleanup**: Clean up test data in `afterEach`/`afterAll`
5. **Assertions**: Use specific assertions, avoid generic `toBeTruthy`
6. **Coverage**: Aim for high coverage, but focus on critical paths
7. **Performance**: Keep unit tests fast (< 100ms each)
8. **CI Integration**: All tests must pass before merge

## Resources

- Jest Documentation: https://jestjs.io/
- Playwright browser smoke tests live in `apps/web/e2e` and run with `corepack pnpm run test:e2e:web`
- Supertest Documentation: https://github.com/visionmedia/supertest
- k6 Documentation: https://k6.io/docs/
