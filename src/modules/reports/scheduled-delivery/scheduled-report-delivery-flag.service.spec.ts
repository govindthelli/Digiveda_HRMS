import { ScheduledReportDeliveryFlagService } from './scheduled-report-delivery-flag.service';

describe('ScheduledReportDeliveryFlagService', () => {
  const adminConfig = {
    getScheduledReportDeliveryLedger: jest.fn(),
    setScheduledReportDeliveryLedger: jest.fn(),
    listCompaniesWithScheduledReportDeliveryLedger: jest.fn(),
  };
  const prisma = {
    runAsSystem: jest.fn((work: () => unknown) => work()),
    scheduledReportRun: { findFirst: jest.fn() },
  };
  const now = new Date('2026-11-30T10:00:00.000Z');
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const original = process.env.SCHEDULED_REPORT_LEDGER_ENABLED;
  let service: ScheduledReportDeliveryFlagService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SCHEDULED_REPORT_LEDGER_ENABLED = 'true';
    service = new ScheduledReportDeliveryFlagService(prisma as never, adminConfig as never);
  });

  afterAll(() => {
    if (original === undefined) delete process.env.SCHEDULED_REPORT_LEDGER_ENABLED;
    else process.env.SCHEDULED_REPORT_LEDGER_ENABLED = original;
  });

  it.each([
    [true, null, 'LEDGER'],
    [true, 30, 'LEDGER'],
    [true, 5, 'SETTLING'],
    [false, 5, 'SETTLING'],
    [false, 30, 'LEGACY'],
    [false, null, 'LEGACY'],
  ])('enabled=%s changed %s min ago -> %s', (enabled, ago, expected) => {
    const changedAt = ago === null ? null : minutesAgo(ago as number);
    expect(service.pipelineFor({ enabled: enabled as boolean, changedAt }, now)).toBe(expected);
  });

  it('sends every company down the existing path when the global switch is off', async () => {
    process.env.SCHEDULED_REPORT_LEDGER_ENABLED = 'false';
    expect(service.pipelineFor({ enabled: true, changedAt: null }, now)).toBe('LEGACY');
    expect(await service.resolvePipeline('company-a', now)).toBe('LEGACY');
    expect(await service.listLedgerCompanyIds(now)).toEqual([]);
    expect(adminConfig.getScheduledReportDeliveryLedger).not.toHaveBeenCalled();
  });

  it('lists only settled ledger companies', async () => {
    adminConfig.listCompaniesWithScheduledReportDeliveryLedger.mockResolvedValue([
      { companyId: 'settled', changedAt: minutesAgo(60) },
      { companyId: 'fresh', changedAt: minutesAgo(1) },
      { companyId: 'legacy-date', changedAt: null },
    ]);
    expect(await service.listLedgerCompanyIds(now)).toEqual(['settled', 'legacy-date']);
  });

  it('skips a company for the tick when its flag cannot be read, and caches per tick', async () => {
    adminConfig.getScheduledReportDeliveryLedger.mockRejectedValueOnce(new Error('db down'));
    const cache = new Map();
    expect(await service.resolvePipeline('company-a', now, cache)).toBe('SETTLING');
    expect(await service.resolvePipeline('company-a', now, cache)).toBe('SETTLING');
    expect(adminConfig.getScheduledReportDeliveryLedger).toHaveBeenCalledTimes(1);
  });

  it('checks for a ledger claim by schedule and period', async () => {
    prisma.scheduledReportRun.findFirst
      .mockResolvedValueOnce({ id: 'run-1' })
      .mockResolvedValueOnce(null);
    expect(await service.hasLedgerRun('schedule-1', 'DAILY:2026-11-30')).toBe(true);
    expect(await service.hasLedgerRun('schedule-1', 'DAILY:2026-12-01')).toBe(false);
    expect(prisma.scheduledReportRun.findFirst).toHaveBeenCalledWith({
      where: { scheduleId: 'schedule-1', periodKey: 'DAILY:2026-11-30' },
      select: { id: true },
    });
  });
});
