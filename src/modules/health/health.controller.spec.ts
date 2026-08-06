import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { Request, Response } from 'express';

describe('HealthController', () => {
  let controller: HealthController;
  let service: jest.Mocked<HealthService>;
  let mockResponse: Partial<Response>;
  let baseRequest: Partial<Request>;

  beforeEach(() => {
    service = {
      getLiveness: jest.fn(),
      getReadiness: jest.fn(),
      getReadinessCached: jest.fn(),
      getMetrics: jest.fn(),
    } as any;

    mockResponse = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn(),
    };

    baseRequest = {
      headers: {},
    };

    controller = new HealthController(service);
  });

  afterEach(() => {
    delete process.env.ENABLE_METRICS_ENDPOINT;
    delete process.env.HEALTH_DETAILS_PUBLIC;
    delete process.env.HEALTH_ENDPOINT_TOKEN;
    delete process.env.MONITORING_ENDPOINT_TOKEN;
    delete process.env.MONITORING_IP_ALLOWLIST;
    delete process.env.MONITORING_REQUIRE_MTLS;
    jest.clearAllMocks();
  });

  it('should return liveness status', async () => {
    service.getLiveness.mockReturnValue({ status: 'ok' } as any);

    const result = controller.getLiveness();

    expect(service.getLiveness).toHaveBeenCalled();
    expect(result).toEqual({ status: 'ok' });
  });

  it('should return sanitized readiness status when no shared token is present', async () => {
    service.getReadinessCached.mockResolvedValue({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
      checks: { database: { status: 'ok' } },
    } as any);

    const result = await controller.getReadiness(baseRequest as Request, mockResponse as Response);

    expect(service.getReadinessCached).toHaveBeenCalled();
    expect(result).toEqual({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
    });
    expect((result as any).checks).toBeUndefined();
    expect(mockResponse.status).not.toHaveBeenCalled();
  });

  it('should return detailed readiness status with matching token', async () => {
    process.env.HEALTH_ENDPOINT_TOKEN = 'shared-token';
    service.getReadinessCached.mockResolvedValue({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
      checks: { database: { status: 'ok' } },
    } as any);

    const result = await controller.getReadiness(
      { headers: { 'x-health-token': 'shared-token' } } as any,
      mockResponse as Response
    );

    expect(result).toEqual({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
      checks: { database: { status: 'ok' } },
    });
  });

  it('should set SERVICE_UNAVAILABLE status when not ready', async () => {
    service.getReadinessCached.mockResolvedValue({
      status: 'degraded',
      checks: {},
      timestamp: new Date().toISOString(),
      uptimeSec: 1,
    } as any);

    const result = await controller.getReadiness(baseRequest as Request, mockResponse as Response);

    expect(service.getReadinessCached).toHaveBeenCalled();
    expect(mockResponse.status).toHaveBeenCalledWith(503);
    expect(result.status).toBe('degraded');
  });

  it('should return health status when ok', async () => {
    service.getReadinessCached.mockResolvedValue({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
      checks: { database: { status: 'ok' } },
    } as any);

    const result = await controller.getHealth(baseRequest as Request, mockResponse as Response);

    expect(service.getReadinessCached).toHaveBeenCalled();
    expect(result).toEqual({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
    });
  });

  it('should allow public detailed health when explicitly enabled', async () => {
    process.env.HEALTH_DETAILS_PUBLIC = 'true';
    service.getReadinessCached.mockResolvedValue({
      status: 'ok',
      timestamp: '2026-03-13T00:00:00.000Z',
      uptimeSec: 12,
      checks: { database: { status: 'ok' } },
    } as any);

    const result = await controller.getHealth(baseRequest as Request, mockResponse as Response);

    expect((result as any).checks).toEqual({ database: { status: 'ok' } });
  });

  it('should set SERVICE_UNAVAILABLE status when health check fails', async () => {
    service.getReadinessCached.mockResolvedValue({
      status: 'degraded',
      checks: {},
      timestamp: new Date().toISOString(),
      uptimeSec: 1,
    } as any);

    const result = await controller.getHealth(baseRequest as Request, mockResponse as Response);

    expect(mockResponse.status).toHaveBeenCalledWith(503);
    expect(result.status).toBe('degraded');
  });

  it('should return prometheus metrics for authorized monitoring token', async () => {
    process.env.ENABLE_METRICS_ENDPOINT = 'true';
    process.env.MONITORING_ENDPOINT_TOKEN = 'monitor-token';
    process.env.MONITORING_IP_ALLOWLIST = '203.0.113.10';
    service.getMetrics.mockResolvedValue('# HELP hrms_health_status');

    const result = await controller.getMetrics(
      {
        headers: {
          'x-monitoring-token': 'monitor-token',
          'x-ssl-client-verify': 'SUCCESS',
        },
        ip: '203.0.113.10',
      } as any,
      mockResponse as Response
    );

    expect(service.getMetrics).toHaveBeenCalled();
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8'
    );
    expect(result).toContain('hrms_health_status');
  });

  it('should reject metrics without monitoring token', async () => {
    process.env.ENABLE_METRICS_ENDPOINT = 'true';
    process.env.MONITORING_ENDPOINT_TOKEN = 'monitor-token';
    process.env.MONITORING_REQUIRE_MTLS = 'false';

    await expect(
      controller.getMetrics(baseRequest as Request, mockResponse as Response)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('should fail closed when metrics token is not configured', async () => {
    process.env.ENABLE_METRICS_ENDPOINT = 'true';

    await expect(
      controller.getMetrics(baseRequest as Request, mockResponse as Response)
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('should reject metrics requests outside allowlist or without mTLS proof', async () => {
    process.env.ENABLE_METRICS_ENDPOINT = 'true';
    process.env.MONITORING_ENDPOINT_TOKEN = 'monitor-token';
    process.env.MONITORING_IP_ALLOWLIST = '203.0.113.10';

    await expect(
      controller.getMetrics(
        {
          headers: { 'x-monitoring-token': 'monitor-token' },
          ip: '198.51.100.9',
        } as any,
        mockResponse as Response
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      controller.getMetrics(
        {
          headers: { 'x-monitoring-token': 'monitor-token' },
          ip: '203.0.113.10',
        } as any,
        mockResponse as Response
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
