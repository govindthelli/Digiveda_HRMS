export type NotificationDelegate = {
  create: (args: unknown) => Promise<unknown>;
  createMany?: (args: unknown) => Promise<unknown>;
  findUnique: (args: unknown) => Promise<unknown>;
  findFirst?: (args: unknown) => Promise<unknown>;
  findMany: (args: unknown) => Promise<unknown[]>;
  count?: (args: unknown) => Promise<number>;
  update: (args: unknown) => Promise<unknown>;
  updateMany: (args: unknown) => Promise<{ count: number }>;
};

export type NotificationDb = {
  notificationOutbox: NotificationDelegate;
  inboxNotification: NotificationDelegate;
  notificationPreference: NotificationDelegate;
  notificationTemplate: NotificationDelegate;
  notificationDelivery: NotificationDelegate;
  employee: {
    findMany: (args: unknown) => Promise<
      Array<{
        id: string;
        userId: string | null;
        firstName?: string | null;
        lastName?: string | null;
        workEmail?: string | null;
        personalEmail?: string | null;
        companyId?: string | null;
        reportingManagerId?: string | null;
        user?: { id: string; email?: string | null } | null;
      }>
    >;
  };
};

export function asNotificationDb(client: unknown): NotificationDb {
  return client as NotificationDb;
}
