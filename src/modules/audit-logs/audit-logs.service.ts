import { Injectable, Logger } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';

type AuditFindFilters = PaginationDto & {
  companyId?: string;
  module?: string;
  action?: string;
  userId?: string;
  sessionId?: string;
  requestMethod?: string;
  fromDate?: string;
  toDate?: string;
};

type AuditReportFilters = {
  companyId?: string;
  module?: string;
  action?: string;
  userId?: string;
  fromDate?: string;
  toDate?: string;
};

type RetentionOptions = {
  companyId?: string;
  retentionDays?: number;
  dryRun?: boolean;
};

interface CreateAuditLogDto {
  companyId?: string;
  userId?: string;
  action: string;
  module: string;
  entityId?: string;
  entityType?: string;
  oldValue?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  newValue?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  ipAddress?: string;
  userAgent?: string;
  sessionId?: string;
  requestPath?: string;
  requestMethod?: string;
}

@Injectable()
export class AuditLogsService {
  private readonly logger = new Logger(AuditLogsService.name);

  constructor(private prisma: PrismaService) {}

  async create(data: CreateAuditLogDto) {
    const createData: Prisma.AuditLogUncheckedCreateInput = {
      companyId: data.companyId,
      userId: data.userId,
      action: data.action,
      module: data.module,
      entityId: data.entityId,
      entityType: data.entityType,
      oldValue: data.oldValue,
      newValue: data.newValue,
      ipAddress: data.ipAddress,
      userAgent: data.userAgent,
      sessionId: data.sessionId,
      requestPath: data.requestPath,
      requestMethod: data.requestMethod,
    };
    // An audit write must never fail the operation that triggered it, and must
    // never reject: the HTTP audit interceptor calls this fire-and-forget, so a
    // rejection here surfaces as an unhandled rejection and kills the process on
    // any transient database blip. Mirror the Prisma-middleware audit path and
    // divert the record to the durable failover sink instead.
    try {
      // persistAuditLog writes inside the current tenant transaction when one
      // exists, and otherwise opens a bypass transaction so INSERT … RETURNING
      // satisfies audit_logs row-level security.
      await this.prisma.persistAuditLog(createData);
      return null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.prisma
        .persistAuditLogFailover({
          ...createData,
          failedAt: new Date().toISOString(),
          failureReason: reason,
        })
        .catch(() => undefined);
      this.logger.error(
        `Failed to persist audit log for ${data.module}.${data.action}; wrote failover record instead: ${reason}`
      );
      return null;
    }
  }

  async listForEntity(companyId: string, entityId: string) {
    return this.prisma.auditLog.findMany({
      where: { companyId, entityId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        action: true,
        module: true,
        entityType: true,
        createdAt: true,
        userId: true,
      },
    });
  }

