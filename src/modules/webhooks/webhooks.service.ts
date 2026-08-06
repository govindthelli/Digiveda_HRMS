import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { Cron, CronExpression } from '@nestjs/schedule';
import { lookup as dnsLookup } from 'dns/promises';
import { isIP } from 'net';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateWebhookDto, UpdateWebhookDto, FilterWebhookDto, TriggerWebhookDto } from './dto';
import {
  Prisma,
  WebhookDispatchJob,
  WebhookDispatchStatus,
  WebhookEndpoint,
  WebhookEventType,
} from '@prisma/client';
import * as crypto from 'crypto';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { isWebhookDispatchEnabled } from '../../common/utils/background-jobs.util';
import { withActiveSpan } from '../../common/observability/tracing.util';
import { assertHostnameResolvesSafely } from '../../common/utils/network-security.util';

interface DeliveryResult {
  success: boolean;
  deliveryId: string;
  status: 'SUCCESS' | 'FAILED';
  statusCode: number | null;
  response: string | null;
  error: string | null;
  duration: number;
  attempts: number;
}

interface QueueWebhookDeliveryOptions {
  initialAttemptCount?: number;
  maxAttempts?: number;
}

const tracer = trace.getTracer('hrms-api');

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private isProcessingDispatchQueue = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly distributedJobLockService: DistributedJobLockService
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS)
  async processPendingDispatchJobs() {
    if (!isWebhookDispatchEnabled()) {
      return;
    }

    await this.distributedJobLockService.runExclusive(
      'processPendingDispatchJobs',
      async () => {
        if (this.isProcessingDispatchQueue) {
          return;
        }

        this.isProcessingDispatchQueue = true;

        try {
          const now = new Date();
          const batchSize = Math.max(10, Number(process.env.WEBHOOK_DISPATCH_BATCH_SIZE || 50));
          const concurrency = Math.max(1, Number(process.env.WEBHOOK_DISPATCH_CONCURRENCY || 5));
          const candidates = await this.prisma.webhookDispatchJob.findMany({
            where: {
              status: WebhookDispatchStatus.PENDING,
              nextAttemptAt: { lte: now },
            },
            select: { id: true },
            orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
            take: batchSize,
          });

          for (let index = 0; index < candidates.length; index += concurrency) {
            const chunk = candidates.slice(index, index + concurrency);
            await Promise.allSettled(
              chunk.map(async candidate => {
                const claimed = await this.prisma.webhookDispatchJob.updateMany({
                  where: {
                    id: candidate.id,
                    status: WebhookDispatchStatus.PENDING,
                    nextAttemptAt: { lte: now },
                  },
                  data: {
                    status: WebhookDispatchStatus.PROCESSING,
                    lastAttemptAt: now,
                  },
                });

                if (claimed.count === 0) {
                  return;
                }

                const job = await this.prisma.webhookDispatchJob.findUnique({
                  where: { id: candidate.id },
                  include: { endpoint: true },
                });

                if (!job) {
                  return;
                }

                await this.processDispatchJob(job);
              })
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to process webhook dispatch jobs: ${this.getErrorMessage(error)}`,
            this.getErrorStack(error)
          );
        } finally {
          this.isProcessingDispatchQueue = false;
        }
      },
      5 * 60 * 1000
    );
  }

  async create(createWebhookDto: CreateWebhookDto) {
    try {
      const secret = createWebhookDto.secret || this.generateSecret();
      const normalizedUrl = await this.assertSafeWebhookUrl(createWebhookDto.url);

      await this.ensureCompanyExists(createWebhookDto.companyId);
      if (createWebhookDto.integrationId) {
        await this.ensureIntegrationIsValid(
          createWebhookDto.integrationId,
          createWebhookDto.companyId
        );
      }

      const existingWebhook = await this.prisma.webhookEndpoint.findFirst({
        where: {
          url: normalizedUrl,
          companyId: createWebhookDto.companyId,
        },
      });

      if (existingWebhook) {
        throw new ConflictException('Webhook with this URL already exists for the company');
      }

      const webhook = await this.prisma.webhookEndpoint.create({
        data: {
          name: createWebhookDto.name,
          description: createWebhookDto.description,
          url: normalizedUrl,
          secret,
          events: createWebhookDto.events,
          headers: createWebhookDto.headers
            ? (createWebhookDto.headers as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          companyId: createWebhookDto.companyId,
          integrationId: createWebhookDto.integrationId,
          isActive: createWebhookDto.isActive ?? true,
          retryCount: createWebhookDto.retryCount ?? 3,
          timeoutMs: createWebhookDto.timeoutMs ?? 30000,
        },
        include: {
          company: {
            select: {
              id: true,
              name: true,
            },
          },
          integration: {
            select: {
              id: true,
              name: true,
              provider: true,
            },
          },
          _count: {
            select: { deliveries: true },
          },
        },
      });

      this.logger.log(`Webhook created: ${webhook.id} for company ${webhook.companyId}`);

      // Surface the signing secret exactly once at creation time; it is stripped
      // from every subsequent read/list/update response.
      return {
        success: true,
        message: 'Webhook endpoint created successfully',
        data: { ...this.stripSecret(webhook), secret },
      };
    } catch (error) {
      this.handleWebhookConstraintError(error);
      if (error instanceof ConflictException || error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to create webhook: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to create webhook endpoint');
    }
  }

  async findAll(filters: FilterWebhookDto) {
    try {
      const where: Prisma.WebhookEndpointWhereInput = {
        companyId: filters.companyId,
      };
      const page = Math.max(1, Number(filters.page || 1));
      const limit = Math.min(100, Math.max(1, Number(filters.limit || 50)));
      const skip = (page - 1) * limit;

      if (filters.integrationId) {
        where.integrationId = filters.integrationId;
      }

      if (filters.eventType) {
        where.events = {
          has: filters.eventType,
        };
      }

      if (filters.isActive !== undefined) {
        where.isActive = filters.isActive;
      }

      const [webhooks, total] = await Promise.all([
        this.prisma.webhookEndpoint.findMany({
          where,
          include: {
            company: {
              select: {
                id: true,
                name: true,
              },
            },
            integration: {
              select: {
                id: true,
                name: true,
                provider: true,
              },
            },
            _count: {
              select: {
                deliveries: true,
              },
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
          skip,
          take: limit,
        }),
        this.prisma.webhookEndpoint.count({ where }),
      ]);

      return {
        success: true,
        data: this.stripSecret(webhooks),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.logger.error(
        `Failed to fetch webhooks: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to fetch webhooks');
    }
  }

  async findOne(id: string) {
    try {
      const webhook = await this.prisma.webhookEndpoint.findUnique({
        where: { id },
        include: {
          company: {
            select: {
              id: true,
              name: true,
            },
          },
          integration: {
            select: {
              id: true,
              name: true,
              provider: true,
            },
          },
          _count: {
            select: {
              deliveries: true,
            },
          },
        },
      });

      if (!webhook) {
        throw new NotFoundException('Webhook endpoint not found');
      }

      return {
        success: true,
        data: this.stripSecret(webhook),
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to fetch webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to fetch webhook endpoint');
    }
  }

  async update(id: string, updateWebhookDto: UpdateWebhookDto) {
    try {
      const existingWebhook = await this.prisma.webhookEndpoint.findUnique({
        where: { id },
      });

      if (!existingWebhook) {
        throw new NotFoundException('Webhook endpoint not found');
      }

      if (updateWebhookDto.integrationId) {
        await this.ensureIntegrationIsValid(
          updateWebhookDto.integrationId,
          existingWebhook.companyId
        );
      }

      const data: Prisma.WebhookEndpointUpdateInput = {};

      if (updateWebhookDto.url && updateWebhookDto.url !== existingWebhook.url) {
        const normalizedUrl = await this.assertSafeWebhookUrl(updateWebhookDto.url);
        const conflictingWebhook = await this.prisma.webhookEndpoint.findFirst({
          where: {
            url: normalizedUrl,
            companyId: existingWebhook.companyId,
            id: { not: id },
          },
        });

        if (conflictingWebhook) {
          throw new ConflictException('Webhook with this URL already exists for the company');
        }

        data.url = normalizedUrl;
      }

      if (updateWebhookDto.name !== undefined) data.name = updateWebhookDto.name;
      if (updateWebhookDto.description !== undefined)
        data.description = updateWebhookDto.description;
      if (updateWebhookDto.secret !== undefined) data.secret = updateWebhookDto.secret;
      if (updateWebhookDto.events !== undefined) data.events = updateWebhookDto.events;
      if (updateWebhookDto.headers !== undefined) {
        data.headers = updateWebhookDto.headers as Prisma.InputJsonValue;
      }
      if (updateWebhookDto.integrationId !== undefined) {
        data.integration = updateWebhookDto.integrationId
          ? { connect: { id: updateWebhookDto.integrationId } }
          : { disconnect: true };
      }
      if (updateWebhookDto.isActive !== undefined) data.isActive = updateWebhookDto.isActive;
      if (updateWebhookDto.retryCount !== undefined) data.retryCount = updateWebhookDto.retryCount;
      if (updateWebhookDto.timeoutMs !== undefined) data.timeoutMs = updateWebhookDto.timeoutMs;

      const webhook = await this.prisma.webhookEndpoint.update({
        where: { id },
        data,
        include: {
          company: {
            select: {
              id: true,
              name: true,
            },
          },
          integration: {
            select: {
              id: true,
              name: true,
              provider: true,
            },
          },
          _count: {
            select: { deliveries: true },
          },
        },
      });

      this.logger.log(`Webhook updated: ${webhook.id}`);

      return {
        success: true,
        message: 'Webhook endpoint updated successfully',
        data: this.stripSecret(webhook),
      };
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ConflictException) {
        throw error;
      }
      this.logger.error(
        `Failed to update webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to update webhook endpoint');
    }
  }

  async remove(id: string) {
    try {
      const webhook = await this.prisma.webhookEndpoint.findUnique({
        where: { id },
      });

      if (!webhook) {
        throw new NotFoundException('Webhook endpoint not found');
      }

      await this.prisma.webhookEndpoint.delete({
        where: { id },
      });

      this.logger.log(`Webhook deleted: ${id}`);

      return {
        success: true,
        message: 'Webhook endpoint deleted successfully',
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to delete webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to delete webhook endpoint');
    }
  }

  async testWebhook(id: string) {
    try {
      const webhook = await this.getWebhookEndpointById(id);

      const testPayload: Record<string, unknown> = {
        event: 'WEBHOOK_TEST',
        timestamp: new Date().toISOString(),
        data: {
          message: 'This is a test webhook delivery',
          webhookId: webhook.id,
          webhookName: webhook.name,
        },
      };

      const result = await this.deliverWebhook(webhook, WebhookEventType.CUSTOM, testPayload);

      return {
        success: result.success,
        message: result.success
          ? 'Test webhook delivered successfully'
          : 'Test webhook delivery failed',
        data: {
          webhookId: webhook.id,
          deliveryId: result.deliveryId,
          status: result.status,
          statusCode: result.statusCode,
          response: result.response,
          error: result.error,
          attempts: result.attempts,
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to test webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to test webhook endpoint');
    }
  }

  async triggerWebhook(id: string, triggerDto: TriggerWebhookDto) {
    return withActiveSpan(tracer, 'webhooks.trigger', async span => {
      span.setAttribute('webhook.endpoint_id', id);
      span.setAttribute('webhook.event_type', triggerDto.eventType);

      try {
        const webhook = await this.getWebhookEndpointById(id);

        if (!webhook.isActive) {
          throw new BadRequestException('Webhook endpoint is not active');
        }

        if (!webhook.events.includes(triggerDto.eventType)) {
          throw new BadRequestException(
            `Webhook is not subscribed to event type: ${triggerDto.eventType}`
          );
        }

        const payload: Record<string, unknown> = {
          event: triggerDto.eventType,
          timestamp: new Date().toISOString(),
          data: triggerDto.payload,
          metadata: triggerDto.metadata,
        };

        const job = await this.queueWebhookDelivery(webhook, triggerDto.eventType, payload);
        span.setAttribute('webhook.dispatch_job_id', job.id);

        return {
          success: true,
          message: 'Webhook queued successfully',
          data: {
            webhookId: webhook.id,
            dispatchJobId: job.id,
            eventType: triggerDto.eventType,
            status: 'QUEUED',
            queuedAt: job.createdAt,
            nextAttemptAt: job.nextAttemptAt,
            maxAttempts: job.maxAttempts,
          },
        };
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof BadRequestException) {
          throw error;
        }
        this.logger.error(
          `Failed to trigger webhook ${id}: ${this.getErrorMessage(error)}`,
          this.getErrorStack(error)
        );
        throw new BadRequestException('Failed to trigger webhook');
      }
    });
  }

  async toggleActive(id: string) {
    try {
      const webhook = await this.getWebhookEndpointById(id);

      const updatedWebhook = await this.prisma.webhookEndpoint.update({
        where: { id },
        data: {
          isActive: !webhook.isActive,
        },
      });

      this.logger.log(
        `Webhook ${id} status toggled to ${updatedWebhook.isActive ? 'active' : 'inactive'}`
      );

      return {
        success: true,
        message: `Webhook endpoint ${updatedWebhook.isActive ? 'activated' : 'deactivated'} successfully`,
        data: {
          id: updatedWebhook.id,
          isActive: updatedWebhook.isActive,
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to toggle webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to toggle webhook status');
    }
  }

  async rotateSecret(id: string) {
    const webhook = await this.getWebhookEndpointById(id);

    const updatedWebhook = await this.prisma.webhookEndpoint.update({
      where: { id },
      data: {
        secret: this.generateSecret(),
      },
      select: {
        id: true,
        secret: true,
        updatedAt: true,
      },
    });

    this.logger.log(`Webhook secret rotated: ${webhook.id}`);

    return {
      success: true,
      message: 'Webhook secret rotated successfully',
      data: updatedWebhook,
    };
  }

  async getDeliveries(id: string, limit: number = 50) {
    try {
      await this.getWebhookEndpointById(id);

      const deliveries = await this.prisma.webhookDelivery.findMany({
        where: { endpointId: id },
        orderBy: { deliveredAt: 'desc' },
        take: limit,
      });

      return {
        success: true,
        data: deliveries,
        total: deliveries.length,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to fetch deliveries for webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to fetch webhook deliveries');
    }
  }

  async retryDelivery(id: string, deliveryId: string) {
    try {
      // Re-gate on tenant ownership BEFORE loading the delivery. WebhookDelivery
      // is NOT covered by the Prisma tenant-isolation middleware, so we must first
      // confirm the endpoint belongs to the caller's company via the RLS-scoped
      // getWebhookEndpointById (mirrors getDeliveries/getStats), then constrain the
      // delivery lookup to that endpoint.
      await this.getWebhookEndpointById(id);

      const delivery = await this.prisma.webhookDelivery.findFirst({
        where: { id: deliveryId, endpointId: id },
        include: {
          endpoint: true,
        },
      });

      if (!delivery) {
        throw new NotFoundException('Delivery not found');
      }

      if (delivery.success) {
        throw new BadRequestException('Cannot retry a successful delivery');
      }

      const payload = this.toRecord(delivery.payload);
      const maxAttempts = delivery.attempt + Math.max(1, (delivery.endpoint.retryCount ?? 0) + 1);
      const job = await this.queueWebhookDelivery(delivery.endpoint, delivery.eventType, payload, {
        initialAttemptCount: delivery.attempt,
        maxAttempts,
      });

      return {
        success: true,
        message: 'Delivery retry queued successfully',
        data: {
          originalDeliveryId: deliveryId,
          dispatchJobId: job.id,
          status: 'QUEUED',
          queuedAt: job.createdAt,
          nextAttemptAt: job.nextAttemptAt,
          maxAttempts: job.maxAttempts,
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) {
        throw error;
      }
      this.logger.error(
        `Failed to retry delivery ${deliveryId}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to retry delivery');
    }
  }

  async getStats(id: string) {
    try {
      const webhook = await this.getWebhookEndpointById(id);

      const totalDeliveries = await this.prisma.webhookDelivery.count({
        where: { endpointId: id },
      });

      const successfulDeliveries = await this.prisma.webhookDelivery.count({
        where: {
          endpointId: id,
          success: true,
        },
      });

      const failedDeliveries = await this.prisma.webhookDelivery.count({
        where: {
          endpointId: id,
          success: false,
        },
      });

      const average = await this.prisma.webhookDelivery.aggregate({
        where: { endpointId: id },
        _avg: { duration: true },
      });

      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const last24hDeliveries = await this.prisma.webhookDelivery.count({
        where: {
          endpointId: id,
          deliveredAt: {
            gte: twentyFourHoursAgo,
          },
        },
      });

      const last24hSuccessful = await this.prisma.webhookDelivery.count({
        where: {
          endpointId: id,
          success: true,
          deliveredAt: {
            gte: twentyFourHoursAgo,
          },
        },
      });

      const successRate =
        totalDeliveries > 0
          ? Number(((successfulDeliveries / totalDeliveries) * 100).toFixed(2))
          : 0;

      const last24hSuccessRate =
        last24hDeliveries > 0
          ? Number(((last24hSuccessful / last24hDeliveries) * 100).toFixed(2))
          : 0;

      const lastDelivery = await this.prisma.webhookDelivery.findFirst({
        where: { endpointId: id },
        orderBy: { deliveredAt: 'desc' },
      });

      return {
        success: true,
        data: {
          webhookId: id,
          totalDeliveries,
          successfulDeliveries,
          failedDeliveries,
          successRate,
          avgDuration: average._avg.duration ? Number(average._avg.duration.toFixed(2)) : 0,
          failureCount: webhook.failureCount,
          last24Hours: {
            totalDeliveries: last24hDeliveries,
            successfulDeliveries: last24hSuccessful,
            failedDeliveries: last24hDeliveries - last24hSuccessful,
            successRate: last24hSuccessRate,
          },
          lastDelivery: lastDelivery
            ? {
                id: lastDelivery.id,
                status: lastDelivery.success ? 'SUCCESS' : 'FAILED',
                eventType: lastDelivery.eventType,
                deliveredAt: lastDelivery.deliveredAt,
                statusCode: lastDelivery.statusCode,
              }
            : null,
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to fetch stats for webhook ${id}: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to fetch webhook statistics');
    }
  }

  getEventTypes() {
    const eventTypes = Object.values(WebhookEventType).map(eventType => ({
      key: eventType,
      type: eventType,
      description: this.describeEventType(eventType),
    }));

    return {
      success: true,
      data: eventTypes,
      total: eventTypes.length,
    };
  }

  async emitEvent(
    companyId: string,
    eventType: WebhookEventType,
    payload: Record<string, unknown>,
    metadata?: Record<string, unknown>
  ) {
    return withActiveSpan(tracer, 'webhooks.emit_event', async span => {
      span.setAttribute('webhook.company_id', companyId);
      span.setAttribute('webhook.event_type', eventType);

      try {
        const webhooks = await this.prisma.webhookEndpoint.findMany({
          where: {
            companyId,
            isActive: true,
            events: {
              has: eventType,
            },
          },
        });

        span.setAttribute('webhook.subscriber_count', webhooks.length);
        if (webhooks.length === 0) {
          return {
            success: true,
            message: 'No active webhooks subscribed to this event type for the company',
            data: {
              companyId,
              eventType,
              triggered: 0,
              queued: 0,
            },
          };
        }

        const requestPayload: Record<string, unknown> = {
          event: eventType,
          timestamp: new Date().toISOString(),
          data: payload,
          metadata: metadata ?? {},
        };

        const jobs = await Promise.all(
          webhooks.map(webhook => this.queueWebhookDelivery(webhook, eventType, requestPayload))
        );
        span.setAttribute('webhook.queued_jobs', jobs.length);

        return {
          success: true,
          message: 'Company webhooks queued successfully',
          data: {
            companyId,
            eventType,
            triggered: jobs.length,
            queued: jobs.length,
          },
        };
      } catch (error) {
        this.logger.error(
          `Failed to emit webhook event ${eventType} for company ${companyId}: ${this.getErrorMessage(error)}`,
          this.getErrorStack(error)
        );
        throw new BadRequestException('Failed to emit webhook event');
      }
    });
  }

  async triggerEventGlobally(triggerDto: TriggerWebhookDto) {
    try {
      const webhooks = await this.prisma.webhookEndpoint.findMany({
        where: {
          isActive: true,
          events: {
            has: triggerDto.eventType,
          },
        },
      });

      if (webhooks.length === 0) {
        return {
          success: true,
          message: 'No active webhooks subscribed to this event type',
          data: {
            eventType: triggerDto.eventType,
            triggered: 0,
            queued: 0,
          },
        };
      }

      const payload: Record<string, unknown> = {
        event: triggerDto.eventType,
        timestamp: new Date().toISOString(),
        data: triggerDto.payload,
        metadata: triggerDto.metadata,
      };

      const jobs = await Promise.all(
        webhooks.map(webhook => this.queueWebhookDelivery(webhook, triggerDto.eventType, payload))
      );

      this.logger.log(`Queued ${jobs.length} webhooks for event ${triggerDto.eventType}`);

      return {
        success: true,
        message: 'Webhooks queued successfully',
        data: {
          eventType: triggerDto.eventType,
          triggered: jobs.length,
          queued: jobs.length,
        },
      };
    } catch (error) {
      this.logger.error(
        `Failed to trigger event globally: ${this.getErrorMessage(error)}`,
        this.getErrorStack(error)
      );
      throw new BadRequestException('Failed to trigger webhooks');
    }
  }

  /**
   * Remove the (decrypted) signing secret from a webhook record before it is
   * serialized back to an API consumer. The secret is stored encrypted at rest
   * (Prisma middleware) and transparently decrypted on read, so it must be
   * stripped from read/list/create/update responses. It is only surfaced once,
   * intentionally, by rotateSecret().
   */
  private stripSecret<T>(webhook: T): T {
    if (!webhook || typeof webhook !== 'object') {
      return webhook;
    }
    if (Array.isArray(webhook)) {
      return webhook.map(item => this.stripSecret(item)) as unknown as T;
    }
    if (!('secret' in (webhook as Record<string, unknown>))) {
      return webhook;
    }
    const rest = { ...(webhook as Record<string, unknown>) };
    delete rest.secret;
    return rest as T;
  }

  private async getWebhookEndpointById(id: string) {
    const webhook = await this.prisma.webhookEndpoint.findUnique({
      where: { id },
    });

    if (!webhook) {
      throw new NotFoundException('Webhook endpoint not found');
    }

    return webhook;
  }

  private async ensureCompanyExists(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException('Company not found');
    }
  }

  private async ensureIntegrationIsValid(integrationId: string, companyId: string) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
      select: { id: true, companyId: true },
    });

    if (!integration) {
      throw new NotFoundException('Integration not found');
    }

    if (integration.companyId !== companyId) {
      throw new BadRequestException('Integration does not belong to the webhook company');
    }
  }

  private async queueWebhookDelivery(
    webhook: WebhookEndpoint,
    eventType: WebhookEventType,
    payload: Record<string, unknown>,
    options: QueueWebhookDeliveryOptions = {}
  ) {
    const initialAttemptCount = Math.max(0, options.initialAttemptCount ?? 0);
    const configuredMaxAttempts = Math.max(1, (webhook.retryCount ?? 0) + 1);
    const maxAttempts = Math.max(
      initialAttemptCount + 1,
      options.maxAttempts ?? configuredMaxAttempts
    );

    return this.prisma.webhookDispatchJob.create({
      data: {
        endpointId: webhook.id,
        eventType,
        payload: this.toJsonValue(payload),
        attemptCount: initialAttemptCount,
        maxAttempts,
        status: WebhookDispatchStatus.PENDING,
        nextAttemptAt: new Date(),
      },
    });
  }

  private async processDispatchJob(job: WebhookDispatchJob & { endpoint: WebhookEndpoint }) {
    await withActiveSpan(tracer, 'webhooks.dispatch_job.process', async span => {
      const attempt = job.attemptCount + 1;
      span.setAttribute('webhook.dispatch_job_id', job.id);
      span.setAttribute('webhook.endpoint_id', job.endpoint.id);
      span.setAttribute('webhook.event_type', job.eventType);
      span.setAttribute('webhook.attempt', attempt);
      span.setAttribute('webhook.max_attempts', job.maxAttempts);

      if (!job.endpoint.isActive) {
        await this.updateWebhookEndpointAfterDelivery(job.endpoint.id, false, true);
        await this.prisma.webhookDispatchJob.update({
          where: { id: job.id },
          data: {
            status: WebhookDispatchStatus.FAILED,
            attemptCount: attempt,
            completedAt: new Date(),
            lastError: 'Webhook endpoint is inactive',
          },
        });
        return;
      }

      const result = await this.performDeliveryAttempt(
        job.endpoint,
        job.eventType,
        this.toRecord(job.payload),
        attempt
      );
      const isFinalFailure = !result.success && attempt >= job.maxAttempts;
      span.setAttribute('webhook.delivery_success', result.success);
      span.setAttribute('webhook.delivery_id', result.deliveryId);

      await this.updateWebhookEndpointAfterDelivery(
        job.endpoint.id,
        result.success,
        isFinalFailure
      );

      if (result.success) {
        await this.prisma.webhookDispatchJob.update({
          where: { id: job.id },
          data: {
            status: WebhookDispatchStatus.COMPLETED,
            attemptCount: attempt,
            completedAt: new Date(),
            lastError: null,
          },
        });

        this.logger.log(
          `Webhook dispatch job completed: ${job.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}`
        );
        return;
      }

      if (isFinalFailure) {
        await this.prisma.webhookDispatchJob.update({
          where: { id: job.id },
          data: {
            status: WebhookDispatchStatus.FAILED,
            attemptCount: attempt,
            completedAt: new Date(),
            lastError: result.error,
          },
        });

        this.logger.error(
          `Webhook dispatch job failed: ${job.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}, Error: ${result.error}`
        );
        return;
      }

      const nextAttemptAt = this.getNextDispatchAttemptAt(attempt);
      await this.prisma.webhookDispatchJob.update({
        where: { id: job.id },
        data: {
          status: WebhookDispatchStatus.PENDING,
          attemptCount: attempt,
          nextAttemptAt,
          lastError: result.error,
        },
      });

      this.logger.warn(
        `Webhook dispatch job rescheduled: ${job.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}, Next: ${nextAttemptAt.toISOString()}`
      );
    });
  }

  private getNextDispatchAttemptAt(attempt: number) {
    const delayMs = Math.min(15 * 60 * 1000, 30_000 * Math.max(1, 2 ** (attempt - 1)));
    return new Date(Date.now() + delayMs);
  }

  private async deliverWebhook(
    webhook: WebhookEndpoint,
    eventType: WebhookEventType,
    payload: Record<string, unknown>,
    startAttempt: number = 1
  ): Promise<DeliveryResult> {
    const attemptsToRun = Math.max(1, (webhook.retryCount ?? 0) + 1);

    for (let index = 0; index < attemptsToRun; index += 1) {
      const attempt = startAttempt + index;
      const result = await this.performDeliveryAttempt(webhook, eventType, payload, attempt);
      const isFinalFailure = !result.success && index === attemptsToRun - 1;

      await this.updateWebhookEndpointAfterDelivery(webhook.id, result.success, isFinalFailure);

      if (result.success) {
        this.logger.log(
          `Webhook delivered successfully: ${webhook.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}, Duration: ${result.duration}ms`
        );
        return result;
      }

      if (isFinalFailure) {
        this.logger.error(
          `Webhook delivery failed permanently: ${webhook.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}, Error: ${result.error}`
        );
        return result;
      }

      this.logger.warn(
        `Webhook delivery attempt failed: ${webhook.id}, Delivery: ${result.deliveryId}, Attempt: ${attempt}, Error: ${result.error}`
      );
    }

    throw new BadRequestException('Webhook delivery failed unexpectedly');
  }

  private async performDeliveryAttempt(
    webhook: WebhookEndpoint,
    eventType: WebhookEventType,
    payload: Record<string, unknown>,
    attempt: number
  ): Promise<DeliveryResult> {
    return withActiveSpan(tracer, 'webhooks.delivery.attempt', async span => {
      const startedAt = Date.now();
      const payloadJson = this.toJsonValue(payload);
      span.setAttribute('webhook.endpoint_id', webhook.id);
      span.setAttribute('webhook.event_type', eventType);
      span.setAttribute('webhook.attempt', attempt);

      try {
        const safeUrl = await this.assertSafeWebhookUrl(webhook.url);
        // Serialize the body exactly once and sign those same bytes (prefixed
        // with the timestamp) so the X-Webhook-Signature always matches the raw
        // bytes on the wire. Canonical signed content is `${timestamp}.${body}`,
        // letting receivers reject replays by validating the timestamp.
        const body = JSON.stringify(payload);
        const timestamp = new Date().toISOString();
        const signature = this.generateSignature(timestamp, body, webhook.secret);
        const customHeaders = this.getCustomHeaders(webhook.headers);
        const response = await this.postWithTimeout(
          safeUrl,
          body,
          {
            'Content-Type': 'application/json',
            'User-Agent': 'HRMS-Webhook/1.0',
            'X-Webhook-Signature': signature,
            'X-Webhook-Event': eventType,
            'X-Webhook-ID': webhook.id,
            'X-Webhook-Timestamp': timestamp,
            ...customHeaders,
          },
          webhook.timeoutMs || 30000
        );

        const duration = Date.now() - startedAt;
        const success = response.statusCode >= 200 && response.statusCode < 300;
        span.setAttribute('webhook.status_code', response.statusCode);
        span.setAttribute('webhook.delivery_duration_ms', duration);
        span.setAttribute('webhook.delivery_success', success);

        const delivery = await this.prisma.webhookDelivery.create({
          data: {
            endpointId: webhook.id,
            eventType,
            payload: payloadJson,
            statusCode: response.statusCode,
            responseBody: response.body,
            duration,
            attempt,
            success,
            errorMessage: success ? null : response.errorMessage,
          },
        });

        return {
          success,
          deliveryId: delivery.id,
          status: success ? 'SUCCESS' : 'FAILED',
          statusCode: response.statusCode,
          response: response.body,
          error: success ? null : response.errorMessage,
          duration,
          attempts: attempt,
        };
      } catch (error) {
        const duration = Date.now() - startedAt;
        const errorMessage = this.getErrorMessage(error);
        span.setAttribute('webhook.delivery_duration_ms', duration);
        span.setAttribute('webhook.delivery_success', false);

        const delivery = await this.prisma.webhookDelivery.create({
          data: {
            endpointId: webhook.id,
            eventType,
            payload: payloadJson,
            statusCode: null,
            responseBody: null,
            duration,
            attempt,
            success: false,
            errorMessage,
          },
        });

        return {
          success: false,
          deliveryId: delivery.id,
          status: 'FAILED',
          statusCode: null,
          response: null,
          error: errorMessage,
          duration,
          attempts: attempt,
        };
      }
    });
  }

  private async updateWebhookEndpointAfterDelivery(
    webhookId: string,
    success: boolean,
    finalFailure: boolean
  ) {
    await this.prisma.webhookEndpoint.update({
      where: { id: webhookId },
      data: {
        lastTriggeredAt: new Date(),
        ...(success
          ? {
              lastSuccessAt: new Date(),
              failureCount: 0,
            }
          : finalFailure
            ? {
                lastFailureAt: new Date(),
                failureCount: { increment: 1 },
              }
            : {}),
      },
    });
  }

  private async postWithTimeout(
    url: string,
    body: string,
    headers: Record<string, string>,
    timeoutMs: number
  ) {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // Re-validate DNS immediately before connecting to narrow the
      // DNS-rebinding TOCTOU window between URL validation and fetch(); fetch()
      // performs its own independent resolution, so a name that validated as
      // public earlier could rebind to a private/loopback IP at connect time.
      await this.assertHostnameStillSafe(url);

      const response = await fetch(url, {
        method: 'POST',
        headers,
        // `body` is the exact serialization the HMAC was computed over; do not
        // re-stringify here or the signature would no longer match the bytes.
        body,
        signal: controller.signal,
        redirect: 'error',
      });
      const responseText = await response.text();

      return {
        statusCode: response.status,
        body: responseText,
        errorMessage: response.ok ? null : `HTTP ${response.status}`,
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new BadRequestException(`Request timed out after ${timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  /**
   * Re-validate (just before connecting) that the webhook hostname still
   * resolves only to public addresses. Thin wrapper around the shared
   * network-security helper so the connect-time SSRF re-check is independently
   * testable/mockable.
   */
  private async assertHostnameStillSafe(url: string): Promise<void> {
    await assertHostnameResolvesSafely(url);
  }

  private toJsonValue(payload: Record<string, unknown>): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
  }

  private toRecord(value: Prisma.JsonValue): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return { value };
  }

  private handleWebhookConstraintError(error: unknown) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return;
    }

    if (error.code === 'P2002') {
      throw new ConflictException('Webhook with this URL already exists for the company');
    }
  }

  private async assertSafeWebhookUrl(rawUrl: string) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(String(rawUrl || '').trim());
    } catch {
      throw new BadRequestException('Webhook URL is invalid');
    }

    if (parsedUrl.protocol !== 'https:') {
      throw new BadRequestException('Webhook URL must use HTTPS');
    }

    if (parsedUrl.username || parsedUrl.password) {
      throw new BadRequestException('Webhook URL must not include embedded credentials');
    }

    const hostname = parsedUrl.hostname.trim().toLowerCase();
    if (!hostname || hostname === 'localhost') {
      throw new BadRequestException('Webhook URL must resolve to a public address');
    }

    if (this.isPrivateOrReservedIp(hostname)) {
      throw new BadRequestException('Webhook URL must resolve to a public address');
    }

    let resolvedAddresses: Array<{ address: string }>;
    try {
      resolvedAddresses = await dnsLookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new BadRequestException('Webhook hostname could not be resolved');
    }

    if (!resolvedAddresses.length) {
      throw new BadRequestException('Webhook hostname could not be resolved');
    }

    if (resolvedAddresses.some(entry => this.isPrivateOrReservedIp(entry.address))) {
      throw new BadRequestException('Webhook URL must resolve to a public address');
    }

    return parsedUrl.toString();
  }

  private isPrivateOrReservedIp(address: string) {
    const normalized = String(address || '')
      .trim()
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
    if (!normalized) {
      return true;
    }

    const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
    if (mappedIpv4) {
      return this.isPrivateOrReservedIpv4(mappedIpv4);
    }

    const family = isIP(normalized);
    if (family === 4) {
      return this.isPrivateOrReservedIpv4(normalized);
    }
    if (family === 6) {
      return this.isPrivateOrReservedIpv6(normalized);
    }

    return false;
  }

  private isPrivateOrReservedIpv4(address: string) {
    const octets = address.split('.').map(segment => Number(segment));
    if (
      octets.length !== 4 ||
      octets.some(segment => !Number.isInteger(segment) || segment < 0 || segment > 255)
    ) {
      return true;
    }

    const [first, second] = octets;
    return (
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 0) ||
      (first === 192 && second === 168) ||
      (first === 198 && (second === 18 || second === 19)) ||
      first >= 224
    );
  }

  private isPrivateOrReservedIpv6(address: string) {
    return (
      address === '::' ||
      address === '::1' ||
      address.startsWith('fc') ||
      address.startsWith('fd') ||
      address.startsWith('fe80:') ||
      address.startsWith('ff')
    );
  }

  // Header names the caller may not override via custom webhook headers. These
  // are either set by the delivery framework (X-Webhook-*, Content-Type) or are
  // hop-by-hop/transport headers that must not be caller-controlled. Compared
  // case-insensitively; the X-Webhook- prefix is matched separately.
  private static readonly DENYLISTED_HEADER_NAMES = new Set([
    'host',
    'content-length',
    'content-type',
    'connection',
    'transfer-encoding',
    'user-agent',
  ]);
  private static readonly MAX_CUSTOM_HEADERS = 20;
  private static readonly MAX_CUSTOM_HEADER_VALUE_LENGTH = 2048;

  private isDenylistedHeaderName(name: string): boolean {
    const normalized = name.trim().toLowerCase();
    return (
      WebhooksService.DENYLISTED_HEADER_NAMES.has(normalized) ||
      normalized.startsWith('x-webhook-')
    );
  }

  private getCustomHeaders(headers: Prisma.JsonValue | null): Record<string, string> {
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
      return {};
    }

    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (Object.keys(result).length >= WebhooksService.MAX_CUSTOM_HEADERS) {
        break;
      }
      if (!key || this.isDenylistedHeaderName(key)) {
        continue;
      }

      let stringValue: string | null = null;
      if (typeof value === 'string') {
        stringValue = value;
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        stringValue = String(value);
      }

      if (stringValue === null || stringValue.length > WebhooksService.MAX_CUSTOM_HEADER_VALUE_LENGTH) {
        continue;
      }

      result[key] = stringValue;
    }
    return result;
  }

  private describeEventType(eventType: WebhookEventType): string {
    return eventType.toLowerCase().replace(/_/g, ' ');
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    return 'Unknown error';
  }

  private getErrorStack(error: unknown): string | undefined {
    if (error instanceof Error) {
      return error.stack;
    }
    return undefined;
  }

  /**
   * Compute the webhook HMAC over the canonical signed content
   * `${timestamp}.${body}`, where `body` is the exact JSON string sent on the
   * wire and `timestamp` is the value of the X-Webhook-Timestamp header.
   * Binding the timestamp into the signature lets receivers reject replays, and
   * signing the already-serialized body guarantees the digest matches the raw
   * received bytes (no re-serialization required by the receiver).
   */
  private generateSignature(timestamp: string, body: string, secret: string): string {
    const signedContent = `${timestamp}.${body}`;
    return crypto.createHmac('sha256', secret).update(signedContent).digest('hex');
  }

  private generateSecret(): string {
    return crypto.randomBytes(32).toString('hex');
  }
}
