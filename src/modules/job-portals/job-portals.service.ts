import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import {
  requireTenantScopeCompanyId,
  resolveScopedCompanyId,
} from '../../common/utils/tenant-scope.util';
import { IntegrationsService } from '../integrations/integrations.service';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { PortalConnection } from './adapters/portal-adapter.interface';
import {
  CreateJobPortalConnectionDto,
  UpdateJobPortalConnectionDto,
} from './dto/job-portal.dto';

const PROVIDERS = ['LINKEDIN', 'ZWAYAM_AMPLIFY'] as const;
const ENDPOINT_FIELDS = ['endpoint', 'baseUrl', 'apiUrl', 'url', 'webhookUrl', 'host', 'syncEndpoint', 'ssoUrl'];

@Injectable()
export class JobPortalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly registry: PortalAdapterRegistry
  ) {}

  async create(dto: CreateJobPortalConnectionDto, user?: AuthenticatedUser) {
    const companyId = this.companyForWrite(user, dto.companyId);
    const provider = this.provider(dto.provider);
    const config = this.checkedConfig(provider, dto.config, true);
    if (dto.enabled !== false) {
      await this.assertSingleActiveLinkedIn(companyId, provider);
    }
    const row = await this.prisma.integrationConfig.create({
      data: {
        companyId,
        provider,
        category: 'JOB_PORTAL',
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        config: (await this.integrations.encryptJobPortalConfig(config)) as Prisma.InputJsonValue,
        isActive: dto.enabled !== false,
        status: 'PENDING_SETUP',
        syncEnabled: false,
      },
    });
    return { data: this.integrations.redactJobPortalIntegration(row) };
  }

  async list(user?: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const rows = await this.prisma.integrationConfig.findMany({
      where: {
        category: 'JOB_PORTAL',
        provider: { in: [...PROVIDERS] },
        ...(scope ? { companyId: scope } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
    return { data: rows.map(row => this.integrations.redactJobPortalIntegration(row)) };
  }

  async get(id: string, user?: AuthenticatedUser) {
    const row = await this.findOwned(id, user);
    return { data: this.integrations.redactJobPortalIntegration(row) };
  }

  async update(id: string, dto: UpdateJobPortalConnectionDto, user?: AuthenticatedUser) {
    const existing = await this.findOwned(id, user);
    const provider = this.provider(existing.provider);
    const current = await this.integrations.decryptJobPortalConfig(existing.config);
    const nextConfig = dto.config ? this.mergeConfig(provider, current, dto.config) : current;
    this.checkedConfig(provider, nextConfig, !this.hasApiKey(current));
    const enabling = dto.enabled === true || (dto.enabled === undefined && existing.isActive);
    if (enabling) {
      await this.assertSingleActiveLinkedIn(existing.companyId, provider, existing.id);
    }
    const updated = await this.prisma.integrationConfig.update({
      where: { id: existing.id },
      data: {
        name: dto.name?.trim(),
        description: dto.description === undefined ? undefined : dto.description.trim() || null,
        config: dto.config
          ? ((await this.integrations.encryptJobPortalConfig(nextConfig)) as Prisma.InputJsonValue)
          : undefined,
        isActive: dto.enabled,
      },
    });
    return { data: this.integrations.redactJobPortalIntegration(updated) };
  }

  async disable(id: string, user?: AuthenticatedUser) {
    const existing = await this.findOwned(id, user);
    const updated = await this.prisma.integrationConfig.update({
      where: { id: existing.id },
      data: { isActive: false },
    });
    return {
      message: 'Job portal connection disabled',
      data: this.integrations.redactJobPortalIntegration(updated),
    };
  }

  async validate(id: string, user?: AuthenticatedUser) {
    const existing = await this.findOwned(id, user);
    const provider = this.provider(existing.provider);
    const config = await this.integrations.decryptJobPortalConfig(existing.config);
    const connection: PortalConnection = {
      id: existing.id,
      companyId: existing.companyId,
      provider,
      config,
    };
    const errors = [...this.registry.get(provider).validate(connection)];
    if (provider === 'ZWAYAM_AMPLIFY' && this.mode(config) === 'PRODUCTION') {
      errors.push({ field: 'adapterMode', message: 'Zwayam Amplify contract pending' });
    }
    const ok = errors.length === 0;
    const message = ok ? 'Connection is valid' : errors.map(error => error.message).join('; ');
    const metadata = this.metadata(existing.metadata);
    await this.prisma.integrationConfig.update({
      where: { id: existing.id },
      data: {
        status: ok ? 'ACTIVE' : 'ERROR',
        lastError: ok ? null : message,
        metadata: {
          ...metadata,
          lastValidation: {
            ok,
            message,
            errors,
            validatedAt: new Date().toISOString(),
          },
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return { ok, message, errors };
  }

  private async findOwned(id: string, user?: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const row = await this.prisma.integrationConfig.findFirst({
      where: {
        id,
        category: 'JOB_PORTAL',
        provider: { in: [...PROVIDERS] },
        ...(scope ? { companyId: scope } : {}),
      },
    });
    if (!row) {
      throw new NotFoundException('Job portal connection not found');
    }
    return row;
  }

  private companyForWrite(user: AuthenticatedUser | undefined, requested?: string) {
    const companyId = resolveScopedCompanyId(user, requested);
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }
    return companyId;
  }

  private provider(value: string) {
    const provider = String(value || '').toUpperCase();
    if (provider !== 'LINKEDIN' && provider !== 'ZWAYAM_AMPLIFY') {
      throw new BadRequestException('Provider must be LINKEDIN or ZWAYAM_AMPLIFY');
    }
    return provider;
  }

  private checkedConfig(provider: string, config: Record<string, unknown>, apiKeyRequired: boolean) {
    const mode = this.mode(config);
    if (mode !== 'SANDBOX' && mode !== 'PRODUCTION') {
      throw new BadRequestException('adapterMode must be SANDBOX or PRODUCTION');
    }
    this.rejectProductionEndpoint(config);
    if (provider === 'LINKEDIN') {
      if (!String(config.portalCompanyId || '').trim()) {
        throw new BadRequestException('LinkedIn company ID is required');
      }
      if (!this.email(config.posterEmail)) {
        throw new BadRequestException('Default poster email is required');
      }
    }
    if (provider === 'ZWAYAM_AMPLIFY' && apiKeyRequired && !this.hasApiKey(config)) {
      throw new BadRequestException('apiKey is required');
    }
    return config;
  }

  private mergeConfig(
    provider: string,
    current: Record<string, unknown>,
    incoming: Record<string, unknown>
  ) {
    const next: Record<string, unknown> = { ...current, ...incoming };
    const incomingKey = incoming.apiKey;
    const replacement =
      typeof incomingKey === 'string' && incomingKey.trim().length > 0 ? incomingKey.trim() : '';
    if (provider === 'ZWAYAM_AMPLIFY') {
      next.apiKey = replacement || current.apiKey;
    } else {
      delete next.apiKey;
    }
    return next;
  }

  private rejectProductionEndpoint(config: Record<string, unknown>) {
    if (this.mode(config) !== 'PRODUCTION') {
      return;
    }
    const present = ENDPOINT_FIELDS.some(field => String(config[field] || '').trim().length > 0);
    if (present) {
      throw new BadRequestException('Production mode does not accept an arbitrary endpoint');
    }
  }

  private async assertSingleActiveLinkedIn(companyId: string, provider: string, excludingId?: string) {
    if (provider !== 'LINKEDIN') {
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

  private mode(config: Record<string, unknown>) {
    return String(config.adapterMode || '').trim().toUpperCase();
  }

  private hasApiKey(config: Record<string, unknown>) {
    return typeof config.apiKey === 'string' && config.apiKey.trim().length > 0;
  }

  private email(value: unknown) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
  }

  private metadata(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return { ...(value as Record<string, unknown>) };
  }
}