  async findAll(filters: AuditFindFilters) {
    const page = this.normalizePositiveInteger(filters.page, 1);
    const limit = Math.min(this.normalizePositiveInteger(filters.limit, 20), 100);
    const sortOrder = filters.sortOrder === 'asc' ? 'asc' : 'desc';
    const skip = (page - 1) * limit;
    const where = this.buildWhere(filters);
    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: sortOrder },
        include: { user: { select: { id: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return new PaginatedResponseDto(logs, total, page, limit);
  }

  private normalizePositiveInteger(value: unknown, fallback: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 1) return fallback;
    return Math.floor(parsed);
  }

  async findByEntity(entityType: string, entityId: string, companyId?: string) {
    return this.prisma.auditLog.findMany({
      where: {
        entityType,
        entityId,
        ...(companyId ? { companyId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        user: { select: { id: true, email: true } },
        company: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async getAuditReport(filters: AuditReportFilters) {
    // Bound the timeline window so the per-day aggregation never runs across the
    // company's entire (and ever-growing) audit history. When the caller does not
    // supply an explicit fromDate we clamp to the last AUDIT_REPORT_DEFAULT_DAYS.
    const { fromDate, toDate } = this.resolveReportWindow(filters);
    const where = this.buildWhere({
      ...filters,
      fromDate: fromDate.toISOString(),
      toDate: toDate?.toISOString(),
    });

    const [total, moduleGroups, actionGroups, userGroups, dailyRows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.groupBy({
        by: ['module'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 20,
      }),
      this.prisma.auditLog.groupBy({
        by: ['action'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 20,
      }),
      this.prisma.auditLog.groupBy({
        by: ['userId'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 20,
      }),
      // Daily timeline — aggregated DB-side with DATE_TRUNC so it scales. A
      // groupBy on the raw millisecond-precision createdAt column degenerates to
      // ~one row per audit entry and pulls the whole table into app memory.
      this.queryDailyTimeline(filters, fromDate, toDate),
    ]);

    return {
      filters,
      totalEvents: total,
      byModule: moduleGroups.map(item => ({ module: item.module, count: item._count.id })),
      byAction: actionGroups.map(item => ({ action: item.action, count: item._count.id })),
      byUser: userGroups.map(item => ({ userId: item.userId, count: item._count.id })),
      timeline: dailyRows,
    };
  }

  private resolveReportWindow(filters: AuditReportFilters): {
    fromDate: Date;
    toDate: Date | null;
  } {
    const parsedFrom = filters.fromDate ? new Date(filters.fromDate) : null;
    const parsedTo = filters.toDate ? new Date(filters.toDate) : null;
    const toDate = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : null;

    let fromDate: Date;
    if (parsedFrom && !Number.isNaN(parsedFrom.getTime())) {
      fromDate = parsedFrom;
    } else {
      const envDays = Number(process.env.AUDIT_REPORT_DEFAULT_DAYS);
      const days = Number.isFinite(envDays) && envDays >= 1 ? Math.floor(envDays) : 90;
      const anchor = toDate ? new Date(toDate) : new Date();
      fromDate = new Date(anchor);
      fromDate.setDate(fromDate.getDate() - days);
      fromDate.setHours(0, 0, 0, 0);
    }

    return { fromDate, toDate };
  }

  private async queryDailyTimeline(
    filters: AuditReportFilters,
    fromDate: Date,
    toDate: Date | null
  ): Promise<Array<{ date: string; count: number }>> {
    const conditions: Prisma.Sql[] = [Prisma.sql`"createdAt" >= ${fromDate}`];
    if (toDate) {
      conditions.push(Prisma.sql`"createdAt" <= ${toDate}`);
    }
    if (filters.companyId) {
      conditions.push(Prisma.sql`"companyId" = ${filters.companyId}`);
    }
    if (filters.module) {
      conditions.push(Prisma.sql`"module" = ${filters.module}`);
    }
    if (filters.action) {
      conditions.push(Prisma.sql`"action" = ${filters.action}`);
    }
    if (filters.userId) {
      conditions.push(Prisma.sql`"userId" = ${filters.userId}`);
    }

    const whereClause = Prisma.join(conditions, ' AND ');
    const rows = await this.prisma.$queryRaw<Array<{ date: Date; count: bigint }>>(Prisma.sql`
      SELECT DATE_TRUNC('day', "createdAt") AS date, COUNT(*) AS count
      FROM "audit_logs"
      WHERE ${whereClause}
      GROUP BY DATE_TRUNC('day', "createdAt")
      ORDER BY DATE_TRUNC('day', "createdAt") ASC
      LIMIT 1000
    `);

    return rows.map(row => ({
      date: new Date(row.date).toISOString().slice(0, 10),
      count: Number(row.count),
    }));
  }

  async getRetentionPolicySummary(retentionDays?: number, companyId?: string) {
    const days = this.normalizeRetentionDays(retentionDays);
    const cutoffDate = this.getRetentionCutoff(days);
    const where = companyId ? { companyId } : undefined;

    const [totalLogs, purgeCandidateCount, oldest] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.count({
        where: {
          ...(companyId ? { companyId } : {}),
          createdAt: { lt: cutoffDate },
        },
      }),
      this.prisma.auditLog.findFirst({
        where,
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      companyId: companyId ?? null,
      retentionDays: days,
      cutoffDate,
      totalLogs,
      purgeCandidateCount,
      oldestLogAt: oldest?.createdAt ?? null,
    };
  }

  async applyRetentionPolicy(options?: RetentionOptions) {
    const days = this.normalizeRetentionDays(options?.retentionDays);
    const cutoffDate = this.getRetentionCutoff(days);
    const where: Prisma.AuditLogWhereInput = {
      ...(options?.companyId ? { companyId: options.companyId } : {}),
      createdAt: { lt: cutoffDate },
    };
    const purgeCandidateCount = await this.prisma.auditLog.count({ where });

    const baseResponse = {
      companyId: options?.companyId ?? null,
      retentionDays: days,
      cutoffDate,
      dryRun: options?.dryRun !== false,
      purgeCandidateCount,
      deletedCount: 0,
      immutableAuditLog: true,
    };

    if (options?.dryRun !== false) {
      return {
        ...baseResponse,
        action: 'dry-run',
      };
    }

    const reportPath = await this.writeRetentionManifest({
      companyId: options?.companyId,
      retentionDays: days,
      cutoffDate,
      purgeCandidateCount,
    });

    return {
      ...baseResponse,
      dryRun: false,
      action: 'manifest-generated',
      reportPath,
      message:
        'Audit logs are append-only. A retention manifest was generated for external archival and legal review; no audit rows were deleted.',
    };
  }

  async applyDefaultRetentionPolicy() {
    return this.applyRetentionPolicy({ retentionDays: undefined, dryRun: true });
  }

  private async writeRetentionManifest(input: {
    companyId?: string;
    retentionDays: number;
    cutoffDate: Date;
    purgeCandidateCount: number;
  }) {
    const reportDir = process.env.AUDIT_RETENTION_REPORT_PATH
      ? path.resolve(process.env.AUDIT_RETENTION_REPORT_PATH)
      : path.resolve(process.cwd(), 'logs', 'audit-retention');
    await mkdir(reportDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[.:]/g, '-');
    const filename = `audit-retention-${input.companyId || 'all'}-${timestamp}.json`;
    const reportPath = path.join(reportDir, filename);
    const payload = {
      generatedAt: new Date().toISOString(),
      immutableAuditLog: true,
      companyId: input.companyId || null,
      retentionDays: input.retentionDays,
      cutoffDate: input.cutoffDate.toISOString(),
      purgeCandidateCount: input.purgeCandidateCount,
      nextStep:
        'Archive externally and obtain compliance approval before any out-of-band deletion.',
    };
    await writeFile(reportPath, JSON.stringify(payload, null, 2), 'utf8');
    return reportPath;
  }

  private buildWhere(filters: {
    companyId?: string;
    module?: string;
    action?: string;
    userId?: string;
    sessionId?: string;
    requestMethod?: string;
    fromDate?: string;
    toDate?: string;
  }): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = {
      ...(filters.companyId ? { companyId: filters.companyId } : {}),
      ...(filters.module ? { module: filters.module } : {}),
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.userId ? { userId: filters.userId } : {}),
      ...(filters.sessionId ? { sessionId: filters.sessionId } : {}),
      ...(filters.requestMethod ? { requestMethod: filters.requestMethod.toUpperCase() } : {}),
    };

    const fromDate = filters.fromDate ? new Date(filters.fromDate) : null;
    const toDate = filters.toDate ? new Date(filters.toDate) : null;
    if (fromDate || toDate) {
      where.createdAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    return where;
  }

  private normalizeRetentionDays(retentionDays?: number) {
    const envDaysRaw = process.env.AUDIT_LOG_RETENTION_DAYS;
    const envDays = envDaysRaw ? Number(envDaysRaw) : NaN;
    const resolved = retentionDays ?? (Number.isFinite(envDays) ? envDays : 2555);
    const safe = Math.floor(Number(resolved));
    return Number.isFinite(safe) && safe >= 30 ? safe : 2555;
  }

  private getRetentionCutoff(retentionDays: number) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);
    cutoffDate.setHours(0, 0, 0, 0);
    return cutoffDate;
  }
}
