import { ForbiddenException } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

describe('AttendanceController', () => {
  let controller: AttendanceController;
  let service: jest.Mocked<AttendanceService>;
  let setupService: { getSetupHealth: jest.Mock };

  const employeeUser = {
    id: 'user-1',
    role: { code: 'EMPLOYEE' },
    employee: { id: 'emp-1', companyId: 'company-1' },
    companyId: 'company-1',
  } as any;

  const managerUser = {
    id: 'user-2',
    role: { code: 'MANAGER' },
    employee: { id: 'mgr-1', companyId: 'company-1' },
    companyId: 'company-1',
  } as any;

  beforeEach(() => {
    service = {
      checkIn: jest.fn(),
      checkOut: jest.fn(),
      getTodayStatus: jest.fn(),
      getHistory: jest.fn(),
      getMonthlySummary: jest.fn(),
      getReport: jest.fn(),
      verifyGeoFence: jest.fn(),
      startBreak: jest.fn(),
      endBreak: jest.fn(),
      assertAttendanceAccess: jest.fn(),
      getStandardReport: jest.fn(),
      getAttendanceAnalyticsDetailed: jest.fn(),
      exportAttendanceReport: jest.fn(),
      generateAutoCheckoutReminders: jest.fn(),
    } as any;

    setupService = { getSetupHealth: jest.fn() };
    controller = new AttendanceController(
      service,
      setupService as any,
      { getTeamDay: jest.fn(), correctPunch: jest.fn() } as any,
      { assertPunchAllowed: jest.fn().mockResolvedValue({ swipe: 'GEOFENCE', storedMethod: 'GPS' }) } as any
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('forces employees to check in only for themselves', async () => {
    const dto = { employeeId: 'other-employee', latitude: 12.34, longitude: 56.78 } as any;
    service.checkIn.mockResolvedValue({ success: true, checkInTime: new Date() });

    await controller.checkIn(employeeUser, dto);

    expect(service.checkIn).toHaveBeenCalledWith({
      ...dto,
      employeeId: 'emp-1',
      method: 'GPS',
    });
    expect(service.assertAttendanceAccess).not.toHaveBeenCalled();
  });

  it('allows managers to act on authorized reportees', async () => {
    const dto = { employeeId: 'emp-2' } as any;
    service.checkOut.mockResolvedValue({ success: true, checkOutTime: new Date() });

    await controller.checkOut(managerUser, dto);

    expect(service.assertAttendanceAccess).toHaveBeenCalledWith(managerUser, 'emp-2');
    expect(service.checkOut).toHaveBeenCalledWith({ employeeId: 'emp-2', method: 'GPS' });
  });

  it('gets today status for the authenticated employee when a non-privileged user supplies another id', async () => {
    service.getTodayStatus.mockResolvedValue({ status: 'PRESENT' });

    await controller.getTodayStatus(employeeUser, 'emp-999');

    expect(service.getTodayStatus).toHaveBeenCalledWith('emp-1');
  });

  it('gets today status from the self-service route without a caller-supplied employee id', async () => {
    service.getTodayStatus.mockResolvedValue({ status: 'PRESENT' });

    await controller.getOwnTodayStatus(employeeUser);

    expect(service.getTodayStatus).toHaveBeenCalledWith('emp-1');
  });

  it('gets attendance history for an authorized reportee', async () => {
    const filters = { startDate: '2024-01-01', endDate: '2024-01-31' } as any;
    service.getHistory.mockResolvedValue([] as any);

    await controller.getHistory(managerUser, 'emp-2', filters);

    expect(service.assertAttendanceAccess).toHaveBeenCalledWith(managerUser, 'emp-2');
    expect(service.getHistory).toHaveBeenCalledWith('emp-2', filters);
  });

  it('gets attendance history from the self-service route without a caller-supplied employee id', async () => {
    const filters = { startDate: '2024-01-01', endDate: '2024-01-31' } as any;
    service.getHistory.mockResolvedValue([] as any);

    await controller.getOwnHistory(employeeUser, filters);

    expect(service.getHistory).toHaveBeenCalledWith('emp-1', filters);
  });

  it('requires an employee profile when a non-privileged user tries to access attendance', async () => {
    await expect(
      controller.getTodayStatus({ role: { code: 'EMPLOYEE' }, employee: null } as any, 'emp-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('starts and ends breaks using the resolved subject employee', async () => {
    service.startBreak.mockResolvedValue({ ok: true } as any);
    service.endBreak.mockResolvedValue({ ok: true } as any);

    await controller.startBreak(employeeUser, { employeeId: 'emp-2', date: '2026-03-13' });
    await controller.endBreak(employeeUser, { employeeId: 'emp-2', date: '2026-03-13' });

    expect(service.startBreak).toHaveBeenCalledWith('emp-1', '2026-03-13');
    expect(service.endBreak).toHaveBeenCalledWith('emp-1', '2026-03-13');
  });

  it('should get monthly summary', async () => {
    service.getMonthlySummary.mockResolvedValue({ present: 20, absent: 2, leaves: 1 } as any);

    await controller.getMonthlySummary(employeeUser, 'emp-999', { year: 2024, month: 1 } as any);

    expect(service.getMonthlySummary).toHaveBeenCalledWith('emp-1', 2024, 1);
  });

  it('gets monthly summary from the self-service route without a caller-supplied employee id', async () => {
    service.getMonthlySummary.mockResolvedValue({ present: 20, absent: 2, leaves: 1 } as any);

    await controller.getOwnMonthlySummary(employeeUser, { year: 2024, month: 1 } as any);

    expect(service.getMonthlySummary).toHaveBeenCalledWith('emp-1', 2024, 1);
  });

  it('should get attendance report for the actor own company', async () => {
    service.getReport.mockResolvedValue([] as any);

    await controller.getReport(managerUser, 'company-1', '2024-01-15', 'dept-1');

    expect(service.getReport).toHaveBeenCalledWith('company-1', new Date('2024-01-15'), 'dept-1');
  });

  it('blocks cross-tenant attendance report via a spoofed companyId', async () => {
    await expect(
      controller.getReport(managerUser, 'company-2', '2024-01-15', 'dept-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.getReport).not.toHaveBeenCalled();
  });

  it('should verify location', async () => {
    const body = { latitude: 12.34, longitude: 56.78, locationId: 'loc-1' };
    service.verifyGeoFence.mockResolvedValue({ isValid: true } as any);

    await controller.verifyLocation(body);

    expect(service.verifyGeoFence).toHaveBeenCalledWith(12.34, 56.78, 'loc-1', undefined);
  });

  it('returns setup status for HR in the actor company', async () => {
    setupService.getSetupHealth.mockResolvedValue({ findings: [] });
    const hrUser = {
      id: 'user-3',
      role: { code: 'HR_ADMIN' },
      employee: { id: 'hr-1', companyId: 'company-1' },
      companyId: 'company-1',
    } as any;

    await controller.getSetupStatus(hrUser);

    expect(setupService.getSetupHealth).toHaveBeenCalledWith('company-1');
  });
});
