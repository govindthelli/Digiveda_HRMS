# Scheduler Service - Automated Tasks Implementation

## Overview

The Scheduler Service runs automated cron jobs for HR operations, including birthday wishes, probation reminders, contract expiry alerts, and attendance regularization reminders.

## Implementation Status

✅ **All 4 TODOs Completed** - Integrated with EmailService

---

## Automated Jobs

### 1. Birthday Notifications

**Schedule:** Daily at 09:00 AM
**Cron:** `0 9 * * *`

**Function:**

- Finds employees with birthdays today
- Sends birthday wishes via email template
- Falls back to personal email if work email unavailable

**Implementation:**

```typescript
@Cron('0 9 * * *')
async handleBirthdayNotifications() {
  const todayBirthdays = await this.prisma.employee.findMany({
    where: {
      dateOfBirth: { /* matches today's month & day */ },
      isActive: true
    }
  });

  for (const employee of todayBirthdays) {
    const emailTo = employee.workEmail || employee.personalEmail;
    await this.emailService.sendTemplateEmail(
      EmailTemplateType.BIRTHDAY_WISH,
      emailTo,
      {
        name: `${employee.firstName} ${employee.lastName}`,
        firstName: employee.firstName,
      }
    );
  }
}
```

**Email Template:** `birthday-wish.hbs`
**Recipients:** Individual employees
**Template Variables:**

- `name` - Full name
- `firstName` - First name for personalization

---

### 2. Probation End Reminders

**Schedule:** Daily at 10:00 AM
**Cron:** `0 10 * * *`

**Function:**

- Finds employees with probation ending in 7 days
- Sends consolidated reminder to HR team
- Helps HR prepare for confirmation process

**Implementation:**

```typescript
@Cron('0 10 * * *')
async handleProbationEndReminders() {
  const sevenDaysFromNow = new Date();
  sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

  const probationEndingSoon = await this.prisma.employee.findMany({
    where: {
      status: 'PROBATION',
      probationEndDate: { /* exactly 7 days from now */ }
    }
  });

  // Get HR team
  const hrUsers = await this.prisma.user.findMany({
    where: {
      role: { code: { in: ['HR_ADMIN', 'SUPER_ADMIN'] } },
      isActive: true
    },
    include: { employee: true }
  });

  const hrEmails = hrUsers.map(u => u.employee?.workEmail || u.email);

  await this.emailService.sendTemplateEmail(
    EmailTemplateType.SYSTEM_NOTIFICATION,
    hrEmails,
    {
      subject: 'Probation Periods Ending Soon',
      message: `${probationEndingSoon.length} employee(s) have probation ending in 7 days`,
      employees: probationEndingSoon.map(e => ({
        name: `${e.firstName} ${e.lastName}`,
        code: e.employeeCode,
        endDate: e.probationEndDate,
      })),
    }
  );
}
```

**Email Template:** `system-notification.hbs`
**Recipients:** HR Admins & Super Admins
**Template Variables:**

- `subject` - Email subject
- `message` - Summary message
- `employees` - Array of { name, code, endDate }

---

### 3. Contract Expiry Alerts

**Schedule:** Daily at 10:00 AM
**Cron:** `0 10 * * *`

**Function:**

- Finds contract employees with contracts expiring in 30 days
- Sends consolidated alert to HR team
- Helps HR plan renewals or replacement hiring

**Implementation:**

```typescript
@Cron('0 10 * * *')
async handleContractExpiryAlerts() {
  const thirtyDaysFromNow = new Date();
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

  const contractsExpiringSoon = await this.prisma.employee.findMany({
    where: {
      employmentType: 'CONTRACT',
      status: 'ACTIVE',
      contractEndDate: { /* exactly 30 days from now */ }
    }
  });

  // Get HR team and send notification
  // (similar to probation reminders)
}
```

**Email Template:** `system-notification.hbs`
**Recipients:** HR Admins & Super Admins
**Template Variables:**

- `subject` - 'Contract Agreements Expiring Soon'
- `message` - Count of expiring contracts
- `employees` - Array of { name, code, endDate }

---

### 4. Attendance Regularization Reminders

**Schedule:** Every Monday at 3:00 PM
**Cron:** `0 15 * * 1`

**Function:**

- Finds all pending attendance regularizations
- Groups by employee
- Sends reminders to employee + manager
- Encourages timely approval/action

