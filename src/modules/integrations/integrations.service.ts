import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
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
import { getRequiredIntegerEnv } from '../../config/env.util';
import { buildEmployeeContactExactClauses } from '../../common/utils/employee-contact-search.util';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { EncryptionService } from '../../common/utils/encryption.util';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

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

import { IntegrationsSyncRuntimeService } from './integrations-sync-runtime.service';

@Injectable()
export class IntegrationsService extends IntegrationsSyncRuntimeService {
  constructor(
    protected readonly prisma: PrismaService,
    encryptionService?: EncryptionService
  ) {
    super(prisma);
    if (encryptionService) {
      this.encryptionService = encryptionService;
    }
  }

  async testConnection(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    const integration = await this.loadIntegrationForWrite(id, user);
    const startTime = Date.now();
    // Decrypt secret-bearing config fields so readiness checks / connectivity
    // probes use the real credentials (stored value is ciphertext at rest).
    const config = await this.decryptConfigSecrets(integration.config);

    const readinessResult = this.evaluateConnectionReadiness(integration.provider, config);
    const connectivityProbe = readinessResult.success
      ? await this.probeProviderEndpoint(integration.provider, config)
      : {
          success: false,
          message: 'Configuration validation failed',
          error: readinessResult.error,
        };
    const latencyMs = Date.now() - startTime;
    const success = readinessResult.success && connectivityProbe.success;
    const message = success
      ? `${readinessResult.message} ${connectivityProbe.message}`.trim()
      : connectivityProbe.error || readinessResult.error || 'Connection validation failed';

    // Update integration status based on test result
    await this.prisma.integrationConfig.update({
      where: { id },
      data: {
        status: success ? 'ACTIVE' : 'ERROR',
        lastError: success ? null : message,
        errorCount: success ? 0 : { increment: 1 },
      },
    });

    return {
      integrationId: id,
      provider: integration.provider,
      success,
      latencyMs,
      message,
      error: success ? null : message,
      testedAt: new Date().toISOString(),
    };
  }

  /**
   * Trigger a manual sync for the integration
   */
  async triggerSync(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    const integration = await this.loadIntegrationForWrite(id, user);

    if (!integration.syncEnabled) {
      throw new BadRequestException('Sync is not enabled for this integration');
    }

    if (!integration.isActive) {
      throw new BadRequestException('Cannot sync an inactive integration');
    }

    const syncStartedAt = new Date();
    // Decrypt secret-bearing config fields before the sync runtime uses them to
    // authenticate against the provider (stored value is ciphertext at rest).
    const config = await this.decryptConfigSecrets(integration.config);
    const direction = integration.syncDirection || 'inbound';
    const entityType = this.resolveSyncEntityType(integration.syncMapping, integration.category);
    const metrics = await this.runProviderSync(
      {
        companyId: integration.companyId,
        provider: integration.provider,
        config,
        syncMapping: integration.syncMapping,
      },
      entityType,
      direction,
      integration.lastSyncAt ?? undefined
    );
    const syncEndedAt = new Date();

    const totalRecords = metrics.recordsTotal;
    const failedRecords = metrics.recordsFailed;
    const successRecords = Math.max(0, totalRecords - failedRecords);
    const status = failedRecords > 0 ? (successRecords > 0 ? 'partial' : 'failed') : 'completed';

    const syncLog = await this.prisma.integrationSyncLog.create({
      data: {
        integrationId: id,
        direction,
        entityType,
        recordsTotal: totalRecords,
        recordsOk: successRecords,
        recordsFail: failedRecords,
        status,
        startedAt: syncStartedAt,
        endedAt: syncEndedAt,
        summary: {
          direction,
          windowStart: integration.lastSyncAt?.toISOString() || null,
          windowEnd: syncEndedAt.toISOString(),
          selectedRecords: totalRecords,
          syncedRecords: successRecords,
          failedRecords,
          created: successRecords,
          updated: 0,
          skipped: 0,
          failed: failedRecords,
          mode: 'MANUAL_TRIGGER',
          note: metrics.note,
        },
        errors: metrics.errors as Prisma.InputJsonValue,
      },
    });

    // Update lastSyncAt on the integration
    await this.prisma.integrationConfig.update({
      where: { id },
      data: {
        lastSyncAt: syncEndedAt,
        ...(failedRecords > 0
          ? { status: 'ERROR', errorCount: { increment: 1 }, lastError: metrics.note }
          : { status: 'ACTIVE', lastError: null }),
      },
    });

    return {
      message: `Sync completed for ${entityType}: ${successRecords}/${totalRecords} records processed.`,
      data: syncLog,
    };
  }

