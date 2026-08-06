import { IntegrationsController } from './integrations.controller';

describe('IntegrationsController', () => {
  let controller: IntegrationsController;

  const service = {
    create: jest.fn(),
    findAll: jest.fn(),
    getAvailableProviders: jest.fn(),
    getCategories: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    testConnection: jest.fn(),
    triggerSync: jest.fn(),
    getSyncLogs: jest.fn(),
    toggleActive: jest.fn(),
    getHealthStatus: jest.fn(),
  };

  const superAdmin = { id: 'user-1', email: 'admin@example.com', isSuperAdmin: true } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new IntegrationsController(service as any);
  });

  it('lists integrations using filter dto', async () => {
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    const filters = { companyId: 'company-1', category: 'SSO_AUTH' } as any;
    const result = await controller.findAll(filters, superAdmin);

    expect(service.findAll).toHaveBeenCalledWith(filters, superAdmin);
    expect(result).toEqual({ data: [], total: 0 });
  });

  it('parses sync log limit query and delegates', async () => {
    service.getSyncLogs.mockResolvedValue({ data: [], total: 0 });

    await controller.getSyncLogs('integration-1', superAdmin, '25');

    expect(service.getSyncLogs).toHaveBeenCalledWith('integration-1', 25, superAdmin);
  });

  it('delegates health endpoint', async () => {
    service.getHealthStatus.mockResolvedValue({ healthStatus: 'healthy' });

    const result = await controller.getHealthStatus('integration-1', superAdmin);

    expect(service.getHealthStatus).toHaveBeenCalledWith('integration-1', superAdmin);
    expect(result).toEqual({ healthStatus: 'healthy' });
  });
});
