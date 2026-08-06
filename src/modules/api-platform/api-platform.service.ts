import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateApiKeyDto,
  UpdateApiKeyDto,
  FilterApiKeyDto,
  IssueOauthTokenDto,
  ApiEnvironmentDto,
  RateLimitUnit,
} from './dto';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { isIpAllowed } from './util/ip-allowlist.util';

type ApiKeyUsageMethodValue =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS'
  | 'TRACE'
  | 'CONNECT'
  | 'OTHER';

interface UsageLogParams {
  apiKeyId: string;
  method: string;
  path: string;
  statusCode: number;
  ipAddress?: string;
  userAgent?: string;
  duration?: number;
}

interface OauthAccessTokenRecord {
  token: string;
  apiKeyId: string;
  companyId: string;
  environment: ApiEnvironmentDto;
  scopes: string[];
  expiresAt: Date;
  issuedAt: Date;
  ipAddress?: string;
  userAgent?: string;
}

export interface ApiClientAuthIdentity {
  authType: 'api_key' | 'oauth';
  apiKeyId: string;
  companyId: string;
  environment: ApiEnvironmentDto;
  scopes: string[];
}

/**
 * Identity of the principal calling an OAuth introspection/revocation endpoint.
 * Ownership is enforced against this: only the API client that owns the token
 * (same apiKeyId) or a super-admin may introspect/revoke it.
 */
export interface OauthTokenCaller {
  /** Set when the caller authenticated as an API client (api key / oauth). */
  apiKeyId?: string | null;
  /** Set when the caller is a privileged platform super-admin. */
  isSuperAdmin?: boolean;
}

@Injectable()
export class ApiPlatformService {
  private readonly logger = new Logger(ApiPlatformService.name);
  private redisClient: Redis | null = null;
  private redisConfigured =
    process.env.NODE_ENV !== 'test' || process.env.API_PLATFORM_ENABLE_REDIS_IN_TEST === 'true';
  private static readonly ALLOWED_HTTP_METHODS = new Set<ApiKeyUsageMethodValue>([
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'HEAD',
    'OPTIONS',
    'TRACE',
    'CONNECT',
    'OTHER',
  ]);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new API key
   * Generates a unique API key with hrms_k8x prefix, hashes it, and stores in database
   * Returns the actual key only once
   */
  async createKey(createApiKeyDto: CreateApiKeyDto) {
    // Verify company exists
    const company = await this.prisma.company.findUnique({
      where: { id: createApiKeyDto.companyId },
    });

    if (!company) {
      throw new NotFoundException(`Company with ID ${createApiKeyDto.companyId} not found`);
    }

    // Generate API key
    const apiKey = this.generateApiKey();
    const keyHash = this.hashKey(apiKey);

    // Create API key record
    const apiKeyRecord = await this.prisma.apiKey.create({
      data: {
        name: createApiKeyDto.name,
        description: createApiKeyDto.description,
        keyHash,
        keyPrefix: apiKey.slice(0, 12),
        companyId: createApiKeyDto.companyId,
        scopes: createApiKeyDto.scopes || [],
        ipWhitelist: createApiKeyDto.ipWhitelist || [],
        rateLimit: createApiKeyDto.rateLimit || 1000,
        rateLimitUnit: createApiKeyDto.rateLimitUnit || RateLimitUnit.HOUR,
        environment: createApiKeyDto.environment || ApiEnvironmentDto.PRODUCTION,
        expiresAt: createApiKeyDto.expiresAt ? new Date(createApiKeyDto.expiresAt) : null,
        isActive: true,
      },
    });

    // Return the API key only once
    return {
      id: apiKeyRecord.id,
      apiKey, // This is the only time the actual key is returned
      name: apiKeyRecord.name,
      description: apiKeyRecord.description,
      companyId: apiKeyRecord.companyId,
      environment: apiKeyRecord.environment,
      scopes: apiKeyRecord.scopes,
      ipWhitelist: apiKeyRecord.ipWhitelist,
      rateLimit: apiKeyRecord.rateLimit,
      rateLimitUnit: apiKeyRecord.rateLimitUnit,
      expiresAt: apiKeyRecord.expiresAt,
      isActive: apiKeyRecord.isActive,
      createdAt: apiKeyRecord.createdAt,
      warning: 'Store this API key securely. It will not be shown again.',
    };
  }

  /**
   * List all API keys with filters
   * Excludes sensitive keyHash field
   */
  async findAll(filters: FilterApiKeyDto) {
    const { companyId, isActive, includeExpired, environment } = filters;

    const where: Prisma.ApiKeyWhereInput = {
      companyId,
    };

    if (isActive !== undefined) {
      where.isActive = isActive;
    }
    if (environment) {
      where.environment = environment;
    }

    // Filter out expired keys unless specifically requested
    if (!includeExpired) {
      where.OR = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];
    }

