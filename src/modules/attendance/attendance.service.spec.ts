import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';

describe('AttendanceService', () => {
  let service: AttendanceService;
  let prisma: any;
  let shiftsService: any;

  beforeEach(() => {
    prisma = {
      location: {
        findUnique: jest.fn(),
      },
      attendance: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        count: jest.fn(),
      },
      attendancePolicy: {
        findUnique: jest.fn(),
      },
      biometricDevice: {
        findFirst: jest.fn(),
      },
      attendanceAlert: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      attendanceExportTemplate: {
        findFirst: jest.fn(),
      },
    };

    prisma.attendancePolicy.findUnique.mockResolvedValue(null);
    prisma.biometricDevice.findFirst.mockResolvedValue(null);
    prisma.attendanceAlert.create.mockResolvedValue({ id: 'alert-1' });
    prisma.attendanceAlert.findMany.mockResolvedValue([]);
    prisma.attendanceAlert.findFirst.mockResolvedValue(null);
    prisma.attendanceExportTemplate.findFirst.mockResolvedValue(null);

    shiftsService = {
      getEmployeeCurrentShift: jest.fn(),
    };

    service = new AttendanceService(prisma, shiftsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should validate geofence and throw for invalid location', async () => {
    prisma.location.findUnique.mockResolvedValue(null);
    await expect(service.verifyGeoFence(12.9, 77.5, 'loc-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });
    const result = await service.verifyGeoFence(12.9, 77.5, 'loc-1');
    expect(result.isWithinFence).toBe(true);
    expect(result.distance).toBe(0);
  });

  it('should reject check-in for duplicate and missing employee', async () => {
    prisma.attendance.findUnique.mockResolvedValueOnce({
      id: 'att-1',
      checkInTime: new Date(),
    });
    await expect(service.checkIn({ employeeId: 'emp-1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.attendance.findUnique.mockResolvedValueOnce(null);
    prisma.employee.findUnique.mockResolvedValueOnce(null);

    await expect(service.checkIn({ employeeId: 'emp-1' } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('should enforce geofence and mock-location checks on check-in', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 1,
      geoFenceEnabled: true,
    });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        locationId: 'loc-1',
        latitude: 13.0,
        longitude: 78.0,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        locationId: 'loc-1',
        latitude: 12.9,
        longitude: 77.5,
        locationAccuracyMeters: 10,
        isMockLocation: true,
      } as any)
    ).rejects.toMatchObject({ message: expect.stringMatching(/Mock location/i) });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        locationId: 'loc-1',
        latitude: 12.9,
        longitude: 77.5,
        locationAccuracyMeters: 10,
        isVpnDetected: true,
      } as any)
    ).rejects.toMatchObject({ message: expect.stringMatching(/VPN/i) });
  });

  it('should allow re-check-in after a completed same-day session', async () => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      checkInTime: new Date(Date.now() - 4 * 60 * 60 * 1000),
      checkOutTime: new Date(Date.now() - 2 * 60 * 60 * 1000),
      totalWorkingMinutes: 420,
      breakMinutes: 60,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    shiftsService.getEmployeeCurrentShift.mockResolvedValue(null);
    prisma.attendance.upsert.mockResolvedValue({ id: 'att-1' });

    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    const result = await service.checkIn({
      employeeId: 'emp-1',
      method: 'GPS',
      locationId: 'loc-1',
      latitude: 12.9,
      longitude: 77.5,
      locationAccuracyMeters: 10,
    } as any);

    expect(result.success).toBe(true);
    expect(result.message).toContain('new session started');
    expect(prisma.attendance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          checkOutTime: null,
        }),
      })
    );
  });

  it('should check in successfully and mark late arrival', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    shiftsService.getEmployeeCurrentShift.mockResolvedValue({
      id: 'shift-1',
      startTime: '00:00',
      gracePeriodMinutes: 0,
    });
    prisma.attendance.upsert.mockResolvedValue({ id: 'att-1' });

    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    const result = await service.checkIn({
      employeeId: 'emp-1',
      method: 'GPS',
      deviceId: 'device-1',
      locationId: 'loc-1',
      latitude: 12.9,
      longitude: 77.5,
      locationAccuracyMeters: 10,
    } as any);

    expect(result.success).toBe(true);
    expect(result.attendance.id).toBe('att-1');
    expect(prisma.attendance.upsert).toHaveBeenCalled();
  });

  it('should use configured fallback when biometric device is offline', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    prisma.biometricDevice.findFirst.mockResolvedValue({
      id: 'bio-1',
      code: 'BIO-1',
      healthStatus: 'OFFLINE',
      fallbackMethods: ['QR_CODE'],
      isActive: true,
    });
    shiftsService.getEmployeeCurrentShift.mockResolvedValue(null);
    prisma.attendance.upsert.mockResolvedValue({ id: 'att-1' });

    const result = await service.checkIn({
      employeeId: 'emp-1',
      method: 'BIOMETRIC',
      deviceId: 'BIO-1',
      fallbackMethod: 'QR_CODE',
      qrToken: 'qr-token-1',
    } as any);

    expect(result.success).toBe(true);
    expect(prisma.attendance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          checkInMethod: 'QR_CODE',
          checkInDevice: 'BIO-1',
        }),
      })
    );
    expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: 'BIOMETRIC_FALLBACK_USED',
          employeeId: 'emp-1',
        }),
      })
    );
  });

  it('should reject invalid check-out states', async () => {
    prisma.attendance.findUnique.mockResolvedValueOnce(null);
    await expect(service.checkOut({ employeeId: 'emp-1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.attendance.findUnique.mockResolvedValueOnce({
      id: 'att-1',
      checkInTime: new Date(),
      checkOutTime: new Date(),
      shift: null,
    });
    await expect(service.checkOut({ employeeId: 'emp-1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('should check out successfully with overtime/early departure calculations', async () => {
    const checkInTime = new Date(Date.now() - 9 * 60 * 60 * 1000);
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      checkInTime,
      checkOutTime: null,
      shift: {
        breakDurationMinutes: 60,
        isOvertimeEligible: true,
        minimumWorkingHours: 6,
        endTime: '23:59',
      },
    });
    prisma.attendance.update.mockResolvedValue({ id: 'att-1' });

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      location: { id: 'loc-1', timezone: 'Asia/Kolkata' },
      company: { timezone: 'Asia/Kolkata' },
    });
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    const result = await service.checkOut({
      employeeId: 'emp-1',
      method: 'GPS',
      locationId: 'loc-1',
      latitude: 12.9,
      longitude: 77.5,
      locationAccuracyMeters: 10,
    } as any);

    expect(result.success).toBe(true);
    expect(result.attendance.id).toBe('att-1');
    expect(prisma.attendance.update).toHaveBeenCalled();
  });

  it('should get today status, history, report and monthly summary', async () => {
    prisma.attendance.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'att-1', checkOutTime: new Date() });
    prisma.attendance.findMany
      .mockResolvedValueOnce([{ id: 'att-1' }])
      .mockResolvedValueOnce([
        { status: 'PRESENT', isLateArrival: true },
        { status: 'WFH', isLateArrival: false },
      ])
      .mockResolvedValueOnce([
        {
          status: 'PRESENT',
          isLateArrival: true,
          isEarlyDeparture: false,
          totalWorkingMinutes: 540,
          overtimeMinutes: 60,
          lateMinutes: 15,
        },
        {
          status: 'ABSENT',
          isLateArrival: false,
          isEarlyDeparture: false,
          totalWorkingMinutes: 0,
          overtimeMinutes: 0,
          lateMinutes: 0,
        },
      ]);
    prisma.attendance.count.mockResolvedValueOnce(1);
    prisma.employee.count.mockResolvedValueOnce(10);

    const todayNone = await service.getTodayStatus('emp-1');
    const todayDone = await service.getTodayStatus('emp-1');
    const history = await service.getHistory('emp-1', { page: 1, limit: 10 } as any);
    const report = await service.getReport('company-1', new Date('2026-01-10'));
    const monthly = await service.getMonthlySummary('emp-1', 2026, 1);

    expect(todayNone.status).toBe('NOT_MARKED');
    expect(todayDone.status).toBe('COMPLETED');
    expect(history.total).toBe(1);
    expect(report.summary.totalEmployees).toBe(10);
    expect(monthly.summary.presentDays).toBe(1);
    expect(monthly.summary.totalOvertimeHours).toBe(1);
  });

  it('should export attendance reports in Excel and PDF formats', async () => {
    prisma.attendance.findMany.mockResolvedValue([
      {
        id: 'att-1',
        date: new Date('2026-03-01'),
        status: 'PRESENT',
        totalWorkingMinutes: 540,
        overtimeMinutes: 60,
        lateMinutes: 15,
        isLateArrival: true,
        isEarlyDeparture: false,
        employee: {
          id: 'emp-1',
          employeeCode: 'E001',
          firstName: 'A',
          lastName: 'B',
          department: { id: 'dep-1', name: 'Engineering' },
          location: { id: 'loc-1', name: 'Bangalore' },
        },
        shift: { id: 'shift-1', name: 'General', code: 'GEN' },
      },
    ]);

    const excel = await service.exportAttendanceReport(
      'company-1',
      'DAILY_ATTENDANCE',
      '2026-03-01',
      '2026-03-01',
      'EXCEL'
    );
    expect(excel.exportFormat).toBe('EXCEL');
    expect(typeof excel.exportData).toBe('string');
    expect(excel.exportData.length).toBeGreaterThan(100);

    const pdf = await service.exportAttendanceReport(
      'company-1',
      'DAILY_ATTENDANCE',
      '2026-03-01',
      '2026-03-01',
      'PDF'
    );
    expect(pdf.exportFormat).toBe('PDF');
    expect(typeof pdf.exportData).toBe('string');
    expect(pdf.exportData.length).toBeGreaterThan(100);
  });

  it('should generate auto check-out reminders without duplicating unresolved alerts', async () => {
    prisma.attendance.findMany.mockResolvedValue([
      {
        id: 'att-1',
        employeeId: 'emp-1',
        checkInTime: new Date('2026-03-01T09:00:00.000Z'),
        employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao' },
      },
      {
        id: 'att-2',
        employeeId: 'emp-2',
        checkInTime: new Date('2026-03-01T09:05:00.000Z'),
        employee: { id: 'emp-2', firstName: 'Vikram', lastName: 'Shah' },
      },
    ]);
    prisma.attendanceAlert.findMany.mockResolvedValue([{ employeeId: 'emp-1' }]);

    await expect(service.generateAutoCheckoutReminders('company-1', '2026-03-01')).resolves.toEqual(
      { remindersCreated: 1 }
    );

    expect(prisma.attendanceAlert.create).toHaveBeenCalledTimes(1);
    expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: 'AUTO_CHECKOUT_REMINDER',
          employeeId: 'emp-2',
        }),
      })
    );
  });

  it('rejects GPS check-in when coordinates are omitted under strict setup', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        method: 'GPS',
      } as any)
    ).rejects.toMatchObject({
      message: expect.stringMatching(/GPS coordinates are required/i),
    });
  });

  it('rejects a punch against an unconfigured office and flags HR', async () => {
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: null,
      longitude: null,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    await expect(service.verifyGeoFence(12.9, 77.5, 'loc-1')).rejects.toMatchObject({
      message: expect.stringMatching(/not geo-configured/i),
    });
    expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: 'GEO_FENCE_UNCONFIGURED',
          companyId: 'company-1',
        }),
      })
    );
  });

  it('skips distance checks only when geo-fence is explicitly disabled', async () => {
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: null,
      longitude: null,
      radiusMeters: 100,
      geoFenceEnabled: false,
    });

    const result = await service.verifyGeoFence(12.9, 77.5, 'loc-1');
    expect(result.isWithinFence).toBe(true);
    expect(prisma.attendanceAlert.create).not.toHaveBeenCalled();
  });

  it('rejects selfie-required punches without a photo', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    prisma.attendancePolicy.findUnique.mockResolvedValue({ requireSelfieOnPunch: true });
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        method: 'GPS',
        locationId: 'loc-1',
        latitude: 12.9,
        longitude: 77.5,
        locationAccuracyMeters: 10,
      } as any)
    ).rejects.toMatchObject({
      message: expect.stringMatching(/selfie is required/i),
    });
  });

  it('rejects GPS punches with accuracy worse than the allowed threshold', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      location: { id: 'loc-1' },
    });
    prisma.location.findUnique.mockResolvedValue({
      id: 'loc-1',
      companyId: 'company-1',
      name: 'TEST_ONLY_Sample_Office',
      latitude: 12.9,
      longitude: 77.5,
      radiusMeters: 100,
      geoFenceEnabled: true,
    });

    await expect(
      service.checkIn({
        employeeId: 'emp-1',
        method: 'GPS',
        locationId: 'loc-1',
        latitude: 12.9,
        longitude: 77.5,
        locationAccuracyMeters: 400,
      } as any)
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Low location accuracy/i),
    });
  });
});