**Implementation:**

```typescript
@Cron('0 15 * * 1')
async handleAttendanceRegularizationReminders() {
  const pendingRegularizations = await this.prisma.regularization.findMany({
    where: { status: 'PENDING' },
    include: { employee: true, attendance: true }
  });

  // Group by employee
  const employeeRegularizations = new Map();
  for (const reg of pendingRegularizations) {
    if (!employeeRegularizations.has(reg.employeeId)) {
      employeeRegularizations.set(reg.employeeId, []);
    }
    employeeRegularizations.get(reg.employeeId).push(reg);
  }

  // Send reminders
  for (const [employeeId, regularizations] of employeeRegularizations) {
    const employee = regularizations[0].employee;
    const recipients = [];

    // Add employee email
    if (employee.workEmail) recipients.push(employee.workEmail);

    // Add manager email
    if (employee.reportingManagerId) {
      const manager = await this.prisma.employee.findUnique({
        where: { id: employee.reportingManagerId }
      });
      if (manager?.workEmail) recipients.push(manager.workEmail);
    }

    await this.emailService.sendTemplateEmail(
      EmailTemplateType.SYSTEM_NOTIFICATION,
      recipients,
      {
        subject: 'Pending Attendance Regularizations',
        message: `${employee.firstName} ${employee.lastName} has ${regularizations.length} pending regularization(s)`,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        count: regularizations.length,
        regularizations: regularizations.map(r => ({
          date: r.date,
          type: r.type,
        })),
      }
    );
  }
}
```

**Email Template:** `system-notification.hbs`
**Recipients:** Employee + Reporting Manager
**Template Variables:**

- `subject` - 'Pending Attendance Regularizations'
- `message` - Summary
- `employeeName` - Employee name
- `count` - Number of pending items
- `regularizations` - Array of { date, type }

---

## Additional Automated Jobs (Already Implemented)

### 5. Daily Attendance Auto-Close

**Schedule:** Midnight (00:00)
**Cron:** `EVERY_DAY_AT_MIDNIGHT`
**Function:** Auto-closes previous day's open attendance records

### 6. Leave Balance Accrual

**Schedule:** 1st day of every month at 1:00 AM
**Cron:** `0 1 1 * *`
**Function:** Accrues monthly leave balances for employees

### 7. Comp-Off Expiry Processing

**Schedule:** Daily at 2:00 AM
**Cron:** `0 2 * * *`
**Function:** Marks expired comp-offs as EXPIRED

### 8. Scheduled Reports Generation

**Schedule:** Daily at 4:00 AM
**Cron:** `0 4 * * *`
**Function:** Generates and emails scheduled reports

---

## Dependencies

### EmailService Integration

```typescript
constructor(
  private readonly prisma: PrismaService,
  private readonly emailService: EmailService,
) {}
```

**Module Import:**

```typescript
// scheduler.module.ts
imports: [
  ScheduleModule.forRoot(),
  PrismaModule,
  EmailModule, // ✅ Added
];
```

---

## Email Templates Required

The following Handlebars templates should exist in `src/modules/email/templates/`:

1. **birthday-wish.hbs**

   ```handlebars
   <h2>Happy Birthday {{firstName}}! 🎉</h2>
   <p>Dear {{name}},</p>
   <p>Wishing you a wonderful birthday filled with joy and happiness!</p>
   <p>Best regards,<br />HRMS Team</p>
   ```

2. **system-notification.hbs**

   ```handlebars
   <h2>{{subject}}</h2>
   <p>{{message}}</p>

   {{#if employees}}
     <table>
       <thead>
         <tr>
           <th>Employee</th>
           <th>Code</th>
           <th>Date</th>
         </tr>
       </thead>
       <tbody>
         {{#each employees}}
           <tr>
             <td>{{this.name}}</td>
             <td>{{this.code}}</td>
             <td>{{formatDate this.endDate}}</td>
           </tr>
         {{/each}}
       </tbody>
     </table>
   {{/if}}
   ```

---

## Error Handling

All cron jobs include comprehensive error handling:

1. **Try-Catch Blocks:** All jobs wrapped in try-catch
2. **Individual Error Logging:** Failed emails logged but don't stop batch processing
3. **Graceful Degradation:** Missing emails result in warnings, not failures
4. **Error Context:** Employee names/IDs logged with errors for debugging

