import { ForbiddenException } from '@nestjs/common';
import { OnDutyService } from './on-duty.service';

const actor = { id: 'emp-1', companyId: 'co-1' };
const user = { id: 'user-1', role: { code: 'EMPLOYEE' } };

function serviceWith(prisma: Record<string, unknown>) {
  return new OnDutyService(prisma as never);
}

describe('OnDutyService', () => {
  it('files the request for the signed-in person and ignores another employee id', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'req-1' });
    const prisma = {
      employee: {
        findFirst: jest.fn().mockResolvedValue(actor),
        findUnique: jest.fn().mockResolvedValue(actor),
      },
      onDutyRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create,
      },
    };
    const result = await serviceWith(prisma).create(
      {
        fromDate: '2026-12-20',
        toDate: '2026-12-20',
        reason: 'Client visit in Pune',
        employeeId: 'someone-else',
      },
      user as never
    );
    expect(result).toEqual({ id: 'req-1' });
    expect(prisma.employee.findUnique).toHaveBeenCalledWith({
      where: { id: 'emp-1' },
      select: { id: true, companyId: true },
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ employeeId: 'emp-1', companyId: 'co-1' }),
      })
    );
  });

  it('limits a manager list to self and direct reports', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      employee: { findFirst: jest.fn().mockResolvedValue(actor) },
      onDutyRequest: { findMany },
    };
    await serviceWith(prisma).list({ id: 'user-1', role: { code: 'MANAGER' }, companyId: 'co-1' } as never);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'co-1',
          employee: { OR: [{ id: 'emp-1' }, { reportingManagerId: 'emp-1' }] },
        }),
      })
    );
  });

  it('refuses a manager deciding their own request', async () => {
    const prisma = {
      employee: { findFirst: jest.fn().mockResolvedValue(actor) },
      onDutyRequest: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'req-1',
          companyId: 'co-1',
          status: 'PENDING',
          employee: { id: 'emp-1', companyId: 'co-1', reportingManagerId: 'boss' },
        }),
        update: jest.fn(),
      },
    };
    await expect(
      serviceWith(prisma).decide('req-1', { id: 'user-1', role: { code: 'MANAGER' }, companyId: 'co-1' } as never, true, {})
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.onDutyRequest.update).not.toHaveBeenCalled();
  });
});
