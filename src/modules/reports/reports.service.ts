import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  EmploymentStatus,
  Prisma,
  ReportExportFormat,
  ReportFormat,
  ScheduleFrequency,
} from '@prisma/client';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Workbook } from 'exceljs';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../common/prisma';
import {
  CreateReportDto,
  UpdateReportDto,
  CreateScheduleDto,
  FilterReportDto,
  RunReportDto,
} from './dto';
import { EmailService } from '../email/email.service';
import { buildPreBuiltReportCatalog } from './report-template-catalog';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import {
  ScheduledReportDeliveryFlagService,
  SchedulePipeline,
} from './scheduled-delivery/scheduled-report-delivery-flag.service';

/** Employment statuses treated as "left the company" for ledger deliveries. */
const EXITED_EMPLOYMENT_STATUSES = ['TERMINATED', 'RESIGNED', 'RETIRED'] as const;

/** A generated export held in memory, ready to store or attach. */
export type ScheduledExportFile = {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  totalRecords: number;
};

type BinaryExportPayload = {
  format: 'EXCEL' | 'PDF';
  filename: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
};

type ReportActorContext = {
  employeeId?: string;
  companyId?: string;
  roleCode?: string | null;
};

/** Who received a report email. Addresses are as resolved for the run. */
type ReportEmailDelivery = {
  deliveredTo: string[];
  failedRecipients: string[];
};

type ReportQueryDelegate = {
  findMany(args: Record<string, unknown>): Promise<unknown[]>;
};

