import { AttendanceProcessingService } from './attendance-processing.service';

const day = new Date('2026-11-16T00:00:00.000Z');

function build(policyRules: Record<string, unknown> | null, resolved: Record<string, unknown>) {
  const prisma = {
    employee: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'emp-1',
        companyId: 'co-1',
        locationId: null,
        departmentId: 'dept-1',
      }),
    },
    attendanceMonthLock: { findUnique: jest.fn().mockResolvedValue(null) },
    attendance: {
      findUnique: jest.fn(),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'att-1', ...data })),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'att-new', ...data })),
    },
    leaveRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    holiday: { findFirst: jest.fn().mockResolvedValue(null) },
    onDutyRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    attendancePolicy: {
      findUnique: jest.fn().mockResolvedValue(
        policyRules ? { latePenaltyRules: policyRules, departmentGraceMinutes: null } : null
      ),
    },
    company: { findUnique: jest.fn().mockResolvedValue({ workingDays: { weekends: ['SATURDAY', 'SUNDAY'] } }) },
    attendanceRegularization: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) },
  };
  const shifts = { resolveForDate: jest.fn().mockResolvedValue(resolved) };
  const service = new AttendanceProcessingService(prisma as never, shifts as never);
  return { service, prisma };
}

describe('AttendanceProcessingService.reprocessDay', () => {
  it('uses policy hours and grace inside the policy dates', async () => {
    const { service, prisma } = build(
      {
        minimumHours: 9,
        halfDayHours: 4,
        graceMinutes: 10,
        autoAbsent: true,
        effectiveFrom: '2026-11-01',
        effectiveTo: '2026-11-30',
      },
      { shift: { id: 'shift-1', startTime: '09:00', weekendRule: { days: ['SATURDAY', 'SUNDAY'] }, minimumWorkingHours: 8, halfDayMinimumHours: 4, gracePeriodMinutes: 0 }, weeklyOff: false, source: 'assignment' }
    );
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      checkInTime: new Date('2026-11-16T03:50:00.000Z'),
      checkOutTime: new Date('2026-11-16T11:50:00.000Z'),
      breakMinutes: 0,
      status: 'PRESENT',
    });

    const result = await service.reprocessDay('emp-1', day);

    expect(result.status).toBe('HALF_DAY');
    expect(prisma.attendance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'HALF_DAY', shiftId: 'shift-1', isLateArrival: true }),
      })
    );
  });

  it('keeps a weekly-off override ahead of the shift weekend', async () => {
    const { service, prisma } = build(null, { shift: null, weeklyOff: true, source: 'override' });
    prisma.attendance.findUnique.mockResolvedValue(null);

    const result = await service.reprocessDay('emp-1', day);

    expect(result.status).toBe('WEEKEND');
    expect(prisma.attendance.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'WEEKEND' }) })
    );
  });

  it('does not create an absent row when auto-absent is off and there is no punch', async () => {
    const { service, prisma } = build(
      { autoAbsent: false, effectiveFrom: '2026-11-01' },
      { shift: { id: 'shift-1', startTime: '09:00', weekendRule: { days: ['SATURDAY', 'SUNDAY'] } }, weeklyOff: false, source: 'assignment' }
    );
    prisma.attendance.findUnique.mockResolvedValue(null);

    const result = await service.reprocessDay('emp-1', day);

    expect(result.status).toBe('UNMARKED');
    expect(prisma.attendance.create).not.toHaveBeenCalled();
  });
});