  /**
   * Execute all integration syncs whose cron `syncSchedule` is due. Invoked by the
   * scheduler (hourly) so the stored cron schedule is honored automatically instead
   * of only running on a manual trigger. "Due" means a scheduled minute occurred
   * after the last sync (or within the recent window for never-synced configs).
   */
  async runScheduledSyncs(
    referenceDate: Date = new Date()
  ): Promise<{ due: number; triggered: number }> {
    const integrations = await this.prisma.integrationConfig.findMany({
      where: {
        syncEnabled: true,
        isActive: true,
        NOT: { syncSchedule: null },
      },
      select: { id: true, syncSchedule: true, lastSyncAt: true },
    });

    let due = 0;
    let triggered = 0;
    for (const integration of integrations) {
      if (!integration.syncSchedule) {
        continue;
      }
      if (
        !this.isCronScheduleDue(integration.syncSchedule, integration.lastSyncAt, referenceDate)
      ) {
        continue;
      }
      due += 1;
      try {
        await this.triggerSync(integration.id);
        triggered += 1;
      } catch {
        // Individual integration failures are recorded on the config (errorCount/
        // lastError via triggerSync); skip and continue with the rest.
      }
    }

    return { due, triggered };
  }

  /**
   * Returns true when the standard 5-field cron `expression` has a scheduled
   * minute in the window (lastSyncAt, now]. For never-synced configs the window
   * is capped to the last ~70 minutes so an hourly runner catches up at most once.
   */
  private isCronScheduleDue(
    expression: string,
    lastSyncAt: Date | null | undefined,
    now: Date
  ): boolean {
    const fields = this.normalizeCronExpression(expression);
    if (!fields) {
      return false;
    }

    const lookbackFloor = now.getTime() - 70 * 60 * 1000;
    const fromTime = Math.max(lastSyncAt ? lastSyncAt.getTime() + 60 * 1000 : 0, lookbackFloor);
    const cursor = new Date(fromTime);
    cursor.setSeconds(0, 0);

    while (cursor.getTime() <= now.getTime()) {
      if (this.cronFieldsMatch(fields, cursor)) {
        return true;
      }
      cursor.setMinutes(cursor.getMinutes() + 1);
    }
    return false;
  }

  private static readonly CRON_MACROS: Record<string, string> = {
    '@yearly': '0 0 1 1 *',
    '@annually': '0 0 1 1 *',
    '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *',
    '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *',
  };

  private static readonly CRON_DOW_NAMES: Record<string, number> = {
    SUN: 0,
    MON: 1,
    TUE: 2,
    WED: 3,
    THU: 4,
    FRI: 5,
    SAT: 6,
  };

  private static readonly CRON_MONTH_NAMES: Record<string, number> = {
    JAN: 1,
    FEB: 2,
    MAR: 3,
    APR: 4,
    MAY: 5,
    JUN: 6,
    JUL: 7,
    AUG: 8,
    SEP: 9,
    OCT: 10,
    NOV: 11,
    DEC: 12,
  };

  /**
   * Normalize a cron expression to a standard 5-field array (minute hour
   * day-of-month month day-of-week). Supports macros (@hourly, @daily, ...) and
   * 6-field expressions (a leading seconds field is dropped — the runner is
   * minute-grained). Returns null for unparseable input.
   */
  private normalizeCronExpression(expression: string): string[] | null {
    const trimmed = String(expression || '').trim();
    if (!trimmed) {
      return null;
    }
    const macro = IntegrationsService.CRON_MACROS[trimmed.toLowerCase()];
    const source = macro ?? trimmed;
    const parts = source.split(/\s+/);
    // Accept 6-field (with seconds) by dropping the seconds field.
    const fields = parts.length === 6 ? parts.slice(1) : parts;
    return fields.length === 5 ? fields : null;
  }

  private cronFieldsMatch(fields: string[], date: Date): boolean {
    const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
    return (
      this.cronFieldMatches(minute, date.getMinutes(), 0, 59) &&
      this.cronFieldMatches(hour, date.getHours(), 0, 23) &&
      this.cronFieldMatches(dayOfMonth, date.getDate(), 1, 31) &&
      this.cronFieldMatches(
        this.replaceCronNames(month, IntegrationsService.CRON_MONTH_NAMES),
        date.getMonth() + 1,
        1,
        12
      ) &&
      this.cronFieldMatches(
        // Cron allows 7 for Sunday as well as 0; normalize 7 -> 0.
        this.replaceCronNames(dayOfWeek, IntegrationsService.CRON_DOW_NAMES).replace(/\b7\b/g, '0'),
        date.getDay(),
        0,
        6
      )
    );
  }

