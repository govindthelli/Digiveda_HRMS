import { DomainEventsService } from './domain-events.service';

describe('DomainEventsService', () => {
  let prisma: any;
  let processor: { processPending: jest.Mock };
  let service: DomainEventsService;

  beforeEach(() => {
    prisma = {
      notificationOutbox: {
        create: jest.fn().mockResolvedValue({ id: 'out-1' }),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    };
    processor = { processPending: jest.fn().mockResolvedValue({ processed: 1 }) };
    service = new DomainEventsService(prisma, processor as any);
  });

  it('writes an outbox row with the same client used by the assignment', async () => {
    await service.runInTransaction(prisma, async tx => {
      await service.enqueue(tx as any, {
        companyId: 'co-1',
        eventKey: 'project.assigned',
        idempotencyKey: 'project.assigned:task-1:emp-1',
        actorUserId: 'user-mgr',
        payload: {
          recipientEmployeeIds: ['emp-1'],
          entityType: 'project_task',
          entityId: 'task-1',
          link: '/projects',
          variables: { title: 'Alpha' },
        },
      });
      return { id: 'task-1' };
    });

    expect(prisma.notificationOutbox.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'co-1',
          eventKey: 'project.assigned',
          idempotencyKey: 'project.assigned:task-1:emp-1',
        }),
      })
    );
    expect(processor.processPending).toHaveBeenCalled();
  });

  it('does not throw on duplicate idempotency keys', async () => {
    prisma.notificationOutbox.create.mockRejectedValue({ code: 'P2002' });
    await expect(
      service.enqueue(prisma, {
        companyId: 'co-1',
        eventKey: 'project.assigned',
        idempotencyKey: 'dup',
        payload: {
          recipientEmployeeIds: ['emp-1'],
          entityType: 'project_task',
          entityId: 'task-1',
          link: '/projects',
        },
      })
    ).resolves.toBeUndefined();
  });

  it('does not kick the worker when the transaction throws', async () => {
    prisma.$transaction.mockRejectedValue(new Error('rolled back'));
    await expect(
      service.runInTransaction(prisma, async () => {
        throw new Error('rolled back');
      })
    ).rejects.toThrow('rolled back');
    expect(processor.processPending).not.toHaveBeenCalled();
  });
});
