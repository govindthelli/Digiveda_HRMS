# HRMS Ultimate Enterprise - Security Documentation

## Table of Contents

- [Security Overview](#security-overview)
- [Authentication Mechanisms](#authentication-mechanisms)
- [Authorization & RBAC](#authorization--rbac)
- [Data Encryption](#data-encryption)
- [API Security](#api-security)
- [Input Validation](#input-validation)
- [OWASP Top 10 Compliance](#owasp-top-10-compliance)
- [Data Privacy](#data-privacy)
- [Audit Logging](#audit-logging)
- [Security Best Practices](#security-best-practices)
- [Penetration Testing](#penetration-testing)
- [Vulnerability Disclosure](#vulnerability-disclosure)
- [Security Incident Response](#security-incident-response)

## Security Overview

HRMS Ultimate Enterprise implements a number of defense-in-depth controls. The following sections describe controls present in the codebase and deployment assets, but they are not a substitute for a completed production security review:

### Security Principles

1. **Least Privilege** - Users granted minimum necessary permissions
2. **Defense in Depth** - Multiple security layers
3. **Fail Securely** - Secure defaults, explicit denials
4. **Zero Trust** - Verify explicitly, assume breach
5. **Privacy by Design** - Data protection built-in
6. **Compliance First** - GDPR, DPDP, SOC 2, ISO 27001

### Security Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Client Layer                          │
│  • HTTPS/TLS 1.3                                        │
│  • Certificate Pinning                                   │
│  • Secure Storage                                        │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│                 Network Layer                            │
│  • WAF (Web Application Firewall)                       │
│  • DDoS Protection                                       │
│  • Rate Limiting                                         │
│  • IP Whitelisting                                       │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│              Application Layer                           │
│  • JWT Authentication                                    │
│  • SSO (SAML, OAuth)                                    │
│  • MFA (Multi-Factor Auth)                              │
│  • RBAC (Role-Based Access)                             │
│  • Input Validation                                      │
│  • XSS Protection                                        │
│  • CSRF Protection                                       │
│  • SQL Injection Prevention                              │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│                  Data Layer                              │
│  • Encryption at Rest (AES-256)                         │
│  • Encryption in Transit (TLS 1.3)                      │
│  • Column-level Encryption (PII)                        │
│  • Multi-tenancy Isolation                              │
│  • Row-level Security                                    │
│  • Audit Logging                                         │
└─────────────────────────────────────────────────────────┘
```

## Authentication Mechanisms

### 1. JWT (JSON Web Tokens)

**Implementation:**

```typescript
// Token generation
const payload = {
  sub: user.id,
  email: user.email,
  roleId: user.roleId,
  companyId: user.employee?.companyId,
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 15 * 60, // 15 minutes
};

const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
  algorithm: 'HS256',
});
```

**Token Security:**

- **Algorithm**: HS256 (HMAC with SHA-256)
- **Secret**: Minimum 256-bit random key
- **Expiration**: 15 minutes (access), 7 days (refresh)
- **Claims**: Minimal, non-sensitive data only

**Token Storage:**

- **Web**: HttpOnly, Secure, SameSite cookies only
- **Mobile**: Encrypted secure storage (Keychain/Keystore)
- **Never**: Plain text, localStorage, sessionStorage, URL parameters

### 2. Multi-Factor Authentication (MFA)

**Supported Methods:**

- **TOTP (Time-based OTP)**: Google Authenticator, Authy
- **SMS OTP**: Text message verification
- **Email OTP**: Email verification code
- **Biometric**: Fingerprint, Face ID (mobile)

**Enable MFA:**

```typescript
// 1. Generate TOTP secret
const secret = authenticator.generateSecret();

// 2. Generate QR code
const qrCode = await QRCode.toDataURL(authenticator.keyuri(user.email, 'HRMS', secret));

// 3. User scans QR code and enters verification code
const isValid = authenticator.verify({
  token: userEnteredCode,
  secret: secret,
});

// 4. Save secret if valid
if (isValid) {
  await prisma.user.update({
    where: { id: user.id },
    data: { mfaSecret: encrypt(secret), mfaEnabled: true },
  });
}
```

**MFA Login Flow:**

```
1. User enters email/password
2. System validates credentials
3. If MFA enabled:
   a. Request MFA code
   b. User enters code from authenticator app
   c. System validates code
   d. Issue JWT tokens
4. If MFA not enabled:
   a. Issue JWT tokens
```

### 3. Single Sign-On (SSO)

**Supported Protocols:**

- **SAML 2.0**: Enterprise identity providers (Okta, Azure AD, OneLogin)
- **OAuth 2.0**: Google Workspace, Microsoft 365
- **LDAP/Active Directory**: On-premise directory services

**SAML Flow:**

```
┌────────┐                              ┌──────────┐                    ┌─────────┐
│  User  │                              │   HRMS   │                    │   IdP   │
└───┬────┘                              └────┬─────┘                    └────┬────┘
    │                                        │                               │
    │  1. Access HRMS                        │                               │
    ├───────────────────────────────────────►│                               │
    │                                        │                               │
    │  2. Redirect to IdP (SAML Request)     │                               │
    │◄───────────────────────────────────────┤                               │
    │                                        │                               │
    │  3. Login at IdP                       │                               │
    ├────────────────────────────────────────────────────────────────────────►
    │                                        │                               │
    │  4. SAML Response                      │                               │
    │◄────────────────────────────────────────────────────────────────────────┤
    │                                        │                               │
    │  5. Forward SAML Response              │                               │
    ├───────────────────────────────────────►│                               │
    │                                        │                               │
    │                    6. Verify signature & create session                │
    │                                        │                               │
    │  7. Access granted (JWT tokens)        │                               │
    │◄───────────────────────────────────────┤                               │
```

**SSO Configuration:**

```typescript
// apps/api/src/modules/sso/config/saml.config.ts
export const samlConfig = {
  entryPoint: 'https://idp.example.com/saml/sso',
  issuer: 'hrms-app',
  callbackUrl: 'https://api.hrms.com/api/v1/auth/sso/callback',
  cert: process.env.SAML_CERT, // IdP certificate
  privateKey: process.env.SAML_PRIVATE_KEY,
  signatureAlgorithm: 'sha256',
  digestAlgorithm: 'sha256',
};
```

### 4. API Key Authentication

**Key Generation:**

```typescript
// Generate cryptographically secure API key
const apiKey = `sk_${environment}_${crypto.randomBytes(24).toString('hex')}`;
const apiSecret = crypto.randomBytes(32).toString('hex');

// Hash secret before storing
const hashedSecret = await bcrypt.hash(apiSecret, 10);

await prisma.apiKey.create({
  data: {
    key: apiKey,
    secret: hashedSecret,
    name: 'Integration Key',
    companyId: company.id,
    permissions: ['employees:read', 'attendance:write'],
  },
});
```

**Key Rotation:**

- Automatic expiration after 1 year
- Manual rotation supported
- Overlapping validity during rotation

## Authorization & RBAC

### Role-Based Access Control

**Permission Model:**

```typescript
interface Permission {
  module: string; // e.g., 'employees', 'payroll'
  action: string; // e.g., 'create', 'read', 'update', 'delete'
}

// Example permissions
const permissions = [
  { module: 'employees', action: 'create' },
  { module: 'employees', action: 'read' },
  { module: 'payroll', action: 'read' },
  { module: 'payroll', action: 'process' },
];
```

**Built-in Roles:**

| Role          | Permissions                           | Description            |
| ------------- | ------------------------------------- | ---------------------- |
| Super Admin   | All permissions                       | Platform administrator |
| Company Admin | All company-scoped                    | Company administrator  |
| HR Admin      | HR modules (employees, payroll, etc.) | HR department          |
| Manager       | Team members, approvals               | People manager         |
| Employee      | Self-service only                     | Regular employee       |

**Permission Guard:**

```typescript
// apps/api/src/common/guards/permissions.guard.ts
@Injectable()
export class PermissionsGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.get<string[]>(
      'permissions',
      context.getHandler()
    );

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // Check if user has required permissions
    return requiredPermissions.every(permission =>
      user.permissions.includes(permission)
    );
  }
}

// Usage
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('employees:delete')
@Delete(':id')
async deleteEmployee(@Param('id') id: string) {
  return this.employeesService.delete(id);
}
```

### Multi-Tenancy Isolation

**Data Isolation:**

```typescript
// Every query automatically scoped to company
@Injectable()
export class EmployeesService {
  async findAll(user: User) {
    // Automatically filter by company
    return this.prisma.employee.findMany({
      where: {
        companyId: user.employee.companyId,
        deletedAt: null,
      },
    });
  }

  async findOne(id: string, user: User) {
    const employee = await this.prisma.employee.findUnique({
      where: { id },
    });

    // Verify employee belongs to user's company
    if (employee.companyId !== user.employee.companyId) {
      throw new ForbiddenException('Access denied');
    }

    return employee;
  }
}
```

## Data Encryption

### 1. Encryption at Rest

**Database Encryption:**

```typescript
// Column-level encryption for sensitive fields
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const algorithm = 'aes-256-gcm';
const key = Buffer.from(process.env.ENCRYPTION_KEY, 'hex'); // 32 bytes

export function encrypt(text: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv(algorithm, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag();

  // Return: iv:authTag:encrypted
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
}

export function decrypt(encryptedData: string): string {
  const [ivHex, authTagHex, encrypted] = encryptedData.split(':');

  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = createDecipheriv(algorithm, key, iv);

  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

// Usage
const encryptedSSN = encrypt(employee.ssn);
await prisma.employee.update({
  where: { id: employee.id },
  data: { ssn: encryptedSSN },
});
```

**Encrypted Fields:**

- Employee contact data and emergency contacts
- Employee document numbers
- Employee bank account numbers and IBANs
- Tax declaration PAN values
- Webhook signing secrets

**Legacy Data Backfill:**

After deploying encryption middleware changes, backfill pre-existing rows before production cutover:

```bash
corepack pnpm --filter @hrms/api pii:backfill:dry-run
corepack pnpm --filter @hrms/api pii:backfill
```

The backfill command covers encrypted PII fields and webhook signing secrets that predate the
middleware rollout.

- Social Security Numbers (SSN)
- Bank account numbers
- Tax identification numbers
- Passport numbers
- Personal health information

### 2. Encryption in Transit

**TLS Configuration:**

```typescript
// Force HTTPS in production
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    if (req.header('x-forwarded-proto') !== 'https') {
      res.redirect(`https://${req.header('host')}${req.url}`);
    } else {
      next();
    }
  });
}

// Strict Transport Security
app.use(
  helmet.hsts({
    maxAge: 31536000, // 1 year
    includeSubDomains: true,
    preload: true,
  })
);
```

**TLS Version:** Minimum TLS 1.2, Recommended TLS 1.3

**Cipher Suites:**

```
TLS_AES_256_GCM_SHA384
TLS_CHACHA20_POLY1305_SHA256
TLS_AES_128_GCM_SHA256
```

### 3. Password Security

**Password Hashing:**

```typescript
import * as bcrypt from 'bcrypt';

// Hash password with salt rounds = 10
const saltRounds = 10;
const hashedPassword = await bcrypt.hash(plainPassword, saltRounds);

// Verify password
const isValid = await bcrypt.compare(plainPassword, hashedPassword);
```

**Password Policy:**

- Minimum 8 characters
- At least 1 uppercase letter
- At least 1 lowercase letter
- At least 1 number
- At least 1 special character
- Not in common password list
- Not similar to username/email

**Password Validation:**

```typescript
// apps/api/src/common/validators/password.validator.ts
import { registerDecorator, ValidationOptions } from 'class-validator';

export function IsStrongPassword(validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      name: 'isStrongPassword',
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      validator: {
        validate(value: any) {
          const regex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
          return typeof value === 'string' && regex.test(value);
        },
        defaultMessage() {
          return 'Password must be at least 8 characters with uppercase, lowercase, number, and special character';
        },
      },
    });
  };
}
```

## API Security

### 1. Rate Limiting

```typescript
// apps/api/src/main.ts
import { ThrottlerModule } from '@nestjs/throttler';

@Module({
  imports: [
    ThrottlerModule.forRoot([{
      ttl: 60000,  // 1 minute
      limit: 100,  // 100 requests
    }]),
  ],
})

// Apply to specific routes
@UseGuards(ThrottlerGuard)
@Post('login')
async login(@Body() dto: LoginDto) {
  // ...
}
```

**Rate Limits:**

- **Authentication endpoints**: 5 requests/minute
- **API endpoints (authenticated)**: 100 requests/minute
- **Public endpoints**: 20 requests/minute
- **API Key**: 1000 requests/hour

### 2. CORS Configuration

```typescript
// apps/api/src/main.ts
app.enableCors({
  origin: process.env.CORS_ORIGINS.split(','),
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  credentials: true,
  maxAge: 3600,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
  exposedHeaders: ['X-Total-Count', 'X-Page', 'X-Per-Page'],
});
```

### 3. HMAC Signature Verification

**Webhook Signature:**

```typescript
// Generate signature
const signature = crypto
  .createHmac('sha256', webhookSecret)
  .update(JSON.stringify(payload))
  .digest('hex');

// Verify signature
function verifySignature(payload: any, receivedSignature: string, secret: string): boolean {
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(payload))
    .digest('hex');

  // Constant-time comparison to prevent timing attacks
  return crypto.timingSafeEqual(Buffer.from(receivedSignature), Buffer.from(expectedSignature));
}
```

## Input Validation

### 1. DTO Validation

```typescript
// apps/api/src/modules/employees/dto/create-employee.dto.ts
import {
  IsString,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsDateString,
  IsUUID,
} from 'class-validator';

export class CreateEmployeeDto {
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsString()
  @IsNotEmpty()
  lastName: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsEnum(['male', 'female', 'other'])
  gender: string;

  @IsDateString()
  dateOfBirth: string;

  @IsUUID()
  departmentId: string;
}
```

### 2. Sanitization

```typescript
import { Transform } from 'class-transformer';
import { sanitizeHtml } from 'sanitize-html';

export class CreatePostDto {
  @Transform(({ value }) =>
    sanitizeHtml(value, {
      allowedTags: ['b', 'i', 'em', 'strong', 'a'],
      allowedAttributes: {
        a: ['href'],
      },
    })
  )
  content: string;
}
```

### 3. SQL Injection Prevention

**Prisma ORM automatically prevents SQL injection:**

```typescript
// Safe - Prisma uses parameterized queries
const employees = await prisma.employee.findMany({
  where: {
    firstName: {
      contains: userInput, // Automatically escaped
    },
  },
});

// Avoid raw queries unless necessary
const result = await prisma.$queryRaw`
  SELECT * FROM employees WHERE first_name = ${userInput}
`; // Still safe - parameterized
```

## OWASP Top 10 Compliance

### A01: Broken Access Control

✅ **Mitigation:**

- JWT-based authentication
- Role-based access control (RBAC)
- Multi-tenancy isolation
- Permission guards on all endpoints

### A02: Cryptographic Failures

✅ **Mitigation:**

- TLS 1.2+ for data in transit
- AES-256 for data at rest
- bcrypt for password hashing
- Secure key management

### A03: Injection

✅ **Mitigation:**

- Prisma ORM (parameterized queries)
- Input validation with class-validator
- Output encoding
- Content Security Policy

### A04: Insecure Design

✅ **Mitigation:**

- Threat modeling during design
- Security requirements in SDLC
- Secure coding standards
- Code reviews

### A05: Security Misconfiguration

✅ **Mitigation:**

- Secure defaults
- Minimal permissions
- Error messages don't leak info
- Security headers (Helmet.js)

### A06: Vulnerable Components

✅ **Mitigation:**

- Regular dependency updates
- Automated vulnerability scanning (Snyk, Dependabot)
- Version pinning
- Security advisories monitoring

### A07: Identification & Authentication Failures

✅ **Mitigation:**

- Strong password policy
- MFA support
- Session timeout (15 min)
- Account lockout after failed attempts
- Secure session management

### A08: Software & Data Integrity Failures

✅ **Mitigation:**

- Digital signatures for updates
- CI/CD pipeline security
- Integrity checks
- Audit logging

### A09: Security Logging & Monitoring Failures

✅ **Mitigation:**

- Comprehensive audit logs
- Real-time monitoring
- Alert on suspicious activity
- Log retention (90 days)

### A10: Server-Side Request Forgery (SSRF)

✅ **Mitigation:**

- URL validation
- Whitelist allowed domains
- Network segmentation
- Deny by default

## Data Privacy

### GDPR Compliance

**Data Subject Rights:**

1. **Right to Access**

```typescript
// Export user data
@Get('data-export')
async exportMyData(@CurrentUser() user: User) {
  const data = await this.gdprService.exportUserData(user.id);
  return data; // JSON format
}
```

2. **Right to Rectification**

```typescript
// Update personal information
@Patch('profile')
async updateProfile(@Body() dto: UpdateProfileDto) {
  // ...
}
```

3. **Right to Erasure (Right to be Forgotten)**

```typescript
@Delete('account')
async deleteAccount(@CurrentUser() user: User) {
  // Anonymize instead of delete (legal requirements)
  await this.gdprService.anonymizeUser(user.id);
}
```

4. **Right to Data Portability**

```typescript
@Get('data-export/portable')
async exportPortableData(@CurrentUser() user: User) {
  return this.gdprService.exportPortableFormat(user.id); // JSON/CSV
}
```

**Data Retention:**

- Active employees: Indefinite
- Former employees: 7 years (legal requirement)
- Deleted accounts: Anonymized after 30 days
- Audit logs: 90 days

### DPDP (India) Compliance

- Data fiduciary obligations
- Consent management
- Data localization (if required)
- Breach notification (within 72 hours)

## Audit Logging

**Logged Events:**

- All authentication attempts (success/failure)
- All data modifications (create, update, delete)
- Permission changes
- API key usage
- Export operations
- Configuration changes

**Audit Log Structure:**

```typescript
interface AuditLog {
  id: string;
  userId: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'READ';
  entity: string; // Table name
  entityId: string; // Record ID
  changes: {
    before: any;
    after: any;
  };
  ipAddress: string;
  userAgent: string;
  timestamp: Date;
}
```

**Implementation:**

```typescript
// apps/api/src/common/interceptors/audit-log.interceptor.ts
@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest();
    const method = request.method;

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const result = await next.handle().toPromise();

      await this.auditLogService.log({
        userId: request.user.id,
        action: this.mapMethodToAction(method),
        entity: this.extractEntity(request.url),
        entityId: result?.id,
        changes: { before: null, after: result },
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });

      return result;
    }

    return next.handle();
  }
}
```

## Security Best Practices

### For Developers

1. **Never commit secrets** to version control
2. **Use environment variables** for configuration
3. **Validate all inputs** on server-side
4. **Use parameterized queries** (Prisma handles this)
5. **Keep dependencies updated**
6. **Follow least privilege principle**
7. **Enable MFA** on your account
8. **Review code** for security issues
9. **Run security tests** before deployment
10. **Document security decisions**

### For Administrators

1. **Enable MFA** for all admin accounts
2. **Regular security audits**
3. **Monitor audit logs** for suspicious activity
4. **Keep software updated**
5. **Backup regularly**
6. **Restrict API keys** to minimum permissions
7. **Review user permissions** quarterly
8. **Educate users** on security
9. **Have incident response plan**
10. **Test disaster recovery**

### For End Users

1. **Use strong, unique passwords**
2. **Enable MFA**
3. **Don't share credentials**
4. **Logout when done**
5. **Report suspicious activity**
6. **Keep devices secure**
7. **Use trusted networks**
8. **Verify emails** before clicking links

## Penetration Testing

### Testing Schedule

- **Annual**: Full penetration test
- **Quarterly**: Vulnerability scan
- **Monthly**: Automated security scan
- **Continuous**: Dependency vulnerability check

### Testing Scope

- Web application
- API endpoints
- Mobile applications
- Infrastructure
- Network security
- Social engineering

### Tools

- **OWASP ZAP**: Web application scanning
- **Burp Suite**: Manual penetration testing
- **Nessus**: Vulnerability scanning
- **Metasploit**: Exploit testing
- **Snyk**: Dependency scanning

## Vulnerability Disclosure

### Responsible Disclosure Policy

We welcome security researchers to report vulnerabilities:

**Contact:**

- Email: security@hrms.com
- PGP Key: Available at https://hrms.com/.well-known/security.txt

**Process:**

1. **Report** vulnerability to security@hrms.com
2. **Acknowledge** within 24 hours
3. **Investigate** within 7 days
4. **Fix** critical issues within 30 days
5. **Notify** reporter when fixed
6. **Publicly disclose** after 90 days (coordinated)

**Rewards:**

Bug bounty program for qualifying vulnerabilities:

- **Critical**: $1,000 - $5,000
- **High**: $500 - $1,000
- **Medium**: $100 - $500
- **Low**: Recognition

## Security Incident Response

### Incident Response Plan

**Phase 1: Preparation**

- Incident response team identified
- Contact information maintained
- Playbooks documented

**Phase 2: Detection & Analysis**

- Monitor logs and alerts
- Classify incident severity
- Determine scope

**Phase 3: Containment**

- Isolate affected systems
- Preserve evidence
- Block malicious activity

**Phase 4: Eradication**

- Remove malware/backdoors
- Patch vulnerabilities
- Reset compromised credentials

**Phase 5: Recovery**

- Restore services
- Monitor for reinfection
- Validate fixes

**Phase 6: Post-Incident**

- Document lessons learned
- Update security controls
- Improve detection

### Incident Severity Levels

| Level    | Description                          | Response Time        |
| -------- | ------------------------------------ | -------------------- |
| Critical | Data breach, system compromise       | Immediate (< 1 hour) |
| High     | Service disruption, attempted breach | < 4 hours            |
| Medium   | Security policy violation            | < 24 hours           |
| Low      | Minor security issue                 | < 7 days             |

### Breach Notification

- **Internal**: Security team notified immediately
- **Management**: Within 4 hours
- **Affected Users**: Within 72 hours
- **Regulators**: As required by law (e.g., GDPR 72 hours)

---

## Security Contacts

- **Security Team**: security@hrms.com
- **Bug Bounty**: bugbounty@hrms.com
- **Compliance**: compliance@hrms.com
- **Emergency**: <maintainer-on-call-number> (24/7)

## Security Certifications

- SOC 2 Type II
- ISO 27001
- GDPR Compliant
- HIPAA Compliant (optional module)
