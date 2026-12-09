import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateIntegrationDto, UpdateIntegrationDto, FilterIntegrationDto } from './dto';
import {
  PayrollCycleType,
  Prisma,
  ProjectLifecycleStatus,
  ProjectTaskStatus,
  TimesheetEntryStatus,
  TimesheetEntryType,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { getRequiredIntegerEnv } from '../../config/env.util';
import { buildEmployeeContactExactClauses } from '../../common/utils/employee-contact-search.util';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { EncryptionService } from '../../common/utils/encryption.util';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  assertRecordInTenant,
  resolveScopedCompanyId,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';

interface OutboundPayloadContext {
  provider: string;
  entityType: string;
  recordsTotal: number;
}

interface ProviderAdapter {
  probeEndpoint?: (config: Record<string, unknown>) => string | null;
  syncEndpoint?: (config: Record<string, unknown>) => string | null;
  buildAuthHeaders?: (config: Record<string, unknown>) => Record<string, string>;
  transformOutboundPayload?: (
    payload: Record<string, unknown>,
    ctx: OutboundPayloadContext
  ) => Record<string, unknown>;
}

export interface ProviderMetadata {
  key: string;
  name: string;
  category: string;
  description: string;
  requiredFields: string[];
  icon: string;
}

import { IntegrationsProviderCatalogService } from './integrations-provider-catalog.service';

export abstract class IntegrationsCrudService extends IntegrationsProviderCatalogService {
  async create(dto: CreateIntegrationDto, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);

    // Validate provider-specific required fields
    this.validateProviderConfig(dto.provider, dto.config);
    this.validateJobPortalCategory(dto.provider, dto.category);
    this.validateOperationalSettings(dto.syncEnabled, dto.syncDirection, dto.syncSchedule);

    // Reconcile the caller-supplied companyId against the actor's tenant so a
    // tenant-bound actor can never create configs in another tenant.
    const companyId = resolveScopedCompanyId(user, dto.companyId) ?? dto.companyId;
    await this.assertUniqueActiveLinkedInJobPortal(companyId, dto.provider, dto.category);

    // Encrypt secret-bearing config fields (clientSecret/apiKey/passwords/tokens/
    // privateKey/...) so credentials are never persisted in plaintext at rest.
    const persistedConfig = await this.encryptConfigSecrets(dto.config);

    try {
      const integration = await this.prisma.integrationConfig.create({
        data: {
          name: dto.name,
          provider: dto.provider,
          category: dto.category,
          companyId,
          description: dto.description,
          config: persistedConfig as Prisma.InputJsonValue,
          ssoEnabled: dto.ssoEnabled ?? false,
          syncEnabled: dto.syncEnabled ?? false,
          syncDirection: dto.syncDirection,
          syncSchedule: dto.syncSchedule,
          syncMapping: dto.syncMapping as Prisma.InputJsonValue,
          status: 'PENDING_SETUP',
        },
      });

      return {
        message: 'Integration created successfully',
        data: this.redactIntegrationSecrets(integration),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'An integration with this provider and name already exists for this company'
        );
      }
      throw error;
    }
  }

  /**
   * List integrations with filters
   */
  async findAll(filters: FilterIntegrationDto, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);

    // Reconcile the caller-supplied companyId so an omitted/foreign companyId can
    // never broaden the listing beyond the actor's tenant.
    const scopedCompanyId = resolveScopedCompanyId(user, filters.companyId) ?? filters.companyId;

    const where: Prisma.IntegrationConfigWhereInput = {
      companyId: scopedCompanyId,
    };

    if (filters.provider) {
      where.provider = filters.provider;
    }
    if (filters.category) {
      where.category = filters.category;
    }
    if (filters.status) {
      where.status = filters.status;
    }
    if (filters.isActive !== undefined) {
      where.isActive = filters.isActive;
    }

    const integrations = await this.prisma.integrationConfig.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: { syncLogs: true },
        },
      },
    });

    return {
      data: integrations.map(integration => this.redactIntegrationSecrets(integration)),
      total: integrations.length,
    };
  }

  /**
   * Get a single integration with its recent sync logs
   */
  async findOne(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);

    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id },
      include: {
        syncLogs: {
          orderBy: { startedAt: 'desc' },
          take: 10,
        },
        webhookEndpoints: true,
      },
    });

    if (!integration) {
      throw new NotFoundException(`Integration with ID "${id}" not found`);
    }

    // Defence-in-depth tenant check: a tenant-bound actor (scope !== null) can
    // only read configs in its own company; super-admins (null scope) pass.
    assertRecordInTenant(resolveTenantScopeCompanyId(user), integration.companyId);

    return { data: this.redactIntegrationSecrets(integration) };
  }

  /**
   * Update an integration configuration
   */
  async update(id: string, dto: UpdateIntegrationDto, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);

    // Load via the unredacted record so tenant ownership is asserted and provider
    // validation can use the persisted provider/config.
    const existing = await this.loadIntegrationForWrite(id, user);

    if (dto.provider && dto.config) {
      this.validateProviderConfig(dto.provider, dto.config);
    }
    if (!dto.provider && dto.config) {
      this.validateProviderConfig(existing.provider, dto.config);
    }

    this.validateJobPortalCategory(dto.provider ?? existing.provider, dto.category ?? existing.category);
    await this.assertUniqueActiveLinkedInJobPortal(
      existing.companyId,
      dto.provider ?? existing.provider,
      dto.category ?? existing.category,
      existing.id
    );

    this.validateOperationalSettings(
      dto.syncEnabled ?? existing.syncEnabled,
      dto.syncDirection ?? existing.syncDirection ?? undefined,
      dto.syncSchedule ?? existing.syncSchedule ?? undefined
    );

    const data: Prisma.IntegrationConfigUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.config !== undefined)
      data.config = (await this.encryptConfigSecrets(dto.config)) as Prisma.InputJsonValue;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.ssoEnabled !== undefined) data.ssoEnabled = dto.ssoEnabled;
    if (dto.syncEnabled !== undefined) data.syncEnabled = dto.syncEnabled;
    if (dto.syncDirection !== undefined) data.syncDirection = dto.syncDirection;
    if (dto.syncSchedule !== undefined) data.syncSchedule = dto.syncSchedule;
    if (dto.syncMapping !== undefined) data.syncMapping = dto.syncMapping as Prisma.InputJsonValue;
    if (dto.provider !== undefined) data.provider = dto.provider;
    if (dto.category !== undefined) data.category = dto.category;

    const updated = await this.prisma.integrationConfig.update({
      where: { id },
      data,
    });

    return {
      message: 'Integration updated successfully',
      data: this.redactIntegrationSecrets(updated),
    };
  }

  /**
   * Delete an integration
   */
  async remove(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    await this.loadIntegrationForWrite(id, user);

    await this.prisma.integrationConfig.delete({
      where: { id },
    });

    return { message: 'Integration deleted successfully' };
  }

  private validateJobPortalCategory(provider: string, category: string) {
    const jobPortalProvider = provider === 'LINKEDIN' || provider === 'ZWAYAM_AMPLIFY';
    if (jobPortalProvider && category !== 'JOB_PORTAL') {
      throw new BadRequestException(`${provider} integrations must use category JOB_PORTAL`);
    }
  }

  private async assertUniqueActiveLinkedInJobPortal(
    companyId: string,
    provider: string,
    category: string,
    excludingId?: string
  ) {
    if (provider !== 'LINKEDIN' || category !== 'JOB_PORTAL') {
      return;
    }

    const existing = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        provider: 'LINKEDIN',
        category: 'JOB_PORTAL',
        isActive: true,
        ...(excludingId ? { id: { not: excludingId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        'Only one active LinkedIn JOB_PORTAL integration is allowed per company'
      );
    }
  }

  /**
   * Load an integration by id for a mutating operation, asserting both that it
   * exists and that it belongs to the actor's tenant (super-admins pass). Returns
   * the raw record (config still present) for internal use only — callers must
   * redact before returning it to a client.
   */
  protected async loadIntegrationForWrite(id: string, user?: AuthenticatedUser) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id },
    });

    if (!integration) {
      throw new NotFoundException(`Integration with ID "${id}" not found`);
    }

    assertRecordInTenant(resolveTenantScopeCompanyId(user), integration.companyId);

    return integration;
  }

  /**
   * Defence-in-depth re-check of the trustworthy JWT-derived super-admin flag for
   * the super-admin-only Integration Hub. The controller's @Roles('SUPER_ADMIN')
   * match is necessary but not sufficient — this re-verifies isSuperAdmin (or the
   * SUPER_ADMIN role code) at the service layer so a RolesGuard matching weakness
   * cannot, on its own, grant access to integration credentials. When no user is
   * supplied (internal/scheduler callers) the check is skipped.
   */
  protected assertSuperAdmin(user?: AuthenticatedUser): void {
    if (!user) {
      return;
    }

    const isSuperAdmin =
      user.isSuperAdmin === true ||
      String(user.role?.code || '')
        .trim()
        .toUpperCase() === 'SUPER_ADMIN';

    if (!isSuperAdmin) {
      throw new ForbiddenException('Super administrator privileges are required');
    }
  }

  /**
   * Config field names that hold credentials/secrets across the supported
   * providers (clientSecret/apiKey/secretKey/passwords/tokens/private keys, etc.).
   * Matching is case-insensitive and also catches any field whose name contains
   * "secret", "password", "token", "apikey" or "privatekey".
   */
  protected static readonly SECRET_CONFIG_FIELDS = new Set(
    [
      'clientSecret',
      'apiKey',
      'apiToken',
      'authToken',
      'accessToken',
      'refreshToken',
      'jwtToken',
      'secretKey',
      'keySecret',
      'consumerSecret',
      'tokenSecret',
      'signingSecret',
      'webhookSecret',
      'serverKey',
      'privateKey',
      'secretAccessKey',
      'secret',
      'password',
      'bindPassword',
      'authKey',
      'botToken',
    ].map(field => field.toLowerCase())
  );

  protected isSecretConfigField(field: string): boolean {
    const normalized = field.trim().toLowerCase();
    if (IntegrationsCrudService.SECRET_CONFIG_FIELDS.has(normalized)) {
      return true;
    }
    return (
      normalized.includes('secret') ||
      normalized.includes('password') ||
      normalized.includes('token') ||
      normalized.includes('apikey') ||
      normalized.includes('privatekey')
    );
  }

  /**
   * Lazily resolve the EncryptionService. In the DI runtime it is injected by the
   * concrete service (via the @Global PrismaModule export); when constructed
   * outside Nest (e.g. unit tests with `new IntegrationsService(prisma)`) fall
   * back to a standalone instance built from process.env so credentials are still
   * encrypted/decrypted with the same key material.
   */
  protected encryptionService?: EncryptionService;

  private resolveEncryptionService(): EncryptionService {
    if (!this.encryptionService) {
      this.encryptionService = new EncryptionService(new ConfigService());
    }
    return this.encryptionService;
  }

  /**
   * Encrypt the secret-bearing fields of an integration `config` (the same field
   * set redactIntegrationSecrets masks) before persisting, so credentials are
   * stored as ciphertext at rest. Only non-empty string values are encrypted;
   * non-string/empty values are passed through unchanged. The write contract
   * always supplies plaintext secrets, so values are encrypted as-is.
   */
  protected async encryptConfigSecrets(config: unknown): Promise<unknown> {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return config;
    }

    const encryption = this.resolveEncryptionService();
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
      if (this.isSecretConfigField(key) && typeof value === 'string' && value.trim().length > 0) {
        result[key] = await encryption.encrypt(value);
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  /**
   * Decrypt the secret-bearing fields of a stored integration `config` so the sync
   * runtime / connection probes use the real credential values. Tolerant of legacy
   * plaintext rows written before encryption was introduced: if a value is not
   * valid ciphertext, the original value is kept rather than failing the sync.
   */
  protected async decryptConfigSecrets(config: unknown): Promise<Record<string, unknown>> {
    const source = this.ensureObjectConfig(config);
    const encryption = this.resolveEncryptionService();
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(source)) {
      if (this.isSecretConfigField(key) && typeof value === 'string' && value.trim().length > 0) {
        try {
          result[key] = await encryption.decrypt(value);
        } catch {
          // Legacy plaintext (pre-encryption) value: use as-is.
          result[key] = value;
        }
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  /**
   * Redact secret values from an integration's decrypted `config` before it is
   * serialized back to a client (mirrors the webhooks stripSecret() pattern).
   * Secret fields are replaced with a boolean `configured` marker so the UI can
   * still tell whether a credential is set without ever receiving its value.
   * Secrets are only accepted on write, never echoed back on read.
   */
  protected redactIntegrationSecrets<T extends { config?: unknown }>(integration: T): T {
    if (!integration || typeof integration !== 'object') {
      return integration;
    }

    const config = (integration as { config?: unknown }).config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return integration;
    }

    const redactedConfig: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
      if (this.isSecretConfigField(key)) {
        redactedConfig[key] = {
          configured:
            value !== undefined &&
            value !== null &&
            !(typeof value === 'string' && value.trim().length === 0),
        };
      } else {
        redactedConfig[key] = value;
      }
    }

    return { ...(integration as Record<string, unknown>), config: redactedConfig } as T;
  }

  /**
   * Test an integration connection
   * Performs configuration-level readiness checks per provider
   */
}
