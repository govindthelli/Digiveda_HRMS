import { AuditLogsService } from './audit-logs.service';

describe('AuditLogsService.create', () => {
  const buildService = (createImpl: jest.Mock, failoverImpl = jest.fn().mockResolvedValue(undefined)) => {
    const prisma = {
      auditLog: { create: createImpl },
      runOutsideTransactionScope: (fn: () => Promise<unknown>) => fn(),
      persistAuditLogFailover: failoverImpl,
    };
    const service = new AuditLogsService(prisma as never);
    // Silence the expected error log for the failure path.
    jest.spyOn((service as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation(() => undefined);
    return { service, prisma };
  };

  it('returns the created row on the happy path', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'audit-1' });
    const { service } = buildService(create);

    await expect(service.create({ action: 'GET_SUCCESS', module: 'employees' })).resolves.toEqual({
      id: 'audit-1',
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  /**
   * The HTTP audit interceptor calls create() fire-and-forget, so a rejection here
   * becomes an unhandled rejection and kills the process. It must resolve instead,
   * with the record diverted to the durable failover sink.
   */
  it('never rejects when the database write fails, and preserves the record via failover', async () => {
    const create = jest.fn().mockRejectedValue(new Error("Can't reach database server"));
    const failover = jest.fn().mockResolvedValue(undefined);
    const { service } = buildService(create, failover);

    await expect(
      service.create({ action: 'POST_FAILED', module: 'leaves', userId: 'user-1' })
    ).resolves.toBeNull();
    expect(failover).toHaveBeenCalledTimes(1);
    expect(failover.mock.calls[0][0]).toMatchObject({
      action: 'POST_FAILED',
      module: 'leaves',
      userId: 'user-1',
      failureReason: "Can't reach database server",
    });
  });

  it('still resolves when the failover sink itself fails', async () => {
    const create = jest.fn().mockRejectedValue(new Error('db down'));
    const failover = jest.fn().mockRejectedValue(new Error('disk full'));
    const { service } = buildService(create, failover);

    await expect(service.create({ action: 'PUT_FAILED', module: 'payroll' })).resolves.toBeNull();
  });
});
