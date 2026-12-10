import { BadRequestException } from '@nestjs/common';
import { LeavesExtendedService } from './leaves-extended.service';

describe('leave phase grants and schemes', () => {
  const service = new LeavesExtendedService({} as never, {} as never, {} as never, {} as never);

  it('refuses a grant without a real reason', async () => {
    await expect(
      service.grantLeaveDays({ employee: { companyId: 'co' } } as never, {
        employeeId: 'emp',
        leaveTypeId: 'type',
        year: 2026,
        days: 1,
        reason: 'short',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a zero-day grant', async () => {
    await expect(
      service.grantLeaveDays({ employee: { companyId: 'co' } } as never, {
        employeeId: 'emp',
        leaveTypeId: 'type',
        year: 2026,
        days: 0,
        reason: 'Correct the opening balance',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a scheme assignment that names two targets', async () => {
    const prisma = {
      leaveScheme: { findFirst: jest.fn() },
    };
    const assigned = new LeavesExtendedService(prisma as never, {} as never, {} as never, {} as never);
    await expect(
      assigned.assignLeaveScheme({ employee: { companyId: 'co' } } as never, 'scheme', {
        departmentId: 'dept',
        gradeId: 'grade',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.leaveScheme.findFirst).not.toHaveBeenCalled();
  });
});
