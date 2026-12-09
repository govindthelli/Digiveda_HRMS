import { ReportsService } from './reports.service';

/** Phase 2: how the existing scheduler and the delivery ledger share schedules. */
describe('ReportsService with the delivery ledger', () => {
  const now = new Date('2026-11-30T09:30:00.000Z');
  const schedule = (id: string, companyId: string) => ({
    id,
    reportId: `report-${id}`,
    frequency: 'DAILY',
    dayOfWeek: null,
    dayOfMonth: null,
    timeOfDay: '09:00',
    timezone: 'UTC',
    exportFormat: 'CSV',
    recipientEmails: ['ops@example.com'],
    recipientEmployeeIds: [],
    isActive: true,
    lastRunAt: null,
    report: {
      id: `report-${id}`,
      name: 'Daily Ops',
      module: 'employees',
      companyId,
      queryConfig: {},
      columns: [],
    },
  });
  const prisma = {
    scheduledReport: { findMany: jest.fn(), update: jest.fn() },
    savedReport: { update: jest.fn() },
    employee: { findMany: jest.fn(), findFirst: jest.fn() },
  };
  const flags = { resolvePipeline: jest.fn(), hasLedgerRun: jest.fn() };
  let service: ReportsService;
  let runSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new ReportsService(prisma as never, {} as never, {} as never, flags as never);
    prisma.employee.findMany.mockResolvedValue([
      { workEmail: 'ops@example.com', personalEmail: null },
    ]);
    prisma.scheduledReport.update.mockResolvedValue({});
    runSpy = jest
      .spyOn(service as any, 'runReportInternal')
      .mockResolvedValue({ emailFailedTo: [] } as any);
  });

  it('sends only LEGACY companies from the existing path', async () => {
    prisma.scheduledReport.findMany.mockResolvedValue([
      schedule('s-legacy', 'legacy-co'),
      schedule('s-ledger', 'ledger-co'),
      schedule('s-settling', 'settling-co'),
    ]);
    flags.resolvePipeline.mockImplementation(async (companyId: string) =>
      companyId === 'legacy-co' ? 'LEGACY' : companyId === 'ledger-co' ? 'LEDGER' : 'SETTLING'
    );
    flags.hasLedgerRun.mockResolvedValue(false);

    const result = await service.executeDueSchedules(now);

    expect(result).toEqual(expect.objectContaining({ executed: 1, ledgerManaged: 2, errors: [] }));
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(runSpy.mock.calls[0][2]).toEqual(expect.objectContaining({ scheduleId: 's-legacy' }));
    expect(prisma.scheduledReport.update).toHaveBeenCalledTimes(1);
  });

  it('never sends a period the ledger already claimed, even for a LEGACY company', async () => {
    prisma.scheduledReport.findMany.mockResolvedValue([schedule('s-1', 'legacy-co')]);
    flags.resolvePipeline.mockResolvedValue('LEGACY');
    flags.hasLedgerRun.mockResolvedValue(true);

    const result = await service.executeDueSchedules(now);

    expect(flags.hasLedgerRun).toHaveBeenCalledWith('s-1', 'DAILY:2026-11-30');
    expect(result).toEqual(expect.objectContaining({ executed: 0, ledgerManaged: 1 }));
    expect(runSpy).not.toHaveBeenCalled();
    expect(prisma.scheduledReport.update).not.toHaveBeenCalled();
  });

  it('keeps the existing behaviour when the ledger is not wired', async () => {
    const plain = new ReportsService(prisma as never, {} as never, {} as never);
    const spy = jest
      .spyOn(plain as any, 'runReportInternal')
      .mockResolvedValue({ emailFailedTo: [] } as any);
    prisma.scheduledReport.findMany.mockResolvedValue([schedule('s-1', 'any-co')]);

    const result = await plain.executeDueSchedules(now);

    expect(result).toEqual({ executed: 1, skipped: 0, partialDeliveries: 0, errors: [] });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['DAILY', 'Asia/Kolkata', '2026-11-30T20:00:00.000Z', 'DAILY:2026-12-01'],
    ['WEEKLY', 'UTC', '2026-11-30T09:00:00.000Z', 'WEEKLY:2026-W49'],
    ['BIWEEKLY', 'UTC', '2026-11-30T09:00:00.000Z', 'BIWEEKLY:2026-W49'],
    ['MONTHLY', 'UTC', '2026-11-30T09:00:00.000Z', 'MONTHLY:2026-11'],
    ['QUARTERLY', 'UTC', '2026-11-30T09:00:00.000Z', 'QUARTERLY:2026-Q4'],
    ['YEARLY', 'UTC', '2026-11-30T09:00:00.000Z', 'YEARLY:2026'],
  ])('period key for %s in %s at %s is %s', (frequency, timezone, at, expected) => {
    expect(service.schedulePeriodKey({ frequency, timezone }, new Date(at))).toBe(expected);
  });

  it('excludes employees who left the company from ledger recipients only', async () => {
    prisma.employee.findMany.mockResolvedValue([]);
    await service.resolveLedgerRecipients(['ops@example.com'], ['emp-1'], 'company-1');
    for (const [args] of prisma.employee.findMany.mock.calls) {
      expect(args.where).toEqual(
        expect.objectContaining({
          companyId: 'company-1',
          employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED'] },
        })
      );
    }
    expect(await service.resolveLedgerRecipients(['ops@example.com'], [], '')).toEqual([]);
  });

  it('builds the export once as bytes with the right file name and type', async () => {
    jest
      .spyOn(service as any, 'executeReportQuery')
      .mockResolvedValue([{ code: 'E1', name: 'Asha' }]);
    prisma.savedReport.update.mockResolvedValue({});
    const report = {
      id: 'r-1',
      name: 'Head Count!',
      module: 'employees',
      companyId: 'c-1',
      queryConfig: {},
      columns: [],
    };

    const csv = await service.buildScheduledExport(report, 'CSV');
    expect(csv).toEqual(
      expect.objectContaining({ fileName: 'head_count.csv', mimeType: 'text/csv', totalRecords: 1 })
    );
    expect(csv.buffer.toString('utf8')).toBe('code,name\nE1,Asha');

    const excel = await service.buildScheduledExport(report, 'EXCEL');
    expect(excel.fileName).toBe('head_count.xlsx');
    expect(excel.buffer.subarray(0, 2).toString('ascii')).toBe('PK');
    expect(prisma.savedReport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r-1' },
        data: expect.objectContaining({ runCount: { increment: 1 } }),
      })
    );
  });
});
