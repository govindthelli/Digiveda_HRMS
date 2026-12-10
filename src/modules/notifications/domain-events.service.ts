import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { EnqueueDomainEventInput } from './domain-event.types';
import { asNotificationDb } from './notification-db';
import { NotificationOutboxProcessor } from './notification-outbox.processor';

type TxClient = Prisma.TransactionClient | PrismaService;

@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly processor?: NotificationOutboxProcessor
  ) {}

  async enqueue(client: TxClient, input: EnqueueDomainEventInput): Promise<void> {
    if (!input.companyId || !input.eventKey || !input.idempotencyKey) {
      this.logger.warn('Skipped domain event with missing company, key, or idempotency');
      return;
    }
    const db = asNotificationDb(client);
    try {
      await db.notificationOutbox.create({
        data: {
          companyId: input.companyId,
          eventKey: input.eventKey,
          idempotencyKey: input.idempotencyKey,
          payload: {
            ...input.payload,
            actorUserId: input.actorUserId ?? input.payload.actorUserId ?? null,
          },
          status: 'PENDING',
          nextAttemptAt: new Date(),
        },
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        return;
      }
      throw error;
    }
  }

  async runInTransaction<T>(
    prisma: PrismaService,
    fn: (tx: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> {
    const result = await prisma.$transaction(fn);
    this.kick();
    return result;
  }

  kick(): void {
    if (!this.processor) {
      return;
    }
    void this.processor.processPending(25).catch(error => {
      this.logger.error(
        `Outbox kick failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }
}
