import { NotificationOutboxProcessor } from './notification-outbox.processor';

describe('NotificationOutboxProcessor', () => {
  let prisma: any;
  let email: { isQueueEnabled: jest.Mock; queueEmail: jest.Mock; sendEmail: jest.Mock };
  let realtime: { emitToUser: jest.Mock };
  let processor: NotificationOutboxProcessor;

  beforeEach(() => {
    prisma = {
      notificationOutbox: {
        findMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      employee: {
        findMany: jest.fn(),
      },
      notificationPreference: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      notificationTemplate: {
        findMany: jest.fn().mockResolvedValue([
          {
            channel: 'IN_APP',
            companyId: null,
            subject: 'You were assigned to {{title}}',
            body: 'Assigned: {{title}}',
          },
          {
            channel: 'EMAIL',
            companyId: null,
            subject: 'You were assigned to {{title}}',
            body: 'Assigned: {{title}}',
          },
        ]),
      },
      inboxNotification: {
        create: jest.fn().mockResolvedValue({ id: 'inbox-1' }),
        findFirst: jest.fn(),
      },
      notificationDelivery: {
        create: jest.fn(),
      },
    };
    email = {
      isQueueEnabled: jest.fn().mockReturnValue(false),
      queueEmail: jest.fn(),
      sendEmail: jest.fn().mockResolvedValue({ success: true }),
    };
    realtime = { emitToUser: jest.fn() };
    processor = new NotificationOutboxProcessor(prisma, email as any, realtime as any);
  });

  it('creates inbox + email for the assignee and skips the actor', async () => {
    prisma.notificationOutbox.findMany.mockResolvedValue([
      {
        id: 'out-1',
        companyId: 'co-1',
        eventKey: 'project.assigned',
        attempts: 0,
        maxAttempts: 5,
        payload: {
          recipientEmployeeIds: ['emp-1', 'emp-mgr'],
          actorUserId: 'user-mgr',
          entityType: 'project_task',
          entityId: 'task-1',
          link: '/projects',
          variables: { title: 'Alpha' },
        },
      },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        userId: 'user-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        workEmail: 'ada@example.com',
        user: { id: 'user-1', email: 'ada@example.com' },
      },
      {
        id: 'emp-mgr',
        userId: 'user-mgr',
        firstName: 'Mgr',
        lastName: 'One',
        workEmail: 'mgr@example.com',
        user: { id: 'user-mgr', email: 'mgr@example.com' },
      },
    ]);

    const result = await processor.processPending(10);

    expect(result.delivered).toBeGreaterThan(0);
    expect(prisma.inboxNotification.create).toHaveBeenCalledTimes(1);
    expect(email.sendEmail).toHaveBeenCalledTimes(1);
    expect(email.sendEmail.mock.calls[0][0].to).toBe('ada@example.com');
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      'user-1',
      'notifications:new',
      expect.objectContaining({ eventKey: 'project.assigned' })
    );
  });

  it('uses a neutral email subject for sensitive events', async () => {
    prisma.notificationOutbox.findMany.mockResolvedValue([
      {
        id: 'out-2',
        companyId: 'co-1',
        eventKey: 'pip.assigned',
        attempts: 0,
        maxAttempts: 5,
        payload: {
          recipientEmployeeIds: ['emp-1'],
          entityType: 'pip',
          entityId: 'pip-1',
          link: '/performance',
          privacy: 'SENSITIVE',
          variables: { title: 'Confidential PIP reason' },
        },
      },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        userId: 'user-1',
        workEmail: 'ada@example.com',
        user: { id: 'user-1', email: 'ada@example.com' },
      },
    ]);

    await processor.processPending(10);

    expect(email.sendEmail.mock.calls[0][0].subject).toBe('You have a new HR request');
    expect(email.sendEmail.mock.calls[0][0].text).not.toContain('Confidential PIP reason');
  });

  it('skips in-app when the user opted out', async () => {
    prisma.notificationOutbox.findMany.mockResolvedValue([
      {
        id: 'out-3',
        companyId: 'co-1',
        eventKey: 'project.assigned',
        attempts: 0,
        maxAttempts: 5,
        payload: {
          recipientEmployeeIds: ['emp-1'],
          entityType: 'project_task',
          entityId: 'task-2',
          link: '/projects',
        },
      },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        userId: 'user-1',
        workEmail: 'ada@example.com',
        user: { id: 'user-1', email: 'ada@example.com' },
      },
    ]);
    prisma.notificationPreference.findMany.mockResolvedValue([
      { userId: 'user-1', inApp: false, email: false },
    ]);

    const result = await processor.processPending(10);
    expect(prisma.inboxNotification.create).not.toHaveBeenCalled();
    expect(email.sendEmail).not.toHaveBeenCalled();
    expect(result.delivered).toBe(0);
  });
});