    const apiKeys = await this.prisma.apiKey.findMany({
      where,
      select: {
        id: true,
        name: true,
        description: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        rateLimit: true,
        rateLimitUnit: true,
        expiresAt: true,
        isActive: true,
        lastUsedAt: true,
        usageCount: true,
        createdAt: true,
        updatedAt: true,
        // Explicitly exclude keyHash
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      total: apiKeys.length,
      data: apiKeys,
    };
  }

  /**
   * Get API key details by ID
   * Excludes sensitive keyHash field
   */
  async findOne(id: string) {
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        rateLimit: true,
        rateLimitUnit: true,
        expiresAt: true,
        isActive: true,
        lastUsedAt: true,
        usageCount: true,
        createdAt: true,
        updatedAt: true,
        company: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!apiKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    // Check if expired
    const isExpired = apiKey.expiresAt && apiKey.expiresAt < new Date();

    return {
      ...apiKey,
      isExpired,
    };
  }

  /**
   * Update an API key
   * Cannot change companyId
   */
  async update(id: string, updateApiKeyDto: UpdateApiKeyDto) {
    // Verify API key exists
    const existingKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!existingKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const updatedKey = await this.prisma.apiKey.update({
      where: { id },
      data: {
        name: updateApiKeyDto.name,
        description: updateApiKeyDto.description,
        scopes: updateApiKeyDto.scopes,
        ipWhitelist: updateApiKeyDto.ipWhitelist,
        rateLimit: updateApiKeyDto.rateLimit,
        rateLimitUnit: updateApiKeyDto.rateLimitUnit,
        environment: updateApiKeyDto.environment,
        expiresAt: updateApiKeyDto.expiresAt ? new Date(updateApiKeyDto.expiresAt) : undefined,
      },
      select: {
        id: true,
        name: true,
        description: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        rateLimit: true,
        rateLimitUnit: true,
        expiresAt: true,
        isActive: true,
        lastUsedAt: true,
        usageCount: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return updatedKey;
  }

  /**
   * Delete an API key (revoke access)
   */
  async remove(id: string) {
    // Verify API key exists
    const existingKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!existingKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    await this.prisma.apiKey.delete({
      where: { id },
    });

    return { message: 'API key revoked successfully' };
  }

  /**
   * Rotate an API key
   * Generates a new key, invalidates the old one, keeps same configuration
   */
  async rotateKey(id: string) {
    // Verify API key exists
    const existingKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!existingKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    // Generate new API key
    const newApiKey = this.generateApiKey();
    const newKeyHash = this.hashKey(newApiKey);

    // Update with new hash
    const updatedKey = await this.prisma.apiKey.update({
      where: { id },
      data: {
        keyHash: newKeyHash,
        updatedAt: new Date(),
      },
      select: {
        id: true,
        name: true,
        description: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        rateLimit: true,
        rateLimitUnit: true,
        expiresAt: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return {
      ...updatedKey,
      apiKey: newApiKey, // Return the new key only once
      warning:
        'Store this new API key securely. The old key is now invalid and this new key will not be shown again.',
    };
  }

  /**
   * Toggle API key active status
   */
  async toggleActive(id: string) {
    // Verify API key exists
    const existingKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!existingKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const updatedKey = await this.prisma.apiKey.update({
      where: { id },
      data: {
        isActive: !existingKey.isActive,
      },
      select: {
        id: true,
        name: true,
        isActive: true,
      },
    });

    return {
      ...updatedKey,
      message: `API key ${updatedKey.isActive ? 'activated' : 'deactivated'} successfully`,
    };
  }

  /**
   * Get API key usage statistics
   */
  async getUsageStats(id: string, days: number = 30) {
    // Verify API key exists
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!apiKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const last24Hours = new Date();
    last24Hours.setHours(last24Hours.getHours() - 24);

    const baseWhere = {
      apiKeyId: id,
      createdAt: { gte: startDate },
    } satisfies Prisma.ApiKeyUsageLogWhereInput;

    // Aggregate everything in the database rather than loading every row into
    // memory: a busy key can accumulate millions of usage logs over the window.
    const [
      totals,
      successfulRequests,
      endpointGroups,
      errorGroups,
      perDayRows,
      perHourRows,
    ] = await Promise.all([
      // Total request count + average duration
      this.prisma.apiKeyUsageLog.aggregate({
        where: baseWhere,
        _count: { _all: true },
        _avg: { duration: true },
      }),
      // Successful requests (2xx)
      this.prisma.apiKeyUsageLog.count({
        where: { ...baseWhere, statusCode: { gte: 200, lt: 300 } },
      }),
      // Top endpoints (method + path)
      this.prisma.apiKeyUsageLog.groupBy({
        by: ['method', 'path'],
        where: baseWhere,
        _count: { _all: true },
        orderBy: { _count: { method: 'desc' } },
        take: 10,
      }),
      // Error breakdown (4xx/5xx by status code)
      this.prisma.apiKeyUsageLog.groupBy({
        by: ['statusCode'],
        where: { ...baseWhere, statusCode: { gte: 400 } },
        _count: { _all: true },
      }),
      // Requests per day over the window
      this.prisma.$queryRaw<Array<{ bucket: Date; count: bigint }>>(Prisma.sql`
        SELECT DATE_TRUNC('day', "createdAt") AS bucket, COUNT(*) AS count
        FROM "api_key_usage_logs"
        WHERE "apiKeyId" = ${id} AND "createdAt" >= ${startDate}
        GROUP BY DATE_TRUNC('day', "createdAt")
        ORDER BY DATE_TRUNC('day', "createdAt") ASC
      `),
      // Requests per hour over the last 24 hours
      this.prisma.$queryRaw<Array<{ bucket: Date; count: bigint }>>(Prisma.sql`
        SELECT DATE_TRUNC('hour', "createdAt") AS bucket, COUNT(*) AS count
        FROM "api_key_usage_logs"
        WHERE "apiKeyId" = ${id} AND "createdAt" >= ${last24Hours}
        GROUP BY DATE_TRUNC('hour', "createdAt")
        ORDER BY DATE_TRUNC('hour', "createdAt") ASC
      `),
    ]);

    const totalRequests = totals._count._all;
    const failedRequests = totalRequests - successfulRequests;
    const successRate = totalRequests > 0 ? (successfulRequests / totalRequests) * 100 : 0;
    const avgResponseTime = totals._avg.duration ?? 0;

    // Requests per day
    const requestsByDay: Record<string, number> = {};
    perDayRows.forEach(row => {
      const date = new Date(row.bucket).toISOString().split('T')[0];
      requestsByDay[date] = Number(row.count);
    });

    // Requests per hour (last 24 hours)
    const requestsByHour: Record<string, number> = {};
    perHourRows.forEach(row => {
      const hour = new Date(row.bucket).toISOString().substring(0, 13);
      requestsByHour[hour] = Number(row.count);
    });

    // Top endpoints
    const topEndpoints = endpointGroups
      .map(group => ({
        endpoint: `${group.method} ${group.path}`,
        count: group._count._all,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // Error breakdown
    const errorCounts: Record<number, number> = {};
    errorGroups.forEach(group => {
      errorCounts[group.statusCode] = group._count._all;
    });

    return {
      apiKeyId: id,
      apiKeyName: apiKey.name,
      period: {
        days,
        startDate,
        endDate: new Date(),
      },
      summary: {
        totalRequests,
        successfulRequests,
        failedRequests,
        successRate: parseFloat(successRate.toFixed(2)),
        avgResponseTime: parseFloat(avgResponseTime.toFixed(2)),
      },
      requestsByDay,
      requestsByHour,
      topEndpoints,
      errorBreakdown: Object.entries(errorCounts).map(([code, count]) => ({
        statusCode: parseInt(code),
        count,
      })),
    };
  }

  /**
   * Get API key usage logs
   */
  async getUsageLogs(id: string, limit: number = 100) {
    // Verify API key exists
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!apiKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const logs = await this.prisma.apiKeyUsageLog.findMany({
      where: { apiKeyId: id },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return {
      apiKeyId: id,
      apiKeyName: apiKey.name,
      total: logs.length,
      limit,
      logs,
    };
  }

  /**
   * Get all available API scopes organized by module
   */
  getAvailableScopes() {
    const crudScopes = (resource: string, name: string, description: string) => ({
      name,
      scopes: [
        { scope: `${resource}:read`, description: `Read ${description}` },
        { scope: `${resource}:write`, description: `Create and update ${description}` },
        { scope: `${resource}:delete`, description: `Delete ${description}` },
      ],
    });

    const modules = {
      employees: crudScopes('employees', 'Employees', 'employee information'),
      attendance: crudScopes('attendance', 'Attendance', 'attendance records'),
      leave: {
        name: 'Leave Management',
        scopes: [
          { scope: 'leave:read', description: 'Read leave requests and balances' },
          { scope: 'leave:write', description: 'Create and update leave requests' },
          { scope: 'leave:approve', description: 'Approve or reject leave requests' },
          { scope: 'leave:delete', description: 'Delete leave requests' },
        ],
      },
      payroll: {
        name: 'Payroll',
        scopes: [
          { scope: 'payroll:read', description: 'Read payroll information' },
          { scope: 'payroll:write', description: 'Create and update payroll records' },
          { scope: 'payroll:process', description: 'Process payroll' },
        ],
      },
      performance: {
        name: 'Performance',
        scopes: [
          { scope: 'performance:read', description: 'Read performance reviews and goals' },
          { scope: 'performance:write', description: 'Create and update performance reviews' },
        ],
      },
      recruitment: {
        name: 'Recruitment',
        scopes: [
          { scope: 'recruitment:read', description: 'Read job postings and applications' },
          { scope: 'recruitment:write', description: 'Create and update job postings' },
        ],
      },
      training: {
        name: 'Training',
        scopes: [
          { scope: 'training:read', description: 'Read training programs and enrollments' },
          { scope: 'training:write', description: 'Create and update training programs' },
        ],
      },
      company: {
        name: 'Company',
        scopes: [
          {
            scope: 'company:read',
            description: 'Read company information and enterprise settings',
          },
          { scope: 'company:write', description: 'Update company and enterprise settings' },
        ],
      },
      reports: {
        name: 'Reports',
        scopes: [
          { scope: 'reports:read', description: 'Access reports and analytics' },
          { scope: 'reports:export', description: 'Export reports' },
        ],
      },
      benefits: crudScopes('benefits', 'Benefits', 'benefit plans and enrollments'),
      assets: crudScopes('assets', 'Assets', 'asset records'),
      expenses: crudScopes('expenses', 'Expenses', 'expense claims and advances'),
      projects: crudScopes('projects', 'Projects', 'projects and timesheets'),
      helpdesk: crudScopes('helpdesk', 'Helpdesk', 'tickets and service catalog entries'),
      recognition: crudScopes('recognition', 'Recognition', 'recognition and rewards entries'),
      surveys: crudScopes('surveys', 'Surveys', 'survey campaigns and responses'),
      compliance: crudScopes('compliance', 'Compliance', 'compliance workflows'),
      documents: crudScopes('documents', 'Documents', 'documents and policies'),
      social: crudScopes('social', 'Social', 'social feed content'),
      communication: crudScopes(
        'communication',
        'Communication',
        'communication templates and campaigns'
      ),
      onboarding: crudScopes('onboarding', 'Onboarding', 'onboarding workflows'),
      succession: crudScopes('succession', 'Succession', 'succession planning records'),
      'compensation-planning': crudScopes(
        'compensation-planning',
        'Compensation Planning',
        'compensation planning data'
      ),
      biometric: crudScopes('biometric', 'Biometric', 'biometric integrations and logs'),
      alumni: crudScopes('alumni', 'Alumni', 'alumni records'),
      'admin-config': crudScopes('admin-config', 'Admin Config', 'administrative configuration'),
      'audit-logs': crudScopes('audit-logs', 'Audit Logs', 'audit logs'),
      roles: crudScopes('roles', 'Roles', 'role definitions'),
      users: crudScopes('users', 'Users', 'user accounts'),
      letters: crudScopes('letters', 'Letters', 'letter templates and generated letters'),
      'api-platform': crudScopes('api-platform', 'API Platform', 'API platform configuration'),
      integrations: crudScopes('integrations', 'Integrations', 'integration configurations'),
      webhooks: crudScopes('webhooks', 'Webhooks', 'webhook endpoints and deliveries'),
      sso: crudScopes('sso', 'SSO', 'single sign-on configurations'),
      'ai-assistants': crudScopes('ai-assistants', 'AI Assistants', 'AI assistant configurations'),
      'ai-recommendations': crudScopes(
        'ai-recommendations',
        'AI Recommendations',
        'AI recommendation data'
      ),
    };

    return {
      modules,
      allScopes: Object.values(modules).flatMap(module => module.scopes.map(scope => scope.scope)),
    };
  }

  getSandboxEnvironment(companyId?: string) {
    const appBaseUrl = (process.env.APP_BASE_URL || '').replace(/\/+$/, '');
    const apiPrefixRaw = process.env.API_PREFIX || 'api';
    const apiPrefix = apiPrefixRaw.replace(/^\/+/, '').replace(/\/+$/, '');
    const apiBase = appBaseUrl ? `${appBaseUrl}/${apiPrefix}` : `/${apiPrefix}`;

    return {
      environment: ApiEnvironmentDto.SANDBOX,
      enabled: true,
      companyId: companyId || null,
      endpoints: {
        apiBaseUrl: `${apiBase}/v1`,
        oauthToken: `${apiBase}/api-platform/oauth/token`,
        oauthIntrospect: `${apiBase}/api-platform/oauth/introspect`,
        oauthRevoke: `${apiBase}/api-platform/oauth/revoke`,
        webhooksTrigger: `${apiBase}/webhooks/events/trigger`,
      },
      docs: {
        swagger: `${appBaseUrl || ''}/api/docs`,
      },
      constraints: {
        dataIsolation:
          'Sandbox keys are isolated by ApiKey environment and never authorize production requests.',
        note: 'Use API keys created with environment=SANDBOX for integration testing.',
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Get rate limit status for an API key
   * Uses Redis for tracking (simplified version here - you would integrate with Redis)
   */
  async getRateLimitStatus(id: string) {
    // Verify API key exists
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!apiKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const windowContext = this.getWindowContext(apiKey.rateLimitUnit as RateLimitUnit);
    const counter = await this.getRateLimitCounter(id, apiKey.rateLimitUnit as RateLimitUnit);
    const requestsInWindow = counter.requestsMade;

    const remaining = Math.max(0, apiKey.rateLimit - requestsInWindow);
    const isLimited = remaining === 0;

    return {
      apiKeyId: id,
      apiKeyName: apiKey.name,
      apiKeyEnvironment: apiKey.environment,
      rateLimit: {
        limit: apiKey.rateLimit,
        unit: apiKey.rateLimitUnit,
        requestsMade: requestsInWindow,
        remaining,
        resetAt: windowContext.resetAt,
        isLimited,
        source: counter.source,
      },
      window: {
        start: windowContext.windowStart,
        end: windowContext.resetAt,
      },
    };
  }

  /**
   * OAuth 2.0 client_credentials token issuance using HRMS API keys.
   * This complements API-key authentication for ecosystems that expect OAuth tokens.
   */
  async issueOauthToken(
    dto: IssueOauthTokenDto,
    meta?: { ipAddress?: string; userAgent?: string }
  ) {
    if (dto.grantType !== 'client_credentials') {
      throw new BadRequestException('Only client_credentials grant type is supported');
    }

    const rawApiKey = dto.apiKey.trim();
    const keyHash = this.hashKey(rawApiKey);
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        isActive: true,
        expiresAt: true,
      },
    });

    if (!apiKey) {
      throw new UnauthorizedException('Invalid API key');
    }
    if (!apiKey.isActive) {
      throw new UnauthorizedException('API key is inactive');
    }
    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) {
      throw new UnauthorizedException('API key has expired');
    }

    const requestedEnvironment = dto.environment || ApiEnvironmentDto.PRODUCTION;
    if (apiKey.environment !== requestedEnvironment) {
      throw new UnauthorizedException(
        `API key environment mismatch. Expected ${apiKey.environment}, received ${requestedEnvironment}`
      );
    }

    const requesterIp = meta?.ipAddress?.trim();
    if (!isIpAllowed(apiKey.ipWhitelist, requesterIp)) {
      throw new UnauthorizedException('IP address is not allowed for this API key');
    }

    const requestedScopes = dto.scope
      ? dto.scope
          .split(/\s+/)
          .map(scope => scope.trim())
          .filter(scope => scope.length > 0)
      : apiKey.scopes;

    const disallowed = requestedScopes.filter(scope => !apiKey.scopes.includes(scope));
    if (disallowed.length > 0) {
      throw new BadRequestException(
        `Requested scopes are not allowed for this API key: ${disallowed.join(', ')}`
      );
    }

    const ttlSeconds = this.getOauthTokenTtlSeconds();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const token = `hrms_oauth_${randomBytes(24).toString('hex')}`;

    await this.storeOauthAccessToken(
      {
        token,
        apiKeyId: apiKey.id,
        companyId: apiKey.companyId,
        environment: requestedEnvironment,
        scopes: requestedScopes,
        issuedAt: now,
        expiresAt,
        ipAddress: requesterIp,
        userAgent: meta?.userAgent,
      },
      ttlSeconds
    );

    await this.logUsage({
      apiKeyId: apiKey.id,
      method: 'POST',
      path: '/api-platform/oauth/token',
      statusCode: 201,
      ipAddress: requesterIp,
      userAgent: meta?.userAgent,
      duration: 0,
    });

    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: ttlSeconds,
      scope: requestedScopes.join(' '),
      environment: requestedEnvironment,
      company_id: apiKey.companyId,
      api_key_id: apiKey.id,
    };
  }

  async introspectOauthToken(token: string, caller: OauthTokenCaller) {
    const record = await this.getOauthAccessToken(token.trim());
    // Return active:false both when the token is unknown and when the caller is
    // not the owning API client / a super-admin, so a non-owner cannot confirm a
    // token exists or read another tenant's metadata.
    if (!record || !this.callerOwnsOauthToken(caller, record.apiKeyId)) {
      return { active: false };
    }

    return {
      active: true,
      token_type: 'Bearer',
      exp: Math.floor(record.expiresAt.getTime() / 1000),
      iat: Math.floor(record.issuedAt.getTime() / 1000),
      scope: record.scopes.join(' '),
      environment: record.environment,
      company_id: record.companyId,
      api_key_id: record.apiKeyId,
      ip_address: record.ipAddress || null,
    };
  }

  async revokeOauthToken(token: string, caller: OauthTokenCaller) {
    const normalized = token.trim();
    const record = await this.getOauthAccessToken(normalized);
    // Only the owning API client or a super-admin may revoke. For unknown tokens
    // or tokens owned by another principal, respond idempotently without acting
    // so ownership/existence is not leaked across tenants.
    if (!record || !this.callerOwnsOauthToken(caller, record.apiKeyId)) {
      return {
        revoked: true,
        previouslyActive: false,
      };
    }

    const existed = await this.deleteOauthAccessToken(normalized);
    return {
      revoked: true,
      previouslyActive: existed,
    };
  }

  /**
   * A caller may introspect/revoke a token only if it authenticated as the same
   * API client that owns the token, or as a platform super-admin.
   */
  private callerOwnsOauthToken(caller: OauthTokenCaller, tokenApiKeyId: string): boolean {
    if (caller?.isSuperAdmin) {
      return true;
    }
    return Boolean(caller?.apiKeyId) && caller.apiKeyId === tokenApiKeyId;
  }

  async authenticateApiKey(
    rawApiKey: string,
    meta?: { ipAddress?: string }
  ): Promise<ApiClientAuthIdentity> {
    const apiKey = rawApiKey.trim();
    if (!apiKey) {
      throw new UnauthorizedException('API key is required');
    }

    const keyHash = this.hashKey(apiKey);
    const record = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        isActive: true,
        expiresAt: true,
        rateLimit: true,
        rateLimitUnit: true,
        name: true,
      },
    });

    if (!record) {
      throw new UnauthorizedException('Invalid API key');
    }
    if (!record.isActive) {
      throw new UnauthorizedException('API key is inactive');
    }
    if (record.expiresAt && record.expiresAt < new Date()) {
      throw new UnauthorizedException('API key has expired');
    }

    const requesterIp = meta?.ipAddress?.trim();
    if (!isIpAllowed(record.ipWhitelist, requesterIp)) {
      throw new UnauthorizedException('IP address is not allowed for this API key');
    }

    await this.reserveRateLimitSlot({
      id: record.id,
      name: record.name,
      rateLimit: record.rateLimit,
      rateLimitUnit: record.rateLimitUnit as RateLimitUnit,
      environment: record.environment as ApiEnvironmentDto,
    });

    return {
      authType: 'api_key',
      apiKeyId: record.id,
      companyId: record.companyId,
      environment: record.environment as ApiEnvironmentDto,
      scopes: record.scopes,
    };
  }

  async authenticateOauthAccessToken(
    rawToken: string,
    meta?: { ipAddress?: string }
  ): Promise<ApiClientAuthIdentity> {
    const token = rawToken.trim();
    if (!token) {
      throw new UnauthorizedException('OAuth access token is required');
    }

    const oauthRecord = await this.getOauthAccessToken(token);
    if (!oauthRecord) {
      throw new UnauthorizedException('OAuth access token is invalid or expired');
    }

    if (oauthRecord.expiresAt.getTime() <= Date.now()) {
      await this.deleteOauthAccessToken(token);
      throw new UnauthorizedException('OAuth access token is expired');
    }

    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id: oauthRecord.apiKeyId },
      select: {
        id: true,
        name: true,
        companyId: true,
        environment: true,
        scopes: true,
        ipWhitelist: true,
        isActive: true,
        expiresAt: true,
        rateLimit: true,
        rateLimitUnit: true,
      },
    });

    if (!apiKey) {
      throw new UnauthorizedException('OAuth API key mapping is invalid');
    }
    if (!apiKey.isActive) {
      throw new UnauthorizedException('Mapped API key is inactive');
    }
    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) {
      throw new UnauthorizedException('Mapped API key has expired');
    }
    if (apiKey.environment !== oauthRecord.environment) {
      throw new UnauthorizedException('OAuth token environment mismatch');
    }

    const requesterIp = meta?.ipAddress?.trim();
    if (!isIpAllowed(apiKey.ipWhitelist, requesterIp)) {
      throw new UnauthorizedException('IP address is not allowed for this API key');
    }

    await this.reserveRateLimitSlot({
      id: apiKey.id,
      name: apiKey.name,
      rateLimit: apiKey.rateLimit,
      rateLimitUnit: apiKey.rateLimitUnit as RateLimitUnit,
      environment: apiKey.environment as ApiEnvironmentDto,
    });

    return {
      authType: 'oauth',
      apiKeyId: apiKey.id,
      companyId: apiKey.companyId,
      environment: oauthRecord.environment,
      scopes: oauthRecord.scopes,
    };
  }

  /**
   * Reset rate limit counter for an API key (admin only)
   */
  async resetRateLimit(id: string) {
    // Verify API key exists
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
    });

    if (!apiKey) {
      throw new NotFoundException(`API key with ID ${id} not found`);
    }

    const redis = this.getRedisClient();
    let resetCount = 0;

    if (redis) {
      try {
        const prefix = `api-platform:rate-limit:${id}:`;
        let cursor = '0';

        do {
          const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
          cursor = nextCursor;
          if (keys.length > 0) {
            resetCount += keys.length;
            await redis.del(...keys);
          }
        } while (cursor !== '0');
      } catch (error) {
        this.logger.warn(
          `Failed to reset Redis rate-limit counters for ${id}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    return {
      apiKeyId: id,
      apiKeyName: apiKey.name,
      message: 'Rate limit counter reset successfully',
      resetAt: new Date(),
      countersCleared: resetCount,
    };
  }

  /**
   * Log API key usage
   * Internal method called by middleware/guards
   */
  async logUsage(params: UsageLogParams) {
    const { apiKeyId, method, path, statusCode, ipAddress, userAgent, duration } = params;
    const normalizedMethod = this.normalizeHttpMethod(method);

    try {
      // Write the usage log and the usageCount/lastUsedAt bump atomically so the
      // log table and apiKey.usageCount cannot drift if one write fails.
      await this.prisma.$transaction([
        // Create usage log
        this.prisma.apiKeyUsageLog.create({
          data: {
            apiKeyId,
            method: normalizedMethod,
            path,
            statusCode,
            ipAddress,
            userAgent,
            duration,
          },
        }),
        // Update API key last used timestamp and usage count
        this.prisma.apiKey.update({
          where: { id: apiKeyId },
          data: {
            lastUsedAt: new Date(),
            usageCount: {
              increment: 1,
            },
          },
        }),
      ]);
    } catch (error) {
      // Log error but don't throw - usage logging should not break API requests
      this.logger.error(
        'Failed to log API usage',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  private normalizeHttpMethod(method: string): ApiKeyUsageMethodValue {
    const normalized = String(method || '')
      .trim()
      .toUpperCase();
    return ApiPlatformService.ALLOWED_HTTP_METHODS.has(normalized as ApiKeyUsageMethodValue)
      ? (normalized as ApiKeyUsageMethodValue)
      : 'OTHER';
  }

  /**
   * Generate a random API key with hrms_k8x prefix
   * Format: hrms_k8x_[32 random hex characters]
   */
  private generateApiKey(): string {
    const randomPart = randomBytes(16).toString('hex');
    return `hrms_k8x_${randomPart}`;
  }

  /**
   * Hash API key using SHA256
   */
  private hashKey(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }

  private getOauthTokenTtlSeconds(): number {
    const raw = process.env.API_PLATFORM_OAUTH_ACCESS_TOKEN_TTL_SECONDS;
    if (!raw) return 3600;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return 3600;
    return Math.floor(parsed);
  }

  private getRedisClient(): Redis | null {
    if (!this.redisConfigured) {
      return null;
    }

    if (this.redisClient) {
      return this.redisClient;
    }

    const redisUrl = process.env.REDIS_URL;
    const redisHost = process.env.REDIS_HOST;
    const redisPortRaw = process.env.REDIS_PORT;
    const redisPassword = process.env.REDIS_PASSWORD;

    if (!redisUrl && !redisHost) {
      this.redisConfigured = false;
      return null;
    }

    const redisPort = redisPortRaw ? Number(redisPortRaw) : 6379;
    this.redisClient = redisUrl
      ? new Redis(redisUrl, {
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        })
      : new Redis({
          host: redisHost,
          port: redisPort,
          password: redisPassword,
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        });

    this.redisClient.on('error', error => {
      this.logger.warn(`Rate limit Redis error: ${error.message}`);
    });

    return this.redisClient;
  }

  private isTestRuntime(): boolean {
    return process.env.NODE_ENV === 'test';
  }

  private getOauthRedisKey(token: string): string {
    return `api-platform:oauth-token:${token}`;
  }

  private async storeOauthAccessToken(
    record: OauthAccessTokenRecord,
    ttlSeconds: number
  ): Promise<void> {
    const normalizedToken = record.token.trim();
    const tokenHash = this.hashOauthAccessToken(normalizedToken);

    await this.prisma.apiOauthAccessToken.upsert({
      where: { tokenHash },
      create: {
        tokenHash,
        apiKeyId: record.apiKeyId,
        companyId: record.companyId,
        environment: record.environment,
        scopes: record.scopes,
        expiresAt: record.expiresAt,
        issuedAt: record.issuedAt,
        ipAddress: record.ipAddress,
        userAgent: record.userAgent,
      },
      update: {
        apiKeyId: record.apiKeyId,
        companyId: record.companyId,
        environment: record.environment,
        scopes: record.scopes,
        expiresAt: record.expiresAt,
        issuedAt: record.issuedAt,
        ipAddress: record.ipAddress,
        userAgent: record.userAgent,
      },
    });

    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.set(
          this.getOauthRedisKey(normalizedToken),
          JSON.stringify({
            ...record,
            token: normalizedToken,
            expiresAt: record.expiresAt.toISOString(),
            issuedAt: record.issuedAt.toISOString(),
          }),
          'EX',
          Math.max(1, ttlSeconds)
        );
      } catch (error) {
        this.logger.warn(
          `Redis OAuth token write failed for ${record.apiKeyId}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  private async getOauthAccessToken(token: string): Promise<OauthAccessTokenRecord | null> {
    const normalized = token.trim();
    if (!normalized) {
      return null;
    }

    const redis = this.getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(this.getOauthRedisKey(normalized));
        if (raw) {
          const parsed = JSON.parse(raw) as Omit<
            OauthAccessTokenRecord,
            'expiresAt' | 'issuedAt'
          > & {
            expiresAt: string;
            issuedAt: string;
          };
          return {
            ...parsed,
            token: normalized,
            expiresAt: new Date(parsed.expiresAt),
            issuedAt: new Date(parsed.issuedAt),
          };
        }
      } catch (error) {
        this.logger.warn(
          `Invalid OAuth token payload in Redis for ${normalized}: ${error instanceof Error ? error.message : String(error)}`
        );
        await redis.del(this.getOauthRedisKey(normalized));
      }
    }

    const tokenHash = this.hashOauthAccessToken(normalized);
    const persisted = await this.prisma.apiOauthAccessToken.findUnique({
      where: { tokenHash },
    });
    if (persisted) {
      if (persisted.expiresAt.getTime() <= Date.now()) {
        await this.prisma.apiOauthAccessToken.deleteMany({ where: { tokenHash } });
        return null;
      }

      return {
        token: normalized,
        apiKeyId: persisted.apiKeyId,
        companyId: persisted.companyId,
        environment: persisted.environment as ApiEnvironmentDto,
        scopes: persisted.scopes,
        expiresAt: persisted.expiresAt,
        issuedAt: persisted.issuedAt,
        ipAddress: persisted.ipAddress ?? undefined,
        userAgent: persisted.userAgent ?? undefined,
      };
    }

    return null;
  }

  private async deleteOauthAccessToken(token: string): Promise<boolean> {
    const normalized = token.trim();
    if (!normalized) {
      return false;
    }

    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.del(this.getOauthRedisKey(normalized));
      } catch (error) {
        this.logger.warn(
          `Redis OAuth token delete failed for ${normalized}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    const tokenHash = this.hashOauthAccessToken(normalized);
    const deletedFromDatabase = await this.prisma.apiOauthAccessToken.deleteMany({
      where: { tokenHash },
    });
    return deletedFromDatabase.count > 0;
  }

  private hashOauthAccessToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private getWindowContext(unit: RateLimitUnit): {
    windowStart: Date;
    resetAt: Date;
    windowKey: string;
    ttlSeconds: number;
  } {
    const now = new Date();
    const windowStart = new Date(now);
    const resetAt = new Date(now);
    let ttlSeconds = 3600;
    let windowKey = '';

    switch (unit) {
      case RateLimitUnit.MINUTE:
        windowStart.setSeconds(0, 0);
        resetAt.setSeconds(0, 0);
        resetAt.setMinutes(resetAt.getMinutes() + 1);
        ttlSeconds = Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000));
        windowKey = `${windowStart.toISOString().slice(0, 16)}`;
        break;
      case RateLimitUnit.DAY:
        windowStart.setHours(0, 0, 0, 0);
        resetAt.setHours(24, 0, 0, 0);
        ttlSeconds = Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000));
        windowKey = `${windowStart.toISOString().slice(0, 10)}`;
        break;
      case RateLimitUnit.HOUR:
      default:
        windowStart.setMinutes(0, 0, 0);
        resetAt.setMinutes(0, 0, 0);
        resetAt.setHours(resetAt.getHours() + 1);
        ttlSeconds = Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000));
        windowKey = `${windowStart.toISOString().slice(0, 13)}`;
        break;
    }

    return { windowStart, resetAt, windowKey, ttlSeconds };
  }

  private async getRateLimitCounter(
    apiKeyId: string,
    unit: RateLimitUnit
  ): Promise<{ requestsMade: number; source: 'redis' | 'database_fallback' }> {
    const redis = this.getRedisClient();
    const context = this.getWindowContext(unit);

    if (redis) {
      try {
        const key = `api-platform:rate-limit:${apiKeyId}:${unit}:${context.windowKey}`;
        const current = await redis.get(key);
        if (current === null) {
          return { requestsMade: 0, source: 'redis' };
        }
        const value = Number(current);
        return { requestsMade: Number.isFinite(value) ? value : 0, source: 'redis' };
      } catch (error) {
        this.logger.warn(
          `Redis rate-limit read failed for ${apiKeyId}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    const requestsInWindow = await this.prisma.apiKeyUsageLog.count({
      where: {
        apiKeyId,
        createdAt: { gte: context.windowStart },
      },
    });
    return { requestsMade: requestsInWindow, source: 'database_fallback' };
  }

  private async reserveRateLimitSlot(apiKey: {
    id: string;
    name: string;
    rateLimit: number;
    rateLimitUnit: RateLimitUnit;
    environment: ApiEnvironmentDto;
  }): Promise<void> {
    const redis = this.requireRateLimitRedis();

    if (!redis) {
      const counter = await this.getRateLimitCounter(apiKey.id, apiKey.rateLimitUnit);
      if (counter.requestsMade >= apiKey.rateLimit) {
        throw new HttpException(
          `API rate limit exceeded for key "${apiKey.name}" (${apiKey.rateLimit}/${apiKey.rateLimitUnit})`,
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      return;
    }

    const context = this.getWindowContext(apiKey.rateLimitUnit);
    const key = `api-platform:rate-limit:${apiKey.id}:${apiKey.rateLimitUnit}:${context.windowKey}`;

    let currentValue = 0;
    try {
      const response = await redis.eval(
        `local current = redis.call('INCR', KEYS[1])\nif current == 1 then\n  redis.call('EXPIRE', KEYS[1], ARGV[1])\nend\nreturn current`,
        1,
        key,
        String(context.ttlSeconds)
      );
      currentValue = Number(response);
    } catch (error) {
      this.logger.warn(
        `Redis rate-limit reservation failed for ${apiKey.id}: ${error instanceof Error ? error.message : String(error)}`
      );
      throw new ServiceUnavailableException('Rate limiting backend is unavailable');
    }

    if (currentValue > apiKey.rateLimit) {
      throw new HttpException(
        `API rate limit exceeded for key "${apiKey.name}" (${apiKey.rateLimit}/${apiKey.rateLimitUnit})`,
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private requireRateLimitRedis(): Redis | null {
    const redis = this.getRedisClient();
    if (!redis && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Redis-backed API rate limiting is required in production'
      );
    }
    return redis;
  }

  // ─── API Key Rotation Policy ───────────────────────────────────────────

  /** Default max age for API keys before rotation is recommended (90 days) */
  private static readonly KEY_ROTATION_MAX_AGE_DAYS = 90;
  /** Days before expiry to start warning (14 days) */
  private static readonly KEY_EXPIRY_WARNING_DAYS = 14;

  /**
   * Scheduled job: checks for API keys that need rotation or are about to expire.
   * Runs daily at 2:00 AM.
   *
   * - Keys older than KEY_ROTATION_MAX_AGE_DAYS without rotation are flagged
   * - Keys expiring within KEY_EXPIRY_WARNING_DAYS are flagged
   * - Expired keys are automatically deactivated
   */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async processApiKeyRotationPolicy() {
    if (!shouldRunBackgroundJob(this.logger, 'processApiKeyRotationPolicy')) {
      return;
    }

    const now = new Date();

    // 1. Deactivate expired keys
    const expiredResult = await this.deactivateExpiredKeys(now);

    // 2. Find keys needing rotation (older than max age and never rotated)
    const staleKeys = await this.findStaleKeys(now);

    // 3. Find keys expiring soon
    const expiringKeys = await this.findExpiringKeys(now);

    if (expiredResult.deactivatedCount > 0 || staleKeys.length > 0 || expiringKeys.length > 0) {
      this.logger.warn(
        `API key rotation policy check: ` +
          `${expiredResult.deactivatedCount} expired keys deactivated, ` +
          `${staleKeys.length} keys need rotation (>${ApiPlatformService.KEY_ROTATION_MAX_AGE_DAYS} days old), ` +
          `${expiringKeys.length} keys expiring within ${ApiPlatformService.KEY_EXPIRY_WARNING_DAYS} days`
      );
    } else {
      this.logger.log('API key rotation policy check: all keys are healthy');
    }
  }

  /**
   * Deactivate API keys that have passed their expiresAt date.
   */
  private async deactivateExpiredKeys(now: Date) {
    const result = await this.prisma.apiKey.updateMany({
      where: {
        isActive: true,
        expiresAt: { not: null, lt: now },
      },
      data: {
        isActive: false,
      },
    });

    if (result.count > 0) {
      this.logger.warn(`Deactivated ${result.count} expired API key(s)`);
    }

    return { deactivatedCount: result.count };
  }

  /**
   * Find active API keys that haven't been rotated within the max age policy.
   * Uses updatedAt as a proxy for last rotation time.
   */
  private async findStaleKeys(now: Date) {
    const maxAgeDate = new Date(now);
    maxAgeDate.setDate(maxAgeDate.getDate() - ApiPlatformService.KEY_ROTATION_MAX_AGE_DAYS);

    return this.prisma.apiKey.findMany({
      where: {
        isActive: true,
        updatedAt: { lt: maxAgeDate },
      },
      select: {
        id: true,
        name: true,
        companyId: true,
        environment: true,
        updatedAt: true,
      },
    });
  }

  /**
   * Find active API keys that are approaching their expiry date.
   */
  private async findExpiringKeys(now: Date) {
    const warningDate = new Date(now);
    warningDate.setDate(warningDate.getDate() + ApiPlatformService.KEY_EXPIRY_WARNING_DAYS);

    return this.prisma.apiKey.findMany({
      where: {
        isActive: true,
        expiresAt: {
          not: null,
          gt: now,
          lte: warningDate,
        },
      },
      select: {
        id: true,
        name: true,
        companyId: true,
        environment: true,
        expiresAt: true,
      },
    });
  }

  /**
   * Get rotation policy status for all keys in a company.
   * Used by admin dashboard to display key health.
   */
  async getKeyRotationStatus(companyId: string) {
    const now = new Date();
    const maxAgeDate = new Date(now);
    maxAgeDate.setDate(maxAgeDate.getDate() - ApiPlatformService.KEY_ROTATION_MAX_AGE_DAYS);
    const warningDate = new Date(now);
    warningDate.setDate(warningDate.getDate() + ApiPlatformService.KEY_EXPIRY_WARNING_DAYS);

    const keys = await this.prisma.apiKey.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        environment: true,
        isActive: true,
        expiresAt: true,
        updatedAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
      orderBy: { updatedAt: 'asc' },
    });

    return keys.map(key => {
      const daysSinceRotation = Math.floor(
        (now.getTime() - key.updatedAt.getTime()) / (1000 * 60 * 60 * 24)
      );
      const isExpired = key.expiresAt ? key.expiresAt < now : false;
      const isExpiringSoon = key.expiresAt
        ? key.expiresAt > now && key.expiresAt <= warningDate
        : false;
      const needsRotation =
        key.isActive && daysSinceRotation > ApiPlatformService.KEY_ROTATION_MAX_AGE_DAYS;

      let status: 'healthy' | 'needs_rotation' | 'expiring_soon' | 'expired' | 'inactive';
      if (!key.isActive) status = 'inactive';
      else if (isExpired) status = 'expired';
      else if (isExpiringSoon) status = 'expiring_soon';
      else if (needsRotation) status = 'needs_rotation';
      else status = 'healthy';

      return {
        id: key.id,
        name: key.name,
        environment: key.environment,
        isActive: key.isActive,
        status,
        daysSinceRotation,
        expiresAt: key.expiresAt,
        lastUsedAt: key.lastUsedAt,
        rotationMaxAgeDays: ApiPlatformService.KEY_ROTATION_MAX_AGE_DAYS,
      };
    });
  }
}
