import { BadRequestException } from '@nestjs/common';
import { ApiPlatformController } from './api-platform.controller';

describe('ApiPlatformController', () => {
  let controller: ApiPlatformController;

  const service = {
    createKey: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    rotateKey: jest.fn(),
    toggleActive: jest.fn(),
    getUsageStats: jest.fn(),
    getUsageLogs: jest.fn(),
    getAvailableScopes: jest.fn(),
    getSandboxEnvironment: jest.fn(),
    getRateLimitStatus: jest.fn(),
    resetRateLimit: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ApiPlatformController(service as any);
  });

  it('creates API key through service', async () => {
    service.createKey.mockResolvedValue({ id: 'key-1' });

    const result = await controller.create({ name: 'Prod key', companyId: 'company-1' } as any);

    expect(service.createKey).toHaveBeenCalledWith(expect.objectContaining({ name: 'Prod key' }));
    expect(result).toEqual({ id: 'key-1' });
  });

  it('parses usage query params', async () => {
    service.getUsageStats.mockResolvedValue({ summary: { totalRequests: 10 } });
    service.getUsageLogs.mockResolvedValue({ logs: [] });

    await controller.getUsageStats('key-1', '7');
    await controller.getUsageLogs('key-1', '30');

    expect(service.getUsageStats).toHaveBeenCalledWith('key-1', 7);
    expect(service.getUsageLogs).toHaveBeenCalledWith('key-1', 30);
  });

  it('rejects out-of-range usage query params', () => {
    expect(() => controller.getUsageStats('key-1', '366')).toThrow(BadRequestException);
    expect(() => controller.getUsageLogs('key-1', '0')).toThrow(BadRequestException);
  });

  it('delegates scope and rate-limit endpoints', async () => {
    service.getAvailableScopes.mockResolvedValue({ modules: {} });
    service.getSandboxEnvironment.mockResolvedValue({ environment: 'SANDBOX' });
    service.getRateLimitStatus.mockResolvedValue({ rateLimit: { remaining: 100 } });
    service.resetRateLimit.mockResolvedValue({ message: 'ok' });

    await controller.getAvailableScopes();
    await controller.getSandboxEnvironment('company-1');
    await controller.getRateLimitStatus('key-1');
    await controller.resetRateLimit('key-1');

    expect(service.getAvailableScopes).toHaveBeenCalledTimes(1);
    expect(service.getSandboxEnvironment).toHaveBeenCalledWith('company-1');
    expect(service.getRateLimitStatus).toHaveBeenCalledWith('key-1');
    expect(service.resetRateLimit).toHaveBeenCalledWith('key-1');
  });
});
