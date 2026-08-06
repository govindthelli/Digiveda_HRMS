import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';

describe('ReportsService', () => {
  let service: ReportsService;
  const actor = {
    employeeId: 'user-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;
  const emailService = {
    sendEmail: jest.fn(),
  };
  const distributedJobLockService = {
    runExclusive: jest.fn(),
  };

  const prisma = {
    savedReport: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    scheduledReport: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
    },
    leaveBalance: {
      findMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    emailService.sendEmail.mockResolvedValue({ success: true, messageId: 'msg-1' });
    service = new ReportsService(
      prisma as any,
      emailService as any,
      distributedJobLockService as any
    );
  });

  it('creates report with defaults', async () => {
    prisma.savedReport.create.mockResolvedValue({ id: 'report-1', defaultFormat: 'TABLE' });

    const result = await service.create(
      {
        name: 'Headcount',
        category: 'Workforce',
        module: 'employees',
        queryConfig: {},
        columns: [],
        companyId: 'company-1',
      } as any,
      actor
    );

    expect(result.id).toBe('report-1');
    expect(prisma.savedReport.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isPublic: false,
          defaultFormat: 'TABLE',
          exportFormats: [],
        }),
      })
    );
  });

  it('lists reports with paging and filters', async () => {
    prisma.savedReport.findMany.mockResolvedValue([{ id: 'report-1' }]);
    prisma.savedReport.count.mockResolvedValue(21);

    const result = await service.findAll(
      { companyId: 'company-1', search: 'head', page: 2, limit: 10 } as any,
      actor
    );

    expect(result.total).toBe(21);
    expect(result.page).toBe(2);
    expect(result.totalPages).toBe(3);
    expect(prisma.savedReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 })
    );
  });

  it('maps category/module/createdBy/isPublic filters in findAll', async () => {
    prisma.savedReport.findMany.mockResolvedValue([]);
    prisma.savedReport.count.mockResolvedValue(0);

    await service.findAll(
      {
        companyId: 'company-1',
        category: 'Workforce',
        module: 'employees',
        createdById: 'user-1',
        isPublic: true,
      } as any,
      actor
    );

    expect(prisma.savedReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          category: 'Workforce',
          module: 'employees',
          createdById: 'user-1',
          isPublic: true,
        }),
      })
    );
  });

  it('gets report by id and throws when not found', async () => {
    prisma.savedReport.findUnique
      .mockResolvedValueOnce({
        id: 'report-1',
        companyId: 'company-1',
        createdById: 'user-1',
        isPublic: false,
        schedules: [],
      })
      .mockResolvedValueOnce(null);

    const found = await service.findOne('report-1', actor);
    expect(found.id).toBe('report-1');

    await expect(service.findOne('missing', actor)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('updates, deletes and toggles favorites', async () => {
    jest
      .spyOn(service as any, 'findReportForManagement')
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: false } as any)
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: false } as any)
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: true } as any)
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: false } as any);

    prisma.savedReport.update
      .mockResolvedValueOnce({ id: 'report-1', name: 'Updated' })
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: true })
      .mockResolvedValueOnce({ id: 'report-1', isFavorite: false });
    prisma.savedReport.delete.mockResolvedValue({ id: 'report-1' });

    const updated = await service.update('report-1', { name: 'Updated' } as any, actor);
    const removed = await service.remove('report-1', actor);
    const favOn = await service.toggleFavorite('report-1', actor);
    const favOff = await service.toggleFavorite('report-1', actor);

    expect(updated.name).toBe('Updated');
    expect(removed.id).toBe('report-1');
    expect(favOn.isFavorite).toBe(true);
    expect(favOff.isFavorite).toBe(false);
  });

  it('runs report and supports CSV/JSON/EXCEL/PDF export payloads', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      name: 'Employee Snapshot',
      module: 'employees',
      companyId: 'company-1',
      queryConfig: {},
      columns: [],
    } as any);
    jest.spyOn(service as any, 'executeReportQuery').mockResolvedValue([
      { employeeCode: 'EMP001', firstName: 'Asha' },
      { employeeCode: 'EMP002', firstName: 'Ravi' },
    ]);
    prisma.savedReport.update.mockResolvedValue({});

    const csv = await service.runReport('report-1', { exportFormat: 'CSV' }, actor);
    const json = await service.runReport('report-1', { exportFormat: 'JSON' }, actor);
    const excel = await service.runReport('report-1', { exportFormat: 'EXCEL' }, actor);
    const pdf = await service.runReport('report-1', { exportFormat: 'PDF' }, actor);

    expect(csv.exportFormat).toBe('CSV');
    expect(typeof csv.exportData).toBe('string');
    expect(csv.exportData).toContain('employeeCode,firstName');

    expect(json.exportFormat).toBe('JSON');
    expect(typeof json.exportData).toBe('string');

    expect(excel.exportData).toEqual(
      expect.objectContaining({
        format: 'EXCEL',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: expect.stringMatching(/\.xlsx$/),
      })
    );
    expect(typeof excel.exportData.base64).toBe('string');
    expect(excel.exportData.base64.length).toBeGreaterThan(0);

    expect(pdf.exportData).toEqual(
      expect.objectContaining({
        format: 'PDF',
        mimeType: 'application/pdf',
        filename: expect.stringMatching(/\.pdf$/),
      })
    );
    expect(typeof pdf.exportData.base64).toBe('string');
    expect(pdf.exportData.base64.length).toBeGreaterThan(0);
  });

  it('throws BadRequestException for unsupported export format', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      name: 'Employee Snapshot',
      module: 'employees',
      companyId: 'company-1',
      queryConfig: {},
      columns: [],
    } as any);
    jest.spyOn(service as any, 'executeReportQuery').mockResolvedValue([]);

    await expect(
      service.runReport('report-1', { exportFormat: 'XML' } as any, actor)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('executes mapped query and handles unknown model mapping', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1' }]);

    const mapped = await (service as any).executeReportQuery(
      'employees',
      { where: { isActive: true }, limit: 5 },
      { companyId: 'company-1' }
    );
    const unknownModule = await (service as any).executeReportQuery('unknown', {}, undefined);

    const originalEmployee = (prisma as any).employee;
    delete (prisma as any).employee;
    const missingModel = await (service as any).executeReportQuery('employees', {}, undefined);
    (prisma as any).employee = originalEmployee;

    expect(mapped).toEqual([{ id: 'emp-1' }]);
    expect(unknownModule).toEqual([]);
    expect(missingModel).toEqual([]);
  });

  it('creates, lists, toggles and deletes schedules', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      companyId: 'company-1',
      createdById: 'user-1',
      isPublic: false,
      schedules: [],
    } as any);
    prisma.scheduledReport.create.mockResolvedValue({ id: 'schedule-1' });
    prisma.scheduledReport.findMany.mockResolvedValue([{ id: 'schedule-1' }]);
    prisma.scheduledReport.findUnique
      .mockResolvedValueOnce({ id: 'schedule-1', isActive: true })
      .mockResolvedValueOnce(null);
    prisma.scheduledReport.update.mockResolvedValue({ id: 'schedule-1', isActive: false });
    prisma.scheduledReport.delete.mockResolvedValue({ id: 'schedule-1' });

    const created = await service.createSchedule(
      {
        reportId: 'report-1',
        frequency: 'WEEKLY',
        dayOfWeek: 1,
        timeOfDay: '09:00',
        recipientEmails: ['hr@company.com'],
      } as any,
      actor
    );
    const listed = await service.getSchedules('report-1', actor);
    jest
      .spyOn(service as any, 'findScheduleForManagement')
      .mockResolvedValueOnce({ id: 'schedule-1', isActive: true })
      .mockResolvedValueOnce({ id: 'schedule-1', isActive: true });
    const toggled = await service.toggleSchedule('schedule-1', actor);
    const deleted = await service.deleteSchedule('schedule-1', actor);

    expect(created.id).toBe('schedule-1');
    expect(listed).toEqual([{ id: 'schedule-1' }]);
    expect(toggled.isActive).toBe(false);
    expect(deleted.id).toBe('schedule-1');

    (service as any).findScheduleForManagement.mockRejectedValueOnce(
      new NotFoundException('Schedule not found')
    );
    await expect(service.toggleSchedule('missing', actor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('returns pre-built reports and categories', async () => {
    const prebuilt = await service.getPreBuiltReports();
    const categories = await service.getReportCategories();
    const headcount = prebuilt.find(report => report.id === 'headcount');
    const leaveBalance = prebuilt.find(report => report.id === 'leave-balance');

    expect(prebuilt.length).toBeGreaterThanOrEqual(100);
    expect(headcount).toEqual(
      expect.objectContaining({
        module: 'employees',
        queryConfig: expect.objectContaining({
          model: 'employee',
          where: expect.any(Object),
          select: expect.any(Object),
        }),
        columns: expect.arrayContaining([expect.objectContaining({ key: 'employeeCode' })]),
      })
    );
    expect(leaveBalance).toEqual(
      expect.objectContaining({
        module: 'leaves',
        queryConfig: expect.objectContaining({
          model: 'leaveBalance',
        }),
      })
    );
    expect(categories).toContain('Workforce');
  });

  it('supports whitelisted model overrides when executing report queries', async () => {
    prisma.leaveBalance.findMany.mockResolvedValue([{ id: 'lb-1' }]);

    const result = await (service as any).executeReportQuery('leaves', {
      model: 'leaveBalance',
      where: { year: 2026 },
      select: { id: true },
      orderBy: { currentBalance: 'desc' },
      limit: 25,
    });

    expect(result).toEqual([{ id: 'lb-1' }]);
    expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { year: 2026 },
        select: { id: true },
        orderBy: { currentBalance: 'desc' },
        take: 25,
      })
    );
  });

  it('covers csv formatting helper edge cases', () => {
    expect((service as any).toCsv([])).toBe('');

    const csv = (service as any).toCsv([
      { a: 'x,y', b: '"quoted"' },
      { a: 'simple', c: { nested: true } },
      123,
    ]);

    expect(csv).toContain('a,b,c,value');
    expect(csv).toContain('"x,y"');
    expect(csv).toContain('"""quoted"""');
  });

  it('returns input as-is when export formatter receives non-array payload', async () => {
    const payload = { status: 'ok' };
    const formatted = await (service as any).formatExportData(payload, 'CSV', 'Sample');
    expect(formatted).toEqual(payload);
  });

  it('emails report when recipientEmails are passed in run dto', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      name: 'Employee Snapshot',
      module: 'employees',
      companyId: 'company-1',
      queryConfig: {},
      columns: [],
    } as any);
    jest
      .spyOn(service as any, 'executeReportQuery')
      .mockResolvedValue([{ employeeCode: 'EMP001', firstName: 'Asha' }]);
    prisma.savedReport.update.mockResolvedValue({});
    // Recipient must resolve to a verified company member to be emailed.
    prisma.employee.findMany.mockResolvedValue([
      { workEmail: 'hr@example.com', personalEmail: null },
    ]);

    const result = await service.runReport(
      'report-1',
      {
        exportFormat: 'CSV',
        recipientEmails: ['hr@example.com'],
      } as any,
      actor
    );

    expect(emailService.sendEmail).toHaveBeenCalled();
    expect(result.emailedTo).toEqual(['hr@example.com']);
  });

  it('drops run recipients that are not members of the report company', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      name: 'Employee Snapshot',
      module: 'employees',
      companyId: 'company-1',
      queryConfig: {},
      columns: [],
    } as any);
    jest
      .spyOn(service as any, 'executeReportQuery')
      .mockResolvedValue([{ employeeCode: 'EMP001', firstName: 'Asha' }]);
    prisma.savedReport.update.mockResolvedValue({});
    // No employee in the company matches the supplied address.
    prisma.employee.findMany.mockResolvedValue([]);

    const result = await service.runReport(
      'report-1',
      {
        exportFormat: 'CSV',
        recipientEmails: ['attacker@evil.com'],
      } as any,
      actor
    );

    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(result.emailedTo).toEqual([]);
  });

  it('emails xlsx attachment when EXCEL export is requested', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'report-1',
      name: 'Employee Snapshot',
      module: 'employees',
      companyId: 'company-1',
      queryConfig: {},
      columns: [],
    } as any);
    jest
      .spyOn(service as any, 'executeReportQuery')
      .mockResolvedValue([{ employeeCode: 'EMP001', firstName: 'Asha' }]);
    prisma.savedReport.update.mockResolvedValue({});
    prisma.employee.findMany.mockResolvedValue([
      { workEmail: 'ops@example.com', personalEmail: null },
    ]);

    await service.runReport(
      'report-1',
      {
        exportFormat: 'EXCEL',
        recipientEmails: ['ops@example.com'],
      } as any,
      actor
    );

    expect(emailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['ops@example.com'],
        attachments: expect.arrayContaining([
          expect.objectContaining({
            filename: expect.stringMatching(/\.xlsx$/),
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            encoding: 'base64',
          }),
        ]),
      })
    );
  });

  it('executes due schedules and updates next run', async () => {
    const now = new Date('2026-03-05T09:30:00.000Z');
    prisma.scheduledReport.findMany.mockResolvedValue([
      {
        id: 'schedule-1',
        reportId: 'report-1',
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
          id: 'report-1',
          name: 'Daily Ops',
          module: 'employees',
          companyId: 'company-1',
          queryConfig: {},
          columns: [],
        },
      },
    ]);
    prisma.scheduledReport.update.mockResolvedValue({ id: 'schedule-1' });
    prisma.employee.findMany.mockResolvedValue([
      { workEmail: 'ops@example.com', personalEmail: null },
    ]);

    jest
      .spyOn(service as any, 'runReportInternal')
      .mockResolvedValue({ reportId: 'report-1' } as any);

    const result = await service.executeDueSchedules(now);

    expect(result.executed).toBe(1);
    expect(result.errors).toEqual([]);
    expect(prisma.scheduledReport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'schedule-1' },
        data: expect.objectContaining({ lastRunAt: now }),
      })
    );
  });
});