type ScheduleDeliveryFlags = {
  resolvePipeline(
    companyId: string,
    now: Date,
    cache?: Map<string, 'LEDGER' | 'LEGACY' | 'SETTLING'>
  ): Promise<'LEDGER' | 'LEGACY' | 'SETTLING'>;
  hasLedgerRun(scheduleId: string, periodKey: string): Promise<boolean>;
};

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
    private readonly distributedJobLockService: DistributedJobLockService,
    /**
     * Delivery-ledger flag (Phase 2). Optional so the existing path keeps working where the
     * ledger is not wired; when absent, every schedule uses the existing path.
     */
    @Optional() private readonly deliveryFlags?: ScheduledReportDeliveryFlagService
  ) {}

  private toJsonValue(value: unknown) {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private getReportDelegate(modelName: string): ReportQueryDelegate | null {
    const delegate = (this.prisma as unknown as Record<string, unknown>)[modelName];
    if (delegate && typeof (delegate as ReportQueryDelegate).findMany === 'function') {
      return delegate as ReportQueryDelegate;
    }
    return null;
  }

  private parseReportFormat(value?: string): ReportFormat {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    if (!normalized) {
      return ReportFormat.TABLE;
    }

    const format = Object.values(ReportFormat).find(candidate => candidate === normalized);
    if (!format) {
      throw new BadRequestException(`Invalid report format: ${value}`);
    }
    return format;
  }

  private parseReportExportFormat(value?: string): ReportExportFormat {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    if (!normalized) {
      return ReportExportFormat.EXCEL;
    }

    const format = Object.values(ReportExportFormat).find(candidate => candidate === normalized);
    if (!format) {
      throw new BadRequestException(`Invalid report export format: ${value}`);
    }
    return format;
  }

  private parseScheduleFrequency(value?: string): ScheduleFrequency {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    if (!normalized) {
      throw new BadRequestException('Schedule frequency is required');
    }

    const frequency = Object.values(ScheduleFrequency).find(candidate => candidate === normalized);
    if (!frequency) {
      throw new BadRequestException(`Invalid schedule frequency: ${value}`);
    }
    return frequency;
  }

  private parseReportExportFormats(values?: string[]): ReportExportFormat[] {
    return (values || []).map(value => this.parseReportExportFormat(value));
  }

  // ─── CRUD ──────────────────────────────────────────────────────────
  async create(dto: CreateReportDto, actor: ReportActorContext) {
    const createdById = this.requireEmployeeId(actor);
    const companyId = this.resolveActorCompanyId(actor, dto.companyId);
    this.assertAnalyticsAccess(actor);
    const canManageCompanyReports = this.isAnalyticsAdminRole(actor.roleCode);

    return this.prisma.savedReport.create({
      data: {
        name: dto.name,
        description: dto.description,
        category: dto.category,
        module: dto.module,
        queryConfig: this.toJsonValue(dto.queryConfig) ?? Prisma.JsonNull,
        columns: this.toJsonValue(dto.columns) ?? Prisma.JsonNull,
        filters: this.toJsonValue(dto.filters),
        sortConfig: this.toJsonValue(dto.sortConfig),
        groupBy: dto.groupBy,
        aggregations: this.toJsonValue(dto.aggregations),
        visualizations: this.toJsonValue(dto.visualizations),
        defaultFormat: this.parseReportFormat(dto.defaultFormat),
        exportFormats: this.parseReportExportFormats(dto.exportFormats),
        isPublic: dto.isPublic ?? false,
        isSystem: canManageCompanyReports ? (dto.isSystem ?? false) : false,
        companyId,
        createdById,
      },
    });
  }

  async findAll(filters: FilterReportDto, actor: ReportActorContext) {
    this.assertAnalyticsAccess(actor);
    const companyId = this.resolveActorCompanyId(actor, filters.companyId);
    const employeeId = this.requireEmployeeId(actor);
    const includeAllCompany =
      Boolean(filters.includeAllCompany) && this.isAnalyticsAdminRole(actor.roleCode);
    const where: Prisma.SavedReportWhereInput = { companyId };
    if (filters.category) where.category = filters.category;
    if (filters.module) where.module = filters.module;
    if (filters.isSystem !== undefined) where.isSystem = filters.isSystem;
    if (filters.createdById) {
      if (filters.createdById !== employeeId && !includeAllCompany) {
        throw new ForbiddenException('You can only filter reports created by your own profile');
      }
      where.createdById = filters.createdById;
    } else if (!includeAllCompany) {
      where.OR = [{ createdById: employeeId }, { isPublic: true }];
    }
    if (filters.isPublic !== undefined) where.isPublic = filters.isPublic;
    if (filters.search) {
      const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [
        ...existingAnd,
        {
          OR: [
            { name: { contains: filters.search, mode: 'insensitive' } },
            { description: { contains: filters.search, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const page = filters.page || 1;
    const limit = filters.limit || 20;

    const [data, total] = await Promise.all([
      this.prisma.savedReport.findMany({
        where,
        include: {
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { schedules: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.savedReport.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string, actor: ReportActorContext) {
    this.assertAnalyticsAccess(actor);
    const report = await this.getReportOrThrow(id);
    this.assertCanViewReport(report, actor);
    const canManageCompanyReports = this.isAnalyticsAdminRole(actor.roleCode);
    return {
      ...report,
      schedules: canManageCompanyReports
        ? report.schedules
        : report.schedules.filter(
            schedule => schedule.createdById === this.requireEmployeeId(actor)
          ),
    };
  }

  async update(id: string, dto: UpdateReportDto, actor: ReportActorContext) {
    const report = await this.findReportForManagement(id, actor);
    return this.prisma.savedReport.update({
      where: { id: report.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.module !== undefined ? { module: dto.module } : {}),
        ...(dto.queryConfig !== undefined
          ? { queryConfig: this.toJsonValue(dto.queryConfig) }
          : {}),
        ...(dto.columns !== undefined ? { columns: this.toJsonValue(dto.columns) } : {}),
        ...(dto.filters !== undefined ? { filters: this.toJsonValue(dto.filters) } : {}),
        ...(dto.sortConfig !== undefined ? { sortConfig: this.toJsonValue(dto.sortConfig) } : {}),
        ...(dto.groupBy !== undefined ? { groupBy: dto.groupBy } : {}),
        ...(dto.aggregations !== undefined
          ? { aggregations: this.toJsonValue(dto.aggregations) }
          : {}),
        ...(dto.visualizations !== undefined
          ? { visualizations: this.toJsonValue(dto.visualizations) }
          : {}),
        ...(dto.defaultFormat !== undefined
          ? { defaultFormat: this.parseReportFormat(dto.defaultFormat) }
          : {}),
        ...(dto.exportFormats !== undefined
          ? { exportFormats: this.parseReportExportFormats(dto.exportFormats) }
          : {}),
        ...(dto.isPublic !== undefined ? { isPublic: dto.isPublic } : {}),
        ...(dto.isSystem !== undefined && this.isAnalyticsAdminRole(actor.roleCode)
          ? { isSystem: dto.isSystem }
          : {}),
      },
    });
  }

  async remove(id: string, actor: ReportActorContext) {
    const report = await this.findReportForManagement(id, actor);
    return this.prisma.savedReport.delete({ where: { id: report.id } });
  }

  async toggleFavorite(id: string, actor: ReportActorContext) {
    const report = await this.findReportForManagement(id, actor);
    return this.prisma.savedReport.update({
      where: { id: report.id },
      data: { isFavorite: !report.isFavorite },
    });
  }

  // ─── RUN REPORT ────────────────────────────────────────────────────
  async runReport(id: string, dto: RunReportDto, actor: ReportActorContext) {
    const report = await this.findOne(id, actor);
    // Ad-hoc recipients must be verified members of the report's company so
    // tenant PII cannot be e-mailed to arbitrary external addresses.
    return this.runReportInternal(report, dto, { recipientPolicy: 'COMPANY_MEMBERS' });
  }

  async getExternalReportSummary(id: string, apiClient: { companyId: string; scopes: string[] }) {
    if (!this.hasApiScope(apiClient.scopes, 'reports:read')) {
      throw new ForbiddenException('Missing required API scope: reports:read');
    }

    const report = await this.getReportOrThrow(id);
    this.assertCanAccessReportViaApiClient(report, apiClient.companyId);

    return {
      id: report.id,
      name: report.name,
      description: report.description,
      category: report.category,
      module: report.module,
      defaultFormat: report.defaultFormat,
      exportFormats: report.exportFormats,
      isPublic: report.isPublic,
      isSystem: report.isSystem,
      lastRunAt: report.lastRunAt,
      updatedAt: report.updatedAt,
    };
  }

  async runReportForApiClient(
    id: string,
    dto: RunReportDto,
    apiClient: { companyId: string; scopes: string[] }
  ) {
    if (!this.hasApiScope(apiClient.scopes, 'reports:export')) {
      throw new ForbiddenException('Missing required API scope: reports:export');
    }

    const report = await this.getReportOrThrow(id);
    this.assertCanAccessReportViaApiClient(report, apiClient.companyId);
    // External API callers may not have report data e-mailed anywhere; the
    // payload is only returned to the caller.
    return this.runReportInternal(report, dto, { recipientPolicy: 'NONE' });
  }

  private async runReportInternal(
    report: {
      id: string;
      name: string;
      module: string;
      companyId: string;
      queryConfig: unknown;
      columns: unknown;
    },
    dto: RunReportDto,
    options: {
      // How to treat dto.recipientEmails:
      // - COMPANY_MEMBERS: only addresses belonging to employees in the report's company
      // - NONE: drop all caller-supplied recipients (no email is sent)
      // - PRE_RESOLVED: recipients were already resolved/scoped by the caller
      recipientPolicy?: 'COMPANY_MEMBERS' | 'NONE' | 'PRE_RESOLVED';
      /** Set for scheduled runs, so a partial delivery is recorded against the schedule. */
      scheduleId?: string;
    } = {}
  ) {
    const queryConfig = this.readRecord(report.queryConfig);
    const module = report.module;

    const data = await this.executeReportQuery(
      module,
      queryConfig,
      dto.runtimeFilters,
      report.companyId,
      report.columns
    );
    const exportFormat = (dto.exportFormat || 'JSON').toUpperCase();
    const exportData = await this.formatExportData(data, exportFormat, report.name);

    await this.prisma.savedReport.update({
      where: { id: report.id },
      data: { lastRunAt: new Date(), runCount: { increment: 1 } },
    });

    const recipients = await this.resolveRunRecipients(
      dto.recipientEmails || [],
      report.companyId,
      options.recipientPolicy ?? 'COMPANY_MEMBERS'
    );
    let delivery: ReportEmailDelivery = { deliveredTo: [], failedRecipients: [] };
    if (recipients.length > 0) {
      delivery = await this.sendReportEmail({
        recipients,
        reportName: report.name,
        exportFormat,
        exportData,
        generatedAt: new Date(),
      });
      if (delivery.failedRecipients.length > 0) {
        await this.recordPartialReportDelivery(report, delivery, options.scheduleId);
      }
    }

    return {
      reportId: report.id,
      reportName: report.name,
      columns: report.columns,
      data,
      exportFormat,
      exportData,
      generatedAt: new Date(),
      totalRecords: Array.isArray(data) ? data.length : 0,
      // Only the recipients the mail provider accepted; the rest are in emailFailedTo.
      emailedTo: delivery.deliveredTo,
      emailFailedTo: delivery.failedRecipients,
    };
  }

  private async executeReportQuery(
    module: string,
    queryConfig: Record<string, unknown>,
    runtimeFilters?: Record<string, unknown>,
    companyId?: string,
    columns?: unknown
  ) {
    const modelName = this.resolveReportModel(module, queryConfig.model);
    if (!modelName) return [];

    const prismaModel = this.getReportDelegate(modelName);
    if (!prismaModel) return [];

    const where = this.mergeReportFilters(
      this.buildTenantWhere(modelName, companyId),
      this.readRecord(queryConfig.where),
      this.readRecord(runtimeFilters)
    );
    // Never honour a caller-supplied `include` (could traverse to relations not
    // covered by the tenant `where`). Derive a sanitized `select` from the
    // report's declared `columns` allowlist so only whitelisted fields are read;
    // fall back to the stored select only when no usable columns are present.
    const select =
      this.buildSelectFromColumns(columns) ??
      (this.isPlainRecord(queryConfig.select) ? queryConfig.select : undefined);
    const orderBy = queryConfig.orderBy || { createdAt: 'desc' };
    const take = this.clampReportTake(queryConfig.limit);
    const skip = this.clampReportSkip(queryConfig.skip);
    const distinct = Array.isArray(queryConfig.distinct) ? queryConfig.distinct : undefined;

    return prismaModel.findMany({ where, select, orderBy, take, skip, distinct });
  }

  // Hard upper bound on rows returned/serialized to avoid query/serialization DoS.
  private static readonly MAX_REPORT_TAKE = 5000;

  private clampReportTake(rawLimit: unknown): number {
    const requested = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? rawLimit : 1000;
    const bounded = Math.min(Math.floor(requested), ReportsService.MAX_REPORT_TAKE);
    return Math.max(1, bounded);
  }

  private clampReportSkip(rawSkip: unknown): number | undefined {
    if (typeof rawSkip !== 'number' || !Number.isFinite(rawSkip)) {
      return undefined;
    }
    return Math.max(0, Math.floor(rawSkip));
  }

  private isPlainRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  // Build a Prisma `select` from the report's declared columns ({ key: 'a.b.c' }).
  // Dotted keys become nested relation selects, restricting the query to the
  // exact fields the report author whitelisted via `columns`.
  private buildSelectFromColumns(columns: unknown): Record<string, unknown> | undefined {
    if (!Array.isArray(columns) || columns.length === 0) {
      return undefined;
    }

    const select: Record<string, unknown> = {};
    let hasField = false;

    for (const column of columns) {
      const key =
        this.isPlainRecord(column) && typeof column.key === 'string' ? column.key.trim() : '';
      if (!key) continue;

      const segments = key.split('.').filter(Boolean);
      if (segments.length === 0) continue;

      let cursor = select;
      for (let i = 0; i < segments.length; i += 1) {
        const segment = segments[i];
        const isLeaf = i === segments.length - 1;
        if (isLeaf) {
          if (cursor[segment] === undefined || cursor[segment] === true) {
            cursor[segment] = true;
          }
          hasField = true;
        } else {
          const existing = cursor[segment];
          const nested =
            this.isPlainRecord(existing) && this.isPlainRecord(existing.select)
              ? (existing.select as Record<string, unknown>)
              : {};
          cursor[segment] = { select: nested };
          cursor = nested;
        }
      }
    }

    return hasField ? select : undefined;
  }

  // ─── SCHEDULES ─────────────────────────────────────────────────────
  async createSchedule(dto: CreateScheduleDto, actor: ReportActorContext) {
    this.assertAnalyticsAccess(actor);
    const createdById = this.requireEmployeeId(actor);
    await this.findOne(dto.reportId, actor);
    const frequency = this.parseScheduleFrequency(dto.frequency);
    const exportFormat = this.parseReportExportFormat(dto.exportFormat);
    const nextRunAt = this.calculateNextRunAt(
      {
        frequency,
        dayOfWeek: dto.dayOfWeek,
        dayOfMonth: dto.dayOfMonth,
        timeOfDay: dto.timeOfDay,
        timezone: dto.timezone || 'Asia/Kolkata',
      },
      new Date()
    );

    return this.prisma.scheduledReport.create({
      data: {
        reportId: dto.reportId,
        frequency,
        dayOfWeek: dto.dayOfWeek,
        dayOfMonth: dto.dayOfMonth,
        timeOfDay: dto.timeOfDay,
        timezone: dto.timezone || 'Asia/Kolkata',
        exportFormat,
        recipientEmails: dto.recipientEmails,
        recipientEmployeeIds: dto.recipientEmployeeIds || [],
        nextRunAt,
        createdById,
      },
    });
  }

  async getSchedules(reportId: string, actor: ReportActorContext) {
    await this.findOne(reportId, actor);
    return this.prisma.scheduledReport.findMany({
      where: {
        reportId,
        createdById: this.requireEmployeeId(actor),
      },
      include: {
        createdBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async toggleSchedule(scheduleId: string, actor: ReportActorContext) {
    const schedule = await this.findScheduleForManagement(scheduleId, actor);
    return this.prisma.scheduledReport.update({
      where: { id: scheduleId },
      data: { isActive: !schedule.isActive },
    });
  }

  async deleteSchedule(scheduleId: string, actor: ReportActorContext) {
    await this.findScheduleForManagement(scheduleId, actor);
    return this.prisma.scheduledReport.delete({ where: { id: scheduleId } });
  }

  // ─── PRE-BUILT REPORTS ─────────────────────────────────────────────
  async getPreBuiltReports() {
    return buildPreBuiltReportCatalog();
  }

  async getReportCategories() {
    return [
      'Workforce',
      'Attendance',
      'Leave',
      'Payroll',
      'Statutory',
      'Recruitment',
      'Performance',
      'Learning',
      'Finance',
      'Operations',
      'Onboarding',
      'Offboarding',
      'Engagement',
      'Custom',
    ];
  }

  private resolveReportModel(module: string, requestedModel?: unknown) {
    const modelMap: Record<string, string> = {
      employees: 'employee',
      attendance: 'attendance',
      leaves: 'leaveRequest',
      payroll: 'payslip',
      recruitment: 'jobApplication',
      performance: 'performanceReview',
      goals: 'goal',
      training: 'courseEnrollment',
      expenses: 'expenseClaim',
      assets: 'assetAllocation',
      tickets: 'ticket',
    };

    const allowedModels = new Set([
      'employee',
      'attendance',
      'leaveRequest',
      'leaveBalance',
      'payslip',
      'jobApplication',
      'jobRequisition',
      'interview',
      'performanceReview',
      'goal',
      'course',
      'courseEnrollment',
      'trainingSession',
      'trainingNomination',
      'expenseClaim',
      'asset',
      'assetAllocation',
      'assetMaintenanceRequest',
      'assetRequest',
      'ticket',
      'resignation',
    ]);

    if (typeof requestedModel === 'string' && allowedModels.has(requestedModel)) {
      return requestedModel;
    }

    return modelMap[module] || null;
  }

  private async formatExportData(data: unknown[], exportFormat: string, reportName: string) {
    if (!Array.isArray(data)) {
      return data;
    }

    if (exportFormat === 'JSON') {
      return JSON.stringify(data);
    }

    if (exportFormat === 'CSV') {
      return this.toCsv(data);
    }

    const normalizedRows = this.normalizeRowsForExport(data);
    if (exportFormat === 'EXCEL') {
      const buffer = await this.toExcelBuffer(normalizedRows);
      return {
        format: 'EXCEL',
        filename: `${this.toSafeFileBaseName(reportName)}.xlsx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        base64: buffer.toString('base64'),
        sizeBytes: buffer.length,
      } satisfies BinaryExportPayload;
    }

    if (exportFormat === 'PDF') {
      const buffer = await this.toPdfBuffer({
        title: reportName,
        rows: normalizedRows,
      });
      return {
        format: 'PDF',
        filename: `${this.toSafeFileBaseName(reportName)}.pdf`,
        mimeType: 'application/pdf',
        base64: buffer.toString('base64'),
        sizeBytes: buffer.length,
      } satisfies BinaryExportPayload;
    }

    throw new BadRequestException(`Unsupported export format: ${exportFormat}`);
  }

  private normalizeRowsForExport(rows: unknown[]): Array<Record<string, unknown>> {
    if (!Array.isArray(rows) || rows.length === 0) {
      return [];
    }

    return rows.map(row => {
      const record =
        typeof row === 'object' && row !== null && !Array.isArray(row)
          ? (row as Record<string, unknown>)
          : { value: row };

      return Object.entries(record).reduce<Record<string, unknown>>((acc, [key, value]) => {
        acc[key] = this.serializeCell(value);
        return acc;
      }, {});
    });
  }

  private serializeCell(value: unknown): unknown {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value);
    return value;
  }

  private toCsv(rows: unknown[]): string {
    if (rows.length === 0) {
      return '';
    }

    const normalizedRows = rows.map(row =>
      typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : { value: row }
    );

    const headers = Array.from(new Set(normalizedRows.flatMap(row => Object.keys(row))));

    const escapeCsv = (value: unknown): string => {
      if (value === null || value === undefined) {
        return '';
      }
      const stringValue = typeof value === 'string' ? value : JSON.stringify(value);
      if (/[",\n]/.test(stringValue)) {
        return `"${stringValue.replace(/"/g, '""')}"`;
      }
      return stringValue;
    };

    const lines = normalizedRows.map(row =>
      headers.map(header => escapeCsv(row[header])).join(',')
    );

    return [headers.join(','), ...lines].join('\n');
  }

  private async toExcelBuffer(rows: Array<Record<string, unknown>>): Promise<Buffer> {
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('Report');
    const headers = Array.from(new Set(rows.flatMap(row => Object.keys(row))));

    if (headers.length > 0) {
      worksheet.columns = headers.map(header => ({
        header,
        key: header,
        width: Math.max(16, header.length + 2),
      }));

      for (const row of rows) {
        worksheet.addRow(
          headers.reduce<Record<string, string | number | boolean | Date | null>>((acc, header) => {
            acc[header] = this.toExcelCellValue(row[header]);
            return acc;
          }, {})
        );
      }

      worksheet.getRow(1).font = { bold: true };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  }

  private toExcelCellValue(value: unknown): string | number | boolean | Date | null {
    if (value === null || value === undefined) return null;
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value instanceof Date
    ) {
      return value;
    }
    return JSON.stringify(value);
  }

  private toPdfBuffer(options: {
    title: string;
    rows: Array<Record<string, unknown>>;
  }): Promise<Buffer> {
    return new Promise(resolve => {
      const doc = new PDFDocument({ margin: 36, size: 'A4' });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      doc.fontSize(16).text(options.title, { align: 'left' });
      doc.moveDown(0.4);
      doc.fontSize(10).text(`Generated At: ${new Date().toISOString()}`);
      doc.fontSize(10).text(`Rows: ${options.rows.length}`);
      doc.moveDown(0.8);

      if (options.rows.length === 0) {
        doc.fontSize(11).text('No rows in report output.');
        doc.end();
        return;
      }

      const maxRows = Math.min(options.rows.length, 250);
      for (let index = 0; index < maxRows; index += 1) {
        const row = options.rows[index];
        const line = Object.entries(row)
          .slice(0, 8)
          .map(([key, value]) => `${key}: ${String(value)}`)
          .join(' | ');
        doc.fontSize(9).text(line);
      }

      if (options.rows.length > maxRows) {
        doc.moveDown(0.5);
        doc
          .fontSize(9)
          .text(`Truncated ${options.rows.length - maxRows} additional rows in PDF preview.`);
      }

      doc.end();
    });
  }

  private toSafeFileBaseName(value: string): string {
    const base = String(value || 'report')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return base || 'report';
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async processScheduledReportsJob() {
    if (!shouldRunBackgroundJob(this.logger, 'processScheduledReportsJob')) {
      return;
    }
    await this.distributedJobLockService.runExclusive(
      'processScheduledReportsJob',
      async () => {
        try {
          const result = await this.executeDueSchedules();
          if (result.executed > 0 || result.errors.length > 0) {
            this.logger.log(
              `Scheduled report run: executed=${result.executed}, skipped=${result.skipped}, partialDeliveries=${result.partialDeliveries}, errors=${result.errors.length}`
            );
          }
        } catch (error: any) {
          this.logger.error(
            'Scheduled report processor failed',
            error?.stack || error?.message || error
          );
        }
      },
      15 * 60 * 1000
    );
  }

  async executeDueSchedules(now: Date = new Date()) {
    const schedules = await this.prisma.scheduledReport.findMany({
      where: { isActive: true },
      include: {
        report: {
          select: {
            id: true,
            name: true,
            module: true,
            companyId: true,
            queryConfig: true,
            columns: true,
          },
        },
      },
      take: 1000,
    });

    let executed = 0;
    let skipped = 0;
    let partialDeliveries = 0;
    let ledgerManaged = 0;
    const errors: Array<{ scheduleId: string; error: string }> = [];
    const pipelineCache = new Map<string, SchedulePipeline>();

    for (const schedule of schedules) {
      if (!this.isScheduleDue(schedule, now)) {
        skipped += 1;
        continue;
      }

      try {
        if (!schedule.report?.companyId) {
          throw new BadRequestException('Scheduled report is missing company scope');
        }

        // Delivery ledger (Phase 2): a company on the ledger, or inside the settle window after
        // its flag changed, is not sent from here. A period the ledger already claimed is never
        // sent again from here either. Without the flag service this block is a no-op.
        if (this.deliveryFlags) {
          const pipeline = await this.deliveryFlags.resolvePipeline(
            schedule.report.companyId,
            now,
            pipelineCache
          );
          if (
            pipeline !== 'LEGACY' ||
            (await this.deliveryFlags.hasLedgerRun(schedule.id, this.schedulePeriodKey(schedule, now)))
          ) {
            ledgerManaged += 1;
            continue;
          }
        }

        const recipients = await this.resolveScheduleRecipients(
          schedule.recipientEmails,
          schedule.recipientEmployeeIds,
          schedule.report.companyId
        );
        // A partial email delivery does not throw: the schedule still advances below, so the
        // recipients who already received this run are not sent it again.
        const run = await this.runReportInternal(
          {
            id: schedule.report.id,
            name: schedule.report.name,
            module: schedule.report.module,
            companyId: schedule.report.companyId,
            queryConfig: schedule.report.queryConfig,
            columns: schedule.report.columns,
          },
          {
            exportFormat: schedule.exportFormat,
            recipientEmails: recipients,
          },
          { recipientPolicy: 'PRE_RESOLVED', scheduleId: schedule.id }
        );
        if ((run.emailFailedTo?.length ?? 0) > 0) {
          partialDeliveries += 1;
        }

        const nextRunAt = this.calculateNextRunAt(
          {
            frequency: schedule.frequency,
            dayOfWeek: schedule.dayOfWeek || undefined,
            dayOfMonth: schedule.dayOfMonth || undefined,
            timeOfDay: schedule.timeOfDay,
            timezone: schedule.timezone,
          },
          now
        );

        await this.prisma.scheduledReport.update({
          where: { id: schedule.id },
          data: {
            lastRunAt: now,
            nextRunAt,
          },
        });
        executed += 1;
      } catch (error: any) {
        errors.push({
          scheduleId: schedule.id,
          error: error?.message || 'Unknown scheduled execution error',
        });
      }
    }

    return {
      executed,
      skipped,
      partialDeliveries,
      errors,
      ...(ledgerManaged > 0 ? { ledgerManaged } : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Delivery ledger support (Phase 2). Used by scheduled-delivery/*. The existing
  // scheduled path above does not call these.
  // -------------------------------------------------------------------------

  isScheduleDueAt(
    schedule: {
      frequency: string;
      dayOfWeek: number | null;
      dayOfMonth: number | null;
      timeOfDay: string;
      timezone: string;
      lastRunAt: Date | null;
    },
    now: Date
  ): boolean {
    return this.isScheduleDue(schedule, now);
  }

  nextScheduledRunAt(
    schedule: {
      frequency: string;
      dayOfWeek: number | null;
      dayOfMonth: number | null;
      timeOfDay: string;
      timezone: string;
    },
    now: Date
  ): Date | null {
    return this.calculateNextRunAt(
      {
        frequency: schedule.frequency,
        dayOfWeek: schedule.dayOfWeek || undefined,
        dayOfMonth: schedule.dayOfMonth || undefined,
        timeOfDay: schedule.timeOfDay,
        timezone: schedule.timezone,
      },
      now
    );
  }

  /**
   * The period a run belongs to, in the schedule's time zone. Matches isSamePeriod, so one
   * period key is exactly one "already ran this period" window:
   * DAILY:2026-11-30, WEEKLY:2026-W49, BIWEEKLY:2026-W49, MONTHLY:2026-11,
   * QUARTERLY:2026-Q4, YEARLY:2026.
   */
  schedulePeriodKey(schedule: { frequency: string; timezone: string }, now: Date): string {
    const parts = this.getZonedParts(now, schedule.timezone);
    const month = String(parts.month).padStart(2, '0');
    const day = String(parts.day).padStart(2, '0');
    switch (schedule.frequency) {
      case 'DAILY':
        return `DAILY:${parts.year}-${month}-${day}`;
      case 'WEEKLY':
      case 'BIWEEKLY':
        return `${schedule.frequency}:${this.getIsoWeekKey(parts)}`;
      case 'MONTHLY':
        return `MONTHLY:${parts.year}-${month}`;
      case 'QUARTERLY':
        return `QUARTERLY:${parts.year}-Q${Math.floor((parts.month - 1) / 3) + 1}`;
      case 'YEARLY':
        return `YEARLY:${parts.year}`;
      default:
        return `${String(schedule.frequency || 'UNKNOWN').slice(0, 12)}:${parts.year}-${month}-${day}`;
    }
  }

  /**
   * Recipients for a ledger delivery: the schedule's employees and free-text addresses that
   * still belong to a current member of the company. Unlike the existing path, employees who
   * have left (TERMINATED, RESIGNED, RETIRED) are excluded, so their delivery is cancelled.
   */
  async resolveLedgerRecipients(
    recipientEmails: string[],
    recipientEmployeeIds: string[],
    companyId: string
  ): Promise<string[]> {
    if (!String(companyId || '').trim()) return [];
    return this.resolveScheduleRecipients(recipientEmails, recipientEmployeeIds, companyId, {
      excludeExited: true,
    });
  }

  /** Lower-cased login, work and personal addresses of one employee in one company. */
  async employeeEmailAddresses(employeeId: string, companyId: string): Promise<string[]> {
    if (!employeeId || !companyId) return [];
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { workEmail: true, personalEmail: true },
    });
    if (!employee) return [];
    return this.normalizeEmails(
      [employee.workEmail, employee.personalEmail].filter((email): email is string => Boolean(email))
    );
  }

  /** Runs the report and returns the export as bytes. Updates runCount like a normal run. */
  async buildScheduledExport(
    report: {
      id: string;
      name: string;
      module: string;
      companyId: string;
      queryConfig: unknown;
      columns: unknown;
    },
    exportFormat: string
  ): Promise<ScheduledExportFile> {
    const format = String(exportFormat || 'EXCEL').toUpperCase();
    const data = await this.executeReportQuery(
      report.module,
      this.readRecord(report.queryConfig),
      undefined,
      report.companyId,
      report.columns
    );
    const exportData = await this.formatExportData(data, format, report.name);
    await this.prisma.savedReport.update({
      where: { id: report.id },
      data: { lastRunAt: new Date(), runCount: { increment: 1 } },
    });

    const baseName = this.toSafeFileBaseName(report.name);
    const totalRecords = Array.isArray(data) ? data.length : 0;
    if (this.isBinaryExportPayload(exportData)) {
      return {
        buffer: Buffer.from(exportData.base64, 'base64'),
        fileName: exportData.filename || `${baseName}.${format.toLowerCase()}`,
        mimeType: exportData.mimeType,
        totalRecords,
      };
    }
    if (typeof exportData === 'string') {
      const isCsv = format === 'CSV';
      return {
        buffer: Buffer.from(exportData, 'utf8'),
        fileName: `${baseName}.${isCsv ? 'csv' : 'json'}`,
        mimeType: isCsv ? 'text/csv' : 'application/json',
        totalRecords,
      };
    }
    return {
      buffer: Buffer.from(JSON.stringify(exportData, null, 2), 'utf8'),
      fileName: `${baseName}.json`,
      mimeType: 'application/json',
      totalRecords,
    };
  }

  private async resolveScheduleRecipients(
    recipientEmails: string[],
    recipientEmployeeIds: string[],
    companyId?: string,
    options: { excludeExited?: boolean } = {}
  ): Promise<string[]> {
    const employeeEmails =
      recipientEmployeeIds.length > 0
        ? await this.prisma.employee.findMany({
            where: {
              id: { in: recipientEmployeeIds },
              ...(companyId ? { companyId } : {}),
              ...(options.excludeExited
                ? { employmentStatus: { notIn: [...EXITED_EMPLOYMENT_STATUSES] } }
                : {}),
            },
            select: { workEmail: true, personalEmail: true },
          })
        : [];

    const fromEmployees = employeeEmails
      .map(employee => employee.workEmail || employee.personalEmail)
      .filter((email): email is string => Boolean(email));

    // Free-text recipientEmails on the stored schedule must still resolve to a
    // verified member of the report's company; employee-derived emails are
    // already company-scoped via the query above.
    const fromAdHoc = await this.filterEmailsToCompanyMembers(
      recipientEmails || [],
      companyId,
      options
    );

    return this.normalizeEmails([...fromAdHoc, ...fromEmployees]);
  }

  private async resolveRunRecipients(
    recipientEmails: string[],
    companyId: string,
    policy: 'COMPANY_MEMBERS' | 'NONE' | 'PRE_RESOLVED'
  ): Promise<string[]> {
    if (policy === 'NONE') {
      return [];
    }
    if (policy === 'PRE_RESOLVED') {
      return this.normalizeEmails(recipientEmails || []);
    }
    return this.filterEmailsToCompanyMembers(recipientEmails || [], companyId);
  }

  // Keep only addresses that belong to an employee (work or personal email) in
  // the given company, preventing report PII from being e-mailed to arbitrary
  // caller-supplied recipients.
  private async filterEmailsToCompanyMembers(
    emails: string[],
    companyId?: string,
    options: { excludeExited?: boolean } = {}
  ): Promise<string[]> {
    const normalized = this.normalizeEmails(emails);
    if (normalized.length === 0) {
      return [];
    }
    const scopedCompanyId = String(companyId || '').trim();
    if (!scopedCompanyId) {
      return [];
    }

    const members = await this.prisma.employee.findMany({
      where: {
        companyId: scopedCompanyId,
        OR: [{ workEmail: { in: normalized } }, { personalEmail: { in: normalized } }],
        ...(options.excludeExited
          ? { employmentStatus: { notIn: [...EXITED_EMPLOYMENT_STATUSES] } }
          : {}),
      },
      select: { workEmail: true, personalEmail: true },
    });

    const allowed = new Set(
      this.normalizeEmails(
        members.flatMap(member =>
          [member.workEmail, member.personalEmail].filter((email): email is string =>
            Boolean(email)
          )
        )
      )
    );

    return normalized.filter(email => allowed.has(email));
  }

  private normalizeEmails(emails: string[]): string[] {
    return Array.from(
      new Set(
        emails
          .filter(email => typeof email === 'string')
          .map(email => email.trim().toLowerCase())
          .filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      )
    );
  }

  private async getReportOrThrow(id: string) {
    const report = await this.prisma.savedReport.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, firstName: true, lastName: true } },
        schedules: {
          include: {
            createdBy: { select: { id: true, firstName: true, lastName: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    return report;
  }

  private async findReportForManagement(id: string, actor: ReportActorContext) {
    this.assertAnalyticsAccess(actor);
    const report = await this.getReportOrThrow(id);
    this.assertCanManageReport(report, actor);
    return report;
  }

  private async findScheduleForManagement(scheduleId: string, actor: ReportActorContext) {
    this.assertAnalyticsAccess(actor);
    const schedule = await this.prisma.scheduledReport.findUnique({
      where: { id: scheduleId },
      include: {
        report: {
          select: {
            id: true,
            companyId: true,
            createdById: true,
            isPublic: true,
          },
        },
      },
    });

    if (!schedule || !schedule.report) {
      throw new NotFoundException('Schedule not found');
    }

    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    if (schedule.report.companyId !== companyId) {
      throw new ForbiddenException('Cross-company report schedule access is not allowed');
    }
    if (schedule.createdById !== employeeId) {
      throw new ForbiddenException('Only the schedule owner can modify this schedule');
    }

    return schedule;
  }

  private assertCanViewReport(
    report: { companyId: string; createdById: string; isPublic: boolean },
    actor: ReportActorContext
  ) {
    this.assertAnalyticsAccess(actor);
    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    if (report.companyId !== companyId) {
      throw new ForbiddenException('Cross-company report access is not allowed');
    }
    if (
      report.createdById !== employeeId &&
      !report.isPublic &&
      !this.isAnalyticsAdminRole(actor.roleCode)
    ) {
      throw new ForbiddenException('You can only access your own or public reports');
    }
  }

  private assertCanManageReport(
    report: { companyId: string; createdById: string },
    actor: ReportActorContext
  ) {
    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    if (report.companyId !== companyId) {
      throw new ForbiddenException('Cross-company report access is not allowed');
    }
    if (report.createdById !== employeeId && !this.isAnalyticsAdminRole(actor.roleCode)) {
      throw new ForbiddenException('Only the report owner can modify this report');
    }
  }

  private assertCanAccessReportViaApiClient(
    report: { companyId: string; isPublic: boolean; isSystem: boolean },
    companyId: string
  ) {
    const normalizedCompanyId = String(companyId || '').trim();
    if (!normalizedCompanyId || report.companyId !== normalizedCompanyId) {
      throw new ForbiddenException('Cross-company report access is not allowed');
    }
    if (!report.isPublic && !report.isSystem) {
      throw new ForbiddenException(
        'Only public or system reports can be accessed through the external reports API'
      );
    }
  }

  private assertAnalyticsAccess(actor: ReportActorContext) {
    if (!this.isAnalyticsRole(actor.roleCode)) {
      throw new ForbiddenException('You do not have access to analytics reports');
    }
  }

  private requireEmployeeId(actor: ReportActorContext) {
    const employeeId = String(actor.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for report operations');
    }
    return employeeId;
  }

  private requireCompanyId(actor: ReportActorContext) {
    const companyId = String(actor.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for report operations');
    }
    return companyId;
  }

  private resolveActorCompanyId(actor: ReportActorContext, requestedCompanyId?: string) {
    const companyId = this.requireCompanyId(actor);
    const requested = String(requestedCompanyId || '').trim();
    if (requested && requested !== companyId) {
      throw new ForbiddenException('Cross-company report access is not allowed');
    }
    return companyId;
  }

  private isAnalyticsRole(roleCode?: string | null) {
    const normalized = String(roleCode || '')
      .trim()
      .toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'MANAGER', 'FINANCE_ADMIN'].includes(
      normalized
    );
  }

  private isAnalyticsAdminRole(roleCode?: string | null) {
    const normalized = String(roleCode || '')
      .trim()
      .toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'ADMIN'].includes(normalized);
  }

  private hasApiScope(scopes: string[] | undefined, requiredScope: string) {
    if (!Array.isArray(scopes) || scopes.length === 0) {
      return false;
    }

    if (scopes.includes('*') || scopes.includes(requiredScope)) {
      return true;
    }

    const [domain] = requiredScope.split(':');
    return scopes.includes(`${domain}:*`);
  }

  private mergeReportFilters(...filters: Array<Record<string, unknown> | undefined | null>) {
    const normalized = filters.filter(
      (filter): filter is Record<string, unknown> =>
        Boolean(filter) && Object.keys(filter as Record<string, unknown>).length > 0
    );

    if (normalized.length === 0) {
      return undefined;
    }
    if (normalized.length === 1) {
      return normalized[0];
    }

    return { AND: normalized };
  }

  private buildTenantWhere(
    modelName: string,
    companyId?: string
  ): Record<string, unknown> | undefined {
    const normalizedCompanyId = String(companyId || '').trim();
    if (!normalizedCompanyId) {
      return undefined;
    }

    const scopedWhereByModel: Record<string, Record<string, unknown>> = {
      employee: { companyId: normalizedCompanyId },
      attendance: { employee: { companyId: normalizedCompanyId } },
      leaveRequest: { employee: { companyId: normalizedCompanyId } },
      leaveBalance: { employee: { companyId: normalizedCompanyId } },
      payslip: { employee: { companyId: normalizedCompanyId } },
      jobApplication: { requisition: { companyId: normalizedCompanyId } },
      jobRequisition: { companyId: normalizedCompanyId },
      interview: { application: { requisition: { companyId: normalizedCompanyId } } },
      performanceReview: { employee: { companyId: normalizedCompanyId } },
      goal: { employee: { companyId: normalizedCompanyId } },
      course: {
        OR: [
          { enrollments: { some: { employee: { companyId: normalizedCompanyId } } } },
          {
            sessions: {
              some: { nominations: { some: { employee: { companyId: normalizedCompanyId } } } },
            },
          },
        ],
      },
      courseEnrollment: { employee: { companyId: normalizedCompanyId } },
      trainingSession: { nominations: { some: { employee: { companyId: normalizedCompanyId } } } },
      trainingNomination: { employee: { companyId: normalizedCompanyId } },
      expenseClaim: { employee: { companyId: normalizedCompanyId } },
      asset: {
        OR: [
          { allocations: { some: { employee: { companyId: normalizedCompanyId } } } },
          { maintenanceRequests: { some: { requester: { companyId: normalizedCompanyId } } } },
          { fulfilledRequests: { some: { employee: { companyId: normalizedCompanyId } } } },
        ],
      },
      assetAllocation: { employee: { companyId: normalizedCompanyId } },
      assetMaintenanceRequest: { requester: { companyId: normalizedCompanyId } },
      assetRequest: { employee: { companyId: normalizedCompanyId } },
      ticket: { requester: { companyId: normalizedCompanyId } },
      resignation: { employee: { companyId: normalizedCompanyId } },
    };

    return scopedWhereByModel[modelName];
  }

  private async sendReportEmail(params: {
    recipients: string[];
    reportName: string;
    exportFormat: string;
    exportData: unknown;
    generatedAt: Date;
  }): Promise<ReportEmailDelivery> {
    if (params.recipients.length === 0) return { deliveredTo: [], failedRecipients: [] };

    const attachments: Array<{
      filename: string;
      content: string;
      contentType: string;
      encoding?: string;
    }> = [];
    const safeName = params.reportName.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase();

    if (typeof params.exportData === 'string') {
      const extension = params.exportFormat === 'CSV' ? 'csv' : 'json';
      const contentType = params.exportFormat === 'CSV' ? 'text/csv' : 'application/json';
      attachments.push({
        filename: `${safeName}.${extension}`,
        content: params.exportData,
        contentType,
      });
    } else if (this.isBinaryExportPayload(params.exportData)) {
      attachments.push({
        filename:
          params.exportData.filename || `${safeName}.${params.exportData.format.toLowerCase()}`,
        content: params.exportData.base64,
        contentType: params.exportData.mimeType,
        encoding: 'base64',
      });
    } else {
      attachments.push({
        filename: `${safeName}.json`,
        content: JSON.stringify(params.exportData, null, 2),
        contentType: 'application/json',
      });
    }

    const emailResult = await this.emailService.sendEmail({
      to: params.recipients,
      subject: `[HRMS Reports] ${params.reportName}`,
      html: [
        `<p>Your scheduled report <strong>${params.reportName}</strong> is ready.</p>`,
        `<p>Generated at: ${params.generatedAt.toISOString()}</p>`,
        '<p>The report export is attached to this email.</p>',
      ].join(''),
      text: `Your report "${params.reportName}" was generated at ${params.generatedAt.toISOString()}. Export attached.`,
      attachments,
    });

    // Nobody received it: fail the run as before. A scheduled run is then retried on the next
    // tick, which cannot send anyone a second copy.
    if (!emailResult.success && (emailResult.sentCount ?? 0) === 0) {
      throw new BadRequestException(
        `Failed to email report ${params.reportName}: ${emailResult.error || 'unknown email error'}`
      );
    }

    // Some or all received it: the run succeeds and the failed addresses are reported.
    const failed = new Set(emailResult.failedRecipients ?? []);
    const isFailed = (address: string) => failed.has(address.trim().toLowerCase());
    return {
      deliveredTo: params.recipients.filter(address => !isFailed(address)),
      failedRecipients: params.recipients.filter(isFailed),
    };
  }

  /**
   * Some recipients did not get the report. The run still counts, so a scheduled run moves
   * to its next date and nobody who received this one gets it again. The failed addresses
   * go to the audit log for follow-up; the application log shows them masked.
   */
  private async recordPartialReportDelivery(
    report: { id: string; companyId: string },
    delivery: ReportEmailDelivery,
    scheduleId?: string
  ) {
    const recipientCount = delivery.deliveredTo.length + delivery.failedRecipients.length;
    this.logger.warn(
      `Report ${report.id}${scheduleId ? ` (schedule ${scheduleId})` : ''} emailed to ` +
        `${delivery.deliveredTo.length} of ${recipientCount} recipient(s); not delivered: ` +
        delivery.failedRecipients.map(address => this.maskEmailAddress(address)).join(', ')
    );
    try {
      await this.prisma.persistAuditLog({
        companyId: report.companyId,
        action: 'REPORT_EMAIL_PARTIAL_DELIVERY',
        module: 'reports',
        entityType: scheduleId ? 'ScheduledReport' : 'SavedReport',
        entityId: scheduleId ?? report.id,
        newValue: {
          reportId: report.id,
          scheduleId: scheduleId ?? null,
          recipientCount,
          deliveredCount: delivery.deliveredTo.length,
          failedRecipients: delivery.failedRecipients,
        },
      });
    } catch (error: any) {
      // Recording must not undo a delivery that already happened.
      this.logger.error(
        `Could not record partial delivery for report ${report.id}`,
        error?.stack || error?.message || error
      );
    }
  }

  private maskEmailAddress(address: string) {
    const [localPart = '', domain = ''] = address.trim().split('@');
    return domain ? `${localPart.slice(0, 2)}***@${domain}` : '***';
  }

  private isBinaryExportPayload(value: unknown): value is BinaryExportPayload {
    if (!value || typeof value !== 'object') {
      return false;
    }
    const payload = value as Record<string, unknown>;
    return (
      typeof payload.format === 'string' &&
      typeof payload.filename === 'string' &&
      typeof payload.mimeType === 'string' &&
      typeof payload.base64 === 'string'
    );
  }

  private isScheduleDue(
    schedule: {
      frequency: string;
      dayOfWeek: number | null;
      dayOfMonth: number | null;
      timeOfDay: string;
      timezone: string;
      lastRunAt: Date | null;
    },
    now: Date
  ) {
    const nowParts = this.getZonedParts(now, schedule.timezone);
    const [hour, minute] = this.parseTimeOfDay(schedule.timeOfDay);
    const nowMinutes = nowParts.hour * 60 + nowParts.minute;
    const runMinutes = hour * 60 + minute;

    if (nowMinutes < runMinutes) {
      return false;
    }
    if (
      !this.matchesFrequency(
        schedule.frequency,
        nowParts.weekday,
        nowParts.day,
        schedule.dayOfWeek,
        schedule.dayOfMonth
      )
    ) {
      return false;
    }
    if (!schedule.lastRunAt) {
      return true;
    }
    if (schedule.frequency === 'BIWEEKLY') {
      const diffMs = now.getTime() - schedule.lastRunAt.getTime();
      const diffDays = diffMs / (1000 * 60 * 60 * 24);
      if (diffDays < 14) return false;
    }

    const lastRun = this.getZonedParts(schedule.lastRunAt, schedule.timezone);
    return !this.isSamePeriod(schedule.frequency, nowParts, lastRun);
  }

  private matchesFrequency(
    frequency: string,
    weekday: number,
    dayOfMonth: number,
    configuredDayOfWeek?: number | null,
    configuredDayOfMonth?: number | null
  ) {
    switch (frequency) {
      case 'DAILY':
        return true;
      case 'WEEKLY':
        return weekday === (configuredDayOfWeek ?? 1);
      case 'BIWEEKLY':
        return weekday === (configuredDayOfWeek ?? 1);
      case 'MONTHLY':
        return dayOfMonth === (configuredDayOfMonth ?? 1);
      case 'QUARTERLY':
        return dayOfMonth === (configuredDayOfMonth ?? 1);
      case 'YEARLY':
        return dayOfMonth === (configuredDayOfMonth ?? 1);
      default:
        return false;
    }
  }

  private isSamePeriod(
    frequency: string,
    nowParts: { year: number; month: number; day: number; weekday: number },
    lastRunParts: { year: number; month: number; day: number; weekday: number }
  ) {
    switch (frequency) {
      case 'DAILY':
        return (
          nowParts.year === lastRunParts.year &&
          nowParts.month === lastRunParts.month &&
          nowParts.day === lastRunParts.day
        );
      case 'WEEKLY':
      case 'BIWEEKLY':
        return this.getIsoWeekKey(nowParts) === this.getIsoWeekKey(lastRunParts);
      case 'MONTHLY':
        return nowParts.year === lastRunParts.year && nowParts.month === lastRunParts.month;
      case 'QUARTERLY':
        return (
          nowParts.year === lastRunParts.year &&
          Math.floor((nowParts.month - 1) / 3) === Math.floor((lastRunParts.month - 1) / 3)
        );
      case 'YEARLY':
        return nowParts.year === lastRunParts.year;
      default:
        return false;
    }
  }

  private getIsoWeekKey(parts: { year: number; month: number; day: number }) {
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    const dayNum = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const weekNum = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${date.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
  }

  private calculateNextRunAt(
    schedule: {
      frequency: string;
      dayOfWeek?: number;
      dayOfMonth?: number;
      timeOfDay: string;
      timezone: string;
    },
    reference: Date
  ) {
    const [hour, minute] = this.parseTimeOfDay(schedule.timeOfDay);
    const minOffsetDays = schedule.frequency === 'BIWEEKLY' ? 14 : 0;
    for (let i = minOffsetDays; i < 400; i += 1) {
      const candidate = new Date(reference.getTime() + i * 24 * 60 * 60 * 1000);
      const parts = this.getZonedParts(candidate, schedule.timezone);
      const dayMatches = this.matchesFrequency(
        schedule.frequency,
        parts.weekday,
        parts.day,
        schedule.dayOfWeek,
        schedule.dayOfMonth
      );
      if (!dayMatches) continue;

      const candidateRunUtc = this.zonedTimeToUtc(
        {
          year: parts.year,
          month: parts.month,
          day: parts.day,
          hour,
          minute,
        },
        schedule.timezone
      );
      if (candidateRunUtc.getTime() > reference.getTime()) {
        return candidateRunUtc;
      }
    }
    return null;
  }

  private parseTimeOfDay(timeOfDay: string): [number, number] {
    const [hourRaw, minuteRaw] = String(timeOfDay || '09:00').split(':');
    const hour = Number(hourRaw);
    const minute = Number(minuteRaw);
    return [
      Number.isFinite(hour) ? Math.max(0, Math.min(23, hour)) : 9,
      Number.isFinite(minute) ? Math.max(0, Math.min(59, minute)) : 0,
    ];
  }

  private getZonedParts(date: Date, timezone: string) {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      weekday: 'short',
    });
    const parts = formatter.formatToParts(date);
    const getNum = (type: string) => Number(parts.find(part => part.type === type)?.value || 0);
    const weekdayText = parts.find(part => part.type === 'weekday')?.value || 'Sun';
    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return {
      year: getNum('year'),
      month: getNum('month'),
      day: getNum('day'),
      hour: getNum('hour'),
      minute: getNum('minute'),
      second: getNum('second'),
      weekday: weekdayMap[weekdayText] ?? 0,
    };
  }

  private zonedTimeToUtc(
    local: { year: number; month: number; day: number; hour: number; minute: number },
    timezone: string
  ) {
    let utcMillis = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      0,
      0
    );
    for (let i = 0; i < 3; i += 1) {
      const projected = this.getZonedParts(new Date(utcMillis), timezone);
      const targetMinutes =
        Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) / 60000;
      const projectedMinutes =
        Date.UTC(
          projected.year,
          projected.month - 1,
          projected.day,
          projected.hour,
          projected.minute
        ) / 60000;
      const deltaMinutes = targetMinutes - projectedMinutes;
      if (deltaMinutes === 0) break;
      utcMillis += deltaMinutes * 60 * 1000;
    }
    return new Date(utcMillis);
  }
}
