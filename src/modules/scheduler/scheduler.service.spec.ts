import { Test, TestingModule } from '@nestjs/testing';
import { SchedulerService } from './scheduler.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ComplianceService } from '../compliance/compliance.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { CandidatesService } from '../candidates/candidates.service';
import { BiometricService } from '../biometric/biometric.service';
import { AttendanceService } from '../attendance/attendance.service';
import { WfhRequestsService } from '../wfh-requests/wfh-requests.service';
import { CompensatoryOffService } from '../compensatory-off/compensatory-off.service';
import { LeavesService } from '../leaves/leaves.service';
import { CertificationsService } from '../certifications/certifications.service';
import { RecognitionService } from '../recognition/recognition.service';
import { ShiftsService } from '../shifts/shifts.service';
import { OffersService } from '../offers/offers.service';
import { IntegrationsService } from '../integrations/integrations.service';

describe('SchedulerService', () => {
  let service: SchedulerService;
  const originalBackgroundJobsEnabled = process.env.BACKGROUND_JOBS_ENABLED;

  const mockPrismaService = {
    attendance: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    company: {
      findMany: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    employeeDocument: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
    },
    payrollRun: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    leaveType: {
      findMany: jest.fn(),
    },
    leaveBalance: {
      upsert: jest.fn(),
    },
    attendanceRegularization: {
      findMany: jest.fn(),
    },
    reviewCycle: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    performanceReview: {
      createMany: jest.fn(),
    },
  };
  const mockEmailService = {
    sendTemplateEmail: jest.fn(),
  };
  const mockNotificationsService = {
    sendSystemNotification: jest.fn(),
  };
  const mockComplianceService = {
    sendDueStatutoryReminders: jest.fn(),
  };
  const mockAuditLogsService = {
    applyDefaultRetentionPolicy: jest.fn(),
  };
  const mockCandidatesService = {
    runRetentionPolicy: jest.fn(),
  };
  const mockBiometricService = {
    enforceRetentionPolicy: jest.fn(),
  };
  const mockAttendanceService = {
    generateAutoCheckoutReminders: jest.fn(),
  };
  const mockWfhRequestsService = {
    generatePeriodicLocationChallenges: jest.fn(),
    processActivityTrackingGaps: jest.fn(),
  };
  const mockCompensatoryOffService = {
    processExpiryAlerts: jest.fn().mockResolvedValue({ alertedCount: 0 }),
    processExpiredCompOffs: jest.fn().mockResolvedValue({ expiredCount: 0 }),
  };
  const mockLeavesService = {
    processLeaveAccruals: jest.fn().mockResolvedValue({
      month: 1,
      year: 2026,
      processed: 0,
    }),
    processCarryForward: jest.fn().mockResolvedValue({
      fromYear: 2025,
      toYear: 2026,
      processed: 0,
    }),
    processLeaveLapse: jest.fn().mockResolvedValue({
      referenceDate: new Date('2026-01-01T00:00:00.000Z'),
      lapsedCount: 0,
    }),
  };
  const mockCertificationsService = {
    sendRenewalReminders: jest.fn().mockResolvedValue({
      totalEligible: 0,
      remindersSent: 0,
      remindersFailed: 0,
    }),
  };
  const mockRecognitionService = {
    createAutomatedCelebrationRecognitions: jest.fn().mockResolvedValue({
      eventDate: new Date('2026-01-01T00:00:00.000Z'),
      birthdayRecognitions: 0,
      workAnniversaryRecognitions: 0,
      tenureMilestoneRecognitions: 0,
      skippedExisting: 0,
    }),
  };
  const mockDistributedJobLockService = {
    runExclusive: jest.fn(async (_jobName: string, callback: () => Promise<void>) => callback()),
  };
  const mockShiftsService = {
    applyShiftRotations: jest.fn().mockResolvedValue({ evaluated: 0, rotated: 0 }),
  };
  const mockOffersService = {
    processExpiredOffers: jest.fn().mockResolvedValue({ expiredCount: 0 }),
  };
  const mockIntegrationsService = {
    runScheduledSyncs: jest.fn().mockResolvedValue({ due: 0, triggered: 0 }),
  };

  beforeEach(async () => {
    process.env.BACKGROUND_JOBS_ENABLED = 'true';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulerService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: EmailService,
          useValue: mockEmailService,
        },
        {
          provide: NotificationsService,
          useValue: mockNotificationsService,
        },
        {
          provide: ComplianceService,
          useValue: mockComplianceService,
        },
        {
          provide: AuditLogsService,
          useValue: mockAuditLogsService,
        },
        {
          provide: DistributedJobLockService,
          useValue: mockDistributedJobLockService,
        },
        {
          provide: CandidatesService,
          useValue: mockCandidatesService,
        },
        {
          provide: BiometricService,
          useValue: mockBiometricService,
        },
        {
          provide: AttendanceService,
          useValue: mockAttendanceService,
        },
        {
          provide: WfhRequestsService,
          useValue: mockWfhRequestsService,
        },
        {
          provide: CompensatoryOffService,
          useValue: mockCompensatoryOffService,
        },
        {
          provide: LeavesService,
          useValue: mockLeavesService,
        },
        {
          provide: CertificationsService,
          useValue: mockCertificationsService,
        },
        {
          provide: RecognitionService,
          useValue: mockRecognitionService,
        },
        {
          provide: ShiftsService,
          useValue: mockShiftsService,
        },
        {
          provide: OffersService,
          useValue: mockOffersService,
        },
        {
          provide: IntegrationsService,
          useValue: mockIntegrationsService,
        },
      ],
    }).compile();

    service = module.get<SchedulerService>(SchedulerService);
  });

  afterEach(() => {
    process.env.BACKGROUND_JOBS_ENABLED = originalBackgroundJobsEnabled;
    jest.useRealTimers();
    jest.clearAllMocks();
    mockNotificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 0,
      smsSent: 0,
      errors: [],
    });
    mockComplianceService.sendDueStatutoryReminders.mockResolvedValue({
      remindersSent: 0,
      totalCandidates: 0,
    });
    mockAuditLogsService.applyDefaultRetentionPolicy.mockResolvedValue({
      deletedCount: 0,
      purgeCandidateCount: 0,
    });
    mockCandidatesService.runRetentionPolicy.mockResolvedValue({
      processed: 0,
      cutoff: new Date('2026-01-01T00:00:00.000Z'),
    });
    mockBiometricService.enforceRetentionPolicy.mockResolvedValue({
      processed: 0,
      totalDue: 0,
      dryRun: false,
    });
    mockAttendanceService.generateAutoCheckoutReminders.mockResolvedValue({
      remindersCreated: 0,
    });
    mockWfhRequestsService.generatePeriodicLocationChallenges.mockResolvedValue({
      scannedRequests: 0,
      createdChallenges: 0,
      missedChallenges: 0,
    });
    mockWfhRequestsService.processActivityTrackingGaps.mockResolvedValue({
      scannedRequests: 0,
      gapsDetected: 0,
    });
    mockCompensatoryOffService.processExpiryAlerts.mockResolvedValue({
      alertedCount: 0,
    });
    mockCompensatoryOffService.processExpiredCompOffs.mockResolvedValue({
      expiredCount: 0,
    });
    mockLeavesService.processLeaveAccruals.mockResolvedValue({
      month: 1,
      year: 2026,
      processed: 0,
    });
    mockLeavesService.processCarryForward.mockResolvedValue({
      fromYear: 2025,
      toYear: 2026,
      processed: 0,
    });
    mockLeavesService.processLeaveLapse.mockResolvedValue({
      referenceDate: new Date('2026-01-01T00:00:00.000Z'),
      lapsedCount: 0,
    });
    mockCertificationsService.sendRenewalReminders.mockResolvedValue({
      totalEligible: 0,
      remindersSent: 0,
      remindersFailed: 0,
    });
    mockRecognitionService.createAutomatedCelebrationRecognitions.mockResolvedValue({
      eventDate: new Date('2026-01-01T00:00:00.000Z'),
      birthdayRecognitions: 0,
      workAnniversaryRecognitions: 0,
      tenureMilestoneRecognitions: 0,
      skippedExisting: 0,
    });
    mockDistributedJobLockService.runExclusive.mockImplementation(
      async (_jobName: string, callback: () => Promise<void>) => callback()
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('handleDailyAttendanceAutoClose', () => {
    it('should auto-close open attendance records from yesterday', async () => {
      const mockAttendance = [
        {
          id: '1',
          employeeId: 'emp1',
          date: new Date(),
          checkInTime: new Date(),
          checkOutTime: null,
          checkOutRemarks: null,
        },
      ];

      mockPrismaService.attendance.findMany.mockResolvedValue(mockAttendance);
      mockPrismaService.attendance.update.mockResolvedValue({});

      await service.handleDailyAttendanceAutoClose();

      expect(mockPrismaService.attendance.findMany).toHaveBeenCalled();
      expect(mockPrismaService.attendance.update).toHaveBeenCalledTimes(1);
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.attendance.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleDailyAttendanceAutoClose()).resolves.not.toThrow();
    });
  });

  describe('handleMonthlyPayrollGeneration', () => {
    it('should generate payroll for active employees', async () => {
      const mockEmployees = [
        {
          id: 'emp1',
          companyId: 'company-1',
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.payrollRun.findFirst.mockResolvedValue(null);
      mockPrismaService.payrollRun.create.mockResolvedValue({});

      await service.handleMonthlyPayrollGeneration();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
      expect(mockPrismaService.payrollRun.create).toHaveBeenCalled();
    });

    it('should skip employees with existing payroll', async () => {
      const mockEmployees = [
        {
          id: 'emp1',
          companyId: 'company-1',
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.payrollRun.findFirst.mockResolvedValue({ id: 'existing' });

      await service.handleMonthlyPayrollGeneration();

      expect(mockPrismaService.payrollRun.create).not.toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleMonthlyPayrollGeneration()).resolves.not.toThrow();
    });
  });

  describe('handleLeaveBalanceReset', () => {
    it('should reset leave balances for active employees', async () => {
      const mockEmployees = [
        { id: 'emp1', companyId: 'company-1' },
        { id: 'emp2', companyId: 'company-1' },
      ];
      const mockLeaveTypes = [
        {
          id: 'leave-type-1',
          companyId: 'company-1',
          annualQuota: 20,
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.leaveType.findMany.mockResolvedValue(mockLeaveTypes);
      mockPrismaService.leaveBalance.upsert.mockResolvedValue({});

      await service.handleLeaveBalanceReset();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
      expect(mockPrismaService.leaveBalance.upsert).toHaveBeenCalledTimes(2);
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleLeaveBalanceReset()).resolves.not.toThrow();
    });
  });

  describe('handleBirthdayNotifications', () => {
    it('should find and log birthday employees', async () => {
      const today = new Date();
      const mockEmployees = [
        {
          id: 'emp1',
          firstName: 'John',
          lastName: 'Doe',
          status: 'ACTIVE',
          dateOfBirth: new Date(1990, today.getMonth(), today.getDate()),
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);

      await service.handleBirthdayNotifications();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleBirthdayNotifications()).resolves.not.toThrow();
    });

    it('should send birthday email when recipient exists and continue on send failures', async () => {
      const today = new Date();
      const withEmail = {
        id: 'emp-with-email',
        firstName: 'Ann',
        lastName: 'Lee',
        status: 'ACTIVE',
        dateOfBirth: new Date(1992, today.getMonth(), today.getDate()),
        workEmail: 'ann@example.com',
        personalEmail: null,
      };
      const noEmail = {
        id: 'emp-no-email',
        firstName: 'No',
        lastName: 'Mail',
        status: 'ACTIVE',
        dateOfBirth: new Date(1991, today.getMonth(), today.getDate()),
        workEmail: null,
        personalEmail: null,
      };
      const nullDob = {
        id: 'emp-null-dob',
        firstName: 'Null',
        lastName: 'Dob',
        status: 'ACTIVE',
        dateOfBirth: null,
        workEmail: 'null@example.com',
        personalEmail: null,
      };

      mockPrismaService.employee.findMany.mockResolvedValue([withEmail, noEmail, nullDob]);
      mockEmailService.sendTemplateEmail
        .mockRejectedValueOnce(new Error('smtp-down'))
        .mockResolvedValueOnce(undefined);

      await expect(service.handleBirthdayNotifications()).resolves.not.toThrow();
      expect(mockEmailService.sendTemplateEmail).toHaveBeenCalledWith(
        expect.any(String),
        'ann@example.com',
        expect.any(Object)
      );
      expect(mockRecognitionService.createAutomatedCelebrationRecognitions).toHaveBeenCalled();
    });
  });

  describe('handleRecognitionCelebrationAutomation', () => {
    it('should create automated birthday, anniversary and tenure milestone recognition records', async () => {
      mockRecognitionService.createAutomatedCelebrationRecognitions.mockResolvedValueOnce({
        eventDate: new Date('2026-05-03T00:00:00.000Z'),
        birthdayRecognitions: 1,
        workAnniversaryRecognitions: 1,
        tenureMilestoneRecognitions: 1,
        skippedExisting: 0,
      });

      await expect(service.handleRecognitionCelebrationAutomation()).resolves.not.toThrow();

      expect(mockDistributedJobLockService.runExclusive).toHaveBeenCalledWith(
        'handleRecognitionCelebrationAutomation',
        expect.any(Function),
        60 * 60 * 1000
      );
      expect(mockRecognitionService.createAutomatedCelebrationRecognitions).toHaveBeenCalledWith(
        expect.any(Date)
      );
    });
  });

  describe('handleProbationEndReminders', () => {
    it('should find employees with probation ending soon', async () => {
      const mockEmployees = [
        {
          id: 'emp1',
          firstName: 'Jane',
          lastName: 'Smith',
          status: 'PROBATION',
          probationEndDate: new Date(),
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);

      await service.handleProbationEndReminders();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleProbationEndReminders()).resolves.not.toThrow();
    });

    it('should notify HR when probation ending employees are found', async () => {
      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp1',
          firstName: 'Jane',
          lastName: 'Smith',
          employeeCode: 'E001',
          status: 'PROBATION',
          probationEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([
        { email: 'hr@example.com', employee: null },
      ]);
      mockEmailService.sendTemplateEmail.mockResolvedValueOnce(undefined);

      await service.handleProbationEndReminders();

      expect(mockPrismaService.user.findMany).toHaveBeenCalled();
      expect(mockEmailService.sendTemplateEmail).toHaveBeenCalled();
    });

    it('should handle empty HR recipient and email send failure branches', async () => {
      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp2',
          firstName: 'John',
          lastName: 'Doe',
          employeeCode: 'E002',
          status: 'PROBATION',
          probationEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([]);
      await service.handleProbationEndReminders();

      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp3',
          firstName: 'Ria',
          lastName: 'D',
          employeeCode: 'E003',
          status: 'PROBATION',
          probationEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([
        { email: 'hr2@example.com', employee: null },
      ]);
      mockEmailService.sendTemplateEmail.mockRejectedValueOnce(new Error('mail-down'));
      await expect(service.handleProbationEndReminders()).resolves.not.toThrow();
    });
  });

  describe('handleContractExpiryAlerts', () => {
    it('should find contract employees with expiring contracts', async () => {
      const mockEmployees = [
        {
          id: 'emp1',
          firstName: 'Bob',
          lastName: 'Johnson',
          employmentType: 'CONTRACT',
          status: 'ACTIVE',
          contractEndDate: new Date(),
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);

      await service.handleContractExpiryAlerts();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handleContractExpiryAlerts()).resolves.not.toThrow();
    });

    it('should notify HR and handle missing recipient / send failure branches', async () => {
      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-contract-1',
          firstName: 'Bob',
          lastName: 'Johnson',
          employeeCode: 'C001',
          employmentType: 'CONTRACT',
          status: 'ACTIVE',
          contractEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([
        { email: 'hr-contract@example.com', employee: null },
      ]);
      mockEmailService.sendTemplateEmail.mockResolvedValueOnce(undefined);
      await service.handleContractExpiryAlerts();
      expect(mockEmailService.sendTemplateEmail).toHaveBeenCalled();

      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-contract-2',
          firstName: 'No',
          lastName: 'Recipient',
          employeeCode: 'C002',
          employmentType: 'CONTRACT',
          status: 'ACTIVE',
          contractEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([]);
      await service.handleContractExpiryAlerts();

      mockPrismaService.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-contract-3',
          firstName: 'Fail',
          lastName: 'Send',
          employeeCode: 'C003',
          employmentType: 'CONTRACT',
          status: 'ACTIVE',
          contractEndDate: new Date(),
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([
        { email: 'hr3@example.com', employee: null },
      ]);
      mockEmailService.sendTemplateEmail.mockRejectedValueOnce(new Error('smtp-failure'));
      await expect(service.handleContractExpiryAlerts()).resolves.not.toThrow();
    });
  });

  describe('handleEmployeeDocumentExpiryAlerts', () => {
    it('should notify for expiring documents and mark alert timestamp', async () => {
      mockPrismaService.employeeDocument.findMany.mockResolvedValueOnce([
        {
          id: 'doc-1',
          employeeId: 'emp-1',
          documentType: 'PASSPORT',
          expiryDate: new Date(),
          employee: {
            id: 'emp-1',
            firstName: 'Alex',
            lastName: 'Doe',
            employeeCode: 'E100',
            workEmail: 'alex@example.com',
            mobileWork: '+919999999999',
            companyId: 'company-1',
          },
        },
      ]);
      mockPrismaService.user.findMany.mockResolvedValueOnce([
        {
          email: 'hr@example.com',
          employee: {
            id: 'hr-1',
            workEmail: 'hr.work@example.com',
            mobileWork: '+918888888888',
          },
        },
      ]);
      mockNotificationsService.sendSystemNotification.mockResolvedValueOnce({
        emailSent: 1,
        smsSent: 1,
        errors: [],
      });
      mockPrismaService.employeeDocument.update.mockResolvedValueOnce({});

      await service.handleEmployeeDocumentExpiryAlerts();

      expect(mockPrismaService.employeeDocument.findMany).toHaveBeenCalled();
      expect(mockNotificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: expect.stringContaining('Document Expiry Alert'),
        })
      );
      expect(mockPrismaService.employeeDocument.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'doc-1' },
        })
      );
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employeeDocument.findMany.mockRejectedValueOnce(
        new Error('document-query-failed')
      );

      await expect(service.handleEmployeeDocumentExpiryAlerts()).resolves.not.toThrow();
    });
  });

  describe('handleAttendanceRegularizationReminders', () => {
    it('should find pending regularizations and send reminders', async () => {
      const mockRegularizations = [
        {
          id: 'reg1',
          employeeId: 'emp1',
          status: 'PENDING',
          employee: {
            id: 'emp1',
            firstName: 'Alice',
            lastName: 'Brown',
          },
        },
      ];

      mockPrismaService.attendanceRegularization.findMany.mockResolvedValue(mockRegularizations);

      await service.handleAttendanceRegularizationReminders();

      expect(mockPrismaService.attendanceRegularization.findMany).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.attendanceRegularization.findMany.mockRejectedValue(
        new Error('Database error')
      );

      await expect(service.handleAttendanceRegularizationReminders()).resolves.not.toThrow();
    });

    it('should build recipients from employee and manager emails', async () => {
      mockPrismaService.attendanceRegularization.findMany.mockResolvedValueOnce([
        {
          id: 'reg2',
          employeeId: 'emp2',
          date: new Date(),
          type: 'MISSED',
          employee: {
            id: 'emp2',
            firstName: 'Alice',
            lastName: 'Brown',
            workEmail: null,
            personalEmail: 'alice.personal@example.com',
            reportingManagerId: 'mgr-1',
          },
        },
      ]);
      mockPrismaService.employee.findUnique.mockResolvedValueOnce({
        id: 'mgr-1',
        workEmail: 'manager@example.com',
      });
      mockEmailService.sendTemplateEmail.mockResolvedValueOnce(undefined);

      await service.handleAttendanceRegularizationReminders();

      expect(mockPrismaService.employee.findUnique).toHaveBeenCalledWith({
        where: { id: 'mgr-1' },
      });
      expect(mockEmailService.sendTemplateEmail).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining(['alice.personal@example.com', 'manager@example.com']),
        expect.any(Object)
      );
    });

    it('should handle no-recipient and send error branches in reminders', async () => {
      mockPrismaService.attendanceRegularization.findMany.mockResolvedValueOnce([
        {
          id: 'reg3',
          employeeId: 'emp3',
          date: new Date(),
          type: 'MISSED',
          employee: {
            id: 'emp3',
            firstName: 'No',
            lastName: 'Recipient',
            workEmail: null,
            personalEmail: null,
            reportingManagerId: null,
          },
        },
      ]);
      await service.handleAttendanceRegularizationReminders();

      mockPrismaService.attendanceRegularization.findMany.mockResolvedValueOnce([
        {
          id: 'reg4',
          employeeId: 'emp4',
          date: new Date(),
          type: 'MISSED',
          employee: {
            id: 'emp4',
            firstName: 'Err',
            lastName: 'Send',
            workEmail: 'err@example.com',
            personalEmail: null,
            reportingManagerId: null,
          },
        },
      ]);
      mockEmailService.sendTemplateEmail.mockRejectedValueOnce(new Error('send-failed'));
      await expect(service.handleAttendanceRegularizationReminders()).resolves.not.toThrow();
    });
  });

  describe('handlePerformanceReviewCycle', () => {
    it('should create per-company performance reviews for active employees', async () => {
      const mockEmployees = [
        {
          id: 'emp1',
          companyId: 'company-1',
          reportingManagerId: 'mgr1',
        },
      ];

      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.reviewCycle.findFirst.mockResolvedValue(null);
      mockPrismaService.reviewCycle.create.mockResolvedValue({ id: 'review-cycle-1' });
      mockPrismaService.performanceReview.createMany.mockResolvedValue({});

      await service.handlePerformanceReviewCycle();

      expect(mockPrismaService.employee.findMany).toHaveBeenCalled();
      expect(mockPrismaService.reviewCycle.findFirst).toHaveBeenCalled();
      expect(mockPrismaService.performanceReview.createMany).toHaveBeenCalled();
      // Reviews must be scoped to the company's own employees only.
      const createManyArg =
        mockPrismaService.performanceReview.createMany.mock.calls[0][0];
      expect(createManyArg.data).toEqual([
        { reviewCycleId: 'review-cycle-1', employeeId: 'emp1', managerId: 'mgr1' },
      ]);
    });

    it('should skip a company whose review cycle already exists', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([
        { id: 'emp1', companyId: 'company-1', reportingManagerId: 'mgr1' },
      ]);
      mockPrismaService.reviewCycle.findFirst.mockResolvedValue({
        id: 'existing',
      });

      await service.handlePerformanceReviewCycle();

      expect(mockPrismaService.reviewCycle.create).not.toHaveBeenCalled();
      expect(mockPrismaService.performanceReview.createMany).not.toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      mockPrismaService.employee.findMany.mockRejectedValue(new Error('Database error'));

      await expect(service.handlePerformanceReviewCycle()).resolves.not.toThrow();
    });
  });

  describe('retention policy jobs', () => {
    it('should run candidate retention automation', async () => {
      mockCandidatesService.runRetentionPolicy.mockResolvedValueOnce({
        processed: 2,
        cutoff: new Date('2026-01-01T00:00:00.000Z'),
      });

      await expect(service.handleCandidateRetentionPolicy()).resolves.not.toThrow();
      expect(mockCandidatesService.runRetentionPolicy).toHaveBeenCalledWith();
    });

    it('should run biometric retention automation in enforce mode', async () => {
      mockBiometricService.enforceRetentionPolicy.mockResolvedValueOnce({
        processed: 3,
        totalDue: 3,
        dryRun: false,
      });

      await expect(service.handleBiometricRetentionPolicy()).resolves.not.toThrow();
      expect(mockBiometricService.enforceRetentionPolicy).toHaveBeenCalledWith({
        dryRun: false,
      });
    });

    it('should trigger audit retention policy job', async () => {
      await expect(service.handleAuditLogRetentionPolicy()).resolves.not.toThrow();
      expect(mockAuditLogsService.applyDefaultRetentionPolicy).toHaveBeenCalledWith();
    });
  });

  describe('module 3 automation jobs', () => {
    it('should run auto check-out reminders for active companies', async () => {
      mockPrismaService.company.findMany.mockResolvedValueOnce([{ id: 'company-1' }]);
      mockAttendanceService.generateAutoCheckoutReminders.mockResolvedValueOnce({
        remindersCreated: 2,
      });

      await expect(service.handleAutoCheckoutReminders()).resolves.not.toThrow();

      expect(mockPrismaService.company.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isActive: true },
        })
      );
      expect(mockAttendanceService.generateAutoCheckoutReminders).toHaveBeenCalledWith('company-1');
    });

    it('should run WFH location challenge and activity gap jobs', async () => {
      await expect(service.handleWfhLocationVerificationChallenges()).resolves.not.toThrow();
      await expect(service.handleWfhActivityTrackingGaps()).resolves.not.toThrow();

      expect(mockWfhRequestsService.generatePeriodicLocationChallenges).toHaveBeenCalledWith();
      expect(mockWfhRequestsService.processActivityTrackingGaps).toHaveBeenCalledWith();
    });
  });

  describe('module 4 leave policy automation jobs', () => {
    it('should have Cron metadata for accrual, carry-forward, and lapse jobs', () => {
      const getCronTime = (methodName: string) =>
        (Reflect as any).getMetadata(
          'SCHEDULE_CRON_OPTIONS',
          (SchedulerService.prototype as any)[methodName]
        )?.cronTime;

      expect(getCronTime('handleLeaveCarryForward')).toBe('30 2 1 4 *');
      expect(getCronTime('handleLeaveAccruals')).toBe('15 3 1 * *');
      expect(getCronTime('handleLeaveLapse')).toBe('30 4 * * *');
    });

    it('should run leave carry-forward after annual reset with explicit source and target years', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-04-01T02:30:00.000Z'));
      mockLeavesService.processCarryForward.mockResolvedValueOnce({
        fromYear: 2025,
        toYear: 2026,
        processed: 3,
      });

      await expect(service.handleLeaveCarryForward()).resolves.not.toThrow();

      expect(mockDistributedJobLockService.runExclusive).toHaveBeenCalledWith(
        'handleLeaveCarryForward',
        expect.any(Function),
        2 * 60 * 60 * 1000
      );
      expect(mockLeavesService.processCarryForward).toHaveBeenCalledWith({
        fromYear: 2025,
        toYear: 2026,
      });
    });

    it('should run leave accruals for the scheduler execution month and year', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-05-01T03:15:00.000Z'));
      mockLeavesService.processLeaveAccruals.mockResolvedValueOnce({
        month: 5,
        year: 2026,
        processed: 7,
      });

      await expect(service.handleLeaveAccruals()).resolves.not.toThrow();

      expect(mockDistributedJobLockService.runExclusive).toHaveBeenCalledWith(
        'handleLeaveAccruals',
        expect.any(Function),
        2 * 60 * 60 * 1000
      );
      expect(mockLeavesService.processLeaveAccruals).toHaveBeenCalledWith({
        month: 5,
        year: 2026,
      });
    });

    it('should run daily leave lapse processing through the leave engine', async () => {
      mockLeavesService.processLeaveLapse.mockResolvedValueOnce({
        referenceDate: new Date('2026-06-30T00:00:00.000Z'),
        lapsedCount: 2,
      });

      await expect(service.handleLeaveLapse()).resolves.not.toThrow();

      expect(mockDistributedJobLockService.runExclusive).toHaveBeenCalledWith(
        'handleLeaveLapse',
        expect.any(Function),
        60 * 60 * 1000
      );
      expect(mockLeavesService.processLeaveLapse).toHaveBeenCalledWith({});
    });

    it('should handle leave policy engine failures without crashing the scheduler', async () => {
      mockLeavesService.processLeaveLapse.mockRejectedValueOnce(new Error('lapse-failed'));

      await expect(service.handleLeaveLapse()).resolves.not.toThrow();
    });
  });

  describe('triggerJob', () => {
    it('should trigger daily attendance auto-close job', async () => {
      mockPrismaService.attendance.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('dailyAttendanceAutoClose');

      expect(result).toBe('Daily attendance auto-close job triggered');
    });

    it('should trigger module 3 attendance automation jobs', async () => {
      mockPrismaService.company.findMany.mockResolvedValueOnce([]);

      await expect(service.triggerJob('autoCheckoutReminders')).resolves.toBe(
        'Auto check-out reminders job triggered'
      );
      await expect(service.triggerJob('wfhLocationVerificationChallenges')).resolves.toBe(
        'WFH location verification challenge job triggered'
      );
      await expect(service.triggerJob('wfhActivityTrackingGaps')).resolves.toBe(
        'WFH activity tracking gap job triggered'
      );
    });

    it('should trigger monthly payroll generation job', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('monthlyPayrollGeneration');

      expect(result).toBe('Monthly payroll generation job triggered');
    });

    it('should trigger leave balance reset job', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('leaveBalanceReset');

      expect(result).toBe('Leave balance reset job triggered');
    });

    it('should trigger module 4 leave policy automation jobs', async () => {
      await expect(service.triggerJob('leaveCarryForward')).resolves.toBe(
        'Leave carry-forward job triggered'
      );
      await expect(service.triggerJob('leaveAccruals')).resolves.toBe(
        'Leave accrual job triggered'
      );
      await expect(service.triggerJob('leaveLapse')).resolves.toBe('Leave lapse job triggered');

      expect(mockLeavesService.processCarryForward).toHaveBeenCalled();
      expect(mockLeavesService.processLeaveAccruals).toHaveBeenCalled();
      expect(mockLeavesService.processLeaveLapse).toHaveBeenCalled();
    });

    it('should trigger birthday notifications job', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('birthdayNotifications');

      expect(result).toBe('Birthday notifications job triggered');
    });

    it('should trigger recognition celebration automation job', async () => {
      const result = await service.triggerJob('recognitionCelebrationAutomation');

      expect(result).toBe('Recognition celebration automation job triggered');
      expect(mockRecognitionService.createAutomatedCelebrationRecognitions).toHaveBeenCalled();
    });

    it('should trigger probation end reminders job', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('probationEndReminders');

      expect(result).toBe('Probation end reminders job triggered');
    });

    it('should trigger contract expiry alerts job', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('contractExpiryAlerts');

      expect(result).toBe('Contract expiry alerts job triggered');
    });

    it('should trigger employee document expiry alerts job', async () => {
      mockPrismaService.employeeDocument.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('employeeDocumentExpiryAlerts');

      expect(result).toBe('Employee document expiry alerts job triggered');
    });

    it('should trigger attendance regularization reminders job', async () => {
      mockPrismaService.attendanceRegularization.findMany.mockResolvedValue([]);

      const result = await service.triggerJob('attendanceRegularizationReminders');

      expect(result).toBe('Attendance regularization reminders job triggered');
    });

    it('should trigger performance review cycle job', async () => {
      mockPrismaService.reviewCycle.findFirst.mockResolvedValue({
        id: 'existing',
      });

      const result = await service.triggerJob('performanceReviewCycle');

      expect(result).toBe('Performance review cycle job triggered');
    });

    it('should trigger audit retention policy job', async () => {
      const result = await service.triggerJob('auditLogRetentionPolicy');
      expect(result).toBe('Audit log retention policy job triggered');
    });

    it('should trigger candidate retention policy job', async () => {
      const result = await service.triggerJob('candidateRetentionPolicy');
      expect(result).toBe('Candidate retention policy job triggered');
    });

    it('should trigger biometric retention policy job', async () => {
      const result = await service.triggerJob('biometricRetentionPolicy');
      expect(result).toBe('Biometric retention policy job triggered');
    });

    it('should return unknown job message for invalid job name', async () => {
      const result = await service.triggerJob('invalidJob');

      expect(result).toBe('Unknown job: invalidJob');
    });
  });
});
