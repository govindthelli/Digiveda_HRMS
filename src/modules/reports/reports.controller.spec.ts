import { ReportsController } from './reports.controller';

describe('ReportsController', () => {
  let controller: ReportsController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const reportsService = {
    create: jest.fn(),
    findAll: jest.fn(),
    getPreBuiltReports: jest.fn(),
    getReportCategories: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    runReport: jest.fn(),
    toggleFavorite: jest.fn(),
    createSchedule: jest.fn(),
    getSchedules: jest.fn(),
    toggleSchedule: jest.fn(),
    deleteSchedule: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ReportsController(reportsService as any);
  });

  it('creates report with current user identity', async () => {
    reportsService.create.mockResolvedValue({ id: 'report-1' });

    const result = await controller.create(
      { name: 'Payroll Summary', companyId: 'company-1' } as any,
      user
    );

    expect(reportsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Payroll Summary' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'HR_ADMIN' }
    );
    expect(result).toEqual({ id: 'report-1' });
  });

  it('runs report with runtime dto', async () => {
    reportsService.runReport.mockResolvedValue({ reportId: 'report-1' });

    const dto = { exportFormat: 'CSV' } as any;
    const result = await controller.runReport('report-1', dto, user);

    expect(reportsService.runReport).toHaveBeenCalledWith('report-1', dto, {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(result).toEqual({ reportId: 'report-1' });
  });

  it('creates schedule with current user identity', async () => {
    reportsService.createSchedule.mockResolvedValue({ id: 'schedule-1' });

    const result = await controller.createSchedule(
      { reportId: 'report-1', frequency: 'WEEKLY' } as any,
      user
    );

    expect(reportsService.createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ reportId: 'report-1' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'HR_ADMIN' }
    );
    expect(result).toEqual({ id: 'schedule-1' });
  });
});
