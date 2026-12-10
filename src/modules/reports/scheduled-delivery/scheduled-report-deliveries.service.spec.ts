import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '../../../common/authorization/authorization.service';
import { ScheduledReportDeliveriesService } from './scheduled-report-deliveries.service';

const COMPANY = 'company-a';
const OTHER = 'company-b';

type UserOptions = {
  companyId?: string | null;
  permissions?: string[];
  scope?: 'OWN' | 'TEAM' | 'COMPANY';
  isSuperAdmin?: boolean;
  email?: string;
  employeeId?: string;
};

function user(options: UserOptions = {}) {
  const permissions = options.permissions ?? ['reports.scheduled_delivery.read'];
  return {
    id: 'user-1',
    email: options.email ?? 'admin@a.test',
    companyId: options.companyId === undefined ? COMPANY : options.companyId,
    isSuperAdmin: options.isSuperAdmin ?? false,
    role: { code: options.isSuperAdmin ? 'SUPER_ADMIN' : 'ADMIN' },
    employee: options.employeeId
      ? { id: options.employeeId, companyId: options.companyId ?? COMPANY }
      : undefined,
    permissions,
    permissionGrants: permissions.map(code => ({ code, scope: options.scope ?? 'COMPANY' })),
  } as never;
}

function delivery(
  overrides: Record<string, unknown> = {},
  runOverrides: Record<string, unknown> = {}
) {
  return {
    id: 'delivery-1',
    companyId: COMPANY,
    runId: 'run-1',
    recipientEmail: 'ann@a.test',
    status: 'UNCERTAIN',
    attemptCount: 1,
    run: {
      id: 'run-1',
      status: 'COMPLETED_WITH_FAILURES',
      deliveryMode: 'ATTACHMENT',
      exportPath: 'exports/run-1.csv',
      exportDeletedAt: null,
      exportExpiresAt: new Date(Date.now() + 86_400_000),
      schedule: {
        id: 'schedule-1',
        isActive: true,
        recipientEmails: ['ann@a.test'],
        recipientEmployeeIds: [],
        report: { companyId: COMPANY },
      },
      ...runOverrides,
    },
    ...overrides,
  };
}

