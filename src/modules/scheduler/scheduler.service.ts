import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PayrollCycleType, RequestStatus, ReviewCycleType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { EmailTemplateType } from '../email/interfaces/email.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { ComplianceService } from '../compliance/compliance.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import { CandidatesService } from '../candidates/candidates.service';
import { BiometricService } from '../biometric/biometric.service';
import { AttendanceService } from '../attendance/attendance.service';
import { WfhRequestsService } from '../wfh-requests/wfh-requests.service';
import { CompensatoryOffService } from '../compensatory-off/compensatory-off.service';
import { LeavesService } from '../leaves/leaves.service';
import { CertificationsService } from '../certifications/certifications.service';
import { RecognitionService } from '../recognition/recognition.service';
import { ShiftsService } from '../shifts/shifts.service';
import { InterviewsService } from '../interviews/interviews.service';
import {
  addCivilDays,
  civilDateAsUtc,
  companyCivilDate,
  sameMonthDay,
  storedCivilDate,
} from './scheduled-email-calendar';
import { OffersService } from '../offers/offers.service';
import { IntegrationsService } from '../integrations/integrations.service';

/**
 * Wall-clock time zone for date-boundary-sensitive crons (fiscal-year resets,
 * monthly payroll/accruals, quarterly review cycles). Without an explicit zone,
 * @nestjs/schedule fires in the host's local/UTC time, so "1st of the month at
 * 01:00" or "Apr 1 fiscal-year start" can land on the wrong calendar day.
 * Overridable via SCHEDULER_TIMEZONE; defaults to the business' primary zone.
 */
