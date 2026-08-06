# HRMS Ultimate Enterprise - Administrator Guide

## Table of Contents

- [System Setup and Configuration](#system-setup-and-configuration)
- [Company Setup](#company-setup)
- [User Management](#user-management)
- [Role and Permission Management](#role-and-permission-management)
- [Module Configuration](#module-configuration)
- [Integration Setup](#integration-setup)
- [Webhook Configuration](#webhook-configuration)
- [API Key Management](#api-key-management)
- [Reporting and Analytics](#reporting-and-analytics)
- [System Monitoring](#system-monitoring)
- [Maintenance Tasks](#maintenance-tasks)

## System Setup and Configuration

### Initial System Setup

After deploying HRMS Ultimate Enterprise, follow these steps to configure the system:

**Step 1: Super Admin Login**

1. Access the application at https://app.hrms.com/login
2. Login with super admin credentials:
   - Email: admin@hrms.com
   - Password: (Provided during deployment)
3. Change default password immediately
4. Enable MFA for super admin account

**Step 2: System Configuration**

1. Navigate to System → Settings
2. Configure:
   - Application name
   - Default timezone
   - Default currency
   - Date format
   - Language settings

**Step 3: Email Configuration**

1. Go to System → Email Settings
2. Configure SMTP or Email Service:

   ```
   SMTP Settings:
   - Host: smtp.gmail.com
   - Port: 587
   - Username: noreply@hrms.com
   - Password: [App Password]
   - From Name: HRMS System
   - From Email: noreply@hrms.com

   OR

   SendGrid:
   - API Key: <set-sendgrid-api-key-in-secret-manager>
   - From Email: noreply@hrms.com
   ```

3. Test email configuration
4. Configure email templates

**Step 4: Storage Configuration**

1. Go to System → Storage Settings
2. Configure file storage:

   ```
   Local Storage:
   - Path: /var/uploads

   OR

   AWS S3:
   - Region: us-east-1
   - Bucket: hrms-prod-files
   - Access Key: <set-aws-access-key-id-in-secret-manager>
   - Secret Key: <set-secret-value-in-secret-manager>
   ```

**Step 5: Security Settings**

1. Go to System → Security
2. Configure:
   - Password policy (min length, complexity)
   - Session timeout (default: 15 minutes)
   - MFA requirement (optional/required)
   - IP whitelist (optional)
   - Rate limiting

## Company Setup

### Creating a New Company

**Step 1: Basic Information**

1. Navigate to Companies → Add Company
2. Fill in required details:
   - Company Name: "Acme Corporation"
   - Company Code: "ACME" (unique identifier)
   - Legal Name: "Acme Corporation Pvt. Ltd."
   - Registration Number: CIN/Business ID

**Step 2: Registration Details**

- GSTIN (India): Tax registration number
- PAN: Permanent Account Number
- CIN: Corporate Identification Number
- TAN: Tax Deduction Account Number

**Step 3: Contact Information**

- Email: info@acme.com
- Phone: +1-234-567-8900
- Website: https://acme.com
- Registered Address: Complete address

**Step 4: Configuration**

- Fiscal Year Start: April (Month 4)
- Timezone: Asia/Kolkata
- Currency: INR
- Date Format: DD/MM/YYYY
- Week Start Day: Monday

**Step 5: Company Logo**

- Upload company logo (PNG/JPG)
- Recommended size: 200x200 px
- Max file size: 2 MB

### Company Hierarchy (Multi-Entity)

For organizations with multiple entities:

1. Go to Companies → Company Hierarchy
2. Create parent company first
3. Add child companies:
   - Select parent company
   - Child companies inherit some settings
   - Maintain separate employee records

**Example:**

```
Acme Holdings (Parent)
├── Acme US (Child)
├── Acme UK (Child)
└── Acme India (Child)
```

### Organization Structure

**Departments:**

1. Go to Organization → Departments
2. Click "Add Department"
3. Fill details:
   - Name: "Engineering"
   - Code: "ENG"
   - Description: "Software development team"
   - Parent Department: (for hierarchy)
   - Department Head: Select employee

**Designations:**

1. Go to Organization → Designations
2. Click "Add Designation"
3. Enter:
   - Name: "Software Engineer"
   - Code: "SE"
   - Level: Junior/Mid/Senior
   - Department: Engineering

**Grades:**

1. Go to Organization → Grades
2. Create grade structure:
   - Grade 1: Entry Level
   - Grade 2: Associate
   - Grade 3: Senior
   - Grade 4: Lead
   - Grade 5: Manager

**Locations:**

1. Go to Organization → Locations
2. Add office locations:
   - Name: "Head Office"
   - Address: Complete address
   - Coordinates: Latitude, Longitude (for geo-fencing)
   - Is Head Office: Yes/No

**Cost Centers:**

1. Go to Organization → Cost Centers
2. Add cost centers for accounting:
   - Code: "CC001"
   - Name: "Engineering"
   - Description: "Development costs"

## User Management

### Creating Users

**Step 1: Add User**

1. Navigate to Users → Add User
2. Enter user details:
   - Email: user@company.com (unique)
   - First Name: John
   - Last Name: Doe
   - Role: Select role (HR Admin, Manager, Employee)

**Step 2: Set Permissions**

1. Assign role (determines permissions)
2. Or set custom permissions if needed

**Step 3: Send Invitation**

1. Click "Send Invitation"
2. User receives email with:
   - Login link
   - Temporary password
   - Instructions to set new password

### Linking Users to Employees

1. Go to Employees → Employee List
2. Select employee
3. Click "Link User Account"
4. Search and select user
5. Employee can now login with their user account

### Bulk User Import

For importing multiple users:

1. Go to Users → Import Users
2. Download CSV template
3. Fill in user details:
   ```csv
   email,firstName,lastName,role
   john@company.com,John,Doe,employee
   jane@company.com,Jane,Smith,manager
   ```
4. Upload CSV file
5. Review and confirm
6. System sends invitations to all users

### Managing User Status

**Activate/Deactivate User:**

1. Go to Users → User List
2. Select user
3. Click "Actions" → "Deactivate"
4. Deactivated users cannot login

**Delete User:**

1. Only deactivate users unless absolutely necessary
2. Deleting removes all user data permanently
3. Go to Users → Select user → Delete
4. Confirm deletion

### Password Reset

**Admin-initiated Reset:**

1. Go to Users → User List
2. Select user
3. Click "Reset Password"
4. User receives password reset email

**Policy:**

- Passwords expire after 90 days (configurable)
- Users must change password on first login
- Password history: Cannot reuse last 5 passwords

## Role and Permission Management

### Default Roles

System comes with pre-configured roles:

| Role          | Permissions                           | Use Case               |
| ------------- | ------------------------------------- | ---------------------- |
| Super Admin   | All system permissions                | Platform administrator |
| Company Admin | All company-scoped permissions        | Company administrator  |
| HR Admin      | HR modules (employees, payroll, etc.) | HR team                |
| Manager       | Team management, approvals            | People managers        |
| Employee      | Self-service only                     | Regular employees      |

### Creating Custom Roles

1. Go to Roles → Add Role
2. Enter role details:
   - Name: "Payroll Specialist"
   - Code: "PAYROLL_SPEC"
   - Description: "Can manage payroll"

3. Assign permissions:
   - Select modules: Payroll, Employees
   - Select actions: Read, Create, Update
   - Example permissions:
     - employees:read
     - employees:update
     - payroll:read
     - payroll:create
     - payroll:update
     - payroll:process

4. Save role

### Permission Matrix

Permissions follow the pattern: `module:action`

**Actions:**

- `create`: Create new records
- `read`: View records
- `update`: Modify records
- `delete`: Delete records
- `approve`: Approve requests
- `process`: Process workflows (e.g., payroll)

**Example Permissions:**

```
employees:create
employees:read
employees:update
employees:delete
leaves:read
leaves:approve
payroll:read
payroll:process
attendance:read
attendance:update
```

### Assigning Roles to Users

1. Go to Users → User List
2. Select user
3. Click "Edit"
4. Change role in dropdown
5. Save changes

## Module Configuration

### Attendance Settings

1. Go to Modules → Attendance → Settings

**Work Schedule:**

- Working Days: Monday - Friday
- Work Hours: 9:00 AM - 6:00 PM
- Break Time: 1 hour
- Grace Period: 15 minutes

**Geo-Fencing:**

- Enable location-based check-in
- Add office locations with radius
- Radius: 100 meters (configurable)

**Late Arrival:**

- Late after: 9:15 AM (grace period)
- Auto-generate late arrival report
- Notify manager: Yes

**Overtime:**

- Overtime after: 8 hours
- Overtime rate: 1.5x hourly rate
- Requires approval: Yes

### Leave Settings

1. Go to Modules → Leave → Settings

**Leave Types:**

Create leave types with:

- Name: Annual Leave
- Code: AL
- Max Days: 20 per year
- Carry Forward: 5 days
- Encashment: Allowed
- Applicable to: All employees

**Leave Policy:**

- Probation period: No leave during first 3 months
- Half day allowed: Yes
- Minimum notice: 1 day (casual), 7 days (annual)
- Max consecutive days: 30
- Require medical certificate: Sick leave > 2 days

**Leave Approval:**

- Approval workflow: Manager → HR (for > 5 days)
- Auto-approve: Casual leave (< 2 days)
- Blackout dates: Year-end close (Dec 25 - Jan 5)

### Payroll Settings

1. Go to Modules → Payroll → Settings

**Payroll Cycle:**

- Frequency: Monthly
- Cut-off date: Last day of month
- Payment date: 1st of next month
- Payslip generation: Auto on payment date

**Salary Components:**

Create components:

- Basic Salary: 40% of CTC
- HRA: 40% of Basic
- Special Allowance: Remaining
- PF: 12% of Basic (Employee + Employer)
- Professional Tax: As per state law
- Income Tax: As per slab

**Tax Settings:**

- Financial Year: April - March
- Tax Regime: Old/New
- Standard Deduction: ₹50,000
- HRA Exemption: Calculate automatically

### Performance Settings

1. Go to Modules → Performance → Settings

**Review Cycle:**

- Frequency: Annual / Half-yearly / Quarterly
- Review period: April - March
- Self-assessment deadline: 15 days before cycle end
- Manager review deadline: 30 days before cycle end

**Rating Scale:**

- 1: Needs Improvement
- 2: Meets Expectations
- 3: Exceeds Expectations
- 4: Outstanding
- 5: Exceptional

**Goal Settings:**

- Min goals per employee: 3
- Max goals per employee: 10
- Goal types: Individual, Team, Organizational

## Integration Setup

### Third-party Integrations

Available integrations:

**Slack:**

1. Go to Integrations → Slack
2. Click "Connect to Slack"
3. Authorize HRMS app
4. Configure notifications:
   - Leave approvals
   - New hires
   - Birthdays
   - Work anniversaries

**Microsoft Teams:**

1. Go to Integrations → Microsoft Teams
2. Click "Connect"
3. Sign in with Microsoft account
4. Select channels for notifications

**Google Workspace:**

1. Go to Integrations → Google Workspace
2. Connect with OAuth
3. Configure:
   - Calendar sync
   - Email integration
   - Drive storage

**Zoom:**

1. Go to Integrations → Zoom
2. Enter API credentials
3. Enable features:
   - Interview scheduling
   - Online training sessions

**SSO (Single Sign-On):**

**SAML Setup:**

1. Go to Integrations → SSO → SAML
2. Enter Identity Provider details:
   - Entity ID
   - SSO URL
   - Certificate
3. Download HRMS metadata
4. Configure in your IdP (Okta, Azure AD)
5. Test SSO connection

**OAuth Setup:**

1. Go to Integrations → SSO → OAuth
2. Select provider (Google, Microsoft)
3. Enter Client ID and Secret
4. Configure callback URL
5. Test authentication

### Payroll Integrations

**QuickBooks:**

1. Go to Integrations → QuickBooks
2. Connect with OAuth
3. Map accounts:
   - Salary expense account
   - Tax liability account
   - Employee benefits account
4. Enable auto-sync

**SAP SuccessFactors:**

1. Go to Integrations → SAP SF
2. Enter connection details
3. Configure data mapping
4. Set sync schedule (daily/weekly)

## Webhook Configuration

Webhooks allow real-time notifications to external systems.

### Creating Webhook

1. Go to Integrations → Webhooks
2. Click "Add Webhook"
3. Enter details:
   - Name: "Slack Notifications"
   - URL: https://hooks.slack.com/services/xxx
   - Events to subscribe:
     - employee.created
     - employee.updated
     - leave.approved
     - attendance.marked
   - Secret: Generate secure secret
4. Save webhook

### Webhook Events

Available events:

```
employee.created
employee.updated
employee.deleted
attendance.marked
leave.created
leave.approved
leave.rejected
payroll.processed
offer.accepted
resignation.submitted
```

### Testing Webhooks

1. Go to Webhooks → Select webhook
2. Click "Test"
3. System sends test payload
4. Verify receipt at your endpoint

### Webhook Logs

View webhook delivery logs:

1. Go to Webhooks → Logs
2. Filter by:
   - Endpoint
   - Event type
   - Status (success/failed)
   - Date range
3. Retry failed deliveries

## API Key Management

### Creating API Keys

For programmatic access:

1. Go to Integrations → API Keys
2. Click "Generate API Key"
3. Enter details:
   - Name: "Payroll Integration"
   - Permissions:
     - employees:read
     - payroll:write
   - Expiration: 1 year / Never
4. Copy and save API key and secret securely
5. **Important**: Secret is shown only once

### API Key Permissions

Assign granular permissions:

- Read-only: employees:read, attendance:read
- Write access: payroll:write, leaves:write
- Admin access: All permissions

### Revoking API Keys

1. Go to Integrations → API Keys
2. Select key
3. Click "Revoke"
4. Key becomes invalid immediately

### Rotating API Keys

Best practice: Rotate keys annually

1. Generate new API key
2. Update consuming applications
3. Verify new key works
4. Revoke old key

## Reporting and Analytics

### Pre-built Reports

Access standard reports:

1. Go to Reports → Standard Reports
2. Available reports:
   - **Headcount Report**: Employee count by department/location
   - **Attendance Report**: Monthly attendance summary
   - **Leave Report**: Leave taken vs. balance
   - **Payroll Report**: Salary disbursement summary
   - **Turnover Report**: Attrition analysis
   - **Recruitment Report**: Hiring funnel metrics

### Custom Reports

Create custom reports:

1. Go to Reports → Custom Reports
2. Click "Create Report"
3. Select:
   - Report Type: Employee/Attendance/Leave/Payroll
   - Filters:
     - Department: Engineering
     - Date Range: Last 3 months
     - Employment Type: Full-time
   - Columns to include
   - Grouping: By Department/Location
   - Sort order
4. Preview report
5. Save and name report

### Scheduling Reports

Auto-generate and email reports:

1. Open saved report
2. Click "Schedule"
3. Configure:
   - Frequency: Daily/Weekly/Monthly
   - Day: Monday (for weekly)
   - Time: 9:00 AM
   - Email to: hr@company.com, cfo@company.com
   - Format: PDF/Excel/CSV
4. Save schedule

### Dashboards

Create custom dashboards:

1. Go to Analytics → Dashboards
2. Click "New Dashboard"
3. Add widgets:
   - Employee headcount (chart)
   - Attendance trend (line graph)
   - Leave requests (pending count)
   - Turnover rate (KPI)
   - Recruitment pipeline (funnel)
4. Arrange widgets
5. Share with users/roles

### Data Export

Export data for analysis:

1. Go to Data → Export
2. Select module: Employees
3. Choose fields
4. Apply filters
5. Select format: CSV/Excel
6. Download file

**Bulk Operations:**

- Export all employees
- Export attendance (date range)
- Export payroll (monthly)

## System Monitoring

### Health Dashboard

Monitor system health:

1. Go to System → Health
2. View metrics:
   - **API Response Time**: < 200ms (healthy)
   - **Database Connection**: Active
   - **Redis Connection**: Active
   - **Disk Usage**: 45% used
   - **Memory Usage**: 60% used
   - **Active Users**: 250 concurrent

### Performance Metrics

1. Go to System → Performance
2. Track:
   - Request rate (RPS)
   - Error rate
   - Cache hit rate
   - Database query time
   - Background job queue

### Audit Logs

View all system activities:

1. Go to System → Audit Logs
2. Filter by:
   - User
   - Action (CREATE/UPDATE/DELETE)
   - Entity (Employee/Leave/Payroll)
   - Date range
3. Export for compliance

### Error Logs

Monitor application errors:

1. Go to System → Error Logs
2. View recent errors
3. Filter by:
   - Severity (Critical/Error/Warning)
   - Module
   - Date
4. Investigate and resolve

## Maintenance Tasks

### Daily Tasks

- [ ] Review system health dashboard
- [ ] Check error logs for critical issues
- [ ] Verify backup completion
- [ ] Monitor active user sessions

### Weekly Tasks

- [ ] Review pending approvals
- [ ] Check storage usage
- [ ] Verify email deliverability
- [ ] Review webhook logs
- [ ] Check API key usage

### Monthly Tasks

- [ ] Generate monthly reports
- [ ] Review user access (deactivate leavers)
- [ ] Verify data backups
- [ ] Update company holidays
- [ ] Review and update permissions
- [ ] Check for system updates

### Quarterly Tasks

- [ ] Conduct security audit
- [ ] Review integrations
- [ ] Update leave balances
- [ ] Archive old records
- [ ] Performance review cycle
- [ ] Rotate API keys
- [ ] User access review
- [ ] Disaster recovery test

### Annual Tasks

- [ ] Update tax configurations
- [ ] Renew SSL certificates
- [ ] Review all policies
- [ ] Full security audit
- [ ] Update company structure
- [ ] Archive annual data
- [ ] License renewal

### Database Maintenance

**Backup:**

```bash
# Automated daily backups
# Configured in cron: 2 AM daily
# Retention: 30 days local, 1 year cloud
```

**Cleanup:**

1. Archive old records (> 3 years)
2. Delete audit logs (> 90 days)
3. Remove expired sessions
4. Clear temporary files

**Optimization:**

1. Run VACUUM (PostgreSQL)
2. Update statistics
3. Rebuild indexes
4. Check slow queries

### System Updates

**Before Updating:**

1. Review release notes
2. Backup database
3. Test in staging environment
4. Schedule maintenance window
5. Notify users

**Update Process:**

1. Put system in maintenance mode
2. Pull latest code
3. Run database migrations
4. Update dependencies
5. Restart services
6. Verify functionality
7. Monitor for errors
8. Remove maintenance mode

**Rollback Plan:**

1. Keep previous version backup
2. Document rollback steps
3. Test rollback in staging
4. Execute if update fails

---

## Best Practices

### Security

- Enable MFA for all admins
- Regular access reviews
- Rotate credentials quarterly
- Monitor audit logs
- Keep system updated

### Data Management

- Regular backups
- Data retention policies
- Archive old records
- Validate data quality
- Document changes

### User Management

- Deactivate leavers immediately
- Regular permission reviews
- Strong password policy
- Monitor suspicious activity

### Performance

- Monitor system metrics
- Optimize slow queries
- Clear cache periodically
- Archive old data
- Scale resources as needed

## Support and Resources

**Technical Support:**

- Email: admin-support@hrms.com
- Phone: <maintainer-on-call-number> (24/7)
- Priority: Critical issues < 1 hour

**Documentation:**

- Admin Portal: https://admin.hrms.com/docs
- API Docs: https://api.hrms.com/docs
- Knowledge Base: https://kb.hrms.com

**Training:**

- Admin Training: Monthly webinars
- Video Tutorials: YouTube channel
- Certification: HRMS Admin Certification

---

**System Administrator Checklist**

Daily:

- [ ] Check system health
- [ ] Review errors
- [ ] Monitor backups

Weekly:

- [ ] Review pending items
- [ ] Check storage
- [ ] Verify integrations

Monthly:

- [ ] User access review
- [ ] Generate reports
- [ ] Update configurations

**For immediate assistance, contact the support team.**
