# HRMS Ultimate Enterprise - Troubleshooting Guide

## Table of Contents

- [Common Issues and Solutions](#common-issues-and-solutions)
- [Debugging Techniques](#debugging-techniques)
- [Log Analysis](#log-analysis)
- [Error Codes Reference](#error-codes-reference)
- [Performance Issues](#performance-issues)
- [Database Connection Issues](#database-connection-issues)
- [Redis Connection Issues](#redis-connection-issues)
- [Authentication Issues](#authentication-issues)
- [API Errors](#api-errors)
- [Mobile App Issues](#mobile-app-issues)
- [How to Get Support](#how-to-get-support)

## Common Issues and Solutions

### Installation Issues

#### Issue: `pnpm install` fails with dependency conflicts

**Symptoms:**

```
ERR_PNPM_PEER_DEP_ISSUES  Unmet peer dependencies
```

**Solution:**

```bash
# Clear pnpm cache
pnpm store prune

# Delete node_modules and lock file
rm -rf node_modules pnpm-lock.yaml

# Reinstall
pnpm install --force
```

#### Issue: Prisma Client generation fails

**Symptoms:**

```
Error: Generator "client" failed: Prisma Client could not be generated
```

**Solution:**

```bash
# Navigate to API directory
cd backend

# Delete generated client
rm -rf node_modules/.prisma

# Regenerate
npx prisma generate

# If still failing, check schema.prisma for syntax errors
npx prisma validate
```

### Database Issues

#### Issue: Database connection refused

**Symptoms:**

```
Error: Can't reach database server at `localhost:5432`
```

**Solution:**

```bash
# 1. Check if PostgreSQL is running
docker ps | grep postgres
# OR
sudo systemctl status postgresql

# 2. Start PostgreSQL
docker-compose up -d postgres
# OR
sudo systemctl start postgresql

# 3. Verify connection
psql -h localhost -U hrms_user -d hrms_db

# 4. Check DATABASE_URL in .env
cat backend/.env | grep DATABASE_URL
```

#### Issue: Migration fails with "relation already exists"

**Symptoms:**

```
Error: P3005 The database schema is not empty
```

**Solution:**

```bash
# Option 1: Reset database (development only)
cd backend
npx prisma migrate reset

# Option 2: Mark as applied (if schema is correct)
npx prisma migrate resolve --applied "migration_name"

# Option 3: Create baseline migration
npx prisma migrate resolve --baseline
```

#### Issue: "Too many connections" error

**Symptoms:**

```
Error: P1001 Can't reach database server - Too many connections
```

**Solution:**

```bash
# 1. Check current connections
psql -h localhost -U hrms_user -d hrms_db -c "SELECT count(*) FROM pg_stat_activity;"

# 2. Kill idle connections
psql -h localhost -U hrms_user -d hrms_db -c "
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE state = 'idle'
  AND state_change < current_timestamp - INTERVAL '10 minutes';
"

# 3. Increase max_connections in PostgreSQL
# Edit postgresql.conf
max_connections = 200

# 4. Reduce connection pool size in app
# In .env
DATABASE_URL="postgresql://...?connection_limit=20"
```

### Redis Issues

#### Issue: Redis connection timeout

**Symptoms:**

```
Error: Redis connection to localhost:6379 failed - connect ETIMEDOUT
```

**Solution:**

```bash
# 1. Check if Redis is running
docker ps | grep redis
# OR
redis-cli ping

# 2. Start Redis
docker-compose up -d redis
# OR
sudo systemctl start redis-server

# 3. Test connection
redis-cli -h localhost -p 6379 ping

# 4. Check firewall
sudo ufw status
sudo ufw allow 6379
```

#### Issue: Redis memory limit reached

**Symptoms:**

```
Error: OOM command not allowed when used memory > 'maxmemory'
```

**Solution:**

```bash
# 1. Check memory usage
redis-cli info memory

# 2. Clear cache
redis-cli FLUSHDB

# 3. Increase memory limit
# Edit redis.conf
maxmemory 512mb
maxmemory-policy allkeys-lru

# 4. Restart Redis
docker-compose restart redis
```

### Build Issues

#### Issue: TypeScript compilation errors

**Symptoms:**

```
error TS2304: Cannot find name 'Promise'
```

**Solution:**

```bash
# 1. Check TypeScript version
npx tsc --version

# 2. Update TypeScript
pnpm add -D typescript@latest

# 3. Clear build cache
rm -rf dist
rm -rf .turbo

# 4. Rebuild
pnpm build
```

#### Issue: Out of memory during build

**Symptoms:**

```
FATAL ERROR: Ineffective mark-compacts near heap limit
```

**Solution:**

```bash
# Increase Node.js memory
export NODE_OPTIONS="--max-old-space-size=4096"

# Or in package.json
"build": "NODE_OPTIONS='--max-old-space-size=4096' nest build"

# Then rebuild
pnpm build
```

## Debugging Techniques

### Backend Debugging

#### Enable Debug Logging

```typescript
// backend/src/main.ts
import { Logger } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  });

  // ...
}
```

#### VS Code Debugging

```json
// .vscode/launch.json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "node",
      "request": "launch",
      "name": "Debug API",
      "runtimeExecutable": "pnpm",
      "runtimeArgs": ["run", "dev"],
      "cwd": "${workspaceFolder}/backend",
      "console": "integratedTerminal",
      "skipFiles": ["<node_internals>/**"]
    }
  ]
}
```

#### Prisma Query Logging

```typescript
// Enable query logging
const prisma = new PrismaClient({
  log: [
    { level: 'query', emit: 'event' },
    { level: 'error', emit: 'stdout' },
    { level: 'info', emit: 'stdout' },
    { level: 'warn', emit: 'stdout' },
  ],
});

prisma.$on('query', e => {
  console.log('Query: ' + e.query);
  console.log('Params: ' + e.params);
  console.log('Duration: ' + e.duration + 'ms');
});
```

### Frontend Debugging

#### React DevTools

Install React DevTools browser extension:

- Chrome: https://chrome.google.com/webstore/detail/react-developer-tools
- Firefox: https://addons.mozilla.org/en-US/firefox/addon/react-devtools/

#### Network Debugging

```typescript
// Add request/response interceptor
axios.interceptors.request.use(
  config => {
    console.log('Request:', config.method?.toUpperCase(), config.url, config.data);
    return config;
  },
  error => {
    console.error('Request Error:', error);
    return Promise.reject(error);
  }
);

axios.interceptors.response.use(
  response => {
    console.log('Response:', response.config.url, response.status, response.data);
    return response;
  },
  error => {
    console.error('Response Error:', error.response?.data || error.message);
    return Promise.reject(error);
  }
);
```

## Log Analysis

### Application Logs

```bash
# View API logs
cd backend
tail -f logs/application.log

# View error logs only
tail -f logs/error.log | grep ERROR

# Search for specific error
grep "Database connection failed" logs/application.log
```

### Docker Logs

```bash
# View all container logs
docker-compose logs -f

# View specific container
docker-compose logs -f api

# Last 100 lines
docker-compose logs --tail=100 api

# Since specific time
docker-compose logs --since 2024-01-22T10:00:00
```

### PostgreSQL Logs

```bash
# View PostgreSQL logs
docker-compose exec postgres tail -f /var/log/postgresql/postgresql.log

# Or on host
sudo tail -f /var/log/postgresql/postgresql-16-main.log
```

### Nginx Logs

```bash
# Access logs
sudo tail -f /var/log/nginx/access.log

# Error logs
sudo tail -f /var/log/nginx/error.log

# Filter by status code
tail -f /var/log/nginx/access.log | grep " 500 "
```

## Error Codes Reference

### HTTP Status Codes

| Code | Meaning               | Common Cause             | Solution                                |
| ---- | --------------------- | ------------------------ | --------------------------------------- |
| 400  | Bad Request           | Invalid request data     | Check request payload, validate inputs  |
| 401  | Unauthorized          | Missing/invalid token    | Login again, check Authorization header |
| 403  | Forbidden             | Insufficient permissions | Check user role and permissions         |
| 404  | Not Found             | Resource doesn't exist   | Verify resource ID, check database      |
| 409  | Conflict              | Duplicate resource       | Check unique constraints (email, code)  |
| 422  | Unprocessable Entity  | Validation failed        | Review validation errors in response    |
| 429  | Too Many Requests     | Rate limit exceeded      | Wait and retry, check rate limits       |
| 500  | Internal Server Error | Server-side error        | Check server logs, report bug           |
| 503  | Service Unavailable   | Server overloaded/down   | Check server health, scale resources    |

### Application Error Codes

#### Authentication Errors

| Code                       | Message                   | Solution              |
| -------------------------- | ------------------------- | --------------------- |
| `AUTH_INVALID_CREDENTIALS` | Invalid email or password | Verify credentials    |
| `AUTH_TOKEN_EXPIRED`       | Access token expired      | Refresh token         |
| `AUTH_TOKEN_INVALID`       | Invalid token format      | Login again           |
| `AUTH_USER_INACTIVE`       | User account is inactive  | Contact administrator |
| `AUTH_EMAIL_NOT_VERIFIED`  | Email not verified        | Verify email address  |

#### Authorization Errors

| Code                            | Message                               | Solution                  |
| ------------------------------- | ------------------------------------- | ------------------------- |
| `AUTH_INSUFFICIENT_PERMISSIONS` | Insufficient permissions              | Request access from admin |
| `AUTH_COMPANY_MISMATCH`         | Resource belongs to different company | Check company context     |

#### Validation Errors

| Code                       | Message                 | Solution                         |
| -------------------------- | ----------------------- | -------------------------------- |
| `VALIDATION_ERROR`         | Input validation failed | Check error details, fix inputs  |
| `VALIDATION_EMAIL_INVALID` | Invalid email format    | Use valid email format           |
| `VALIDATION_PHONE_INVALID` | Invalid phone format    | Use E.164 format (+1234567890)   |
| `VALIDATION_DATE_INVALID`  | Invalid date format     | Use ISO 8601 format (YYYY-MM-DD) |

#### Business Logic Errors

| Code                         | Message                                 | Solution               |
| ---------------------------- | --------------------------------------- | ---------------------- |
| `INSUFFICIENT_LEAVE_BALANCE` | Not enough leave balance                | Check leave balance    |
| `ATTENDANCE_ALREADY_MARKED`  | Attendance already marked for date      | Update existing record |
| `LEAVE_OVERLAP`              | Leave dates overlap with existing leave | Choose different dates |
| `PAYROLL_ALREADY_PROCESSED`  | Payroll already processed for period    | Cannot reprocess       |

#### Database Errors

| Code    | Meaning                       | Solution                           |
| ------- | ----------------------------- | ---------------------------------- |
| `P1001` | Can't reach database server   | Check database connection          |
| `P1002` | Database timeout              | Increase timeout, optimize queries |
| `P2002` | Unique constraint violation   | Check for duplicates (email, code) |
| `P2003` | Foreign key constraint failed | Ensure referenced record exists    |
| `P2025` | Record not found              | Verify record exists               |

## Performance Issues

### Slow API Responses

**Diagnosis:**

```bash
# Check API response times
curl -w "@curl-format.txt" -o /dev/null -s "http://localhost:3000/api/v1/employees"

# curl-format.txt:
time_namelookup:  %{time_namelookup}\n
time_connect:  %{time_connect}\n
time_appconnect:  %{time_appconnect}\n
time_pretransfer:  %{time_pretransfer}\n
time_redirect:  %{time_redirect}\n
time_starttransfer:  %{time_starttransfer}\n
----------\n
time_total:  %{time_total}\n
```

**Solutions:**

1. Enable caching (see [PERFORMANCE.md](./PERFORMANCE.md#caching-strategies))
2. Add database indexes (see [DATABASE.md](./DATABASE.md#indexing-strategy))
3. Optimize queries (avoid N+1 problem)
4. Enable response compression
5. Use pagination for large datasets

### High Memory Usage

**Diagnosis:**

```bash
# Check Node.js memory usage
node --expose-gc --max-old-space-size=512 dist/main.js

# Monitor memory
watch -n 1 'ps aux | grep node'
```

**Solutions:**

```typescript
// 1. Enable garbage collection
global.gc && global.gc();

// 2. Clear large objects
largeArray = null;

// 3. Use streams for large files
const stream = fs.createReadStream('large-file.csv');

// 4. Limit query results
const employees = await prisma.employee.findMany({
  take: 100, // Limit to 100
});
```

### High CPU Usage

**Diagnosis:**

```bash
# Profile CPU usage
node --prof dist/main.js

# Analyze profile
node --prof-process isolate-*.log > processed.txt
```

**Solutions:**

1. Move heavy processing to background jobs
2. Use caching for expensive computations
3. Optimize database queries
4. Scale horizontally (add more instances)

## Database Connection Issues

### Cannot Connect to Database

**Checklist:**

- [ ] PostgreSQL is running
- [ ] DATABASE_URL is correct in .env
- [ ] Database exists
- [ ] User has correct permissions
- [ ] Firewall allows connection
- [ ] Network is accessible

**Test Connection:**

```bash
# Test from command line
psql "postgresql://hrms_user:password@localhost:5432/hrms_db"

# Test from Node.js
node -e "
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
prisma.\$connect()
  .then(() => console.log('Connected'))
  .catch(e => console.error('Failed:', e));
"
```

## Redis Connection Issues

### Cannot Connect to Redis

**Checklist:**

- [ ] Redis is running
- [ ] REDIS_HOST and REDIS_PORT are correct
- [ ] REDIS_PASSWORD is correct (if set)
- [ ] Firewall allows connection

**Test Connection:**

```bash
# Test from command line
redis-cli -h localhost -p 6379 ping

# Test with authentication
redis-cli -h localhost -p 6379 -a password ping
```

## Authentication Issues

### Login Failed

**Common Causes:**

1. Incorrect email/password
2. User account inactive
3. Email not verified
4. Database connection issue

**Debug:**

```typescript
// Enable detailed auth logging
import { Logger } from '@nestjs/common';

@Injectable()
export class AuthService {
  private logger = new Logger(AuthService.name);

  async login(email: string, password: string) {
    this.logger.debug(`Login attempt for: ${email}`);

    const user = await this.findUserByEmail(email);
    if (!user) {
      this.logger.warn(`User not found: ${email}`);
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      this.logger.warn(`Invalid password for: ${email}`);
      throw new UnauthorizedException('Invalid credentials');
    }

    this.logger.debug(`Login successful for: ${email}`);
    return this.generateTokens(user);
  }
}
```

### Token Expired

**Solution:**

```typescript
// Implement automatic token refresh
axios.interceptors.response.use(
  response => response,
  async error => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;

      try {
        // Refresh token
        const { data } = await axios.post('/auth/refresh', {
          refreshToken: localStorage.getItem('refreshToken'),
        });

        localStorage.setItem('accessToken', data.accessToken);

        // Retry original request
        originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
        return axios(originalRequest);
      } catch (refreshError) {
        // Refresh failed, redirect to login
        window.location.href = '/login';
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);
```

## API Errors

### CORS Errors

**Symptoms:**

```
Access to fetch at 'http://localhost:3000/api/v1/employees' from origin 'http://localhost:5173'
has been blocked by CORS policy
```

**Solution:**

```typescript
// backend/src/main.ts
app.enableCors({
  origin: ['http://localhost:5173', 'http://localhost:19006'],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
});
```

### Request Timeout

**Symptoms:**

```
Error: timeout of 30000ms exceeded
```

**Solution:**

```typescript
// Increase timeout
axios.defaults.timeout = 60000; // 60 seconds

// For specific request
axios.get('/api/v1/reports/generate', {
  timeout: 120000, // 2 minutes
});
```

## Mobile App Issues

### Cannot Connect to API

**Solution:**

```typescript
// Use correct API URL for mobile
const API_URL = Platform.select({
  ios: 'http://localhost:3000/api/v1',
  android: 'http://10.0.2.2:3000/api/v1', // Android emulator
  default: 'https://api.hrms.com/api/v1',
});
```

### Image Upload Fails

**Solution:**

```typescript
// Ensure correct content type
const formData = new FormData();
formData.append('file', {
  uri: imageUri,
  type: 'image/jpeg',
  name: 'photo.jpg',
});

axios.post('/api/v1/upload', formData, {
  headers: {
    'Content-Type': 'multipart/form-data',
  },
});
```

### App Crashes on Startup

**Debug:**

```bash
# View logs
npx react-native log-android
# or
npx react-native log-ios

# Clear cache
npx react-native start --reset-cache

# Rebuild
cd android && ./gradlew clean
cd ios && rm -rf Pods && pod install
```

## How to Get Support

### Self-Service Resources

1. **Documentation**: Check all docs in `/docs` directory
2. **API Documentation**: https://api.hrms.com/api/docs
3. **Search Logs**: Check application and server logs
4. **GitHub Issues**: Search existing issues

### Contact Support

**For Technical Issues:**

- Email: support@hrms.com
- Response Time: Within 24 hours
- Include:
  - Error message
  - Steps to reproduce
  - Environment (dev/staging/prod)
  - Logs (if applicable)

**For Security Issues:**

- Email: security@hrms.com
- Response Time: Within 1 hour (critical)
- See [SECURITY.md](./SECURITY.md#vulnerability-disclosure)

**For Bugs:**

- GitHub Issues: https://github.com/your-org/hrms/issues
- Include:
  - Description
  - Expected behavior
  - Actual behavior
  - Steps to reproduce
  - Screenshots (if applicable)

### Gathering Diagnostic Information

```bash
# System information
node --version
pnpm --version
docker --version
psql --version

# Database connection
psql -h localhost -U hrms_user -d hrms_db -c "SELECT version();"

# Redis connection
redis-cli info server

# API health
curl http://localhost:3000/health

# Check disk space
df -h

# Check memory
free -h

# Check CPU
top -n 1 | head -20

# Network connectivity
ping api.hrms.com
```

---

## Quick Reference Commands

```bash
# Restart all services
docker-compose restart

# View all logs
docker-compose logs -f

# Check API health
curl http://localhost:3000/health

# Clear Redis cache
redis-cli FLUSHDB

# Database status
npx prisma migrate status

# Rebuild application
pnpm build

# Run tests
pnpm test
```
