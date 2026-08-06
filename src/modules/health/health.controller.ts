import {
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
  Res,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { HealthService, ReadyHealthResponse } from './health.service';
import { isIpAllowed } from '../../common/utils/ip-allowlist.util';

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get('health/live')
  @ApiOperation({ summary: 'Liveness probe endpoint' })
  getLiveness() {
    return this.healthService.getLiveness();
  }

  @Public()
  @Get('health/ready')
  @ApiOperation({ summary: 'Readiness probe endpoint' })
  async getReadiness(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const readiness = await this.healthService.getReadinessCached();

    if (readiness.status !== 'ok') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return this.formatReadinessResponse(request, readiness);
  }

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'System health endpoint' })
  async getHealth(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const readiness = await this.healthService.getReadinessCached();

    if (readiness.status !== 'ok') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return this.formatReadinessResponse(request, readiness);
  }

  @Public()
  @Get('metrics')
  @ApiOperation({ summary: 'Prometheus metrics endpoint' })
  async getMetrics(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const metricsEnabled =
      String(process.env.ENABLE_METRICS_ENDPOINT || 'false').toLowerCase() === 'true';
    if (!metricsEnabled) {
      throw new NotFoundException('Metrics endpoint is disabled');
    }

    const monitoringToken = this.getMonitoringToken();
    if (!monitoringToken) {
      throw new ServiceUnavailableException('Metrics endpoint token is not configured');
    }

    if (!this.isInternalMonitoringRequest(request, monitoringToken)) {
      throw new ForbiddenException('Metrics endpoint requires internal monitoring credentials');
    }

    response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return this.healthService.getMetrics();
  }

  private formatReadinessResponse(request: Request, readiness: ReadyHealthResponse) {
    if (this.isDetailedHealthRequest(request)) {
      return readiness;
    }

    return {
      status: readiness.status,
      timestamp: readiness.timestamp,
      uptimeSec: readiness.uptimeSec,
    };
  }

  private isDetailedHealthRequest(request: Request) {
    if (String(process.env.HEALTH_DETAILS_PUBLIC || 'false').toLowerCase() === 'true') {
      return true;
    }

    const sharedToken = process.env.HEALTH_ENDPOINT_TOKEN || process.env.MONITORING_ENDPOINT_TOKEN;
    if (!sharedToken) {
      return false;
    }

    const providedToken = this.readToken(request, ['x-health-token', 'x-monitoring-token']);
    return providedToken === sharedToken;
  }

  private isInternalMonitoringRequest(request: Request, monitoringToken: string) {
    const providedToken = this.readToken(request, ['x-monitoring-token', 'x-health-token']);
    if (providedToken !== monitoringToken) {
      return false;
    }

    const trustedIpRanges = this.getMonitoringIpAllowlist();
    const requestIp = this.extractRequestIp(request);
    if (!isIpAllowed(requestIp, trustedIpRanges)) {
      return false;
    }

    return this.isMutualTlsRequest(request);
  }

  private getMonitoringToken() {
    const monitoringToken =
      process.env.MONITORING_ENDPOINT_TOKEN || process.env.HEALTH_ENDPOINT_TOKEN;
    return typeof monitoringToken === 'string' && monitoringToken.trim().length > 0
      ? monitoringToken.trim()
      : null;
  }

  private getMonitoringIpAllowlist() {
    const rawValue = process.env.MONITORING_IP_ALLOWLIST || process.env.METRICS_IP_ALLOWLIST || '';
    return rawValue
      .split(',')
      .map(entry => entry.trim())
      .filter(entry => entry.length > 0);
  }

  private extractRequestIp(request: Request) {
    const forwardedFor = request.headers?.['x-forwarded-for'];
    if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
      return forwardedFor.split(',')[0]?.trim();
    }
    if (Array.isArray(forwardedFor) && forwardedFor[0]) {
      return String(forwardedFor[0]).split(',')[0]?.trim();
    }
    return request.ip || request.socket?.remoteAddress || undefined;
  }

  private isMutualTlsRequest(request: Request) {
    const mtlsRequired =
      String(process.env.MONITORING_REQUIRE_MTLS || 'true').toLowerCase() !== 'false';
    if (!mtlsRequired) {
      return true;
    }

    const verificationHeaders = ['x-ssl-client-verify', 'ssl-client-verify'];
    for (const headerName of verificationHeaders) {
      const rawHeader = request.headers?.[headerName];
      const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      if (
        typeof value === 'string' &&
        ['success', 'successful', 'verified'].includes(value.trim().toLowerCase())
      ) {
        return true;
      }
    }

    const certHeaders = ['x-forwarded-client-cert', 'x-client-cert'];
    return certHeaders.some(headerName => {
      const rawHeader = request.headers?.[headerName];
      const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      return typeof value === 'string' && value.trim().length > 0;
    });
  }

  private readToken(request: Request, headerNames: string[]) {
    for (const headerName of headerNames) {
      const rawHeader = request.headers?.[headerName];
      if (typeof rawHeader === 'string' && rawHeader.trim()) {
        return rawHeader.trim();
      }
      if (Array.isArray(rawHeader) && rawHeader[0]) {
        return String(rawHeader[0]).trim();
      }
    }

    const authorizationHeader = request.headers?.authorization;
    if (
      typeof authorizationHeader === 'string' &&
      authorizationHeader.toLowerCase().startsWith('bearer ')
    ) {
      return authorizationHeader.slice(7).trim();
    }

    return undefined;
  }
}
