import { WebhooksController } from './webhooks.controller';

describe('WebhooksController', () => {
  let controller: WebhooksController;

  const service = {
    create: jest.fn(),
    findAll: jest.fn(),
    getEventTypes: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    testWebhook: jest.fn(),
    triggerWebhook: jest.fn(),
    toggleActive: jest.fn(),
    rotateSecret: jest.fn(),
    getDeliveries: jest.fn(),
    retryDelivery: jest.fn(),
    getStats: jest.fn(),
    triggerEventGlobally: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new WebhooksController(service as any);
  });

  it('returns event types from service', async () => {
    service.getEventTypes.mockResolvedValue({ data: [{ key: 'EMPLOYEE_CREATED' }], total: 1 });

    const result = await controller.getEventTypes();

    expect(service.getEventTypes).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ data: [{ key: 'EMPLOYEE_CREATED' }], total: 1 });
  });

  it('parses delivery limit and delegates fetch', async () => {
    service.getDeliveries.mockResolvedValue({ data: [] });

    await controller.getDeliveries('webhook-1', '40');

    expect(service.getDeliveries).toHaveBeenCalledWith('webhook-1', 40);
  });

  it('delegates rotate secret action', async () => {
    service.rotateSecret.mockResolvedValue({ success: true });

    const result = await controller.rotateSecret('webhook-1');

    expect(service.rotateSecret).toHaveBeenCalledWith('webhook-1');
    expect(result).toEqual({ success: true });
  });
});
