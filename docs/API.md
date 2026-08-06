# HRMS Ultimate Enterprise - API Documentation

## Table of Contents

- [API Overview](#api-overview)
- [Authentication](#authentication)
- [Rate Limiting](#rate-limiting)
- [Webhooks](#webhooks)
- [API Endpoints](#api-endpoints)
- [Error Handling](#error-handling)
- [Versioning Strategy](#versioning-strategy)
- [Best Practices](#best-practices)
- [SDK & Client Libraries](#sdk--client-libraries)
- [Postman Collection](#postman-collection)

## API Overview

The HRMS Ultimate Enterprise API is a RESTful API that provides programmatic access to all HRMS functionality. The API follows industry best practices and standards.

### Base URL

```
Production: https://api.hrms.com/api/v1
Staging:    https://staging-api.hrms.com/api/v1
Development: http://localhost:3000/api/v1
```

### API Specification

- **Protocol**: HTTPS (TLS 1.2+)
- **Format**: JSON
- **Authentication**: JWT Bearer Token / API Key
- **Documentation**: OpenAPI 3.0 (Swagger)
- **Rate Limiting**: 1000 requests/hour per API key

### Interactive Documentation

Swagger UI is available at:

```
https://api.hrms.com/api/docs
```

Features:

- Try out API endpoints directly
- View request/response schemas
- Generate code snippets
- Download the committed OpenAPI contract from `contracts/openapi.json`

The repository treats the generated OpenAPI document as a committed contract artifact:

```bash
corepack pnpm run openapi:generate
```

CI regenerates the document and fails if `contracts/openapi.json` drifts from the committed file.

## Authentication

The API supports multiple authentication methods:

### 1. JWT Bearer Token (User Authentication)

**Login Flow:**

```http
POST /api/v1/auth/login
Content-Type: application/json

{
  "email": "user@company.com",
  "password": "SecurePassword123"
}
```

**Response:**

```json
{
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "expiresIn": 900,
    "user": {
      "id": "uuid",
      "email": "user@company.com",
      "role": "HR Admin"
    }
  }
}
```

**Using Access Token:**

```http
GET /api/v1/employees
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

**Refresh Token:**

```http
POST /api/v1/auth/refresh
Content-Type: application/json

{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

### 2. API Key (System Integration)

API keys are designed for server-to-server integrations.

**Generate API Key:**

```http
POST /api/v1/api-platform/keys
Authorization: Bearer {jwt_token}
Content-Type: application/json

{
  "name": "Payroll Integration",
  "permissions": ["employees:read", "payroll:write"],
  "expiresAt": "2027-12-31T23:59:59Z"
}
```

**Response:**

```json
{
  "data": {
    "id": "key_uuid",
    "key": "sk_live_abc123xyz789",
    "secret": "secret_def456uvw012",
    "name": "Payroll Integration",
    "permissions": ["employees:read", "payroll:write"]
  }
}
```

**Using API Key:**

```http
GET /api/v1/employees
X-API-Key: sk_live_abc123xyz789
X-API-Secret: secret_def456uvw012
```

### 3. SSO Authentication (SAML/OAuth)

For enterprises using Single Sign-On:

```http
GET /api/v1/auth/sso/saml/login?provider=okta
```

Redirects to SSO provider, then returns with JWT token.

### Token Expiration

| Token Type    | Expiration              | Renewable         |
| ------------- | ----------------------- | ----------------- |
| Access Token  | 15 minutes              | Yes (via refresh) |
| Refresh Token | 7 days                  | No                |
| API Key       | Custom (default 1 year) | No                |

## Rate Limiting

### Limits

| Authentication    | Rate Limit      | Burst          |
| ----------------- | --------------- | -------------- |
| JWT (User)        | 1000 req/hour   | 60 req/minute  |
| API Key (Basic)   | 1000 req/hour   | 100 req/minute |
| API Key (Premium) | 10,000 req/hour | 500 req/minute |

### Rate Limit Headers

Every API response includes rate limit information:

```http
HTTP/1.1 200 OK
X-RateLimit-Limit: 1000
X-RateLimit-Remaining: 995
X-RateLimit-Reset: 1708603200
```

### Rate Limit Exceeded

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json

{
  "statusCode": 429,
  "message": "Rate limit exceeded. Try again in 15 minutes.",
  "retryAfter": 900
}
```

### Best Practices

1. **Respect rate limits** - Cache responses when possible
2. **Use webhooks** - Instead of polling for changes
3. **Batch requests** - Use batch endpoints for multiple operations
4. **Implement exponential backoff** - On 429 responses

## Webhooks

Webhooks allow you to receive real-time notifications when events occur in HRMS.

### Supported Events

| Event                   | Description                 |
| ----------------------- | --------------------------- |
| `employee.created`      | New employee added          |
| `employee.updated`      | Employee details changed    |
| `employee.deleted`      | Employee removed            |
| `attendance.marked`     | Attendance recorded         |
| `leave.created`         | Leave application submitted |
| `leave.approved`        | Leave application approved  |
| `leave.rejected`        | Leave application rejected  |
| `payroll.processed`     | Payroll run completed       |
| `offer.accepted`        | Job offer accepted          |
| `resignation.submitted` | Employee resigned           |

### Create Webhook Endpoint

```http
POST /api/v1/webhooks/endpoints
Authorization: Bearer {jwt_token}
Content-Type: application/json

{
  "url": "https://your-app.com/webhooks/hrms",
  "events": ["employee.created", "leave.approved"],
  "secret": "webhook_secret_key",
  "isActive": true
}
```

### Webhook Payload

```http
POST https://your-app.com/webhooks/hrms
Content-Type: application/json
X-HRMS-Signature: sha256=abc123...
X-HRMS-Event: employee.created
X-HRMS-Delivery-ID: uuid

{
  "event": "employee.created",
  "timestamp": "2026-02-22T10:30:00Z",
  "data": {
    "id": "emp_uuid",
    "firstName": "John",
    "lastName": "Doe",
    "email": "john.doe@company.com",
    "companyId": "company_uuid"
  }
}
```

### Verify Webhook Signature

```javascript
const crypto = require('crypto');

function verifyWebhookSignature(payload, signature, secret) {
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(payload))
    .digest('hex');

  return signature === `sha256=${expectedSignature}`;
}

// Usage
const isValid = verifyWebhookSignature(
  req.body,
  req.headers['x-hrms-signature'],
  'webhook_secret_key'
);
```

### Retry Policy

- **Initial attempt**: Immediate
- **Retry 1**: After 1 minute
- **Retry 2**: After 5 minutes
- **Retry 3**: After 15 minutes
- **Retry 4**: After 1 hour
- **Retry 5**: After 6 hours
- **Maximum retries**: 5

## API Endpoints

### Authentication & Users

#### Login

```http
POST /api/v1/auth/login
```

#### Refresh Token

```http
POST /api/v1/auth/refresh
```

#### Get Current User

```http
GET /api/v1/auth/me
```

#### Logout

```http
POST /api/v1/auth/logout
```

### Employees

#### List Employees

```http
GET /api/v1/employees?page=1&limit=20&search=john&department=dept_id
```

**Query Parameters:**

- `page` (number): Page number (default: 1)
- `limit` (number): Items per page (default: 20, max: 100)
- `search` (string): Search by name, email, employee code
- `department` (string): Filter by department ID
- `status` (enum): `active`, `inactive`, `onboarding`, `offboarding`
- `sortBy` (string): Field to sort by (default: `createdAt`)
- `sortOrder` (enum): `asc`, `desc` (default: `desc`)

**Response:**

```json
{
  "data": [
    {
      "id": "emp_uuid",
      "employeeCode": "EMP001",
      "firstName": "John",
      "lastName": "Doe",
      "email": "john.doe@company.com",
      "phone": "+1234567890",
      "department": {
        "id": "dept_uuid",
        "name": "Engineering"
      },
      "designation": {
        "id": "desig_uuid",
        "name": "Senior Software Engineer"
      },
      "joiningDate": "2024-01-15",
      "status": "active"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 150,
    "totalPages": 8
  }
}
```

#### Get Employee by ID

```http
GET /api/v1/employees/:id
```

#### Create Employee

```http
POST /api/v1/employees
Content-Type: application/json

{
  "employeeCode": "EMP001",
  "firstName": "John",
  "lastName": "Doe",
  "email": "john.doe@company.com",
  "phone": "+1234567890",
  "dateOfBirth": "1990-05-15",
  "gender": "male",
  "departmentId": "dept_uuid",
  "designationId": "desig_uuid",
  "gradeId": "grade_uuid",
  "locationId": "loc_uuid",
  "joiningDate": "2024-01-15",
  "employmentType": "full_time",
  "status": "active"
}
```

#### Update Employee

```http
PATCH /api/v1/employees/:id
```

#### Delete Employee

```http
DELETE /api/v1/employees/:id
```

#### Employee Directory

```http
GET /api/v1/employees/directory
```

Returns simplified employee list for directory/search purposes.

#### Organization Chart

```http
GET /api/v1/employees/org-chart
```

Returns hierarchical organization structure.

### Attendance

#### Mark Attendance

```http
POST /api/v1/attendance
Content-Type: application/json

{
  "employeeId": "emp_uuid",
  "attendanceDate": "2026-02-22",
  "checkIn": "09:00:00",
  "checkInLocation": {
    "latitude": 28.6139,
    "longitude": 77.2090
  },
  "checkOut": "18:00:00",
  "checkOutLocation": {
    "latitude": 28.6139,
    "longitude": 77.2090
  }
}
```

#### Get Attendance

```http
GET /api/v1/attendance?employeeId=emp_uuid&startDate=2026-02-01&endDate=2026-02-28
```

#### Attendance Summary

```http
GET /api/v1/attendance/summary?employeeId=emp_uuid&month=2&year=2026
```

### Leaves

#### Apply for Leave

```http
POST /api/v1/leaves
Content-Type: application/json

{
  "employeeId": "emp_uuid",
  "leaveTypeId": "leave_type_uuid",
  "startDate": "2026-03-01",
  "endDate": "2026-03-05",
  "reason": "Family vacation",
  "isHalfDay": false
}
```

#### Get Leaves

```http
GET /api/v1/leaves?employeeId=emp_uuid&status=pending
```

**Query Parameters:**

- `employeeId` (string): Filter by employee
- `status` (enum): `pending`, `approved`, `rejected`, `cancelled`
- `startDate` (date): Filter from date
- `endDate` (date): Filter to date

#### Approve Leave

```http
POST /api/v1/leaves/:id/approve
Content-Type: application/json

{
  "approverComments": "Approved for team building"
}
```

#### Reject Leave

```http
POST /api/v1/leaves/:id/reject
Content-Type: application/json

{
  "approverComments": "Project deadline approaching"
}
```

#### Leave Balance

```http
GET /api/v1/leaves/balance?employeeId=emp_uuid
```

**Response:**

```json
{
  "data": [
    {
      "leaveType": {
        "id": "uuid",
        "name": "Annual Leave",
        "code": "AL"
      },
      "totalDays": 20,
      "usedDays": 5,
      "balanceDays": 15,
      "pendingDays": 2
    }
  ]
}
```

### Payroll

#### List Payroll Runs

```http
GET /api/v1/payroll?year=2026&month=2
```

#### Get Payslip

```http
GET /api/v1/payroll/payslips/:id
```

#### Download Payslip PDF

```http
GET /api/v1/payroll/payslips/:id/download
```

### Reports

#### Generate Report

```http
POST /api/v1/reports/generate
Content-Type: application/json

{
  "reportType": "employee_headcount",
  "filters": {
    "department": "dept_uuid",
    "startDate": "2026-01-01",
    "endDate": "2026-02-28"
  },
  "format": "pdf"
}
```

#### List Reports

```http
GET /api/v1/reports
```

#### Download Report

```http
GET /api/v1/reports/:id/download
```

### Departments

#### List Departments

```http
GET /api/v1/departments
```

#### Create Department

```http
POST /api/v1/departments
Content-Type: application/json

{
  "name": "Engineering",
  "code": "ENG",
  "description": "Engineering department",
  "parentId": null,
  "headId": "emp_uuid"
}
```

### Companies

#### Get Company

```http
GET /api/v1/companies/:id
```

#### Update Company

```http
PATCH /api/v1/companies/:id
```

## Error Handling

### HTTP Status Codes

| Code | Meaning               | Description                               |
| ---- | --------------------- | ----------------------------------------- |
| 200  | OK                    | Request successful                        |
| 201  | Created               | Resource created                          |
| 204  | No Content            | Request successful, no response body      |
| 400  | Bad Request           | Invalid request parameters                |
| 401  | Unauthorized          | Missing or invalid authentication         |
| 403  | Forbidden             | Insufficient permissions                  |
| 404  | Not Found             | Resource not found                        |
| 409  | Conflict              | Resource conflict (e.g., duplicate email) |
| 422  | Unprocessable Entity  | Validation failed                         |
| 429  | Too Many Requests     | Rate limit exceeded                       |
| 500  | Internal Server Error | Server error                              |
| 503  | Service Unavailable   | Service temporarily unavailable           |

### Error Response Format

```json
{
  "statusCode": 400,
  "message": "Validation failed",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email format",
      "value": "invalid-email"
    },
    {
      "field": "phone",
      "message": "Phone number is required"
    }
  ],
  "timestamp": "2026-02-22T10:30:00Z",
  "path": "/api/v1/employees",
  "requestId": "req_uuid"
}
```

### Common Error Codes

```javascript
// Authentication Errors
{
  "statusCode": 401,
  "message": "Invalid credentials",
  "code": "AUTH_INVALID_CREDENTIALS"
}

{
  "statusCode": 401,
  "message": "Token expired",
  "code": "AUTH_TOKEN_EXPIRED"
}

// Permission Errors
{
  "statusCode": 403,
  "message": "Insufficient permissions to access this resource",
  "code": "AUTH_INSUFFICIENT_PERMISSIONS",
  "requiredPermissions": ["employees:delete"]
}

// Validation Errors
{
  "statusCode": 422,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [...]
}

// Resource Errors
{
  "statusCode": 404,
  "message": "Employee not found",
  "code": "RESOURCE_NOT_FOUND",
  "resource": "Employee",
  "resourceId": "emp_uuid"
}

// Business Logic Errors
{
  "statusCode": 400,
  "message": "Insufficient leave balance",
  "code": "INSUFFICIENT_LEAVE_BALANCE",
  "details": {
    "requested": 5,
    "available": 3
  }
}
```

## Versioning Strategy

### URL Versioning

API version is specified in the URL path:

```
/api/v1/employees  (Current version)
/api/v2/employees  (Future version)
```

### Version Support Policy

- **Current version (v1)**: Fully supported
- **Previous version**: Supported for 12 months after new version release
- **Deprecated version**: 6 months notice before sunset

### Deprecation Headers

When using deprecated endpoints:

```http
HTTP/1.1 200 OK
X-API-Deprecated: true
X-API-Deprecation-Date: 2026-12-31
X-API-Sunset-Date: 2027-06-30
Warning: 299 - "This API version is deprecated. Migrate to v2 before 2027-06-30"
```

## Best Practices

### 1. Use Pagination

Always use pagination for list endpoints:

```http
GET /api/v1/employees?page=1&limit=20
```

### 2. Field Selection

Request only needed fields to reduce payload size:

```http
GET /api/v1/employees?fields=id,firstName,lastName,email
```

### 3. Filtering & Sorting

Use query parameters for filtering and sorting:

```http
GET /api/v1/employees?department=eng&status=active&sortBy=firstName&sortOrder=asc
```

### 4. Batch Operations

Use batch endpoints instead of multiple individual requests:

```http
POST /api/v1/employees/batch
Content-Type: application/json

{
  "ids": ["emp1", "emp2", "emp3"]
}
```

### 5. Idempotency

Use idempotency keys for critical operations:

```http
POST /api/v1/payroll/process
Idempotency-Key: unique_key_123
```

### 6. Conditional Requests

Use ETags for caching:

```http
GET /api/v1/employees/emp_uuid
If-None-Match: "etag_value"

HTTP/1.1 304 Not Modified
```

### 7. Error Handling

Always handle errors gracefully:

```javascript
try {
  const response = await fetch('/api/v1/employees');
  if (!response.ok) {
    const error = await response.json();
    console.error('API Error:', error.message);
    // Handle specific error codes
    if (error.code === 'AUTH_TOKEN_EXPIRED') {
      // Refresh token
    }
  }
  const data = await response.json();
} catch (error) {
  console.error('Network error:', error);
}
```

## SDK & Client Libraries

### JavaScript/TypeScript SDK

```bash
npm install @hrms/api-client
```

```typescript
import { HRMSClient } from '@hrms/api-client';

const client = new HRMSClient({
  baseUrl: 'https://api.hrms.com',
  apiKey: 'sk_live_abc123',
  apiSecret: 'secret_def456',
});

// List employees
const employees = await client.employees.list({
  page: 1,
  limit: 20,
  department: 'eng',
});

// Get employee
const employee = await client.employees.get('emp_uuid');

// Create employee
const newEmployee = await client.employees.create({
  firstName: 'John',
  lastName: 'Doe',
  email: 'john.doe@company.com',
  // ...
});
```

### Python SDK

```bash
pip install hrms-api-client
```

```python
from hrms_client import HRMSClient

client = HRMSClient(
    base_url='https://api.hrms.com',
    api_key='sk_live_abc123',
    api_secret='secret_def456'
)

# List employees
employees = client.employees.list(page=1, limit=20)

# Get employee
employee = client.employees.get('emp_uuid')

# Create employee
new_employee = client.employees.create(
    first_name='John',
    last_name='Doe',
    email='john.doe@company.com'
)
```

### cURL Examples

```bash
# Login
curl -X POST https://api.hrms.com/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@company.com","password":"SecurePass123"}'

# List employees
curl -X GET "https://api.hrms.com/api/v1/employees?page=1&limit=20" \
  -H "Authorization: Bearer {token}"

# Create employee
curl -X POST https://api.hrms.com/api/v1/employees \
  -H "Authorization: Bearer {token}" \
  -H "Content-Type: application/json" \
  -d '{
    "firstName": "John",
    "lastName": "Doe",
    "email": "john.doe@company.com"
  }'
```

## Postman Collection

### Import Collection

1. Download the collection: [HRMS API Collection](https://api.hrms.com/postman/collection.json)
2. Open Postman
3. Click "Import" → "Upload Files"
4. Select the downloaded JSON file

### Environment Variables

Create a Postman environment with:

```json
{
  "base_url": "https://api.hrms.com",
  "api_key": "sk_live_abc123",
  "api_secret": "secret_def456",
  "access_token": ""
}
```

### Pre-request Script (Auto Login)

```javascript
// Auto-login if token is missing or expired
if (!pm.environment.get('access_token')) {
  pm.sendRequest(
    {
      url: pm.environment.get('base_url') + '/api/v1/auth/login',
      method: 'POST',
      header: {
        'Content-Type': 'application/json',
      },
      body: {
        mode: 'raw',
        raw: JSON.stringify({
          email: 'admin@hrms.com',
          password: 'Admin@123',
        }),
      },
    },
    function (err, res) {
      if (!err) {
        const data = res.json();
        pm.environment.set('access_token', data.data.accessToken);
      }
    }
  );
}
```

---

## Support & Resources

- **API Status**: https://status.hrms.com
- **Developer Portal**: https://developers.hrms.com
- **API Changelog**: https://developers.hrms.com/changelog
- **Support Email**: api-support@hrms.com
- **Slack Community**: https://hrms-community.slack.com

## Rate Limit Increase

For higher rate limits, contact sales@hrms.com or upgrade to Premium API plan.