const SCHEDULER_TIMEZONE = process.env.SCHEDULER_TIMEZONE?.trim() || 'Asia/Kolkata';

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly notificationsService: NotificationsService,
    private readonly complianceService: ComplianceService,
    private readonly auditLogsService: AuditLogsService,
    private readonly distributedJobLockService: DistributedJobLockService,
    private readonly candidatesService: CandidatesService,
    private readonly biometricService: BiometricService,
    private readonly attendanceService: AttendanceService,
    private readonly wfhRequestsService: WfhRequestsService,
    private readonly compensatoryOffService: CompensatoryOffService,
    private readonly leavesService: LeavesService,
    private readonly certificationsService: CertificationsService,
    private readonly recognitionService: RecognitionService,
    private readonly shiftsService: ShiftsService,
    private readonly offersService: OffersService,
    private readonly integrationsService: IntegrationsService,
    private readonly interviewsService: InterviewsService
  ) {}

  private async runScheduledJob(jobName: string, callback: () => Promise<void>, ttlMs: number) {
    if (!shouldRunBackgroundJob(this.logger, jobName)) {
      return;
    }

    await this.distributedJobLockService.runExclusive(jobName, callback, ttlMs);
  }

  /**
   * Resolve active HR/admin users that belong to a SINGLE company. These cron
   * jobs run with no tenant context, so HR recipients must be scoped to the
   * affected company explicitly — otherwise one tenant's HR would receive other
   * tenants' employee data. A user is considered in-company if either the user's
   * own companyId or their employee's companyId matches.
   */
  private async resolveCompanyHrUsers(companyId: string) {
    return (
      (await this.prisma.user.findMany({
        where: {
          role: {
            code: { in: ['HR_ADMIN', 'SUPER_ADMIN'] },
          },
          isActive: true,
          OR: [{ companyId }, { employee: { companyId } }],
        },
        include: {
          employee: {
            select: {
              id: true,
              workEmail: true,
              mobileWork: true,
            },
          },
        },
      })) || []
    );
  }

  /**
   * Sends one scheduled email unless this company, event, subject, and business date
   * already has a provider-accepted marker. The advisory lock is taken before that
   * read and held until the marker is inserted. A timeout after the provider accepted
   * the message is not distinguishable from a failure, so the marker is not written
   * and a later retry can send a second copy.
   */
  private async claimAndSendScheduledEmail(input: {
    companyId: string;
    eventKey: string;
    subjectId: string;
    businessDate: string;
    send: () => Promise<{ success?: boolean; error?: string } | void>;
  }): Promise<'sent' | 'failed' | 'skipped'> {
    const businessDate = civilDateAsUtc(input.businessDate);
    const lockKey = `${input.companyId}:${input.eventKey}:${input.subjectId}:${input.businessDate}`;
    try {
      return await this.prisma.$transaction(
        async tx => {
          await tx.$executeRaw`SELECT set_config('app.tenant_bypass', 'on', true)`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
          const existing = await tx.scheduledEmailDelivery.findUnique({
            where: {
              companyId_eventKey_subjectId_businessDate: {
                companyId: input.companyId,
                eventKey: input.eventKey,
                subjectId: input.subjectId,
                businessDate,
              },
            },
          });
          if (existing) {
            return 'skipped' as const;
          }
          let result: { success?: boolean; error?: string } | void;
          try {
            result = await input.send();
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const uncertain = /timeout|timed out|ECONNRESET|ECONNABORTED|ETIMEDOUT|socket hang up/i.test(
              message
            );
            this.logger.error(
              uncertain
                ? `Scheduled email ${input.eventKey} for ${input.subjectId} ended without confirmation. It was not marked sent. A retry may duplicate a message the provider already accepted. ${message}`
                : `Scheduled email ${input.eventKey} for ${input.subjectId} failed before acceptance: ${message}`
            );
            return 'failed' as const;
          }
          if (!result?.success) {
            this.logger.error(
              `Scheduled email ${input.eventKey} for ${input.subjectId} was not accepted by the provider${
                result?.error ? `: ${result.error}` : ''
              }`
            );
            return 'failed' as const;
          }
          await tx.scheduledEmailDelivery.create({
            data: {
              companyId: input.companyId,
              eventKey: input.eventKey,
              subjectId: input.subjectId,
              businessDate,
              sentAt: new Date(),
            },
          });
          this.logger.log(
            `Scheduled email ${input.eventKey} for ${input.subjectId} was accepted by the provider for ${input.businessDate}`
          );
          return 'sent' as const;
        },
        { timeout: 30_000 }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Scheduled email ${input.eventKey} for ${input.subjectId} could not be completed: ${message}`
      );
      return 'failed';
    }
  }

  /** Company-scoped HR email recipients. */
  private async resolveCompanyHrEmails(companyId: string): Promise<string[]> {
    const hrUsers = await this.resolveCompanyHrUsers(companyId);
    return hrUsers.map(user => user.employee?.workEmail || user.email).filter(Boolean) as string[];
  }

  /** Company-scoped HR email + SMS recipients. */
  private async resolveCompanyHrContacts(
    companyId: string
  ): Promise<{ emails: string[]; phones: string[] }> {
    const hrUsers = await this.resolveCompanyHrUsers(companyId);
    const emails = hrUsers
      .map(user => user.employee?.workEmail || user.email)
      .filter(Boolean) as string[];
    const phones = hrUsers.map(user => user.employee?.mobileWork).filter(Boolean) as string[];
    return { emails, phones };
  }

  /**
   * Durable email outbox processor
   * Runs every minute and drains pending queued emails with retry semantics
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async handleGoogleCalendarSync() {
    await this.runScheduledJob(
      'handleGoogleCalendarSync',
      async () => {
        const result = await this.interviewsService.dispatchDueCalendarJobs();
        if (result.considered > 0) {
          this.logger.log(
            `Google calendar sync considered=${result.considered} synced=${result.synced} failed=${result.failed}`
          );
        }
      },
      15 * 60 * 1000
    );
  }

  @Cron('15 * * * *', { timeZone: SCHEDULER_TIMEZONE })
  async handleInterviewReminders() {
    await this.runScheduledJob(
      'handleInterviewReminders',
      async () => {
        const result = await this.interviewsService.dispatchDueReminders();
        if (result.sent > 0) {
          this.logger.log(`Interview reminders sent=${result.sent}`);
        }
      },
      30 * 60 * 1000
    );
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleQueuedEmails() {
    await this.runScheduledJob(
      'handleQueuedEmails',
      async () => {
        try {
          const result = await this.emailService.processPendingQueue(25, {
            rebuildOfferAttachment: offerId => this.offersService.rebuildOfferLetterAttachment(offerId),
          });
          if (result.processed > 0) {
            this.logger.log(
              `Email outbox processed=${result.processed} sent=${result.sent} retried=${result.retried} failed=${result.failed}`
            );
          }
        } catch (error) {
          this.logger.error('Error processing durable email outbox', error);
        }
      },
      15 * 60 * 1000
    );
  }

  /**
   * Weekly rotating-shift execution.
   * Applies configured EmployeeShift.rotationPattern slots so rotating shifts
   * actually advance week-to-week (runs Mondays at 00:15).
   */
  @Cron('15 0 * * 1')
  async handleShiftRotations() {
    await this.runScheduledJob(
      'handleShiftRotations',
      async () => {
        try {
          const result = await this.shiftsService.applyShiftRotations();
          if (result.rotated > 0) {
            this.logger.log(
              `Shift rotation applied: evaluated=${result.evaluated} rotated=${result.rotated}`
            );
          }
        } catch (error) {
          this.logger.error('Error applying shift rotations', error);
        }
      },
      30 * 60 * 1000
    );
  }

  /**
   * Daily offer-expiry sweep.
   * Bulk-marks SENT offers whose validity has lapsed as EXPIRED so expiry is
   * enforced automatically rather than requiring a manual trigger.
   */
  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async handleExpiredOffers() {
    await this.runScheduledJob(
      'handleExpiredOffers',
      async () => {
        try {
          const result = await this.offersService.processExpiredOffers();
          if (result.expiredCount > 0) {
            this.logger.log(`Offer expiry sweep marked ${result.expiredCount} offer(s) EXPIRED`);
          }
        } catch (error) {
          this.logger.error('Error processing expired offers', error);
        }
      },
      30 * 60 * 1000
    );
  }

  /**
   * Hourly scheduled-integration sync runner.
   * Executes IntegrationConfig syncs whose cron `syncSchedule` is due so the
   * stored schedule is honored automatically rather than only on manual trigger.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async handleScheduledIntegrationSyncs() {
    await this.runScheduledJob(
      'handleScheduledIntegrationSyncs',
      async () => {
        try {
          const result = await this.integrationsService.runScheduledSyncs();
          if (result.triggered > 0) {
            this.logger.log(
              `Scheduled integration syncs: due=${result.due} triggered=${result.triggered}`
            );
          }
        } catch (error) {
          this.logger.error('Error running scheduled integration syncs', error);
        }
      },
      30 * 60 * 1000
    );
  }

  /**
   * Daily Attendance Auto-Close Job
   * Runs at midnight (00:00) every day
   * Closes previous day's attendance records that are still open
   */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async handleDailyAttendanceAutoClose() {
    await this.runScheduledJob(
      'handleDailyAttendanceAutoClose',
      async () => {
        this.logger.log('Starting daily attendance auto-close job');

        try {
          const yesterday = new Date();
          yesterday.setDate(yesterday.getDate() - 1);
          yesterday.setHours(0, 0, 0, 0);

          const endOfYesterday = new Date(yesterday);
          endOfYesterday.setHours(23, 59, 59, 999);

          // Find all open attendance records from yesterday
          const openAttendance = await this.prisma.attendance.findMany({
            where: {
              date: {
                gte: yesterday,
                lte: endOfYesterday,
              },
              checkOutTime: null,
            },
            select: {
              id: true,
              checkOutRemarks: true,
            },
          });

          // Auto-close them with system note
          for (const attendance of openAttendance) {
            await this.prisma.attendance.update({
              where: { id: attendance.id },
              data: {
                checkOutTime: endOfYesterday,
                checkOutRemarks: attendance.checkOutRemarks
                  ? `${attendance.checkOutRemarks}\n[AUTO-CLOSED] System auto-closed at midnight`
                  : '[AUTO-CLOSED] System auto-closed at midnight',
              },
            });
          }

          this.logger.log(
            `Daily attendance auto-close completed. Closed ${openAttendance.length} records`
          );
        } catch (error) {
          this.logger.error('Error in daily attendance auto-close job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Auto check-out reminder job
   * Runs every 30 minutes and creates one unresolved reminder per open session/day.
   */
  @Cron('*/30 * * * *')
  async handleAutoCheckoutReminders() {
    await this.runScheduledJob(
      'handleAutoCheckoutReminders',
      async () => {
        try {
          const companies = await this.prisma.company.findMany({
            where: { isActive: true },
            select: { id: true },
            take: 500,
          });

          let remindersCreated = 0;
          for (const company of companies) {
            const result = await this.attendanceService.generateAutoCheckoutReminders(company.id);
            remindersCreated += Number(result.remindersCreated || 0);
          }

          if (remindersCreated > 0) {
            this.logger.log(`Auto check-out reminders created=${remindersCreated}`);
          }
        } catch (error) {
          this.logger.error('Error in auto check-out reminder job', error);
        }
      },
      25 * 60 * 1000
    );
  }

  /**
   * WFH periodic location verification challenge job
   * Runs every 5 minutes and opens challenge records for due WFH sessions.
   */
  @Cron('*/5 * * * *')
  async handleWfhLocationVerificationChallenges() {
    await this.runScheduledJob(
      'handleWfhLocationVerificationChallenges',
      async () => {
        try {
          const result = await this.wfhRequestsService.generatePeriodicLocationChallenges();
          if (result.createdChallenges > 0 || result.missedChallenges > 0) {
            this.logger.log(
              `WFH location challenges created=${result.createdChallenges} missed=${result.missedChallenges}`
            );
          }
        } catch (error) {
          this.logger.error('Error in WFH location verification challenge job', error);
        }
      },
      4 * 60 * 1000
    );
  }

  /**
   * WFH activity tracking gap job
   * Runs every 5 minutes and alerts on stale activity samples for tracked WFH sessions.
   */
  @Cron('*/5 * * * *')
  async handleWfhActivityTrackingGaps() {
    await this.runScheduledJob(
      'handleWfhActivityTrackingGaps',
      async () => {
        try {
          const result = await this.wfhRequestsService.processActivityTrackingGaps();
          if (result.gapsDetected > 0) {
            this.logger.log(`WFH activity tracking gaps detected=${result.gapsDetected}`);
          }
        } catch (error) {
          this.logger.error('Error in WFH activity tracking gap job', error);
        }
      },
      4 * 60 * 1000
    );
  }

  /**
   * Monthly Payroll Generation Job
   * Runs at 1:00 AM on the 1st of every month
   * Auto-generates payroll for all active employees for the previous month
   */
  @Cron('0 1 1 * *', { timeZone: SCHEDULER_TIMEZONE })
  async handleMonthlyPayrollGeneration() {
    await this.runScheduledJob(
      'handleMonthlyPayrollGeneration',
      async () => {
        this.logger.log('Starting monthly payroll generation job');

        try {
          const now = new Date();
          const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          const payrollMonth = lastMonth.getMonth() + 1;
          const payrollYear = lastMonth.getFullYear();
          const payPeriodStart = new Date(payrollYear, payrollMonth - 1, 1);
          const payPeriodEnd = new Date(payrollYear, payrollMonth, 0);

          const activeEmployees = await this.prisma.employee.findMany({
            where: {
              isActive: true,
              employmentStatus: 'ACTIVE',
            },
            select: {
              id: true,
              companyId: true,
            },
          });

          const employeeCountsByCompany = activeEmployees.reduce<Map<string, number>>(
            (acc, employee) => {
              acc.set(employee.companyId, (acc.get(employee.companyId) || 0) + 1);
              return acc;
            },
            new Map()
          );

          let generatedCount = 0;

          for (const [companyId, totalEmployees] of employeeCountsByCompany.entries()) {
            const existingPayroll = await this.prisma.payrollRun.findFirst({
              where: {
                companyId,
                month: payrollMonth,
                year: payrollYear,
                cycleType: PayrollCycleType.MONTHLY,
              },
            });

            if (!existingPayroll) {
              await this.prisma.payrollRun.create({
                data: {
                  companyId,
                  month: payrollMonth,
                  year: payrollYear,
                  cycleType: PayrollCycleType.MONTHLY,
                  payPeriodStart,
                  payPeriodEnd,
                  payDate: payPeriodEnd,
                  status: 'DRAFT',
                  totalEmployees,
                },
              });
              generatedCount++;
            }
          }

          this.logger.log(
            `Monthly payroll generation completed. Generated ${generatedCount} payroll records for ${payrollMonth}/${payrollYear}`
          );
        } catch (error) {
          this.logger.error('Error in monthly payroll generation job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Leave Balance Reset Job
   * Runs at 2:00 AM on April 1st (fiscal year start)
   * Resets annual leave balances for all employees
   */
  @Cron('0 2 1 4 *', { timeZone: SCHEDULER_TIMEZONE })
  async handleLeaveBalanceReset() {
    await this.runScheduledJob(
      'handleLeaveBalanceReset',
      async () => {
        this.logger.log('Starting leave balance reset job');

        try {
          const leaveYear = new Date().getFullYear();
          const activeEmployees = await this.prisma.employee.findMany({
            where: {
              isActive: true,
              employmentStatus: 'ACTIVE',
            },
            select: {
              id: true,
              companyId: true,
            },
          });
          const leaveTypes = await this.prisma.leaveType.findMany({
            where: {
              isActive: true,
            },
            select: {
              id: true,
              companyId: true,
              annualQuota: true,
            },
          });

          const leaveTypesByCompany = leaveTypes.reduce<Map<string, typeof leaveTypes>>(
            (acc, leaveType) => {
              const current = acc.get(leaveType.companyId) || [];
              current.push(leaveType);
              acc.set(leaveType.companyId, current);
              return acc;
            },
            new Map()
          );

          let resetCount = 0;

          for (const employee of activeEmployees) {
            const companyLeaveTypes = leaveTypesByCompany.get(employee.companyId) || [];
            for (const leaveType of companyLeaveTypes) {
              const annualQuota = Number(leaveType.annualQuota ?? 0);
              await this.prisma.leaveBalance.upsert({
                where: {
                  employeeId_leaveTypeId_year: {
                    employeeId: employee.id,
                    leaveTypeId: leaveType.id,
                    year: leaveYear,
                  },
                },
                update: {
                  openingBalance: annualQuota,
                  accrued: 0,
                  carryForwarded: 0,
                  adjusted: 0,
                  used: 0,
                  encashed: 0,
                  lapsed: 0,
                  currentBalance: annualQuota,
                  carryForwardExpiresAt: null,
                },
                create: {
                  employeeId: employee.id,
                  leaveTypeId: leaveType.id,
                  year: leaveYear,
                  openingBalance: annualQuota,
                  accrued: 0,
                  carryForwarded: 0,
                  adjusted: 0,
                  used: 0,
                  encashed: 0,
                  lapsed: 0,
                  currentBalance: annualQuota,
                },
              });
            }
            resetCount++;
          }

          this.logger.log(
            `Leave balance reset completed. Reset balances for ${resetCount} employees`
          );
        } catch (error) {
          this.logger.error('Error in leave balance reset job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Leave Carry-Forward Job
   * Runs at 2:30 AM on April 1st after the annual leave balance reset.
   * Carries eligible previous-year balances into the current leave year.
   */
  @Cron('30 2 1 4 *', { timeZone: SCHEDULER_TIMEZONE })
  async handleLeaveCarryForward() {
    await this.runScheduledJob(
      'handleLeaveCarryForward',
      async () => {
        this.logger.log('Starting leave carry-forward job');

        try {
          const now = new Date();
          const toYear = now.getFullYear();
          const fromYear = toYear - 1;
          const result = await this.leavesService.processCarryForward({ fromYear, toYear });
          this.logger.log(
            `Leave carry-forward completed. Processed ${result.processed} balance(s) from ${result.fromYear} to ${result.toYear}`
          );
        } catch (error) {
          this.logger.error('Error in leave carry-forward job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Leave Accrual Job
   * Runs at 3:15 AM on the 1st of every month.
   * The leave engine applies monthly, quarterly, yearly, front-loaded, tenure, and cap rules.
   */
  @Cron('15 3 1 * *', { timeZone: SCHEDULER_TIMEZONE })
  async handleLeaveAccruals() {
    await this.runScheduledJob(
      'handleLeaveAccruals',
      async () => {
        this.logger.log('Starting leave accrual job');

        try {
          const now = new Date();
          const month = now.getMonth() + 1;
          const year = now.getFullYear();
          const result = await this.leavesService.processLeaveAccruals({ month, year });
          this.logger.log(
            `Leave accrual completed. Processed ${result.processed} employee leave balance(s) for ${result.year}-${String(result.month).padStart(2, '0')}`
          );
        } catch (error) {
          this.logger.error('Error in leave accrual job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Birthday Notifications Job
   * Runs at 9:00 AM every day
   * Sends birthday wishes to employees celebrating their birthday
   */
  @Cron('0 9 * * *')
  async handleBirthdayNotifications() {
    await this.runScheduledJob(
      'handleBirthdayNotifications',
      async () => {
        this.logger.log('Starting birthday notifications job');

        try {
          const birthdayEmployees = await this.prisma.employee.findMany({
            where: {
              isActive: true,
              employmentStatus: 'ACTIVE',
              dateOfBirth: { not: null },
            },
            include: { company: { select: { timezone: true } } },
          });

          const todayBirthdays = birthdayEmployees.filter(emp => {
            if (!emp.dateOfBirth || !emp.companyId) return false;
            const today = companyCivilDate(emp.company?.timezone);
            return sameMonthDay(storedCivilDate(emp.dateOfBirth), today);
          });

          for (const employee of todayBirthdays) {
            const emailTo = employee.workEmail || employee.personalEmail;
            if (!emailTo) {
              this.logger.warn(
                `No email found for ${employee.firstName} ${employee.lastName} - skipping birthday wish`
              );
              continue;
            }
            const businessDate = companyCivilDate(employee.company?.timezone);
            await this.claimAndSendScheduledEmail({
              companyId: employee.companyId,
              eventKey: 'birthday-wish',
              subjectId: employee.id,
              businessDate,
              send: () =>
                this.emailService.sendTemplateEmail(EmailTemplateType.BIRTHDAY_WISH, emailTo, {
                  name: `${employee.firstName} ${employee.lastName}`,
                  firstName: employee.firstName,
                }),
            });
          }

          const recognitionResult =
            await this.recognitionService.createAutomatedCelebrationRecognitions(new Date());

          this.logger.log(
            `Birthday notifications completed. Found ${todayBirthdays.length} birthdays today. Automated recognition created birthday=${recognitionResult.birthdayRecognitions}, workAnniversary=${recognitionResult.workAnniversaryRecognitions}, tenureMilestone=${recognitionResult.tenureMilestoneRecognitions}, skippedExisting=${recognitionResult.skippedExisting}`
          );
        } catch (error) {
          this.logger.error('Error in birthday notifications job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Recognition Celebration Automation Job
   * Runs at 9:05 AM every day.
   * Creates public recognition wall records for birthdays, work anniversaries, and tenure milestones.
   */
  @Cron('5 9 * * *')
  async handleRecognitionCelebrationAutomation() {
    await this.runScheduledJob(
      'handleRecognitionCelebrationAutomation',
      async () => {
        this.logger.log('Starting recognition celebration automation job');

        try {
          const result = await this.recognitionService.createAutomatedCelebrationRecognitions(
            new Date()
          );
          this.logger.log(
            `Recognition celebration automation completed. Birthday=${result.birthdayRecognitions}, workAnniversary=${result.workAnniversaryRecognitions}, tenureMilestone=${result.tenureMilestoneRecognitions}, skippedExisting=${result.skippedExisting}`
          );
        } catch (error) {
          this.logger.error('Error in recognition celebration automation job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Probation End Reminders Job
   * Runs at 10:00 AM every day
   * Alerts HR 7 days before employee probation ends
   */
  @Cron('0 10 * * *')
  async handleProbationEndReminders() {
    await this.runScheduledJob(
      'handleProbationEndReminders',
      async () => {
        this.logger.log('Starting probation end reminders job');

        try {
          const probationCandidates = await this.prisma.employee.findMany({
            where: {
              isActive: true,
              employmentStatus: 'PROBATION',
              probationEndDate: { not: null },
            },
            include: { company: { select: { timezone: true } } },
          });
          const probationEndingSoon = probationCandidates.filter(emp => {
            if (!emp.probationEndDate || !emp.companyId) return false;
            const target = addCivilDays(companyCivilDate(emp.company?.timezone), 7);
            return storedCivilDate(emp.probationEndDate) === target;
          });

          // Send notifications to HR team, PER company. These jobs run with no
          // tenant context, so employees from every company are returned at once.
          // Group affected employees by companyId and resolve HR recipients for
          // that same company so one tenant's HR never receives another tenant's
          // employee data (cross-tenant PII leak).
          const probationByCompany = new Map<string, typeof probationEndingSoon>();
          for (const emp of probationEndingSoon) {
            const list = probationByCompany.get(emp.companyId) ?? [];
            list.push(emp);
            probationByCompany.set(emp.companyId, list);
          }

          let notifiedCompanies = 0;
          for (const [companyId, employees] of probationByCompany) {
            const hrEmails = await this.resolveCompanyHrEmails(companyId);
            if (hrEmails.length === 0) {
              this.logger.warn(
                `No HR team members found to send probation reminders for company ${companyId}`
              );
              continue;
            }
            const businessDate = companyCivilDate(employees[0]?.company?.timezone);
            const outcome = await this.claimAndSendScheduledEmail({
              companyId,
              eventKey: 'probation-ending',
              subjectId: companyId,
              businessDate,
              send: () =>
                this.emailService.sendTemplateEmail(EmailTemplateType.SYSTEM_NOTIFICATION, hrEmails, {
                  subject: 'Probation Periods Ending Soon',
                  message: `${employees.length} employee(s) have probation ending in 7 days`,
                  employees: employees.map(e => ({
                    name: `${e.firstName} ${e.lastName}`,
                    code: e.employeeCode,
                    endDate: e.probationEndDate ? storedCivilDate(e.probationEndDate) : '',
                  })),
                }),
            });
            if (outcome === 'sent') notifiedCompanies += 1;
          }

          this.logger.log(
            `Probation end reminders completed. Found ${probationEndingSoon.length} employees across ${notifiedCompanies} company/companies`
          );
        } catch (error) {
          this.logger.error('Error in probation end reminders job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Contract Expiry Alerts Job
   * Runs at 11:00 AM every day
   * Alerts HR 30 days before contract employees' contracts expire
   */
  @Cron('0 11 * * *')
  async handleContractExpiryAlerts() {
    await this.runScheduledJob(
      'handleContractExpiryAlerts',
      async () => {
        this.logger.log('Starting contract expiry alerts job');

        try {
          const contractCandidates = await this.prisma.employee.findMany({
            where: {
              employmentType: 'CONTRACT',
              isActive: true,
              employmentStatus: 'ACTIVE',
              contractEndDate: { not: null },
            },
            include: { company: { select: { timezone: true } } },
          });
          const contractsExpiringSoon = contractCandidates.filter(emp => {
            if (!emp.contractEndDate || !emp.companyId) return false;
            const target = addCivilDays(companyCivilDate(emp.company?.timezone), 30);
            return storedCivilDate(emp.contractEndDate) === target;
          });

          // Send notifications to HR team, PER company (see probation job): group
          // expiring contracts by companyId and notify only that company's HR so
          // tenants never receive another tenant's employee data.
          const contractsByCompany = new Map<string, typeof contractsExpiringSoon>();
          for (const emp of contractsExpiringSoon) {
            const list = contractsByCompany.get(emp.companyId) ?? [];
            list.push(emp);
            contractsByCompany.set(emp.companyId, list);
          }

          let notifiedCompanies = 0;
          for (const [companyId, employees] of contractsByCompany) {
            const hrEmails = await this.resolveCompanyHrEmails(companyId);
            if (hrEmails.length === 0) {
              this.logger.warn(
                `No HR team members found to send contract expiry alerts for company ${companyId}`
              );
              continue;
            }
            const businessDate = companyCivilDate(employees[0]?.company?.timezone);
            const outcome = await this.claimAndSendScheduledEmail({
              companyId,
              eventKey: 'contract-expiry',
              subjectId: companyId,
              businessDate,
              send: () =>
                this.emailService.sendTemplateEmail(EmailTemplateType.SYSTEM_NOTIFICATION, hrEmails, {
                  subject: 'Contract Agreements Expiring Soon',
                  message: `${employees.length} contract(s) expiring in 30 days`,
                  employees: employees.map(e => ({
                    name: `${e.firstName} ${e.lastName}`,
                    code: e.employeeCode,
                    endDate: e.contractEndDate ? storedCivilDate(e.contractEndDate) : '',
                  })),
                }),
            });
            if (outcome === 'sent') notifiedCompanies += 1;
          }

          this.logger.log(
            `Contract expiry alerts completed. Found ${contractsExpiringSoon.length} contracts expiring across ${notifiedCompanies} company/companies`
          );
        } catch (error) {
          this.logger.error('Error in contract expiry alerts job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Employee Document Expiry Alerts Job
   * Runs at 12:00 PM every day
   * Sends reminders for employee documents expiring within 30 days
   */
  @Cron('0 12 * * *')
  async handleEmployeeDocumentExpiryAlerts() {
    await this.runScheduledJob(
      'handleEmployeeDocumentExpiryAlerts',
      async () => {
        this.logger.log('Starting employee document expiry alerts job');

        try {
          const now = new Date();
          const todayStart = new Date(now);
          todayStart.setHours(0, 0, 0, 0);

          const alertWindowEnd = new Date(todayStart);
          alertWindowEnd.setDate(alertWindowEnd.getDate() + 30);
          alertWindowEnd.setHours(23, 59, 59, 999);

          const expiringDocuments = await this.prisma.employeeDocument.findMany({
            where: {
              expiryAlertEnabled: true,
              expiryDate: {
                not: null,
                gte: todayStart,
                lte: alertWindowEnd,
              },
              OR: [{ lastExpiryAlertSentAt: null }, { lastExpiryAlertSentAt: { lt: todayStart } }],
              employee: {
                isActive: true,
              },
            },
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  workEmail: true,
                  mobileWork: true,
                  companyId: true,
                },
              },
            },
            take: 200,
          });

          if (expiringDocuments.length === 0) {
            this.logger.log(
              'Employee document expiry alerts completed. No expiring documents found'
            );
            return;
          }

          // Resolve HR recipients PER company (memoized). The job runs with no
          // tenant context, so without this every company's HR would be CC'd on
          // every other company's employee documents (cross-tenant PII leak).
          const hrContactCache = new Map<string, { emails: string[]; phones: string[] }>();
          const getCompanyHrContacts = async (companyId: string) => {
            const cached = hrContactCache.get(companyId);
            if (cached) {
              return cached;
            }
            const contacts = await this.resolveCompanyHrContacts(companyId);
            hrContactCache.set(companyId, contacts);
            return contacts;
          };

          let notifiedCount = 0;
          for (const doc of expiringDocuments) {
            const employeeName =
              `${doc.employee?.firstName || ''} ${doc.employee?.lastName || ''}`.trim();
            const expiryDate = doc.expiryDate
              ? new Date(doc.expiryDate).toISOString().split('T')[0]
              : 'Unknown';

            const docCompanyId = doc.employee?.companyId;
            const { emails: hrEmails, phones: hrPhones } = docCompanyId
              ? await getCompanyHrContacts(docCompanyId)
              : { emails: [], phones: [] };

            const emailRecipients = [
              ...(doc.employee?.workEmail ? [doc.employee.workEmail] : []),
              ...hrEmails,
            ];
            const smsRecipients = [
              ...(doc.employee?.mobileWork ? [doc.employee.mobileWork] : []),
              ...hrPhones,
            ];

            const result = await this.notificationsService.sendSystemNotification({
              subject: `Document Expiry Alert: ${doc.documentType}`,
              message: [
                `Employee: ${employeeName} (${doc.employee?.employeeCode || '-'})`,
                `Document Type: ${doc.documentType}`,
                `Expiry Date: ${expiryDate}`,
              ].join('\n'),
              emailRecipients,
              smsRecipients,
              context: {
                employeeId: doc.employeeId,
                documentId: doc.id,
              },
            });

            if (result.emailSent > 0 || result.smsSent > 0) {
              await this.prisma.employeeDocument.update({
                where: { id: doc.id },
                data: { lastExpiryAlertSentAt: new Date() },
              });
              notifiedCount += 1;
            }
          }

          this.logger.log(
            `Employee document expiry alerts completed. Alerts sent for ${notifiedCount}/${expiringDocuments.length} document(s)`
          );
        } catch (error) {
          this.logger.error('Error in employee document expiry alerts job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Attendance Regularization Reminders Job
   * Runs at 3:00 PM every Monday
   * Sends weekly reminder for pending attendance regularizations
   */
  @Cron('0 15 * * 1')
  async handleAttendanceRegularizationReminders() {
    await this.runScheduledJob(
      'handleAttendanceRegularizationReminders',
      async () => {
        this.logger.log('Starting attendance regularization reminders job');

        try {
          // Find all pending regularization requests
          const pendingRegularizations = await this.prisma.attendanceRegularization.findMany({
            where: {
              status: RequestStatus.PENDING,
            },
            include: {
              employee: { include: { company: { select: { timezone: true } } } },
            },
          });

          // Group by employee
          const employeeRegularizations = new Map<string, any[]>();

          for (const reg of pendingRegularizations) {
            const empId = reg.employeeId;
            if (!employeeRegularizations.has(empId)) {
              employeeRegularizations.set(empId, []);
            }
            employeeRegularizations.get(empId)?.push(reg);
          }

          // Send reminders to employees and their managers
          for (const [, regularizations] of employeeRegularizations) {
            const employee = regularizations[0].employee;
            if (!employee?.companyId) {
              this.logger.warn(
                `No company found for ${employee?.firstName || ''} ${employee?.lastName || ''} - skipping regularization reminder`
              );
              continue;
            }
            const recipients: string[] = [];
            if (employee.workEmail) {
              recipients.push(employee.workEmail);
            } else if (employee.personalEmail) {
              recipients.push(employee.personalEmail);
            }
            if (employee.reportingManagerId) {
              const manager = await this.prisma.employee.findUnique({
                where: { id: employee.reportingManagerId },
              });
              if (manager?.workEmail) {
                recipients.push(manager.workEmail);
              }
            }
            if (recipients.length === 0) {
              this.logger.warn(
                `No email recipients found for ${employee.firstName} ${employee.lastName}`
              );
              continue;
            }
            const businessDate = companyCivilDate(employee.company?.timezone);
            await this.claimAndSendScheduledEmail({
              companyId: employee.companyId,
              eventKey: 'attendance-regularization',
              subjectId: employee.id,
              businessDate,
              send: () =>
                this.emailService.sendTemplateEmail(EmailTemplateType.SYSTEM_NOTIFICATION, recipients, {
                  subject: 'Pending Attendance Regularizations',
                  message: `${employee.firstName} ${employee.lastName} has ${regularizations.length} pending attendance regularization(s) awaiting action`,
                  employeeName: `${employee.firstName} ${employee.lastName}`,
                  count: regularizations.length,
                  regularizations: regularizations.map(r => ({
                    date: r.date ? storedCivilDate(new Date(r.date)) : '',
                    type: r.type,
                  })),
                }),
            });
          }

          this.logger.log(
            `Attendance regularization reminders completed. Sent reminders for ${employeeRegularizations.size} employees`
          );
        } catch (error) {
          this.logger.error('Error in attendance regularization reminders job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Performance Review Cycle Job
   * Runs at 9:00 AM on the 1st of Jan, Apr, Jul, Oct (quarterly)
   * Initiates quarterly performance review cycles
   */
  @Cron('0 9 1 1,4,7,10 *', { timeZone: SCHEDULER_TIMEZONE })
  async handlePerformanceReviewCycle() {
    await this.runScheduledJob(
      'handlePerformanceReviewCycle',
      async () => {
        this.logger.log('Starting performance review cycle job');

        try {
          const now = new Date();
          const quarter = Math.floor(now.getMonth() / 3) + 1;
          const year = now.getFullYear();
          const reviewName = `Q${quarter} ${year} Performance Review`;
          const reviewPeriodStart = new Date(year, (quarter - 1) * 3, 1);
          const reviewPeriodEnd = new Date(year, quarter * 3, 0);

          // Scope the review cycle per company so we never create one GLOBAL cycle that
          // mixes every tenant's employees (mirrors the payroll/leave-reset jobs). Group
          // active employees by companyId and process each tenant independently.
          const activeEmployees = await this.prisma.employee.findMany({
            where: {
              isActive: true,
              employmentStatus: 'ACTIVE',
            },
            select: {
              id: true,
              companyId: true,
              reportingManagerId: true,
            },
          });

          const employeesByCompany = activeEmployees.reduce<Map<string, typeof activeEmployees>>(
            (acc, employee) => {
              const current = acc.get(employee.companyId) || [];
              current.push(employee);
              acc.set(employee.companyId, current);
              return acc;
            },
            new Map()
          );

          let createdCycles = 0;
          let createdReviews = 0;
          let selfManagedReviews = 0;

          for (const [companyId, companyEmployees] of employeesByCompany.entries()) {
            // ReviewCycle has no companyId column, so dedup per tenant via the cycle's
            // reviews (each PerformanceReview is relation-scoped through its reviewee's
            // company) — matching the convention in performance-reviews.service.ts.
            const existingReviewCycle = await this.prisma.reviewCycle.findFirst({
              where: {
                name: reviewName,
                year,
                type: ReviewCycleType.QUARTERLY,
                reviews: { some: { employee: { companyId } } },
              },
              select: { id: true },
            });

            if (existingReviewCycle) {
              this.logger.log(
                `Performance review cycle already exists for ${reviewName} (company ${companyId})`
              );
              continue;
            }

            const reviewCycle = await this.prisma.reviewCycle.create({
              data: {
                name: reviewName,
                type: ReviewCycleType.QUARTERLY,
                year,
                periodStart: reviewPeriodStart,
                periodEnd: reviewPeriodEnd,
                selfAssessmentStart: reviewPeriodEnd,
                selfAssessmentEnd: new Date(reviewPeriodEnd.getTime() + 7 * 24 * 60 * 60 * 1000),
                managerAssessmentStart: new Date(
                  reviewPeriodEnd.getTime() + 8 * 24 * 60 * 60 * 1000
                ),
                managerAssessmentEnd: new Date(
                  reviewPeriodEnd.getTime() + 14 * 24 * 60 * 60 * 1000
                ),
              },
            });
            createdCycles++;

            if (companyEmployees.length > 0) {
              const selfManaged = companyEmployees.filter(
                employee => !employee.reportingManagerId
              );
              if (selfManaged.length > 0) {
                // Explicitly flagged: employees with no reporting manager are seeded as
                // their own reviewer so the review row is still created. These should be
                // reassigned to a real manager before the manager-assessment stage opens.
                selfManagedReviews += selfManaged.length;
                this.logger.warn(
                  `Performance review cycle for ${reviewName} (company ${companyId}): ` +
                    `${selfManaged.length} employee(s) have no reporting manager and were ` +
                    `assigned themselves as reviewer (self-manager fallback)`
                );
              }

              await this.prisma.performanceReview.createMany({
                data: companyEmployees.map(employee => ({
                  reviewCycleId: reviewCycle.id,
                  employeeId: employee.id,
                  managerId: employee.reportingManagerId || employee.id,
                })),
              });
              createdReviews += companyEmployees.length;
            }
          }

          this.logger.log(
            `Performance review cycle initiated for ${reviewName}. Created ${createdCycles} ` +
              `company cycle(s) and ${createdReviews} review(s) ` +
              `(${selfManagedReviews} self-manager fallback)`
          );
        } catch (error) {
          this.logger.error('Error in performance review cycle job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Statutory Compliance Reminder Job
   * Runs at 8:00 AM every day
   * Sends reminders for due statutory compliance requirements.
   */
  @Cron('0 8 * * *')
  async handleStatutoryComplianceReminders() {
    await this.runScheduledJob(
      'handleStatutoryComplianceReminders',
      async () => {
        this.logger.log('Starting statutory compliance reminder job');
        try {
          const result = await this.complianceService.sendDueStatutoryReminders(30);
          const remindersSent = Number(result?.remindersSent || 0);
          const totalCandidates = Number(result?.totalCandidates || 0);
          this.logger.log(
            `Statutory reminder job completed. Sent ${remindersSent}/${totalCandidates} reminder(s)`
          );
        } catch (error) {
          this.logger.error('Error in statutory compliance reminder job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Audit Log Retention Job
   * Runs at 2:00 AM every Sunday
   * Purges audit logs older than configured retention period.
   */
  @Cron('0 2 * * 0')
  async handleAuditLogRetentionPolicy() {
    await this.runScheduledJob(
      'handleAuditLogRetentionPolicy',
      async () => {
        this.logger.log('Starting audit log retention policy job');
        try {
          const result = await this.auditLogsService.applyDefaultRetentionPolicy();
          const deletedCount = Number(result?.deletedCount || 0);
          const purgeCandidateCount = Number(result?.purgeCandidateCount || 0);
          this.logger.log(
            `Audit retention completed. Deleted ${deletedCount} log(s); candidates=${purgeCandidateCount}`
          );
        } catch (error) {
          this.logger.error('Error in audit log retention policy job', error);
        }
      },
      2 * 60 * 60 * 1000
    );
  }

  /**
   * Candidate GDPR Retention Job
   * Runs at 2:30 AM every day
   * Anonymizes candidate records whose retention window has elapsed.
   */
  @Cron('30 2 * * *')
  async handleCandidateRetentionPolicy() {
    await this.runScheduledJob(
      'handleCandidateRetentionPolicy',
      async () => {
        this.logger.log('Starting candidate retention policy job');
        try {
          const result = await this.candidatesService.runRetentionPolicy();
          const processed = Number(result?.processed || 0);
          this.logger.log(`Candidate retention completed. Anonymized ${processed} candidate(s)`);
        } catch (error) {
          this.logger.error('Error in candidate retention policy job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Biometric Retention Job
   * Runs at 3:00 AM every day
   * Purges expired biometric enrollment templates and records an audit trail entry.
   */
  @Cron('0 3 * * *')
  async handleBiometricRetentionPolicy() {
    await this.runScheduledJob(
      'handleBiometricRetentionPolicy',
      async () => {
        this.logger.log('Starting biometric retention policy job');
        try {
          const result = await this.biometricService.enforceRetentionPolicy({
            dryRun: false,
          });
          const processed = Number(result?.processed || 0);
          this.logger.log(`Biometric retention completed. Processed ${processed} enrollment(s)`);
        } catch (error) {
          this.logger.error('Error in biometric retention policy job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Comp-Off Expiry & Lapse Job
   * Runs at 4:00 AM every day
   * Sends expiry alerts for comp-offs nearing expiry and marks expired comp-offs as EXPIRED.
   */
  @Cron('0 4 * * *')
  async handleCompOffExpiry() {
    await this.runScheduledJob(
      'handleCompOffExpiry',
      async () => {
        this.logger.log('Starting comp-off expiry job');
        try {
          const alerts = await this.compensatoryOffService.processExpiryAlerts({});
          const expired = await this.compensatoryOffService.processExpiredCompOffs();
          this.logger.log(
            `Comp-off expiry completed. Alerted=${alerts?.alertedCount ?? 0} expired=${expired?.expiredCount ?? 0}`
          );
        } catch (error) {
          this.logger.error('Error in comp-off expiry job', error);
        }
      },
      30 * 60 * 1000
    );
  }

  /**
   * Leave Lapse Job
   * Runs at 4:30 AM every day.
   * Lapses expired carry-forward balances and sends employee notifications.
   */
  @Cron('30 4 * * *')
  async handleLeaveLapse() {
    await this.runScheduledJob(
      'handleLeaveLapse',
      async () => {
        this.logger.log('Starting leave lapse job');
        try {
          const result = await this.leavesService.processLeaveLapse({});
          this.logger.log(`Leave lapse completed. Lapsed ${result.lapsedCount} balance(s)`);
        } catch (error) {
          this.logger.error('Error in leave lapse job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Leave Attendance Reconciliation Job
   * Runs every day at 4:45 AM. Ensures attendance reflects approved leave (ON_LEAVE / HALF_DAY)
   * across a rolling window and removes orphaned auto-marked rows for cancelled leave.
   */
  @Cron('45 4 * * *')
  async handleLeaveAttendanceSync() {
    await this.runScheduledJob(
      'handleLeaveAttendanceSync',
      async () => {
        this.logger.log('Starting leave attendance reconciliation job');
        try {
          const result = await this.leavesService.reconcileLeaveAttendance({});
          this.logger.log(
            `Leave attendance reconciliation completed. Synced ${result.syncedLeaves} leave(s), cleared ${result.clearedRows} orphan row(s)`
          );
        } catch (error) {
          this.logger.error('Error in leave attendance reconciliation job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Certification Renewal Reminder Job
   * Runs every day at 8:30 AM and sends renewal alerts for active certifications expiring soon.
   */
  @Cron('30 8 * * *')
  async handleCertificationRenewalReminders() {
    await this.runScheduledJob(
      'handleCertificationRenewalReminders',
      async () => {
        this.logger.log('Starting certification renewal reminder job');
        try {
          const result = await this.certificationsService.sendRenewalReminders(30);
          this.logger.log(
            `Certification renewal reminders completed. Sent ${result.remindersSent}/${result.totalEligible} reminder(s)`
          );
        } catch (error) {
          this.logger.error('Error in certification renewal reminder job', error);
        }
      },
      60 * 60 * 1000
    );
  }

  /**
   * Manual trigger for testing purposes
   * This method can be called via an endpoint to test scheduled jobs
   */
  async triggerJob(jobName: string): Promise<string> {
    this.logger.log(`Manually triggering job: ${jobName}`);

    switch (jobName) {
      case 'dailyAttendanceAutoClose':
        await this.handleDailyAttendanceAutoClose();
        return 'Daily attendance auto-close job triggered';

      case 'autoCheckoutReminders':
        await this.handleAutoCheckoutReminders();
        return 'Auto check-out reminders job triggered';

      case 'wfhLocationVerificationChallenges':
        await this.handleWfhLocationVerificationChallenges();
        return 'WFH location verification challenge job triggered';

      case 'wfhActivityTrackingGaps':
        await this.handleWfhActivityTrackingGaps();
        return 'WFH activity tracking gap job triggered';

      case 'monthlyPayrollGeneration':
        await this.handleMonthlyPayrollGeneration();
        return 'Monthly payroll generation job triggered';

      case 'leaveBalanceReset':
        await this.handleLeaveBalanceReset();
        return 'Leave balance reset job triggered';

      case 'leaveCarryForward':
        await this.handleLeaveCarryForward();
        return 'Leave carry-forward job triggered';

      case 'leaveAccruals':
        await this.handleLeaveAccruals();
        return 'Leave accrual job triggered';

      case 'leaveLapse':
        await this.handleLeaveLapse();
        return 'Leave lapse job triggered';

      case 'certificationRenewalReminders':
        await this.handleCertificationRenewalReminders();
        return 'Certification renewal reminder job triggered';

      case 'recognitionCelebrationAutomation':
        await this.handleRecognitionCelebrationAutomation();
        return 'Recognition celebration automation job triggered';

      case 'birthdayNotifications':
        await this.handleBirthdayNotifications();
        return 'Birthday notifications job triggered';

      case 'probationEndReminders':
        await this.handleProbationEndReminders();
        return 'Probation end reminders job triggered';

      case 'contractExpiryAlerts':
        await this.handleContractExpiryAlerts();
        return 'Contract expiry alerts job triggered';

      case 'employeeDocumentExpiryAlerts':
        await this.handleEmployeeDocumentExpiryAlerts();
        return 'Employee document expiry alerts job triggered';

      case 'attendanceRegularizationReminders':
        await this.handleAttendanceRegularizationReminders();
        return 'Attendance regularization reminders job triggered';

      case 'performanceReviewCycle':
        await this.handlePerformanceReviewCycle();
        return 'Performance review cycle job triggered';

      case 'statutoryComplianceReminders':
        await this.handleStatutoryComplianceReminders();
        return 'Statutory compliance reminders job triggered';

      case 'auditLogRetentionPolicy':
        await this.handleAuditLogRetentionPolicy();
        return 'Audit log retention policy job triggered';

      case 'candidateRetentionPolicy':
        await this.handleCandidateRetentionPolicy();
        return 'Candidate retention policy job triggered';

      case 'biometricRetentionPolicy':
        await this.handleBiometricRetentionPolicy();
        return 'Biometric retention policy job triggered';

      case 'compOffExpiry':
        await this.handleCompOffExpiry();
        return 'Comp-off expiry job triggered';

      default:
        return `Unknown job: ${jobName}`;
    }
  }
}