**Example:**

```typescript
try {
  await this.emailService.sendTemplateEmail(...);
  this.logger.log('Birthday email sent to...');
} catch (error) {
  this.logger.error('Failed to send birthday email', error);
  // Continue processing other employees
}
```

---

## Configuration

### Email Service Configuration

```env
# Email SMTP Configuration
EMAIL_SMTP_HOST=smtp.gmail.com
EMAIL_SMTP_PORT=587
EMAIL_SMTP_SECURE=false
EMAIL_SMTP_USER=your-email@gmail.com
EMAIL_SMTP_PASS=your-app-password

# Email From Details
EMAIL_FROM_NAME=HRMS System
EMAIL_FROM_EMAIL=noreply@hrms.com

# Email Queue
EMAIL_ENABLE_QUEUE=true
EMAIL_MAX_RETRY_ATTEMPTS=3
```

### Scheduler Configuration

Cron schedules are hardcoded in decorators. To customize:

```typescript
// Change birthday time from 9 AM to 8 AM
@Cron('0 8 * * *')  // Changed from '0 9 * * *'
async handleBirthdayNotifications() { ... }
```

---

## Testing

### Manual Testing

```typescript
// Trigger birthday notifications manually
POST /scheduler/trigger/birthday-notifications

// Check email queue status
GET /email/queue-status

// Retry failed email
POST /email/retry/:jobId
```

### Integration Tests

```typescript
describe('SchedulerService', () => {
  it('should send birthday emails to employees', async () => {
    // Create test employee with today's birthday
    const employee = await prisma.employee.create({
      data: {
        dateOfBirth: new Date(),
        workEmail: 'test@example.com',
        ...
      }
    });

    // Trigger job
    await schedulerService.handleBirthdayNotifications();

    // Verify email sent
    expect(emailService.queueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'test@example.com',
        template: EmailTemplateType.BIRTHDAY_WISH
      })
    );
  });
});
```

---

## Monitoring

### Logs

All jobs log:

- Start time
- Processing details (employees found, emails sent)
- Completion summary
- Errors with stack traces

**Example Log Output:**

```
[SchedulerService] Starting birthday notifications job
[SchedulerService] Birthday email sent to John Doe (john.doe@company.com)
[SchedulerService] Birthday email sent to Jane Smith (jane.smith@company.com)
[SchedulerService] Birthday notifications completed. Found 2 birthdays today
```

### Metrics (Future Enhancement)

Consider adding metrics for:

- Job execution time
- Success/failure rates
- Email delivery rates
- Queue size monitoring

---

## Troubleshooting

### Birthday Emails Not Sending

**Check:**

1. Employees have `dateOfBirth` set
2. Employees have `workEmail` or `personalEmail`
3. Email service configured correctly
4. SMTP credentials valid

### HR Team Not Receiving Alerts

**Check:**

1. Users have role code 'HR_ADMIN' or 'SUPER_ADMIN'
2. Users are marked `isActive = true`
3. Users have employee records with `workEmail`
4. Email templates exist and are valid

### Regularization Reminders Not Sending

**Check:**

1. Regularizations exist with `status = 'PENDING'`
2. Employees have `workEmail` set
3. Reporting manager relationship exists
4. Cron job running (check logs on Mondays at 3 PM)

---

## Future Enhancements

1. **Notification Preferences**
   - Allow employees to opt-out of birthday emails
   - Configure notification channels (email, SMS, in-app)

2. **Customizable Schedules**
   - Move cron schedules to database
   - Allow admin to configure job times via UI

3. **Analytics Dashboard**
   - Track email delivery rates
   - Monitor job performance
   - View failed job logs

4. **Advanced Templates**
   - Rich HTML templates with company branding
   - Multi-language support
   - Dynamic content based on employee data

5. **Retry Logic**
   - Automatic retries with exponential backoff
   - Dead letter queue for permanently failed jobs

---

## Files Modified

1. **scheduler.service.ts** - Implemented all 4 TODOs
2. **scheduler.module.ts** - Added EmailModule import

---

## Status

✅ **All TODOs Completed**

- ✅ Birthday wishes integration
- ✅ Probation reminders to HR
- ✅ Contract expiry alerts to HR
- ✅ Attendance regularization reminders

**Ready for Production** 🚀
