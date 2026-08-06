# HRMS Ultimate Enterprise - Performance Optimization Guide

## Table of Contents

- [Performance Goals](#performance-goals)
- [Database Optimization](#database-optimization)
- [Caching Strategies](#caching-strategies)
- [API Optimization](#api-optimization)
- [Frontend Optimization](#frontend-optimization)
- [Mobile App Optimization](#mobile-app-optimization)
- [Monitoring and Profiling](#monitoring-and-profiling)
- [Performance Metrics](#performance-metrics)
- [Scaling Strategies](#scaling-strategies)
- [CDN Usage](#cdn-usage)
- [Load Balancing](#load-balancing)

## Performance Goals

### Target Metrics

| Metric                    | Target    | Critical Threshold | Measurement    |
| ------------------------- | --------- | ------------------ | -------------- |
| API Response Time (p50)   | < 100ms   | < 200ms            | Server timing  |
| API Response Time (p95)   | < 200ms   | < 500ms            | Server timing  |
| API Response Time (p99)   | < 500ms   | < 1000ms           | Server timing  |
| Page Load Time (FCP)      | < 1.5s    | < 3s               | Lighthouse     |
| Page Load Time (LCP)      | < 2.5s    | < 4s               | Lighthouse     |
| Time to Interactive (TTI) | < 3s      | < 5s               | Lighthouse     |
| Database Query Time       | < 50ms    | < 200ms            | Prisma metrics |
| Cache Hit Rate            | > 80%     | > 60%              | Redis metrics  |
| Concurrent Users          | 10,000+   | -                  | Load testing   |
| Throughput                | 1000+ RPS | 500+ RPS           | Load testing   |

### Performance Budget

| Resource           | Budget  | Current | Status |
| ------------------ | ------- | ------- | ------ |
| Initial JavaScript | < 200KB | 180KB   | ✅     |
| Initial CSS        | < 50KB  | 42KB    | ✅     |
| Fonts              | < 100KB | 80KB    | ✅     |
| Images (per page)  | < 500KB | 450KB   | ✅     |
| Total Page Weight  | < 1MB   | 850KB   | ✅     |

## Database Optimization

### 1. Indexing Strategy

**Primary Indexes** (Automatically created):

```sql
-- Primary keys (UUIDs)
CREATE UNIQUE INDEX users_pkey ON users(id);
CREATE UNIQUE INDEX employees_pkey ON employees(id);
```

**Foreign Key Indexes**:

```sql
-- Automatically indexed by Prisma
CREATE INDEX employees_company_id_idx ON employees(company_id);
CREATE INDEX employees_department_id_idx ON employees(department_id);
CREATE INDEX employees_user_id_idx ON employees(user_id);
```

**Composite Indexes** (for common queries):

```prisma
// schema.prisma
model Employee {
  // ...
  @@index([companyId, isActive])
  @@index([companyId, departmentId])
  @@index([companyId, status])
}

model Attendance {
  // ...
  @@index([employeeId, attendanceDate])
  @@index([companyId, attendanceDate])
}

model Leave {
  // ...
  @@index([employeeId, status])
  @@index([companyId, startDate, endDate])
}

model Payslip {
  // ...
  @@index([employeeId, payPeriodStart, payPeriodEnd])
  @@index([companyId, payPeriodStart])
}
```

**Partial Indexes** (for filtered queries):

```sql
-- Only index active employees
CREATE INDEX employees_active_idx ON employees(company_id, is_active)
WHERE is_active = true AND deleted_at IS NULL;

-- Only index pending leaves
CREATE INDEX leaves_pending_idx ON leaves(employee_id, status)
WHERE status = 'pending';
```

**Full-Text Search Indexes**:

```sql
-- Employee search
CREATE INDEX employees_search_idx ON employees
USING gin(to_tsvector('english', first_name || ' ' || last_name || ' ' || email));
```

### 2. Query Optimization

**Bad: N+1 Query Problem**

```typescript
// ❌ Bad - Causes N+1 queries
const employees = await prisma.employee.findMany();
for (const employee of employees) {
  const department = await prisma.department.findUnique({
    where: { id: employee.departmentId },
  });
  employee.department = department;
}
```

**Good: Include Relations**

```typescript
// ✅ Good - Single query with joins
const employees = await prisma.employee.findMany({
  include: {
    department: true,
    designation: true,
    user: true,
  },
});
```

**Use Select for Specific Fields**

```typescript
// Only fetch needed fields
const employees = await prisma.employee.findMany({
  select: {
    id: true,
    firstName: true,
    lastName: true,
    email: true,
    department: {
      select: {
        id: true,
        name: true,
      },
    },
  },
});
```

**Pagination with Cursor**

```typescript
// For large datasets, use cursor-based pagination
async function getEmployees(cursor?: string, limit = 20) {
  return prisma.employee.findMany({
    take: limit,
    skip: cursor ? 1 : 0,
    cursor: cursor ? { id: cursor } : undefined,
    orderBy: { createdAt: 'desc' },
    include: { department: true },
  });
}
```

**Batch Operations**

```typescript
// ✅ Good - Batch create/update
await prisma.employee.createMany({
  data: employeesArray,
  skipDuplicates: true,
});

// ✅ Good - Batch update
await prisma.employee.updateMany({
  where: { departmentId: oldDeptId },
  data: { departmentId: newDeptId },
});
```

### 3. Connection Pooling

```typescript
// prisma/schema.prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// Connection pool settings in DATABASE_URL
// postgresql://user:pass@host:5432/db?connection_limit=20&pool_timeout=10
```

**Recommended Pool Sizes**:

- Development: 5-10 connections
- Production: 20-50 connections per instance
- Formula: `(core_count * 2) + effective_spindle_count`

### 4. Database Partitioning

For large tables (millions of rows), consider partitioning:

```sql
-- Partition attendance by month
CREATE TABLE attendance (
    id UUID PRIMARY KEY,
    employee_id UUID,
    attendance_date DATE,
    -- ...
) PARTITION BY RANGE (attendance_date);

-- Create monthly partitions
CREATE TABLE attendance_2024_01 PARTITION OF attendance
FOR VALUES FROM ('2024-01-01') TO ('2024-02-01');

CREATE TABLE attendance_2024_02 PARTITION OF attendance
FOR VALUES FROM ('2024-02-01') TO ('2024-03-01');
```

### 5. Query Analysis

```typescript
// Enable query logging in development
const prisma = new PrismaClient({
  log: [
    { level: 'query', emit: 'event' },
    { level: 'error', emit: 'stdout' },
  ],
});

prisma.$on('query', e => {
  console.log('Query: ' + e.query);
  console.log('Duration: ' + e.duration + 'ms');
});
```

**Analyze slow queries:**

```sql
-- PostgreSQL query analysis
EXPLAIN ANALYZE
SELECT * FROM employees
WHERE company_id = 'uuid' AND is_active = true;
```

## Caching Strategies

### 1. Redis Cache Implementation

```typescript
// src/common/cache/cache.service.ts
import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';

@Injectable()
export class CacheService {
  private redis: Redis;

  constructor() {
    this.redis = new Redis({
      host: process.env.REDIS_HOST,
      port: parseInt(process.env.REDIS_PORT),
      password: process.env.REDIS_PASSWORD,
      keyPrefix: 'hrms:',
    });
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.redis.get(key);
    return value ? JSON.parse(value) : null;
  }

  async set(key: string, value: any, ttl: number = 300): Promise<void> {
    await this.redis.setex(key, ttl, JSON.stringify(value));
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async delPattern(pattern: string): Promise<void> {
    const keys = await this.redis.keys(pattern);
    if (keys.length > 0) {
      await this.redis.del(...keys);
    }
  }
}
```

### 2. Cache Layers

**Layer 1: Application Cache (5 minutes)**

```typescript
// Cache frequently accessed data
async getEmployee(id: string): Promise<Employee> {
  const cacheKey = `employee:${id}`;

  // Try cache first
  const cached = await this.cache.get<Employee>(cacheKey);
  if (cached) return cached;

  // Fetch from DB
  const employee = await this.prisma.employee.findUnique({
    where: { id },
    include: { department: true, designation: true }
  });

  // Cache for 5 minutes
  await this.cache.set(cacheKey, employee, 300);

  return employee;
}
```

**Layer 2: Query Result Cache (1 hour)**

```typescript
// Cache expensive queries
async getCompanyStats(companyId: string): Promise<CompanyStats> {
  const cacheKey = `company:${companyId}:stats`;

  const cached = await this.cache.get<CompanyStats>(cacheKey);
  if (cached) return cached;

  const stats = await this.calculateStats(companyId);

  // Cache for 1 hour
  await this.cache.set(cacheKey, stats, 3600);

  return stats;
}
```

**Layer 3: Static Data Cache (24 hours)**

```typescript
// Cache reference data
async getDepartments(companyId: string): Promise<Department[]> {
  const cacheKey = `company:${companyId}:departments`;

  const cached = await this.cache.get<Department[]>(cacheKey);
  if (cached) return cached;

  const departments = await this.prisma.department.findMany({
    where: { companyId }
  });

  // Cache for 24 hours
  await this.cache.set(cacheKey, departments, 86400);

  return departments;
}
```

### 3. Cache Invalidation

```typescript
// Invalidate cache on updates
async updateEmployee(id: string, data: UpdateEmployeeDto): Promise<Employee> {
  const employee = await this.prisma.employee.update({
    where: { id },
    data
  });

  // Invalidate caches
  await this.cache.del(`employee:${id}`);
  await this.cache.delPattern(`company:${employee.companyId}:employees*`);
  await this.cache.delPattern(`department:${employee.departmentId}:*`);

  return employee;
}
```

### 4. Cache-Aside Pattern with Decorator

```typescript
// src/common/decorators/cacheable.decorator.ts
export function Cacheable(ttl: number = 300) {
  return function (
    target: any,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) {
    const originalMethod = descriptor.value;

    descriptor.value = async function (...args: any[]) {
      const cacheKey = `${target.constructor.name}:${propertyKey}:${JSON.stringify(args)}`;
      const cacheService = this.cacheService; // Injected service

      // Try cache
      const cached = await cacheService.get(cacheKey);
      if (cached) return cached;

      // Execute original method
      const result = await originalMethod.apply(this, args);

      // Cache result
      await cacheService.set(cacheKey, result, ttl);

      return result;
    };

    return descriptor;
  };
}

// Usage
@Cacheable(600) // Cache for 10 minutes
async getEmployeeDirectory(companyId: string) {
  return this.prisma.employee.findMany({
    where: { companyId, isActive: true },
    select: { id: true, firstName: true, lastName: true, email: true }
  });
}
```

## API Optimization

### 1. Response Compression

```typescript
// main.ts
import compression from 'compression';

app.use(
  compression({
    filter: (req, res) => {
      if (req.headers['x-no-compression']) {
        return false;
      }
      return compression.filter(req, res);
    },
    threshold: 1024, // Only compress responses > 1KB
  })
);
```

### 2. Field Selection

```typescript
// Allow clients to request specific fields
@Get()
async findAll(
  @Query('fields') fields?: string,
  @Query() query?: any
) {
  const select = fields
    ? fields.split(',').reduce((acc, field) => ({ ...acc, [field]: true }), {})
    : undefined;

  return this.prisma.employee.findMany({
    select,
    where: this.buildWhereClause(query)
  });
}

// Usage: GET /employees?fields=id,firstName,lastName,email
```

### 3. Batch Endpoints

```typescript
// Get multiple employees in one request
@Post('batch')
async getBatch(@Body() dto: { ids: string[] }) {
  return this.prisma.employee.findMany({
    where: { id: { in: dto.ids } }
  });
}
```

### 4. Async Processing

```typescript
// For long-running tasks, use background jobs
import { Queue } from 'bull';

@Injectable()
export class PayrollService {
  constructor(@InjectQueue('payroll') private payrollQueue: Queue) {}

  async processPayroll(companyId: string, month: number, year: number) {
    // Queue the job
    const job = await this.payrollQueue.add('process', {
      companyId,
      month,
      year,
    });

    // Return immediately with job ID
    return {
      jobId: job.id,
      status: 'processing',
      message: 'Payroll processing started',
    };
  }

  // Check job status
  async getJobStatus(jobId: string) {
    const job = await this.payrollQueue.getJob(jobId);
    return {
      jobId,
      status: await job.getState(),
      progress: job.progress(),
      result: job.returnvalue,
    };
  }
}
```

### 5. HTTP/2 Server Push

```typescript
// Enable HTTP/2
import { readFileSync } from 'fs';
import { createServer } from 'http2';

const server = createServer({
  key: readFileSync('server.key'),
  cert: readFileSync('server.cert'),
});

// Push critical resources
app.use((req, res, next) => {
  if (req.url === '/') {
    res.push('/styles/main.css', {
      response: { 'content-type': 'text/css' },
    });
    res.push('/scripts/main.js', {
      response: { 'content-type': 'application/javascript' },
    });
  }
  next();
});
```

## Frontend Optimization

### 1. Code Splitting

```typescript
// apps/web/src/App.tsx
import { lazy, Suspense } from 'react';

// Lazy load route components
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Employees = lazy(() => import('./pages/Employees'));
const Attendance = lazy(() => import('./pages/Attendance'));

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<LoadingSpinner />}>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/employees" element={<Employees />} />
          <Route path="/attendance" element={<Attendance />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
```

### 2. Virtual Scrolling

```typescript
// For large lists, use virtual scrolling
import { useVirtualizer } from '@tanstack/react-virtual';

function EmployeeList({ employees }: { employees: Employee[] }) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: employees.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 50, // Row height
    overscan: 5
  });

  return (
    <div ref={parentRef} style={{ height: '600px', overflow: 'auto' }}>
      <div style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }}>
        {virtualizer.getVirtualItems().map((virtualRow) => (
          <div
            key={virtualRow.index}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: `${virtualRow.size}px`,
              transform: `translateY(${virtualRow.start}px)`
            }}
          >
            <EmployeeRow employee={employees[virtualRow.index]} />
          </div>
        ))}
      </div>
    </div>
  );
}
```

### 3. Memoization

```typescript
import { useMemo, useCallback } from 'react';

function EmployeeTable({ employees, filters }) {
  // Memoize filtered results
  const filteredEmployees = useMemo(() => {
    return employees.filter(emp => {
      if (filters.department && emp.departmentId !== filters.department) {
        return false;
      }
      if (filters.search && !emp.name.toLowerCase().includes(filters.search.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [employees, filters]);

  // Memoize callbacks
  const handleEdit = useCallback((id: string) => {
    // Edit logic
  }, []);

  return <Table data={filteredEmployees} onEdit={handleEdit} />;
}
```

### 4. Image Optimization

```typescript
// Use next-gen formats and lazy loading
function Avatar({ src, alt }: { src: string; alt: string }) {
  return (
    <picture>
      <source srcSet={`${src}.webp`} type="image/webp" />
      <source srcSet={`${src}.jpg`} type="image/jpeg" />
      <img
        src={`${src}.jpg`}
        alt={alt}
        loading="lazy"
        decoding="async"
        width="48"
        height="48"
      />
    </picture>
  );
}
```

### 5. Bundle Optimization

```javascript
// vite.config.ts
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          ui: ['@headlessui/react', '@heroicons/react'],
          utils: ['date-fns', 'lodash'],
        },
      },
    },
    chunkSizeWarningLimit: 500, // KB
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true, // Remove console.log in production
        drop_debugger: true,
      },
    },
  },
});
```

## Mobile App Optimization

### 1. Image Caching

```typescript
// apps/mobile/src/components/CachedImage.tsx
import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system';

export function CachedImage({ uri, ...props }) {
  const [source, setSource] = useState(null);

  useEffect(() => {
    loadImage();
  }, [uri]);

  async function loadImage() {
    const cacheDir = FileSystem.cacheDirectory + 'images/';
    const fileUri = cacheDir + md5(uri) + '.jpg';

    // Check if cached
    const fileInfo = await FileSystem.getInfoAsync(fileUri);

    if (fileInfo.exists) {
      setSource({ uri: fileInfo.uri });
    } else {
      // Download and cache
      await FileSystem.makeDirectoryAsync(cacheDir, { intermediates: true });
      await FileSystem.downloadAsync(uri, fileUri);
      setSource({ uri: fileUri });
    }
  }

  return source ? <Image source={source} {...props} /> : null;
}
```

### 2. List Optimization

```typescript
// Use FlatList with optimization props
import { FlatList } from 'react-native';

function EmployeeList({ employees }) {
  return (
    <FlatList
      data={employees}
      renderItem={({ item }) => <EmployeeCard employee={item} />}
      keyExtractor={(item) => item.id}
      removeClippedSubviews={true}
      maxToRenderPerBatch={10}
      updateCellsBatchingPeriod={50}
      initialNumToRender={10}
      windowSize={5}
      getItemLayout={(data, index) => ({
        length: 80,
        offset: 80 * index,
        index
      })}
    />
  );
}
```

### 3. Offline Support

```typescript
// apps/mobile/src/services/offline.service.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';

class OfflineService {
  async queueAction(action: any) {
    const queue = await this.getQueue();
    queue.push(action);
    await AsyncStorage.setItem('offline_queue', JSON.stringify(queue));
  }

  async syncQueue() {
    const isConnected = await NetInfo.fetch().then(state => state.isConnected);
    if (!isConnected) return;

    const queue = await this.getQueue();
    for (const action of queue) {
      try {
        await this.processAction(action);
        // Remove from queue if successful
        queue.shift();
        await AsyncStorage.setItem('offline_queue', JSON.stringify(queue));
      } catch (error) {
        break; // Stop on first failure
      }
    }
  }

  private async getQueue() {
    const json = await AsyncStorage.getItem('offline_queue');
    return json ? JSON.parse(json) : [];
  }
}
```

## Monitoring and Profiling

### 1. APM Integration (New Relic)

```typescript
// main.ts
import newrelic from 'newrelic';

// Instrument transactions
async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Custom transaction naming
  app.use((req, res, next) => {
    newrelic.setTransactionName(`${req.method} ${req.route?.path || req.path}`);
    next();
  });

  await app.listen(3000);
}
```

### 2. Custom Metrics

```typescript
// src/common/interceptors/metrics.interceptor.ts
import { Injectable, NestInterceptor } from '@nestjs/common';
import { tap } from 'rxjs/operators';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const start = Date.now();
    const request = context.switchToHttp().getRequest();

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - start;

        // Send to metrics service
        this.metricsService.recordHttpRequest({
          method: request.method,
          path: request.route?.path,
          duration,
          statusCode: context.switchToHttp().getResponse().statusCode,
        });

        // Log slow requests
        if (duration > 500) {
          this.logger.warn(`Slow request: ${request.method} ${request.path} took ${duration}ms`);
        }
      })
    );
  }
}
```

### 3. Database Query Profiling

```typescript
// Enable Prisma query events
prisma.$use(async (params, next) => {
  const before = Date.now();
  const result = await next(params);
  const after = Date.now();

  const duration = after - before;

  // Log slow queries
  if (duration > 100) {
    console.warn(`Slow query: ${params.model}.${params.action} took ${duration}ms`);
  }

  // Send to metrics
  metricsService.recordDatabaseQuery({
    model: params.model,
    action: params.action,
    duration,
  });

  return result;
});
```

## Performance Metrics

### Key Metrics to Track

```typescript
// src/modules/analytics/performance.service.ts
interface PerformanceMetrics {
  // API Metrics
  apiResponseTime: {
    p50: number;
    p95: number;
    p99: number;
  };
  requestsPerSecond: number;
  errorRate: number;

  // Database Metrics
  dbQueryTime: {
    p50: number;
    p95: number;
    p99: number;
  };
  dbConnectionPoolUsage: number;

  // Cache Metrics
  cacheHitRate: number;
  cacheMemoryUsage: number;

  // System Metrics
  cpuUsage: number;
  memoryUsage: number;
  diskUsage: number;
}
```

## Scaling Strategies

See [ARCHITECTURE.md](./ARCHITECTURE.md#scalability-considerations) for horizontal scaling strategies.

## CDN Usage

### Static Asset Delivery

```typescript
// vite.config.ts
export default defineConfig({
  base: process.env.CDN_URL || '/',
  build: {
    assetsDir: 'assets',
    rollupOptions: {
      output: {
        assetFileNames: 'assets/[name]-[hash][extname]',
        chunkFileNames: 'chunks/[name]-[hash].js',
        entryFileNames: 'entries/[name]-[hash].js',
      },
    },
  },
});
```

### CDN Configuration (CloudFront)

```yaml
# infrastructure/cloudfront-config.yml
Distributions:
  - DomainName: hrms-static.s3.amazonaws.com
    CacheBehaviors:
      - PathPattern: /assets/*
        MinTTL: 31536000 # 1 year
        Compress: true
      - PathPattern: /api/*
        MinTTL: 0 # Don't cache API responses
```

## Load Balancing

### Nginx Load Balancer

```nginx
upstream api_servers {
    least_conn;  # Use least connections algorithm

    server api1.hrms.com:3000 weight=3;
    server api2.hrms.com:3000 weight=3;
    server api3.hrms.com:3000 weight=2;

    # Health check
    keepalive 32;
}

server {
    listen 80;
    server_name api.hrms.com;

    location / {
        proxy_pass http://api_servers;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

        # Timeouts
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }
}
```

---

## Performance Checklist

### Backend

- [ ] Database indexes on all foreign keys
- [ ] Composite indexes for common queries
- [ ] Connection pooling configured
- [ ] Query result caching implemented
- [ ] Response compression enabled
- [ ] Pagination on all list endpoints
- [ ] Background jobs for long tasks
- [ ] Slow query logging enabled

### Frontend

- [ ] Code splitting implemented
- [ ] Images optimized and lazy loaded
- [ ] Bundle size < 200KB
- [ ] Virtual scrolling for large lists
- [ ] Memoization for expensive computations
- [ ] Service worker for offline support
- [ ] CDN for static assets

### Mobile

- [ ] Image caching implemented
- [ ] FlatList optimization
- [ ] Offline queue for mutations
- [ ] Bundle size optimized
- [ ] Splash screen < 3s

## Resources

- Web.dev Performance: https://web.dev/performance/
- React Performance: https://react.dev/learn/render-and-commit
- Prisma Performance: https://www.prisma.io/docs/guides/performance-and-optimization
- Redis Best Practices: https://redis.io/docs/manual/patterns/
