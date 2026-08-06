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

import { IntegrationsCrudService } from './integrations-crud.service';

export abstract class IntegrationsSyncRuntimeService extends IntegrationsCrudService {
  protected async runProviderSync(
    integration: {
      companyId: string;
      provider: string;
      config: unknown;
      syncMapping?: unknown;
    },
    entityType: string,
    direction: string,
    since?: Date
  ): Promise<{ recordsTotal: number; recordsFailed: number; note: string; errors: unknown[] }> {
    const config = this.ensureObjectConfig(integration.config);
    const syncMapping = this.ensureObjectConfig(integration.syncMapping);
    const notes: string[] = [];
    const errors: unknown[] = [];
    let recordsTotal = 0;
    let recordsFailed = 0;

    if (['outbound', 'bidirectional'].includes(direction)) {
      const localBatch = await this.getSyncMetricsByEntity(
        integration.companyId,
        entityType,
        since
      );
      recordsTotal += localBatch.recordsTotal;
      recordsFailed += localBatch.recordsFailed;
      notes.push(localBatch.note);
      errors.push(...localBatch.errors);

      const pushResult = await this.pushToProvider(
        integration.provider,
        config,
        entityType,
        localBatch.records,
        syncMapping
      );
      recordsFailed += pushResult.recordsFailed;
      notes.push(pushResult.note);
      errors.push(...pushResult.errors);
    }

    if (['inbound', 'bidirectional'].includes(direction)) {
      const inboundResult = await this.pullFromProvider(
        integration.provider,
        config,
        integration.companyId,
        entityType,
        syncMapping,
        since
      );
      recordsTotal += inboundResult.recordsTotal;
      recordsFailed += inboundResult.recordsFailed;
      notes.push(inboundResult.note);
      errors.push(...inboundResult.errors);
    }

    return {
      recordsTotal,
      recordsFailed,
      note: notes.filter(Boolean).join(' ').trim(),
      errors,
    };
  }