describe('ScheduledReportDeliveriesService', () => {
  const prisma = {
    scheduledReportRun: {
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      groupBy: jest.fn(),
    },
    scheduledReportDelivery: {
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      groupBy: jest.fn(),
    },
    scheduledReportDeliveryAttempt: { findMany: jest.fn() },
    employee: { findFirst: jest.fn(), findMany: jest.fn() },
    persistAuditLog: jest.fn(),
  };
  const reports = {
    resolveLedgerRecipients: jest.fn(),
    employeeEmailAddresses: jest.fn(),
  };
  const flags = {
    getCompanyFlag: jest.fn(),
    setCompanyFlag: jest.fn(),
    isGlobalSwitchOn: jest.fn(),
    pipelineFor: jest.fn(),
  };
  const files = { getSignedUrl: jest.fn() };
  let service: ScheduledReportDeliveriesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.scheduledReportRun.findMany.mockResolvedValue([]);
    prisma.scheduledReportRun.count.mockResolvedValue(0);
    prisma.scheduledReportDelivery.updateMany.mockResolvedValue({ count: 1 });
    prisma.scheduledReportRun.updateMany.mockResolvedValue({ count: 1 });
    reports.resolveLedgerRecipients.mockResolvedValue(['ann@a.test']);
    reports.employeeEmailAddresses.mockResolvedValue([]);
    flags.getCompanyFlag.mockResolvedValue({ enabled: true, changedAt: null });
    flags.isGlobalSwitchOn.mockReturnValue(true);
    flags.pipelineFor.mockReturnValue('LEDGER');
    files.getSignedUrl.mockResolvedValue('https://storage.test/x?sig=1');
    service = new ScheduledReportDeliveriesService(
      prisma as never,
      new AuthorizationService(prisma as never),
      reports as never,
      flags as never,
      files as never
    );
  });

  describe('scope', () => {
    it('lists only the caller company in the standard list envelope', async () => {
      prisma.scheduledReportRun.count.mockResolvedValue(45);
      const result = await service.listRuns(user(), { page: 2, limit: 20 });
      expect(prisma.scheduledReportRun.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ companyId: COMPANY }),
          skip: 20,
          take: 20,
        })
      );
      expect(result.meta).toEqual({ total: 45, page: 2, limit: 20, totalPages: 3 });
      expect(prisma.persistAuditLog).not.toHaveBeenCalled();
    });

    it('refuses a companyId of another company with 403', async () => {
      await expect(service.listRuns(user(), { companyId: OTHER })).rejects.toBeInstanceOf(
        ForbiddenException
      );
    });

    it('refuses a caller without the permission (ADMIN gets no bypass)', async () => {
      await expect(service.listRuns(user({ permissions: [] }), {})).rejects.toBeInstanceOf(
        ForbiddenException
      );
    });

    it('refuses an OWN or TEAM grant: delivery records need company scope', async () => {
      prisma.employee.findMany.mockResolvedValue([]);
      await expect(
        service.listRuns(user({ scope: 'TEAM', employeeId: 'emp-1' }), {})
      ).rejects.toThrow(/company-wide access/);
    });

    it('hides a run from another company with 404', async () => {
      prisma.scheduledReportRun.findFirst.mockResolvedValue(null);
      await expect(service.getRun(user(), 'run-other')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.scheduledReportRun.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'run-other', companyId: COMPANY } })
      );
    });

    it('requires an explicit company for a platform administrator and audits the access', async () => {
      const platform = user({ isSuperAdmin: true, companyId: null, permissions: [] });
      await expect(service.listRuns(platform, {})).rejects.toBeInstanceOf(BadRequestException);

      await service.listRuns(platform, { companyId: OTHER }, { ipAddress: '10.0.0.1' });
      expect(prisma.scheduledReportRun.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ companyId: OTHER }) })
      );
      expect(prisma.persistAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'REPORT_DELIVERY_PLATFORM_ACCESS',
          companyId: OTHER,
          userId: 'user-1',
          ipAddress: '10.0.0.1',
        })
      );
    });
  });

  describe('resend', () => {
    const resender = () => user({ permissions: ['reports.scheduled_delivery.resend'] });
    const reason = 'Recipient reported the email never arrived';

    it('queues an UNCERTAIN delivery, reopens the run and writes the audit row', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(delivery());

      const result = await service.resend(
        resender(),
        'delivery-1',
        { reason },
        { ipAddress: '10.0.0.2' }
      );

      expect(result).toEqual(
        expect.objectContaining({ status: 'PENDING', previousStatus: 'UNCERTAIN' })
      );
      expect(prisma.scheduledReportDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: 'delivery-1', companyId: COMPANY, status: 'UNCERTAIN', attemptCount: 1 },
        data: expect.objectContaining({
          status: 'PENDING',
          manualResendPending: true,
          lastManualResendById: 'user-1',
          lastManualResendReason: reason,
          countedAttempts: 0,
        }),
      });
      expect(prisma.scheduledReportRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', companyId: COMPANY, status: 'COMPLETED_WITH_FAILURES' },
        data: { status: 'DELIVERING', completedAt: null },
      });
      expect(prisma.persistAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'REPORT_DELIVERY_MANUAL_RESEND',
          userId: 'user-1',
          companyId: COMPANY,
          entityId: 'delivery-1',
          ipAddress: '10.0.0.2',
          newValue: expect.objectContaining({
            reason,
            recipient: 'ann@a.test',
            previousStatus: 'UNCERTAIN',
          }),
        })
      );
    });

    it('accepts FAILED deliveries too', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(delivery({ status: 'FAILED' }));
      await expect(service.resend(resender(), 'delivery-1', { reason })).resolves.toEqual(
        expect.objectContaining({ previousStatus: 'FAILED' })
      );
    });

    it.each(['SENT', 'PENDING', 'SENDING', 'RETRYABLE', 'CANCELLED'])(
      'refuses a %s delivery with 409',
      async status => {
        prisma.scheduledReportDelivery.findFirst.mockResolvedValue(delivery({ status }));
        await expect(service.resend(resender(), 'delivery-1', { reason })).rejects.toBeInstanceOf(
          ConflictException
        );
        expect(prisma.scheduledReportDelivery.updateMany).not.toHaveBeenCalled();
      }
    );

    it('requires a reason of at least 10 characters', async () => {
      await expect(
        service.resend(resender(), 'delivery-1', { reason: '  short  ' })
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses when the stored export has expired', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(
        delivery({}, { exportDeletedAt: new Date() })
      );
      await expect(service.resend(resender(), 'delivery-1', { reason })).rejects.toThrow(
        /7-day retention/
      );
    });

    it('refuses when the schedule is off', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(
        delivery({}, { schedule: { ...delivery().run.schedule, isActive: false } })
      );
      await expect(service.resend(resender(), 'delivery-1', { reason })).rejects.toThrow(
        /turned off/
      );
    });

    it('revalidates the recipient before queueing', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(delivery());
      reports.resolveLedgerRecipients.mockResolvedValue([]);
      await expect(service.resend(resender(), 'delivery-1', { reason })).rejects.toThrow(
        /no longer/
      );
      expect(prisma.scheduledReportDelivery.updateMany).not.toHaveBeenCalled();
    });

    it('reports a concurrent change with 409 instead of overwriting it', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(delivery());
      prisma.scheduledReportDelivery.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.resend(resender(), 'delivery-1', { reason })).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(prisma.persistAuditLog).not.toHaveBeenCalled();
    });

    it('hides another company delivery with 404 and needs the resend permission', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(null);
      await expect(service.resend(resender(), 'delivery-x', { reason })).rejects.toBeInstanceOf(
        NotFoundException
      );
      await expect(service.resend(user(), 'delivery-1', { reason })).rejects.toBeInstanceOf(
        ForbiddenException
      );
    });

    it('lets a platform administrator resend only in the named company, marked in the audit row', async () => {
      const base = delivery();
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue({
        ...base,
        companyId: OTHER,
        run: { ...base.run, schedule: { ...base.run.schedule, report: { companyId: OTHER } } },
      });
      const platform = user({ isSuperAdmin: true, companyId: null, permissions: [] });

      await expect(service.resend(platform, 'delivery-1', { reason })).rejects.toBeInstanceOf(
        BadRequestException
      );
      await service.resend(platform, 'delivery-1', { reason, companyId: OTHER });

      expect(prisma.scheduledReportDelivery.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { id: 'delivery-1', companyId: OTHER } })
      );
      expect(prisma.persistAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: OTHER,
          newValue: expect.objectContaining({ platformAdministrator: true }),
        })
      );
    });
  });

  describe('settings', () => {
    it('needs the manage permission to change the flag and audits the change', async () => {
      await expect(service.updateSettings(user(), { enabled: true })).rejects.toBeInstanceOf(
        ForbiddenException
      );

      flags.getCompanyFlag.mockResolvedValueOnce({ enabled: false, changedAt: null });
      const manager = user({
        permissions: ['reports.scheduled_delivery.manage', 'reports.scheduled_delivery.read'],
      });
      await service.updateSettings(manager, { enabled: true });
      expect(flags.setCompanyFlag).toHaveBeenCalledWith(COMPANY, true, 'user-1');
      expect(prisma.persistAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'REPORT_DELIVERY_LEDGER_TOGGLED',
          oldValue: { enabled: false },
        })
      );
    });
  });

  describe('recipient download', () => {
    const downloadable = () =>
      delivery(
        { status: 'SENT' },
        { deliveryMode: 'DOWNLOAD_LINK', exportExpiresAt: new Date(Date.now() + 3_600_000) }
      );

    it('returns a short-lived storage URL to the recipient and audits it', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(downloadable());
      const recipient = user({ email: 'ANN@a.test', permissions: [] });

      const result = await service.createRecipientDownload(recipient, 'delivery-1');

      expect(result.url).toBe('https://storage.test/x?sig=1');
      expect(files.getSignedUrl).toHaveBeenCalledWith('exports/run-1.csv', 60, {
        userId: 'user-1',
        companyId: COMPANY,
      });
      expect(prisma.persistAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'REPORT_DELIVERY_EXPORT_DOWNLOADED', userId: 'user-1' })
      );
    });

    it('matches the recipient by work or personal email', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(downloadable());
      reports.employeeEmailAddresses.mockResolvedValue(['ann@a.test']);
      const recipient = user({ email: 'login@a.test', employeeId: 'emp-ann', permissions: [] });
      await expect(service.createRecipientDownload(recipient, 'delivery-1')).resolves.toEqual({
        url: 'https://storage.test/x?sig=1',
      });
      expect(reports.employeeEmailAddresses).toHaveBeenCalledWith('emp-ann', COMPANY);
    });

    it('returns 404 to anyone who is not the recipient, including admins', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValue(downloadable());
      await expect(
        service.createRecipientDownload(user({ email: 'admin@a.test' }), 'delivery-1')
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(files.getSignedUrl).not.toHaveBeenCalled();
    });

    it('returns 404 for another company and for attachment deliveries', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.createRecipientDownload(user({ email: 'ann@a.test' }), 'delivery-1')
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.scheduledReportDelivery.findFirst.mockResolvedValueOnce(delivery({ status: 'SENT' }));
      await expect(
        service.createRecipientDownload(user({ email: 'ann@a.test' }), 'delivery-1')
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns 410 after the export expired and 403 once the recipient is no longer eligible', async () => {
      prisma.scheduledReportDelivery.findFirst.mockResolvedValueOnce(
        delivery(
          { status: 'SENT' },
          { deliveryMode: 'DOWNLOAD_LINK', exportExpiresAt: new Date(Date.now() - 1000) }
        )
      );
      await expect(
        service.createRecipientDownload(user({ email: 'ann@a.test' }), 'delivery-1')
      ).rejects.toBeInstanceOf(GoneException);

      prisma.scheduledReportDelivery.findFirst.mockResolvedValueOnce(downloadable());
      reports.resolveLedgerRecipients.mockResolvedValueOnce([]);
      await expect(
        service.createRecipientDownload(user({ email: 'ann@a.test' }), 'delivery-1')
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
