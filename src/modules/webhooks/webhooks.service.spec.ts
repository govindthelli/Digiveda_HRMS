import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { WebhookDispatchStatus, WebhookEventType } from '@prisma/client';
import { WebhooksService } from './webhooks.service';

describe('WebhooksService', () => {
  let service: WebhooksService;
  const originalBackgroundJobsEnabled = process.env.BACKGROUND_JOBS_ENABLED;
  const originalWebhookDispatchEnabled = process.env.WEBHOOK_DISPATCH_ENABLED;

  const prisma = {
    company: {
      findUnique: jest.fn(),
    },
    integrationConfig: {
      findUnique: jest.fn(),
    },
    webhookEndpoint: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    webhookDelivery: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      findFirst: jest.fn(),
    },
    webhookDispatchJob: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const endpoint = {
    id: 'wh-1',
    name: 'Webhook',
    url: 'https://example.com/webhook',
    secret: 'secret',
    events: [WebhookEventType.EMPLOYEE_CREATED, WebhookEventType.CUSTOM],
    isActive: true,
    retryCount: 1,
    timeoutMs: 30000,
    headers: { Authorization: 'Bearer token' },
    companyId: 'company-1',
    failureCount: 0,
  };
  const distributedJobLockService = {
    runExclusive: jest.fn(async (_jobName: string, callback: () => Promise<void>) => callback()),
  };

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    process.env.BACKGROUND_JOBS_ENABLED = 'true';
    process.env.WEBHOOK_DISPATCH_ENABLED = 'true';
    distributedJobLockService.runExclusive.mockImplementation(
      async (_jobName: string, callback: () => Promise<void>) => callback()
    );
    service = new WebhooksService(prisma as any, distributedJobLockService as any);
    jest
      .spyOn(service as any, 'assertSafeWebhookUrl')
      .mockImplementation(async (url: string) => String(url).trim());
  });

  afterEach(() => {
    process.env.BACKGROUND_JOBS_ENABLED = originalBackgroundJobsEnabled;
    process.env.WEBHOOK_DISPATCH_ENABLED = originalWebhookDispatchEnabled;
  });

  it('returns webhook event catalog', () => {
    const result = service.getEventTypes();

    expect(result.success).toBe(true);
    expect(result.total).toBeGreaterThan(0);
    expect(result.data.some(event => event.key === WebhookEventType.CUSTOM)).toBe(true);
  });

  it('creates webhook endpoint and validates duplicates', async () => {
    prisma.company.findUnique.mockResolvedValue({ id: 'company-1' });
    prisma.webhookEndpoint.findFirst
      .mockResolvedValueOnce({ id: 'existing' })
      .mockResolvedValueOnce(null);
    prisma.webhookEndpoint.create.mockResolvedValue({ id: 'wh-1', companyId: 'company-1' });

    await expect(
      service.create({
        name: 'Ops',
        companyId: 'company-1',
        url: 'https://example.com/hook',
        events: [WebhookEventType.CUSTOM],
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    const created = await service.create({
      name: 'Ops',
      companyId: 'company-1',
      url: 'https://example.com/hook-2',
      events: [WebhookEventType.CUSTOM],
      retryCount: 2,
      timeoutMs: 2000,
    } as any);

    expect(created.success).toBe(true);
    expect(prisma.webhookEndpoint.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          retryCount: 2,
          timeoutMs: 2000,
        }),
      })
    );
  });

  it('validates company and integration during webhook creation', async () => {
    prisma.company.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'company-1' })
      .mockResolvedValueOnce({ id: 'company-1' });
    prisma.integrationConfig.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'int-1', companyId: 'other-company' });

    await expect(
      service.create({
        name: 'Ops',
        companyId: 'company-1',
        integrationId: 'int-1',
        url: 'https://example.com/hook-a',
        events: [WebhookEventType.CUSTOM],
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.create({
        name: 'Ops',
        companyId: 'company-1',
        integrationId: 'int-1',
        url: 'https://example.com/hook-b',
        events: [WebhookEventType.CUSTOM],
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.create({
        name: 'Ops',
        companyId: 'company-1',
        integrationId: 'int-1',
        url: 'https://example.com/hook-c',
        events: [WebhookEventType.CUSTOM],
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects loopback webhook URLs before persistence', async () => {
    jest.spyOn(service as any, 'assertSafeWebhookUrl').mockRestore();
    prisma.company.findUnique.mockResolvedValue({ id: 'company-1' });

    await expect(
      service.create({
        name: 'Unsafe',
        companyId: 'company-1',
        url: 'https://127.0.0.1/internal',
        events: [WebhookEventType.CUSTOM],
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.webhookEndpoint.create).not.toHaveBeenCalled();
  });

  it('lists webhooks and gets one by id', async () => {
    prisma.webhookEndpoint.findMany.mockResolvedValue([{ id: 'wh-1' }]);
    prisma.webhookEndpoint.count.mockResolvedValue(1);
    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce({ id: 'wh-1' })
      .mockResolvedValueOnce(null);

    const list = await service.findAll({
      companyId: 'company-1',
      isActive: true,
      page: 2,
      limit: 25,
    } as any);
    expect(list.total).toBe(1);
    expect(list.page).toBe(2);
    expect(list.limit).toBe(25);

    const one = await service.findOne('wh-1');
    expect(one.data.id).toBe('wh-1');

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('handles generic persistence errors for list/get operations', async () => {
    prisma.webhookEndpoint.findMany.mockRejectedValueOnce(new Error('list-failed'));
    await expect(service.findAll({ companyId: 'company-1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.webhookEndpoint.findUnique.mockRejectedValueOnce(new Error('get-failed'));
    await expect(service.findOne('wh-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates and removes webhook endpoint with guards', async () => {
    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'wh-1' });
    prisma.webhookEndpoint.findFirst.mockResolvedValue({ id: 'conflict-1' });
    prisma.webhookEndpoint.update.mockResolvedValue({ id: 'wh-1', name: 'Updated' });

    await expect(service.update('missing', { name: 'x' } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );

    await expect(service.update('wh-1', { url: 'https://b.com' } as any)).rejects.toBeInstanceOf(
      ConflictException
    );

    prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    const updated = await service.update('wh-1', { name: 'Updated', isActive: false } as any);
    expect(updated.success).toBe(true);

    const removed = await service.remove('wh-1');
    expect(removed.success).toBe(true);
  });

  it('applies all optional update fields and wraps generic update/delete errors', async () => {
    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' });
    prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    prisma.webhookEndpoint.update.mockResolvedValueOnce({ id: 'wh-1' });

    await service.update('wh-1', {
      name: 'Updated',
      description: 'desc',
      url: 'https://updated.example.com',
      secret: 'new-secret',
      events: [WebhookEventType.CUSTOM],
      headers: { 'x-key': 'x-value' },
      isActive: false,
      retryCount: 5,
      timeoutMs: 5000,
    } as any);

    expect(prisma.webhookEndpoint.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          description: 'desc',
          url: 'https://updated.example.com',
          secret: 'new-secret',
          events: [WebhookEventType.CUSTOM],
          headers: { 'x-key': 'x-value' },
          retryCount: 5,
          timeoutMs: 5000,
        }),
      })
    );

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({ id: 'wh-1', companyId: 'company-1' });
    prisma.webhookEndpoint.update.mockRejectedValueOnce(new Error('update-failed'));
    await expect(service.update('wh-1', { name: 'x' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({ id: 'wh-1' });
    prisma.webhookEndpoint.delete.mockRejectedValueOnce(new Error('delete-failed'));
    await expect(service.remove('wh-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws when remove target does not exist', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(null);
    await expect(service.remove('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('tests webhook by delegating delivery', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue(endpoint);
    jest.spyOn(service as any, 'deliverWebhook').mockResolvedValue({
      success: true,
      deliveryId: 'd-1',
      status: 'SUCCESS',
      statusCode: 200,
      response: 'ok',
      error: null,
      duration: 20,
      attempts: 1,
    });

    const result = await service.testWebhook('wh-1');

    expect(result.success).toBe(true);
    expect(result.data.deliveryId).toBe('d-1');
  });

  it('wraps unexpected errors in testWebhook/triggerWebhook/toggleActive', async () => {
    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce(endpoint)
      .mockResolvedValueOnce(endpoint)
      .mockResolvedValueOnce(endpoint);

    jest.spyOn(service as any, 'deliverWebhook').mockRejectedValueOnce(new Error('deliver-failed'));
    await expect(service.testWebhook('wh-1')).rejects.toBeInstanceOf(BadRequestException);

    jest
      .spyOn(service as any, 'queueWebhookDelivery')
      .mockRejectedValueOnce(new Error('trigger-failed'));
    await expect(
      service.triggerWebhook('wh-1', {
        eventType: WebhookEventType.EMPLOYEE_CREATED,
        payload: { x: 1 },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.webhookEndpoint.update.mockRejectedValueOnce(new Error('toggle-failed'));
    await expect(service.toggleActive('wh-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects trigger for inactive/unsubscribed endpoints and triggers subscribed endpoint', async () => {
    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce({ ...endpoint, isActive: false })
      .mockResolvedValueOnce({ ...endpoint, events: [WebhookEventType.CUSTOM] })
      .mockResolvedValueOnce(endpoint);

    await expect(
      service.triggerWebhook('wh-1', {
        eventType: WebhookEventType.EMPLOYEE_CREATED,
        payload: { employeeId: 'emp-1' },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.triggerWebhook('wh-1', {
        eventType: WebhookEventType.EMPLOYEE_CREATED,
        payload: { employeeId: 'emp-1' },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    jest.spyOn(service as any, 'queueWebhookDelivery').mockResolvedValue({
      id: 'job-2',
      createdAt: new Date('2026-03-12T09:00:00.000Z'),
      nextAttemptAt: new Date('2026-03-12T09:00:00.000Z'),
      maxAttempts: 2,
    });

    const result = await service.triggerWebhook('wh-1', {
      eventType: WebhookEventType.EMPLOYEE_CREATED,
      payload: { employeeId: 'emp-2' },
      metadata: { source: 'hrms' },
    } as any);

    expect(result.success).toBe(true);
    expect(result.data.eventType).toBe(WebhookEventType.EMPLOYEE_CREATED);
    expect(result.data.status).toBe('QUEUED');
    expect(result.data.dispatchJobId).toBe('job-2');
  });

  it('toggles active state and rotates secret', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue(endpoint);
    prisma.webhookEndpoint.update
      .mockResolvedValueOnce({ id: 'wh-1', isActive: false })
      .mockResolvedValueOnce({ id: 'wh-1', secret: 'new-secret', updatedAt: new Date() });

    const toggled = await service.toggleActive('wh-1');
    expect(toggled.data.isActive).toBe(false);

    const rotated = await service.rotateSecret('wh-1');
    expect(rotated.success).toBe(true);
    expect(rotated.data.id).toBe('wh-1');
  });

  it('gets deliveries and retries a failed delivery', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue(endpoint);
    prisma.webhookDelivery.findMany.mockResolvedValue([{ id: 'd-1' }]);

    const deliveries = await service.getDeliveries('wh-1', 10);
    expect(deliveries.total).toBe(1);

    // retryDelivery first re-gates tenant ownership via getWebhookEndpointById
    // (webhookEndpoint.findUnique above resolves to the in-tenant endpoint), then
    // loads the delivery scoped to that endpoint via webhookDelivery.findFirst.
    prisma.webhookDelivery.findFirst
      .mockResolvedValueOnce({
        id: 'd-2',
        endpointId: 'wh-1',
        success: true,
        payload: { data: 1 },
        eventType: WebhookEventType.CUSTOM,
        attempt: 1,
        endpoint,
      })
      .mockResolvedValueOnce({
        id: 'd-3',
        endpointId: 'wh-1',
        success: false,
        payload: { data: 2 },
        eventType: WebhookEventType.CUSTOM,
        attempt: 1,
        endpoint,
      });

    await expect(service.retryDelivery('wh-1', 'd-2')).rejects.toBeInstanceOf(BadRequestException);

    jest.spyOn(service as any, 'queueWebhookDelivery').mockResolvedValue({
      id: 'job-4',
      createdAt: new Date('2026-03-12T09:00:00.000Z'),
      nextAttemptAt: new Date('2026-03-12T09:00:00.000Z'),
      maxAttempts: 3,
    });

    const retried = await service.retryDelivery('wh-1', 'd-3');
    expect(retried.success).toBe(true);
    expect(retried.data.originalDeliveryId).toBe('d-3');
    expect(retried.data.dispatchJobId).toBe('job-4');
    expect(retried.data.status).toBe('QUEUED');

    // Security: the delivery lookup must be constrained to the caller's endpoint
    // so deliveries belonging to another endpoint/tenant cannot be retried.
    expect(prisma.webhookDelivery.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'd-3', endpointId: 'wh-1' }),
      })
    );

    // Security: a delivery that does not belong to this endpoint (cross-tenant
    // or wrong endpoint) is not found and the retry is rejected.
    prisma.webhookDelivery.findFirst.mockResolvedValueOnce(null);
    await expect(service.retryDelivery('wh-1', 'foreign-delivery')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('wraps deliveries/retry/stats generic failures', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue({ id: 'wh-1' });
    prisma.webhookDelivery.findMany.mockRejectedValueOnce(new Error('delivery-list-failed'));
    await expect(service.getDeliveries('wh-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.webhookDelivery.findFirst.mockResolvedValueOnce({
      id: 'd-10',
      endpointId: 'wh-1',
      success: false,
      payload: { data: 10 },
      eventType: WebhookEventType.CUSTOM,
      attempt: 1,
      endpoint,
    });
    jest
      .spyOn(service as any, 'queueWebhookDelivery')
      .mockRejectedValueOnce(new Error('retry-failed'));
    await expect(service.retryDelivery('wh-1', 'd-10')).rejects.toBeInstanceOf(BadRequestException);

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce({ id: 'wh-1', failureCount: 0 });
    prisma.webhookDelivery.count.mockRejectedValueOnce(new Error('stats-failed'));
    await expect(service.getStats('wh-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws when rotating secret for missing webhook endpoint', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(null);
    await expect(service.rotateSecret('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('calculates webhook statistics', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue({ id: 'wh-1', failureCount: 2 });
    prisma.webhookDelivery.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(3);
    prisma.webhookDelivery.aggregate.mockResolvedValue({ _avg: { duration: 125 } });
    prisma.webhookDelivery.findFirst.mockResolvedValue({
      id: 'delivery-1',
      success: true,
      eventType: WebhookEventType.EMPLOYEE_CREATED,
      deliveredAt: new Date('2026-02-21T12:00:00.000Z'),
      statusCode: 200,
    });

    const result = await service.getStats('wh-1');

    expect(result.success).toBe(true);
    expect(result.data.successRate).toBe(80);
    expect(result.data.avgDuration).toBe(125);
    expect(result.data.last24Hours.successRate).toBe(75);
  });

  it('calculates zeroed webhook stats when no deliveries exist', async () => {
    prisma.webhookEndpoint.findUnique.mockResolvedValue({ id: 'wh-1', failureCount: 0 });
    prisma.webhookDelivery.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);
    prisma.webhookDelivery.aggregate.mockResolvedValue({ _avg: { duration: null } });
    prisma.webhookDelivery.findFirst.mockResolvedValue(null);

    const result = await service.getStats('wh-1');

    expect(result.data.successRate).toBe(0);
    expect(result.data.last24Hours.successRate).toBe(0);
    expect(result.data.lastDelivery).toBeNull();
  });

  it('triggers event globally and queues matching endpoints', async () => {
    prisma.webhookEndpoint.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { ...endpoint, id: 'wh-1' },
      { ...endpoint, id: 'wh-2' },
    ]);

    const none = await service.triggerEventGlobally({
      eventType: WebhookEventType.EMPLOYEE_CREATED,
      payload: { employeeId: 'emp-1' },
    } as any);

    expect(none.data.triggered).toBe(0);
    expect(none.data.queued).toBe(0);

    jest
      .spyOn(service as any, 'queueWebhookDelivery')
      .mockResolvedValueOnce({
        id: 'job-1',
        createdAt: new Date(),
        nextAttemptAt: new Date(),
        maxAttempts: 2,
      })
      .mockResolvedValueOnce({
        id: 'job-2',
        createdAt: new Date(),
        nextAttemptAt: new Date(),
        maxAttempts: 2,
      });

    const result = await service.triggerEventGlobally({
      eventType: WebhookEventType.EMPLOYEE_CREATED,
      payload: { employeeId: 'emp-2' },
    } as any);

    expect(result.data.triggered).toBe(2);
    expect(result.data.queued).toBe(2);
  });

  it('throws on global trigger processing failure', async () => {
    prisma.webhookEndpoint.findMany.mockRejectedValue(new Error('db-error'));

    await expect(
      service.triggerEventGlobally({
        eventType: WebhookEventType.CUSTOM,
        payload: { a: 1 },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('claims and processes pending dispatch jobs', async () => {
    prisma.webhookDispatchJob.findMany.mockResolvedValue([{ id: 'job-1' }]);
    prisma.webhookDispatchJob.updateMany.mockResolvedValue({ count: 1 });
    prisma.webhookDispatchJob.findUnique.mockResolvedValue({
      id: 'job-1',
      attemptCount: 0,
      maxAttempts: 2,
      payload: { a: 1 },
      status: WebhookDispatchStatus.PENDING,
      eventType: WebhookEventType.CUSTOM,
      endpoint,
    });

    const processSpy = jest
      .spyOn(service as any, 'processDispatchJob')
      .mockResolvedValue(undefined);

    await service.processPendingDispatchJobs();

    expect(prisma.webhookDispatchJob.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: WebhookDispatchStatus.PENDING,
        }),
      })
    );
    expect(processSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-1' }));
  });

  it('covers delivery helper: success and non-2xx final failure', async () => {
    jest
      .spyOn(service as any, 'postWithTimeout')
      .mockResolvedValueOnce({ statusCode: 201, body: 'created', errorMessage: null })
      .mockResolvedValueOnce({ statusCode: 500, body: 'error', errorMessage: 'HTTP 500' })
      .mockResolvedValueOnce({ statusCode: 500, body: 'error', errorMessage: 'HTTP 500' });

    prisma.webhookDelivery.create
      .mockResolvedValueOnce({ id: 'delivery-success' })
      .mockResolvedValueOnce({ id: 'delivery-fail-1' })
      .mockResolvedValueOnce({ id: 'delivery-fail-2' });
    prisma.webhookEndpoint.update.mockResolvedValue({ id: 'wh-1' });

    const ok = await (service as any).deliverWebhook(endpoint, WebhookEventType.CUSTOM, { a: 1 });
    expect(ok.success).toBe(true);
    expect(ok.deliveryId).toBe('delivery-success');

    const failed = await (service as any).deliverWebhook(endpoint, WebhookEventType.CUSTOM, {
      a: 2,
    });
    expect(failed.success).toBe(false);
    expect(failed.status).toBe('FAILED');
  });

  it('covers delivery helper error branch and utility helpers', async () => {
    jest
      .spyOn(service as any, 'postWithTimeout')
      .mockRejectedValueOnce(new Error('network-1'))
      .mockRejectedValueOnce(new Error('network-2'));

    prisma.webhookDelivery.create
      .mockResolvedValueOnce({ id: 'delivery-error-1' })
      .mockResolvedValueOnce({ id: 'delivery-error-2' });
    prisma.webhookEndpoint.update.mockResolvedValue({ id: 'wh-1' });

    const failed = await (service as any).deliverWebhook(endpoint, WebhookEventType.CUSTOM, {
      z: 1,
    });
    expect(failed.success).toBe(false);
    expect(failed.error).toContain('network');

    expect((service as any).toRecord({ x: 1 })).toEqual({ x: 1 });
    expect((service as any).toRecord('value')).toEqual({ value: 'value' });
    expect(
      (service as any).getCustomHeaders({ a: '1', b: 2, c: true, d: { nested: true } })
    ).toEqual({
      a: '1',
      b: '2',
      c: 'true',
    });
    expect((service as any).getCustomHeaders(null)).toEqual({});
    expect((service as any).describeEventType(WebhookEventType.EMPLOYEE_CREATED)).toBe(
      'employee created'
    );
    expect((service as any).getErrorMessage(new Error('boom'))).toBe('boom');
    expect((service as any).getErrorMessage('x')).toBe('Unknown error');
    expect(
      (service as any).generateSignature('2020-01-01T00:00:00.000Z', '{"a":1}', 'secret')
    ).toHaveLength(64);
    expect((service as any).generateSecret()).toHaveLength(64);
  });

  it('covers unexpected delivery-loop fallthrough guard', async () => {
    await expect(
      (service as any).deliverWebhook(
        { ...endpoint, retryCount: Number.NaN },
        WebhookEventType.CUSTOM,
        { x: 1 }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('handles retry delivery not found branch', async () => {
    prisma.webhookDelivery.findUnique.mockResolvedValue(null);

    await expect(service.retryDelivery('wh-1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('covers postWithTimeout success and timeout branches', async () => {
    jest.spyOn(service as any, 'assertHostnameStillSafe').mockResolvedValue(undefined);
    const originalFetch = global.fetch;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        text: jest.fn().mockResolvedValue('ok'),
      })
      .mockResolvedValueOnce({
        status: 500,
        ok: false,
        text: jest.fn().mockResolvedValue('error'),
      })
      .mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' })) as any;

    const ok = await (service as any).postWithTimeout(
      'https://example.com',
      '{"a":1}',
      { 'Content-Type': 'application/json' },
      1000
    );
    const fail = await (service as any).postWithTimeout(
      'https://example.com',
      '{"a":1}',
      { 'Content-Type': 'application/json' },
      1000
    );

    expect(ok.statusCode).toBe(200);
    expect(ok.errorMessage).toBeNull();
    expect(fail.statusCode).toBe(500);
    expect(fail.errorMessage).toBe('HTTP 500');

    await expect(
      (service as any).postWithTimeout(
        'https://example.com',
        '{"a":1}',
        { 'Content-Type': 'application/json' },
        10
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    global.fetch = originalFetch;
  });

  it('strips the signing secret from read/list/update responses', async () => {
    const stored = {
      id: 'wh-1',
      name: 'Webhook',
      secret: 'super-secret-signing-key',
      companyId: 'company-1',
    };

    prisma.webhookEndpoint.findUnique.mockResolvedValueOnce(stored);
    const one = await service.findOne('wh-1');
    expect(one.data).not.toHaveProperty('secret');
    expect((one.data as any).id).toBe('wh-1');

    prisma.webhookEndpoint.findMany.mockResolvedValueOnce([stored, { ...stored, id: 'wh-2' }]);
    prisma.webhookEndpoint.count.mockResolvedValueOnce(2);
    const list = await service.findAll({ companyId: 'company-1' } as any);
    expect(list.data.every(item => !('secret' in (item as any)))).toBe(true);

    prisma.webhookEndpoint.findUnique
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'wh-1', url: 'https://a.com', companyId: 'company-1' });
    prisma.webhookEndpoint.update.mockResolvedValueOnce(stored);
    const updated = await service.update('wh-1', { name: 'Webhook' } as any);
    expect(updated.data).not.toHaveProperty('secret');
  });

  it('surfaces the signing secret exactly once at creation time', async () => {
    prisma.company.findUnique.mockResolvedValue({ id: 'company-1' });
    prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    // Persisted record (as decrypted on read) would include the secret; ensure
    // the create response surfaces the generated secret and not the stored one.
    prisma.webhookEndpoint.create.mockResolvedValue({
      id: 'wh-1',
      companyId: 'company-1',
      secret: 'persisted-decrypted-secret',
    });

    const created = await service.create({
      name: 'Ops',
      companyId: 'company-1',
      url: 'https://example.com/hook',
      secret: 'caller-secret',
      events: [WebhookEventType.CUSTOM],
    } as any);

    expect((created.data as any).secret).toBe('caller-secret');
    expect((created.data as any).id).toBe('wh-1');
  });

  it('re-validates DNS before connecting to mitigate DNS-rebinding (SSRF)', async () => {
    const safetyError = new BadRequestException('Private or loopback destinations are not allowed');
    const guard = jest
      .spyOn(service as any, 'assertHostnameStillSafe')
      .mockRejectedValueOnce(safetyError);
    const originalFetch = global.fetch;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    await expect(
      (service as any).postWithTimeout(
        'https://rebind.example.com',
        '{"a":1}',
        { 'Content-Type': 'application/json' },
        1000
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(guard).toHaveBeenCalledWith('https://rebind.example.com');
    expect(fetchMock).not.toHaveBeenCalled();

    global.fetch = originalFetch;
  });
});
