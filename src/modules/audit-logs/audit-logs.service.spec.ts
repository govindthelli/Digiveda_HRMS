import { AuditLogsService } from './audit-logs.service';

describe('AuditLogsService.create', () => {
  const buildService = (
    persistImpl: jest.Mock,
    failoverImpl = jest.fn().mockResolvedValue(undefined)
  ) => {
    const prisma = {
      persistAuditLog: persistImpl,
      persistAuditLogFailover: failoverImpl,
    };
    const service = new AuditLogsService(prisma as never);
    // Silence the expected error log for the failure path.
    jest.spyOn((service as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation(() => undefined);
    return { service, prisma };
  };

  it('writes through persistAuditLog so row-level security context is applied', async () => {
    const persist = jest.fn().mockResolvedValue(undefined);
    const { service } = buildService(persist);

    await expect(service.create({ action: 'GET_SUCCESS', module: 'employees' })).resolves.toBeNull();
    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'GET_SUCCESS', module: 'employees' })
    );
  });

  /**
   * The HTTP audit interceptor calls create() fire-and-forget, so a rejection here
   * becomes an unhandled rejection and kills the process. It must resolve instead,
   * with the record diverted to the durable failover sink.
   */
  it('never rejects when the database write fails, and preserves the record via failover', async () => {
    const persist = jest.fn().mockRejectedValue(new Error("Can't reach database server"));
    const failover = jest.fn().mockResolvedValue(undefined);
    const { service } = buildService(persist, failover);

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
    const persist = jest.fn().mockRejectedValue(new Error('db down'));
    const failover = jest.fn().mockRejectedValue(new Error('disk full'));
    const { service } = buildService(persist, failover);

    await expect(service.create({ action: 'PUT_FAILED', module: 'payroll' })).resolves.toBeNull();
  });
});