  protected async getSyncMetricsByEntity(
    companyId: string,
    entityType: string,
    since?: Date
  ): Promise<{
    recordsTotal: number;
    recordsFailed: number;
    note: string;
    errors: unknown[];
    records: Record<string, unknown>[];
  }> {
    const updatedWindow = since ? { gte: since } : undefined;

    if (entityType === 'employee') {
      const records = await this.prisma.employee.findMany({
        where: {
          companyId,
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          workEmail: true,
          personalEmail: true,
          companyId: true,
          departmentId: true,
          designationId: true,
          locationId: true,
          isActive: true,
          updatedAt: true,
          createdAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Employee sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    if (entityType === 'attendance') {
      const records = await this.prisma.attendance.findMany({
        where: {
          employee: { companyId },
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          employeeId: true,
          date: true,
          checkInTime: true,
          checkOutTime: true,
          status: true,
          remarks: true,
          updatedAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Attendance sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    if (
      entityType === 'leave' ||
      entityType === 'leave_request' ||
      entityType === 'leave_requests'
    ) {
      const records = await this.prisma.leaveRequest.findMany({
        where: {
          employee: { companyId },
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          employeeId: true,
          leaveTypeId: true,
          fromDate: true,
          toDate: true,
          totalDays: true,
          status: true,
          reason: true,
          approvedAt: true,
          updatedAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Leave request sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    if (entityType === 'payroll' || entityType === 'payslip') {
      const records = await this.prisma.payrollRun.findMany({
        where: {
          companyId,
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          companyId: true,
          month: true,
          year: true,
          payPeriodStart: true,
          payPeriodEnd: true,
          payDate: true,
          status: true,
          updatedAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Payroll sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    if (entityType === 'project' || entityType === 'projects') {
      const records = await this.prisma.project.findMany({
        where: {
          companyId,
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          companyId: true,
          code: true,
          name: true,
          description: true,
          status: true,
          startDate: true,
          endDate: true,
          updatedAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Project sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    if (entityType === 'timesheet' || entityType === 'timesheets') {
      const records = await this.prisma.timesheetEntry.findMany({
        where: {
          companyId,
          ...(updatedWindow ? { updatedAt: updatedWindow } : {}),
        },
        select: {
          id: true,
          companyId: true,
          employeeId: true,
          projectId: true,
          taskId: true,
          workDate: true,
          hours: true,
          description: true,
          status: true,
          updatedAt: true,
        },
      });
      return {
        recordsTotal: records.length,
        recordsFailed: 0,
        note: 'Timesheet sync batch prepared from HRMS source.',
        errors: [],
        records: records.map((record: Record<string, unknown>) => ({ ...record })),
      };
    }

    return {
      recordsTotal: 0,
      recordsFailed: 0,
      note: `No matching entity records prepared for "${entityType}".`,
      errors: [{ entityType, code: 'UNSUPPORTED_ENTITY_TYPE' }],
      records: [],
    };
  }

  protected async pushToProvider(
    provider: string,
    config: Record<string, unknown>,
    entityType: string,
    records: Record<string, unknown>[],
    syncMapping: Record<string, unknown>
  ): Promise<{ recordsFailed: number; note: string; errors: unknown[] }> {
    const outboundConfig = this.ensureObjectConfig(syncMapping.outbound);
    const fieldMap = this.resolveFieldMap(
      outboundConfig.fieldMap ?? syncMapping.fieldMap,
      'outbound'
    );
    const outboundRecords = records.map(record => this.transformRecord(record, fieldMap));
    const recordsTotal = outboundRecords.length;

    if (recordsTotal === 0) {
      return {
        recordsFailed: 0,
        note: 'No records to push.',
        errors: [],
      };
    }

    const adapter = this.providerAdapters[provider];
    const endpoint = this.normalizeEndpoint(
      this.readString(outboundConfig.endpoint) ||
        adapter?.syncEndpoint?.(config) ||
        this.resolveEndpoint(config.syncEndpoint, config.webhookUrl, config.baseUrl, config.host)
    );

    if (!endpoint) {
      return {
        recordsFailed: recordsTotal,
        note: `Outbound push failed for ${provider}: sync endpoint is not configured.`,
        errors: [
          {
            provider,
            entityType,
            code: 'OUTBOUND_ENDPOINT_MISSING',
          },
        ],
      };
    }

    const method = this.readString(outboundConfig.method)?.toUpperCase() || 'POST';
    const mode = this.readString(outboundConfig.mode)?.toLowerCase() || 'batch';
    const headers = this.buildSyncHeaders(provider, config, outboundConfig.headers);

    if (mode === 'per_record') {
      const results = await Promise.allSettled(
        outboundRecords.map(record =>
          this.sendProviderRequest(endpoint, method, headers, {
            provider,
            entityType,
            generatedAt: new Date().toISOString(),
            mode: 'MANUAL_TRIGGER',
            record,
          })
        )
      );
      const recordsFailed = results.filter(
        result =>
          result.status === 'rejected' || (result.status === 'fulfilled' && !result.value.ok)
      ).length;

      return {
        recordsFailed,
        note:
          recordsFailed > 0
            ? `Outbound push completed for ${provider} with ${recordsFailed} failed record(s).`
            : `Outbound push completed for ${provider}.`,
        errors: results
          .map((result, index) => {
            if (result.status === 'rejected') {
              return {
                provider,
                entityType,
                recordIndex: index,
                code: 'OUTBOUND_PUSH_FAILED',
                error:
                  result.reason instanceof Error ? result.reason.message : String(result.reason),
              };
            }
            if (!result.value.ok) {
              return {
                provider,
                entityType,
                recordIndex: index,
                code: 'OUTBOUND_PUSH_FAILED',
                status: result.value.status,
              };
            }
            return null;
          })
          .filter(Boolean),
      };
    }

    const basePayload = {
      provider,
      entityType,
      recordsTotal,
      records: outboundRecords,
      generatedAt: new Date().toISOString(),
      mode: 'MANUAL_TRIGGER',
    };
    const payload = adapter?.transformOutboundPayload
      ? adapter.transformOutboundPayload(basePayload, {
          provider,
          entityType,
          recordsTotal,
        })
      : basePayload;

    const response = await this.sendProviderRequest(endpoint, method, headers, payload);

    if (!response.ok) {
      return {
        recordsFailed: recordsTotal,
        note: `Outbound push failed for ${provider}.`,
        errors: [
          {
            provider,
            entityType,
            code: 'OUTBOUND_PUSH_FAILED',
            status: response.status,
          },
        ],
      };
    }

    return {
      recordsFailed: 0,
      note: `Outbound push completed for ${provider}.`,
      errors: [],
    };
  }

  protected async pullFromProvider(
    provider: string,
    config: Record<string, unknown>,
    companyId: string,
    entityType: string,
    syncMapping: Record<string, unknown>,
    since?: Date
  ): Promise<{ recordsTotal: number; recordsFailed: number; note: string; errors: unknown[] }> {
    const inboundConfig = this.ensureObjectConfig(syncMapping.inbound);
    const adapter = this.providerAdapters[provider];
    const endpoint = this.normalizeEndpoint(
      this.readString(inboundConfig.endpoint) ||
        adapter?.syncEndpoint?.(config) ||
        this.resolveEndpoint(config.syncEndpoint, config.webhookUrl, config.baseUrl, config.host)
    );

    if (!endpoint) {
      return {
        recordsTotal: 0,
        recordsFailed: 0,
        note: `Inbound pull skipped for ${provider}: sync endpoint is not configured.`,
        errors: [],
      };
    }

    const method = this.readString(inboundConfig.method)?.toUpperCase() || 'GET';
    const requestUrl = this.buildProviderRequestUrl(endpoint, inboundConfig.query, since);
    const headers = this.buildSyncHeaders(provider, config, inboundConfig.headers);
    const response = await this.sendProviderRequest(
      requestUrl,
      method,
      headers,
      method === 'GET' ? undefined : this.ensureObjectConfig(inboundConfig.body)
    );

    if (!response.ok) {
      return {
        recordsTotal: 0,
        recordsFailed: 0,
        note: `Inbound pull failed for ${provider}.`,
        errors: [
          {
            provider,
            entityType,
            code: 'INBOUND_PULL_FAILED',
            status: response.status,
          },
        ],
      };
    }

    const remoteRecords = this.extractRemoteRecords(
      response.payload,
      this.readString(inboundConfig.dataPath) || this.readString(syncMapping.dataPath) || undefined
    );
    const fieldMap = this.resolveFieldMap(
      inboundConfig.fieldMap ?? syncMapping.fieldMap,
      'inbound'
    );
    const transformedRecords = remoteRecords.map(record => this.transformRecord(record, fieldMap));
    const applyInbound = inboundConfig.applyToHrms === true || syncMapping.applyInbound === true;

    if (!applyInbound) {
      return {
        recordsTotal: transformedRecords.length,
        recordsFailed: 0,
        note: `Inbound records fetched from ${provider}.`,
        errors: [],
      };
    }

    return this.applyInboundRecords(companyId, entityType, transformedRecords);
  }

  protected async applyInboundRecords(
    companyId: string,
    entityType: string,
    records: Record<string, unknown>[]
  ): Promise<{ recordsTotal: number; recordsFailed: number; note: string; errors: unknown[] }> {
    const errors: unknown[] = [];
    let recordsFailed = 0;

    for (const record of records) {
      try {
        if (entityType === 'employee') {
          await this.upsertInboundEmployee(companyId, record);
        } else if (entityType === 'attendance') {
          await this.upsertInboundAttendance(companyId, record);
        } else if (
          entityType === 'leave' ||
          entityType === 'leave_request' ||
          entityType === 'leave_requests'
        ) {
          await this.upsertInboundLeave(companyId, record);
        } else if (entityType === 'payroll' || entityType === 'payslip') {
          await this.upsertInboundPayroll(companyId, record);
        } else if (entityType === 'project' || entityType === 'projects') {
          await this.upsertInboundProject(companyId, record);
        } else if (entityType === 'timesheet' || entityType === 'timesheets') {
          await this.upsertInboundTimesheet(companyId, record);
        } else {
          throw new BadRequestException(
            `Inbound apply is not supported for entity type "${entityType}"`
          );
        }
      } catch (error) {
        recordsFailed += 1;
        errors.push({
          entityType,
          code: 'INBOUND_APPLY_FAILED',
          error: error instanceof Error ? error.message : String(error),
          record,
        });
      }
    }

    return {
      recordsTotal: records.length,
      recordsFailed,
      note:
        recordsFailed > 0
          ? `Inbound records applied with ${recordsFailed} failure(s).`
          : 'Inbound records applied to HRMS successfully.',
      errors,
    };
  }

  protected async sendProviderRequest(
    endpoint: string,
    method: string,
    headers: Record<string, string>,
    payload?: unknown
  ): Promise<{ ok: boolean; status: number; payload: unknown }> {
    const safeEndpoint = await this.validateOutboundEndpoint(endpoint);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.integrationProbeTimeoutMs);

    try {
      const response = await fetch(safeEndpoint, {
        method,
        headers,
        signal: controller.signal,
        body: ['GET', 'HEAD'].includes(method) ? undefined : JSON.stringify(payload ?? {}),
      });
      return {
        ok: response.ok,
        status: response.status,
        payload: await this.safeParseProviderPayload(response),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  protected async safeParseProviderPayload(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  protected buildSyncHeaders(
    provider: string,
    config: Record<string, unknown>,
    customHeaders: unknown
  ): Record<string, string> {
    const adapter = this.providerAdapters[provider];
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    Object.assign(headers, adapter?.buildAuthHeaders?.(config) || {});
    if (!headers.authorization) {
      Object.assign(headers, this.buildBearerHeaders(config.accessToken, config.apiKey));
    }
    Object.assign(headers, this.normalizeHeaderMap(customHeaders));
    return headers;
  }

  protected normalizeHeaderMap(headers: unknown): Record<string, string> {
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
      return {};
    }

    return Object.entries(headers as Record<string, unknown>).reduce<Record<string, string>>(
      (acc, [key, value]) => {
        if (typeof value === 'string' && value.trim().length > 0) {
          acc[key] = value.trim();
        }
        return acc;
      },
      {}
    );
  }

  protected buildProviderRequestUrl(endpoint: string, query: unknown, since?: Date): string {
    const url = new URL(endpoint);
    if (query && typeof query === 'object' && !Array.isArray(query)) {
      for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    if (since) {
      url.searchParams.set('updatedSince', since.toISOString());
    }
    return url.toString();
  }

  protected extractRemoteRecords(payload: unknown, dataPath?: string): Record<string, unknown>[] {
    const extracted = dataPath ? this.readPathValue(payload, dataPath) : payload;
    if (Array.isArray(extracted)) {
      return extracted.filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry)
      );
    }
    if (extracted && typeof extracted === 'object' && !Array.isArray(extracted)) {
      return [extracted as Record<string, unknown>];
    }
    return [];
  }

  protected resolveFieldMap(
    source: unknown,
    direction: 'inbound' | 'outbound'
  ): Record<string, string> {
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return {};
    }

    return Object.entries(source as Record<string, unknown>).reduce<Record<string, string>>(
      (acc, [key, value]) => {
        if (typeof value === 'string' && value.trim().length > 0) {
          if (direction === 'inbound') {
            acc[key] = value.trim();
          } else {
            acc[key] = value.trim();
          }
        }
        return acc;
      },
      {}
    );
  }

  protected transformRecord(
    record: Record<string, unknown>,
    fieldMap: Record<string, string>
  ): Record<string, unknown> {
    if (Object.keys(fieldMap).length === 0) {
      return record;
    }

    return Object.entries(fieldMap).reduce<Record<string, unknown>>(
      (acc, [sourceKey, targetKey]) => {
        const value = this.readPathValue(record, sourceKey);
        if (value !== undefined) {
          this.writePathValue(acc, targetKey, value);
        }
        return acc;
      },
      {}
    );
  }

  protected readPathValue(payload: unknown, path: string): unknown {
    if (!path) {
      return undefined;
    }
    return path.split('.').reduce<unknown>((current, segment) => {
      if (!current || typeof current !== 'object' || Array.isArray(current)) {
        return undefined;
      }
      return (current as Record<string, unknown>)[segment];
    }, payload);
  }

  protected writePathValue(
    target: Record<string, unknown>,
    path: string,
    value: unknown
  ): Record<string, unknown> {
    const segments = path.split('.').filter(Boolean);
    if (segments.length === 0) {
      return target;
    }

    let cursor: Record<string, unknown> = target;
    for (const segment of segments.slice(0, -1)) {
      const current = cursor[segment];
      if (!current || typeof current !== 'object' || Array.isArray(current)) {
        cursor[segment] = {};
      }
      cursor = cursor[segment] as Record<string, unknown>;
    }

    cursor[segments[segments.length - 1]] = value;
    return target;
  }

  protected readString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const normalized = value.trim();
    return normalized.length > 0 ? normalized : null;
  }

  protected readBoolean(value: unknown): boolean | null {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
    }
    return null;
  }

  protected toDate(value: unknown): Date | null {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value;
    }
    if (typeof value === 'string' || typeof value === 'number') {
      const candidate = new Date(value);
      return Number.isNaN(candidate.getTime()) ? null : candidate;
    }
    return null;
  }

  protected toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      const candidate = Number(value);
      return Number.isFinite(candidate) ? candidate : null;
    }
    return null;
  }

  protected parseEnumValue<T extends string>(
    value: unknown,
    allowed: readonly T[],
    fallback: T
  ): T {
    const normalized = this.readString(value)?.toUpperCase();
    if (!normalized) {
      return fallback;
    }

    return allowed.find(candidate => candidate === normalized) ?? fallback;
  }

  protected parsePayrollCycleType(value: unknown): PayrollCycleType {
    return this.parseEnumValue(value, Object.values(PayrollCycleType), PayrollCycleType.MONTHLY);
  }

  protected parseProjectStatus(value: unknown): ProjectLifecycleStatus {
    return this.parseEnumValue(
      value,
      Object.values(ProjectLifecycleStatus),
      ProjectLifecycleStatus.PLANNED
    );
  }

  protected parseProjectTaskStatus(value: unknown): ProjectTaskStatus {
    return this.parseEnumValue(value, Object.values(ProjectTaskStatus), ProjectTaskStatus.TODO);
  }

  protected parseTimesheetStatus(value: unknown): TimesheetEntryStatus {
    return this.parseEnumValue(
      value,
      Object.values(TimesheetEntryStatus),
      TimesheetEntryStatus.DRAFT
    );
  }

  protected parseTimesheetEntryType(value: unknown): TimesheetEntryType {
    return this.parseEnumValue(
      value,
      Object.values(TimesheetEntryType),
      TimesheetEntryType.PROJECT
    );
  }

  protected normalizeCodeFragment(value: string): string {
    const normalized = value
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase();
    return normalized.length > 0 ? normalized.slice(0, 40) : 'SYNC';
  }

  protected async ensureUniqueCompanyCode(
    delegate: any,
    companyId: string,
    baseCode: string
  ): Promise<string> {
    const normalized = this.normalizeCodeFragment(baseCode);
    for (let suffix = 0; suffix <= Number.MAX_SAFE_INTEGER; suffix += 1) {
      const candidate = suffix === 0 ? normalized : `${normalized}_${suffix}`;
      const existing = await delegate.findFirst({
        where: {
          companyId,
          code: candidate,
        },
        select: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error('Unable to generate a unique company code');
  }

  protected async resolveDepartmentId(companyId: string, record: Record<string, unknown>) {
    const recordDepartment = this.ensureObjectConfig(record.department);
    const directId = this.readString(record.departmentId) || this.readString(recordDepartment.id);
    if (directId) {
      const existing = await this.prisma.department.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.departmentCode) || this.readString(recordDepartment.code);
    if (code) {
      const existing = await this.prisma.department.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const name = this.readString(record.departmentName) || this.readString(recordDepartment.name);
    if (!name && !code) {
      return undefined;
    }

    const existingByName = name
      ? await this.prisma.department.findFirst({
          where: { companyId, name },
          select: { id: true },
        })
      : null;
    if (existingByName) {
      return existingByName.id;
    }

    const departmentCode = await this.ensureUniqueCompanyCode(
      this.prisma.department,
      companyId,
      code || name || 'DEPARTMENT'
    );

    const created = await this.prisma.department.create({
      data: {
        companyId,
        name: name || departmentCode,
        code: departmentCode,
        isActive: true,
      },
      select: { id: true },
    });

    return created.id;
  }

  protected async resolveDesignationId(companyId: string, record: Record<string, unknown>) {
    const recordDesignation = this.ensureObjectConfig(record.designation);
    const directId = this.readString(record.designationId) || this.readString(recordDesignation.id);
    if (directId) {
      const existing = await this.prisma.designation.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.designationCode) || this.readString(recordDesignation.code);
    if (code) {
      const existing = await this.prisma.designation.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const name = this.readString(record.designationName) || this.readString(recordDesignation.name);
    if (!name && !code) {
      return undefined;
    }

    const existingByName = name
      ? await this.prisma.designation.findFirst({
          where: { companyId, name },
          select: { id: true },
        })
      : null;
    if (existingByName) {
      return existingByName.id;
    }

    const designationCode = await this.ensureUniqueCompanyCode(
      this.prisma.designation,
      companyId,
      code || name || 'DESIGNATION'
    );

    const created = await this.prisma.designation.create({
      data: {
        companyId,
        name: name || designationCode,
        code: designationCode,
        isActive: true,
      },
      select: { id: true },
    });

    return created.id;
  }

  protected async resolveLocationId(companyId: string, record: Record<string, unknown>) {
    const recordLocation = this.ensureObjectConfig(record.location);
    const directId = this.readString(record.locationId) || this.readString(recordLocation.id);
    if (directId) {
      const existing = await this.prisma.location.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.locationCode) || this.readString(recordLocation.code);
    if (code) {
      const existing = await this.prisma.location.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const name = this.readString(record.locationName) || this.readString(recordLocation.name);
    if (!name && !code) {
      return undefined;
    }

    const existingByName = name
      ? await this.prisma.location.findFirst({
          where: { companyId, name },
          select: { id: true },
        })
      : null;
    if (existingByName) {
      return existingByName.id;
    }

    const locationCode = await this.ensureUniqueCompanyCode(
      this.prisma.location,
      companyId,
      code || name || 'LOCATION'
    );

    const created = await this.prisma.location.create({
      data: {
        companyId,
        name: name || locationCode,
        code: locationCode,
        timezone:
          this.readString(record.timezone) ||
          this.readString(recordLocation.timezone) ||
          'Asia/Kolkata',
        city: this.readString(record.city) || this.readString(recordLocation.city) || undefined,
        state: this.readString(record.state) || this.readString(recordLocation.state) || undefined,
        country:
          this.readString(record.country) || this.readString(recordLocation.country) || 'India',
        isActive: true,
      },
      select: { id: true },
    });

    return created.id;
  }

  protected async resolveLeaveTypeId(companyId: string, record: Record<string, unknown>) {
    const recordLeaveType = this.ensureObjectConfig(record.leaveType);
    const directId = this.readString(record.leaveTypeId) || this.readString(recordLeaveType.id);
    if (directId) {
      const existing = await this.prisma.leaveType.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.leaveTypeCode) || this.readString(recordLeaveType.code);
    if (code) {
      const existing = await this.prisma.leaveType.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const name = this.readString(record.leaveTypeName) || this.readString(recordLeaveType.name);
    if (!name && !code) {
      const fallback = await this.prisma.leaveType.findFirst({
        where: { companyId, isActive: true },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      return fallback?.id;
    }

    const existingByName = name
      ? await this.prisma.leaveType.findFirst({
          where: { companyId, name },
          select: { id: true },
        })
      : null;
    if (existingByName) {
      return existingByName.id;
    }

    const leaveTypeCode = await this.ensureUniqueCompanyCode(
      this.prisma.leaveType,
      companyId,
      code || name || 'LEAVE'
    );

    const created = await this.prisma.leaveType.create({
      data: {
        companyId,
        name: name || leaveTypeCode,
        code: leaveTypeCode,
        isActive: true,
        isPaid: this.readBoolean(record.isPaid) ?? true,
        annualQuota: this.toNumber(record.annualQuota) ?? 0,
      } as Prisma.LeaveTypeUncheckedCreateInput,
      select: { id: true },
    });

    return created.id;
  }

  protected async resolveProjectId(companyId: string, record: Record<string, unknown>) {
    const recordProject = this.ensureObjectConfig(record.project);
    const directId = this.readString(record.projectId) || this.readString(recordProject.id);
    if (directId) {
      const existing = await this.prisma.project.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.projectCode) || this.readString(recordProject.code);
    if (code) {
      const existing = await this.prisma.project.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const name = this.readString(record.projectName) || this.readString(recordProject.name);
    if (!name && !code) {
      return undefined;
    }

    const existingByName = name
      ? await this.prisma.project.findFirst({
          where: { companyId, name },
          select: { id: true },
        })
      : null;
    if (existingByName) {
      return existingByName.id;
    }

    const projectCode = await this.ensureUniqueCompanyCode(
      this.prisma.project,
      companyId,
      code || name || 'PROJECT'
    );

    const created = await this.prisma.project.create({
      data: {
        companyId,
        code: projectCode,
        name: name || projectCode,
        description:
          this.readString(record.description) ||
          this.readString(recordProject.description) ||
          undefined,
        startDate:
          this.toDate(record.startDate) || this.toDate(recordProject.startDate) || undefined,
        endDate: this.toDate(record.endDate) || this.toDate(recordProject.endDate) || undefined,
        status: this.parseProjectStatus(record.status ?? recordProject.status),
      } as Prisma.ProjectUncheckedCreateInput,
      select: { id: true },
    });

    return created.id;
  }

  protected async resolveProjectTaskId(
    companyId: string,
    projectId: string | undefined,
    record: Record<string, unknown>
  ) {
    const recordTask = this.ensureObjectConfig(record.task);
    const directId = this.readString(record.taskId) || this.readString(recordTask.id);
    if (directId) {
      const existing = await this.prisma.projectTask.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const code = this.readString(record.taskCode) || this.readString(recordTask.code);
    if (code) {
      const existing = await this.prisma.projectTask.findFirst({
        where: {
          companyId,
          ...(projectId ? { projectId } : {}),
          code,
        },
        select: { id: true },
      });
      if (existing) {
        return existing.id;
      }
    }

    const title = this.readString(record.taskTitle) || this.readString(recordTask.title);
    if (!title && !code) {
      return undefined;
    }

    const existingByTitle = title
      ? await this.prisma.projectTask.findFirst({
          where: {
            companyId,
            ...(projectId ? { projectId } : {}),
            title,
          },
          select: { id: true },
        })
      : null;
    if (existingByTitle) {
      return existingByTitle.id;
    }

    if (!projectId) {
      return undefined;
    }

    const taskCode = code
      ? await this.ensureUniqueProjectTaskCode(companyId, projectId, code)
      : undefined;

    const created = await this.prisma.projectTask.create({
      data: {
        companyId,
        projectId,
        title: title || taskCode || 'Imported Task',
        code: taskCode,
        description:
          this.readString(record.description) ||
          this.readString(recordTask.description) ||
          undefined,
        status: this.parseProjectTaskStatus(record.status ?? recordTask.status),
      } as Prisma.ProjectTaskUncheckedCreateInput,
      select: { id: true },
    });

    return created.id;
  }

  protected async ensureUniqueProjectTaskCode(
    companyId: string,
    projectId: string,
    baseCode: string
  ): Promise<string> {
    const normalized = this.normalizeCodeFragment(baseCode);
    for (let suffix = 0; suffix <= Number.MAX_SAFE_INTEGER; suffix += 1) {
      const candidate = suffix === 0 ? normalized : `${normalized}_${suffix}`;
      const existing = await this.prisma.projectTask.findFirst({
        where: {
          companyId,
          projectId,
          code: candidate,
        },
        select: { id: true },
      });

      if (!existing) {
        return candidate;
      }
    }

    throw new Error('Unable to generate a unique project task code');
  }

  protected async resolveEmployeeForSync(companyId: string, record: Record<string, unknown>) {
    const directId = this.readString(record.employeeId) || this.readString(record.id);
    if (directId) {
      const existingById = await this.prisma.employee.findFirst({
        where: { id: directId, companyId },
        select: { id: true },
      });
      if (existingById) {
        return existingById.id;
      }
    }

    const employeeCode = this.readString(record.employeeCode) || this.readString(record.code);
    if (employeeCode) {
      const existingByCode = await this.prisma.employee.findFirst({
        where: { companyId, employeeCode },
        select: { id: true },
      });
      if (existingByCode) {
        return existingByCode.id;
      }
    }

    const workEmail =
      this.readString(record.workEmail) ||
      this.readString(record.email) ||
      this.readString(record.personalEmail);
    if (workEmail) {
      const existingByEmail = await this.prisma.employee.findFirst({
        where: {
          companyId,
          OR: buildEmployeeContactExactClauses(workEmail, [
            'workEmail',
            'personalEmail',
          ]) as Prisma.EmployeeWhereInput[],
        },
        select: { id: true },
      });
      if (existingByEmail) {
        return existingByEmail.id;
      }
    }

    return undefined;
  }

  protected async upsertInboundEmployee(companyId: string, record: Record<string, unknown>) {
    const fullName =
      this.readString(record.fullName) ||
      this.readString(record.displayName) ||
      this.readString(record.name);
    const nameParts = fullName ? fullName.split(/\s+/).filter(Boolean) : [];
    const firstName = this.readString(record.firstName) || nameParts[0] || 'Imported';
    const lastName =
      this.readString(record.lastName) ||
      (nameParts.length > 1 ? nameParts.slice(1).join(' ') : 'Employee');
    const workEmail =
      this.readString(record.workEmail) || this.readString(record.email) || undefined;
    const personalEmail = this.readString(record.personalEmail) || undefined;
    const employeeCode =
      this.readString(record.employeeCode) ||
      this.readString(record.code) ||
      (workEmail ? this.normalizeCodeFragment(workEmail.split('@')[0]) : null) ||
      (this.readString(record.externalId)
        ? this.normalizeCodeFragment(`EMP_${this.readString(record.externalId)}`)
        : null);

    if (!employeeCode && !workEmail) {
      throw new BadRequestException(
        'Inbound employee record must include employeeCode, email, or externalId'
      );
    }

    const existing = await this.prisma.employee.findFirst({
      where: {
        companyId,
        OR: [
          ...(employeeCode ? [{ employeeCode }] : []),
          ...(workEmail
            ? (buildEmployeeContactExactClauses(workEmail, [
                'workEmail',
                'personalEmail',
              ]) as Prisma.EmployeeWhereInput[])
            : []),
          ...(personalEmail
            ? (buildEmployeeContactExactClauses(personalEmail, [
                'personalEmail',
              ]) as Prisma.EmployeeWhereInput[])
            : []),
        ],
      },
    });

    const departmentId = await this.resolveDepartmentId(companyId, record);
    const designationId = await this.resolveDesignationId(companyId, record);
    const locationId = await this.resolveLocationId(companyId, record);

    const employeeData = {
      companyId,
      employeeCode: employeeCode || existing?.employeeCode,
      firstName,
      lastName,
      middleName: this.readString(record.middleName) || undefined,
      workEmail,
      personalEmail,
      mobileWork: this.readString(record.mobileWork) || undefined,
      mobilePersonal:
        this.readString(record.mobilePersonal) || this.readString(record.mobile) || undefined,
      departmentId,
      designationId,
      locationId,
      dateOfJoining: this.toDate(record.dateOfJoining) || this.toDate(record.joinDate) || undefined,
      employmentType: this.readString(record.employmentType)?.toUpperCase() || undefined,
      employmentStatus: this.readString(record.employmentStatus)?.toUpperCase() || undefined,
      isActive: this.readBoolean(record.isActive) ?? true,
    } as Prisma.EmployeeUncheckedCreateInput;

    if (existing) {
      await this.prisma.employee.update({
        where: { id: existing.id },
        data: employeeData,
      });
      return;
    }

    await this.prisma.employee.create({
      data: employeeData,
    });
  }

  protected async upsertInboundAttendance(companyId: string, record: Record<string, unknown>) {
    const employeeId = await this.resolveEmployeeForSync(companyId, record);
    if (!employeeId) {
      throw new NotFoundException('Inbound attendance record references an unknown employee');
    }

    const attendanceDate =
      this.toDate(record.date) ||
      this.toDate(record.workDate) ||
      this.toDate(record.attendanceDate);
    if (!attendanceDate) {
      throw new BadRequestException('Inbound attendance record must include a valid date');
    }

    await this.prisma.attendance.upsert({
      where: {
        employeeId_date: {
          employeeId,
          date: attendanceDate,
        },
      },
      update: {
        checkInTime: this.toDate(record.checkInTime) || undefined,
        checkOutTime: this.toDate(record.checkOutTime) || undefined,
        status: this.readString(record.status)?.toUpperCase() || undefined,
        remarks: this.readString(record.remarks) || undefined,
      } as Prisma.AttendanceUncheckedUpdateInput,
      create: {
        employeeId,
        date: attendanceDate,
        checkInTime: this.toDate(record.checkInTime) || undefined,
        checkOutTime: this.toDate(record.checkOutTime) || undefined,
        status: this.readString(record.status)?.toUpperCase() || 'PRESENT',
        remarks: this.readString(record.remarks) || undefined,
      } as Prisma.AttendanceUncheckedCreateInput,
    });
  }

  protected async upsertInboundLeave(companyId: string, record: Record<string, unknown>) {
    const employeeId = await this.resolveEmployeeForSync(companyId, record);
    if (!employeeId) {
      throw new NotFoundException('Inbound leave record references an unknown employee');
    }

    const leaveTypeId = await this.resolveLeaveTypeId(companyId, record);
    if (!leaveTypeId) {
      throw new NotFoundException('Inbound leave record could not resolve a leave type');
    }

    const fromDate = this.toDate(record.fromDate) || this.toDate(record.startDate);
    const toDate = this.toDate(record.toDate) || this.toDate(record.endDate) || fromDate;
    if (!fromDate || !toDate) {
      throw new BadRequestException('Inbound leave record must include valid fromDate/toDate');
    }

    const totalDays =
      this.toNumber(record.totalDays) ||
      this.toNumber(record.days) ||
      Math.max(1, Math.round((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24)) + 1);

    const existing = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId,
        leaveTypeId,
        fromDate,
        toDate,
      },
      select: { id: true },
    });

    const leaveData = {
      employeeId,
      leaveTypeId,
      fromDate,
      toDate,
      totalDays,
      reason: this.readString(record.reason) || 'Imported from external integration',
      status: this.readString(record.status)?.toUpperCase() || 'PENDING',
      approvedAt: this.toDate(record.approvedAt) || undefined,
    } as Prisma.LeaveRequestUncheckedCreateInput;

    if (existing) {
      await this.prisma.leaveRequest.update({
        where: { id: existing.id },
        data: leaveData,
      });
      return;
    }

    await this.prisma.leaveRequest.create({ data: leaveData });
  }

  protected async upsertInboundPayroll(companyId: string, record: Record<string, unknown>) {
    const payPeriodStart =
      this.toDate(record.payPeriodStart) ||
      this.toDate(record.startDate) ||
      this.toDate(record.periodStart) ||
      this.toDate(record.payDate);
    const payPeriodEnd =
      this.toDate(record.payPeriodEnd) ||
      this.toDate(record.endDate) ||
      this.toDate(record.periodEnd) ||
      payPeriodStart;
    const payDate = this.toDate(record.payDate) || payPeriodEnd || payPeriodStart;

    if (!payPeriodStart || !payPeriodEnd || !payDate) {
      throw new BadRequestException('Inbound payroll record must include pay period dates');
    }

    const cycleType = this.parsePayrollCycleType(record.cycleType);
    await this.prisma.payrollRun.upsert({
      where: {
        companyId_cycleType_payPeriodStart_payPeriodEnd: {
          companyId,
          cycleType,
          payPeriodStart,
          payPeriodEnd,
        },
      },
      update: {
        month: this.toNumber(record.month) || payDate.getUTCMonth() + 1,
        year: this.toNumber(record.year) || payDate.getUTCFullYear(),
        payDate,
        status: this.readString(record.status)?.toUpperCase() || undefined,
        totalEmployees: this.toNumber(record.totalEmployees) || undefined,
        totalGross: this.toNumber(record.totalGross) || undefined,
        totalDeductions: this.toNumber(record.totalDeductions) || undefined,
        totalNet: this.toNumber(record.totalNet) || undefined,
        notes: this.readString(record.notes) || undefined,
      } as Prisma.PayrollRunUncheckedUpdateInput,
      create: {
        companyId,
        cycleType,
        month: this.toNumber(record.month) || payDate.getUTCMonth() + 1,
        year: this.toNumber(record.year) || payDate.getUTCFullYear(),
        payPeriodStart,
        payPeriodEnd,
        payDate,
        status: this.readString(record.status)?.toUpperCase() || 'DRAFT',
        totalEmployees: this.toNumber(record.totalEmployees) || 0,
        totalGross: this.toNumber(record.totalGross) || 0,
        totalDeductions: this.toNumber(record.totalDeductions) || 0,
        totalNet: this.toNumber(record.totalNet) || 0,
        notes: this.readString(record.notes) || undefined,
      } as Prisma.PayrollRunUncheckedCreateInput,
    });
  }

  protected async upsertInboundProject(companyId: string, record: Record<string, unknown>) {
    const name = this.readString(record.name) || this.readString(record.projectName);
    const code =
      this.readString(record.code) ||
      this.readString(record.projectCode) ||
      (name ? this.normalizeCodeFragment(name) : null);
    if (!code && !name) {
      throw new BadRequestException('Inbound project record must include code or name');
    }

    const existing = await this.prisma.project.findFirst({
      where: {
        companyId,
        OR: [...(code ? [{ code }] : []), ...(name ? [{ name }] : [])],
      },
      select: { id: true },
    });

    const projectData = {
      companyId,
      code:
        code ||
        (await this.ensureUniqueCompanyCode(this.prisma.project, companyId, name || 'PROJECT')),
      name: name || code,
      description: this.readString(record.description) || undefined,
      startDate: this.toDate(record.startDate) || undefined,
      endDate: this.toDate(record.endDate) || undefined,
      status: this.parseProjectStatus(record.status),
    } as Prisma.ProjectUncheckedCreateInput;

    if (existing) {
      await this.prisma.project.update({
        where: { id: existing.id },
        data: projectData,
      });
      return;
    }

    await this.prisma.project.create({ data: projectData });
  }

  protected async upsertInboundTimesheet(companyId: string, record: Record<string, unknown>) {
    const employeeId = await this.resolveEmployeeForSync(companyId, record);
    if (!employeeId) {
      throw new NotFoundException('Inbound timesheet record references an unknown employee');
    }

    const workDate =
      this.toDate(record.workDate) || this.toDate(record.date) || this.toDate(record.entryDate);
    if (!workDate) {
      throw new BadRequestException('Inbound timesheet record must include a valid workDate');
    }

    const hours = this.toNumber(record.hours);
    if (hours === null) {
      throw new BadRequestException('Inbound timesheet record must include hours');
    }

    const projectId = await this.resolveProjectId(companyId, record);
    const taskId = await this.resolveProjectTaskId(companyId, projectId, record);

    const existing = await this.prisma.timesheetEntry.findFirst({
      where: {
        companyId,
        employeeId,
        workDate,
        projectId: projectId || null,
        taskId: taskId || null,
      },
      select: { id: true },
    });

    const timesheetData = {
      companyId,
      employeeId,
      projectId,
      taskId,
      workDate,
      hours,
      description: this.readString(record.description) || undefined,
      status: this.parseTimesheetStatus(record.status),
      entryType: this.parseTimesheetEntryType(record.entryType),
      isBillable: this.readBoolean(record.isBillable) ?? true,
    } as Prisma.TimesheetEntryUncheckedCreateInput;

    if (existing) {
      await this.prisma.timesheetEntry.update({
        where: { id: existing.id },
        data: timesheetData,
      });
      return;
    }

    await this.prisma.timesheetEntry.create({ data: timesheetData });
  }
}