  private replaceCronNames(field: string, names: Record<string, number>): string {
    return field.replace(/[A-Za-z]{3}/g, match => {
      const value = names[match.toUpperCase()];
      return value === undefined ? match : String(value);
    });
  }

  private cronFieldMatches(spec: string, value: number, min: number, max: number): boolean {
    if (spec === '*' || spec === '?') {
      return true;
    }
    for (const part of spec.split(',')) {
      if (part.includes('/')) {
        const [range, stepRaw] = part.split('/');
        const step = Number(stepRaw);
        if (!Number.isFinite(step) || step <= 0) {
          continue;
        }
        let lo = min;
        let hi = max;
        if (range && range !== '*') {
          if (range.includes('-')) {
            const [a, b] = range.split('-').map(Number);
            lo = a;
            hi = b;
          } else {
            lo = Number(range);
          }
        }
        for (let candidate = lo; candidate <= hi; candidate += step) {
          if (candidate === value) {
            return true;
          }
        }
      } else if (part.includes('-')) {
        const [a, b] = part.split('-').map(Number);
        if (Number.isFinite(a) && Number.isFinite(b) && value >= a && value <= b) {
          return true;
        }
      } else if (Number(part) === value) {
        return true;
      }
    }
    return false;
  }

  /**
   * Get sync log history for an integration
   */
  async getSyncLogs(integrationId: string, limit?: number, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    await this.loadIntegrationForWrite(integrationId, user);

    const logs = await this.prisma.integrationSyncLog.findMany({
      where: { integrationId },
      orderBy: { startedAt: 'desc' },
      take: limit || 20,
    });

    return {
      data: logs,
      total: logs.length,
    };
  }

  /**
   * Return list of all available providers with metadata
   */

  async toggleActive(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    const integration = await this.loadIntegrationForWrite(id, user);

    const updated = await this.prisma.integrationConfig.update({
      where: { id },
      data: { isActive: !integration.isActive },
    });

    return {
      message: `Integration ${updated.isActive ? 'activated' : 'deactivated'} successfully`,
      data: this.redactIntegrationSecrets(updated),
    };
  }

  /**
   * Get health status of an integration
   */
  async getHealthStatus(id: string, user?: AuthenticatedUser) {
    this.assertSuperAdmin(user);
    const integration = await this.loadIntegrationForWrite(id, user);

    // Count recent sync logs
    const recentLogs = await this.prisma.integrationSyncLog.findMany({
      where: {
        integrationId: id,
        startedAt: {
          gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), // last 30 days
        },
      },
      orderBy: { startedAt: 'desc' },
    });

    const totalSyncs = recentLogs.length;
    const failedSyncs = recentLogs.filter(l => l.status === 'failed').length;
    const successfulSyncs = totalSyncs - failedSyncs;

    // Calculate uptime percentage
    const uptimePercentage =
      totalSyncs > 0 ? Math.round((successfulSyncs / totalSyncs) * 10000) / 100 : 100;

    // Determine health status
    let healthStatus: string;
    if (!integration.isActive) {
      healthStatus = 'inactive';
    } else if (integration.status === 'ERROR') {
      healthStatus = 'critical';
    } else if (uptimePercentage < 90) {
      healthStatus = 'degraded';
    } else if (integration.status === 'ACTIVE') {
      healthStatus = 'healthy';
    } else {
      healthStatus = 'unknown';
    }

    return {
      integrationId: id,
      provider: integration.provider,
      status: integration.status,
      healthStatus,
      isActive: integration.isActive,
      lastSyncAt: integration.lastSyncAt,
      lastError: integration.lastError,
      errorCount: integration.errorCount,
      uptimePercentage,
      syncStats: {
        totalSyncs,
        successfulSyncs,
        failedSyncs,
        period: 'last_30_days',
      },
      checkedAt: new Date().toISOString(),
    };
  }

  async decryptJobPortalConfig(config: unknown): Promise<Record<string, unknown>> {
    return this.decryptConfigSecrets(config);
  }

  async encryptJobPortalConfig(config: Record<string, unknown>): Promise<Record<string, unknown>> {
    const encrypted = await this.encryptConfigSecrets(config);
    return encrypted && typeof encrypted === 'object' && !Array.isArray(encrypted)
      ? (encrypted as Record<string, unknown>)
      : config;
  }

  redactJobPortalIntegration<T extends { config?: unknown }>(integration: T): T {
    return this.redactIntegrationSecrets(integration);
  }

  // ─── Private Helpers ───────────────────────────────────────────────────────────

  /**
   * Validate provider-specific config requirements
   */
}
