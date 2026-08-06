import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeFilterDto } from './dto/employee-filter.dto';
import { PaginatedResponseDto } from '../../common/dto';
import {
  AccountType,
  AddressType,
  ApprovalWorkflowStatus,
  DataVerificationStatus,
  DocumentType,
  EmployeeChangeRequestSection,
  EmployeeDirectoryVisibility,
  EmployeeLifecycleEventType,
  EmployeeVerificationType,
  Prisma,
  Relationship,
  WebhookEventType,
} from '@prisma/client';
import {
  AnalyzeOrgChartScenarioDto,
  CreateEmployeeLifecycleEventDto,
  EmployeeLifecycleEmployeeUpdateDto,
  CreateOrgChartScenarioDto,
  CreateEmployeeProfileChangeRequestDto,
  EmployeeLifecycleEventFilterDto,
  OrgChartScenarioFilterDto,
  EmployeeProfileChangeRequestFilterDto,
  ReviewEmployeeLifecycleEventDto,
  ReviewEmployeeProfileChangeRequestDto,
  UpdateOrgChartScenarioDto,
  UpdateDirectoryPrivacyDto,
} from './dto';
import { FaceVerificationService } from './face-verification.service';
import { IdentityVerificationService } from './identity-verification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LettersService } from '../letters/letters.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  type EmployeeSearchableContactField,
  buildEmployeeContactContainsClauses,
  buildEmployeeContactExactClauses,
  matchesAnyEmployeeContactSearch,
} from '../../common/utils/employee-contact-search.util';
import { safeSortBy } from '../../common/utils/safe-sort.util';
import PDFDocument from 'pdfkit';

const ORG_CHART_SCENARIO_SORT_FIELDS = ['createdAt', 'updatedAt', 'name'] as const;

// Cap on rows pulled into memory for the birthday / anniversary directory
// widgets before in-memory month filtering, to bound memory/latency on large
// tenants. The default page-size limit stays much smaller than this hard cap.
const DIRECTORY_CELEBRATION_SCAN_CAP = 2000;

type OrgChartEmployeeRecord = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  profilePhoto: string | null;
  reportingManagerId: string | null;
  secondaryManagerId: string | null;
  departmentId: string | null;
  locationId: string | null;
  designation: { name: string } | null;
  department: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
};

type EmployeeCodeClient = {
  company: {
    findUnique: (args: Prisma.CompanyFindUniqueArgs) => Promise<{ code: string } | null>;
  };
  employee: {
    findMany: (args: Prisma.EmployeeFindManyArgs) => Promise<Array<{ employeeCode: string }>>;
  };
};

import { EmployeesCoreService } from './employees-core.service';

export abstract class EmployeeDirectoryService extends EmployeesCoreService {
  private flattenOrgChartRows(
    nodes: Array<{
      id: string;
      firstName?: string | null;
      lastName?: string | null;
      employeeCode?: string | null;
      designation?: { name?: string | null } | null;
      department?: { name?: string | null } | null;
      location?: { name?: string | null } | null;
      children?: unknown[];
    }>,
    depth = 0
  ) {
    const rows: Array<{
      id: string;
      depth: number;
      name: string;
      employeeCode: string;
      designation: string;
      department: string;
      location: string;
    }> = [];

    nodes.forEach(node => {
      const name =
        `${node.firstName || ''} ${node.lastName || ''}`.trim() || node.employeeCode || 'Employee';
      rows.push({
        id: node.id,
        depth,
        name,
        employeeCode: node.employeeCode || '-',
        designation: node.designation?.name || 'Employee',
        department: node.department?.name || 'Unassigned',
        location: node.location?.name || 'Unassigned',
      });

      if (Array.isArray(node.children) && node.children.length > 0) {
        rows.push(...this.flattenOrgChartRows(node.children as typeof nodes, depth + 1));
      }
    });

    return rows;
  }

  private escapeSvg(value: string) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }

  private buildOrgChartSvgBuffer(
    rows: Array<{
      depth: number;
      name: string;
      employeeCode: string;
      designation: string;
      department: string;
      location: string;
    }>,
    title: string,
    summaryLine: string
  ) {
    const maxDepth = rows.reduce((highest, row) => Math.max(highest, row.depth), 0);
    const width = Math.max(1080, 520 + maxDepth * 84);
    const rowHeight = 84;
    const height = Math.max(220, 140 + rows.length * rowHeight);
    const cards = rows
      .map((row, index) => {
        const x = 32 + row.depth * 68;
        const y = 110 + index * rowHeight;
        return [
          `<rect x="${x}" y="${y}" rx="18" ry="18" width="420" height="60" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5" />`,
          `<text x="${x + 18}" y="${y + 14}" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#0F172A">${this.escapeSvg(row.name)}</text>`,
          `<text x="${x + 18}" y="${y + 34}" font-family="Arial, sans-serif" font-size="12" fill="#334155">${this.escapeSvg(`${row.employeeCode} • ${row.designation}`)}</text>`,
          `<text x="${x + 18}" y="${y + 50}" font-family="Arial, sans-serif" font-size="12" fill="#64748B">${this.escapeSvg(`${row.department} • ${row.location}`)}</text>`,
        ].join('');
      })
      .join('');

    const svg = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<rect width="${width}" height="${height}" fill="#F8FAFC" />`,
      `<rect x="24" y="24" width="${width - 48}" height="64" rx="20" ry="20" fill="#0F172A" />`,
      `<text x="48" y="52" font-family="Arial, sans-serif" font-size="24" font-weight="700" fill="#FFFFFF">${this.escapeSvg(title)}</text>`,
      `<text x="48" y="74" font-family="Arial, sans-serif" font-size="13" fill="#CBD5E1">${this.escapeSvg(summaryLine)}</text>`,
      cards,
      `</svg>`,
    ].join('');

    return Buffer.from(svg, 'utf-8');
  }

  private async buildOrgChartPdfBuffer(
    rows: Array<{
      depth: number;
      name: string;
      employeeCode: string;
      designation: string;
      department: string;
      location: string;
    }>,
    title: string,
    summaryLine: string
  ) {
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const pdf = new PDFDocument({ margin: 48, size: 'A4' });

      pdf.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);

      pdf.fontSize(20).fillColor('#0F172A').text(title);
      pdf.moveDown(0.35);
      pdf.fontSize(10).fillColor('#475569').text(summaryLine);
      pdf.moveDown(1);

      rows.forEach(row => {
        pdf
          .fontSize(12)
          .fillColor('#0F172A')
          .text(`${row.name} (${row.employeeCode})`, { indent: row.depth * 18 });
        pdf
          .fontSize(10)
          .fillColor('#475569')
          .text(`${row.designation} • ${row.department} • ${row.location}`, {
            indent: row.depth * 18 + 12,
          });
        pdf.moveDown(0.5);
      });

      pdf.end();
    });
  }

  async getDirectory(companyId: string, search?: string, skills?: string) {
    const skillTerms = this.parseSkillTerms(skills);
    const baseWhere: Prisma.EmployeeWhereInput = {
      companyId,
      isActive: true,
      directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE },
      ...(skillTerms.length > 0 && {
        employeeSkills: {
          some: {
            skill: {
              OR: skillTerms.map(term => ({
                name: { contains: term, mode: 'insensitive' as const },
              })),
            },
          },
        },
      }),
    };
    const matchedSearchIds = search
      ? await this.resolveEmployeeSearchIds(
          baseWhere,
          search,
          [
            { firstName: { contains: search, mode: 'insensitive' as const } },
            { lastName: { contains: search, mode: 'insensitive' as const } },
            { employeeCode: { contains: search, mode: 'insensitive' as const } },
          ],
          ['workEmail', 'mobileWork']
        )
      : null;

    if (search && matchedSearchIds && matchedSearchIds.length === 0) {
      return [];
    }

    const employees = await this.prisma.employee.findMany({
      where: matchedSearchIds === null ? baseWhere : { ...baseWhere, id: { in: matchedSearchIds } },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        profilePhoto: true,
        workEmail: true,
        mobileWork: true,
        dateOfBirth: true,
        dateOfJoining: true,
        showEmailInDirectory: true,
        showPhoneInDirectory: true,
        showBirthdayInDirectory: true,
        showWorkAnniversaryInDirectory: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        location: { select: { id: true, name: true, city: true } },
        reportingManagerId: true,
        reportingManager: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        employeeSkills: {
          select: { skill: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 500,
    });

    return employees.map(employee => ({
      ...employee,
      workEmail: employee.showEmailInDirectory ? employee.workEmail : null,
      mobileWork: employee.showPhoneInDirectory ? employee.mobileWork : null,
      dateOfBirth: employee.showBirthdayInDirectory ? employee.dateOfBirth : null,
      dateOfJoining: employee.showWorkAnniversaryInDirectory ? employee.dateOfJoining : null,
      skills: (employee.employeeSkills || []).map(entry => entry.skill),
    }));
  }

  private buildOrgChartTree(
    employees: Array<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      profilePhoto: string | null;
      reportingManagerId: string | null;
      secondaryManagerId: string | null;
      designation: { name: string } | null;
      department: { id: string; name: string } | null;
      location: { id: string; name: string } | null;
    }>,
    rootEmployeeId?: string,
    includeDottedLines = false
  ) {
    const employeeMap = new Map<string, any>();
    const roots: any[] = [];

    employees.forEach(employee => {
      employeeMap.set(employee.id, {
        ...employee,
        children: [],
        ...(includeDottedLines ? { dottedReports: [] } : {}),
      });
    });

    employees.forEach(employee => {
      const currentNode = employeeMap.get(employee.id);
      if (employee.reportingManagerId && employeeMap.has(employee.reportingManagerId)) {
        employeeMap.get(employee.reportingManagerId).children.push(currentNode);
      } else {
        roots.push(currentNode);
      }
    });

    if (includeDottedLines) {
      employees.forEach(employee => {
        if (employee.secondaryManagerId && employeeMap.has(employee.secondaryManagerId)) {
          const managerNode = employeeMap.get(employee.secondaryManagerId);
          managerNode.dottedReports.push({
            id: employee.id,
            employeeCode: employee.employeeCode,
            firstName: employee.firstName,
            lastName: employee.lastName,
            designation: employee.designation,
            department: employee.department,
            location: employee.location,
          });
        }
      });
    }

    if (rootEmployeeId && employeeMap.has(rootEmployeeId)) {
      return [employeeMap.get(rootEmployeeId)];
    }

    return roots;
  }

  private buildOrgChartMatrix(
    employees: Array<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      reportingManagerId: string | null;
      department: { id: string; name: string } | null;
      location: { id: string; name: string } | null;
    }>
  ) {
    const managerCounts = new Map<string, number>();
    employees.forEach(employee => {
      if (employee.reportingManagerId) {
        managerCounts.set(
          employee.reportingManagerId,
          (managerCounts.get(employee.reportingManagerId) || 0) + 1
        );
      }
    });

    const matrix = new Map<
      string,
      {
        departmentId: string | null;
        departmentName: string;
        totalEmployees: number;
        managers: number;
        locations: Map<
          string,
          { locationId: string | null; locationName: string; employeeCount: number }
        >;
      }
    >();

    employees.forEach(employee => {
      const departmentKey = employee.department?.id || 'UNASSIGNED';
      if (!matrix.has(departmentKey)) {
        matrix.set(departmentKey, {
          departmentId: employee.department?.id || null,
          departmentName: employee.department?.name || 'Unassigned',
          totalEmployees: 0,
          managers: 0,
          locations: new Map(),
        });
      }

      const row = matrix.get(departmentKey)!;
      row.totalEmployees += 1;
      if ((managerCounts.get(employee.id) || 0) > 0) {
        row.managers += 1;
      }

      const locationKey = employee.location?.id || 'UNASSIGNED';
      if (!row.locations.has(locationKey)) {
        row.locations.set(locationKey, {
          locationId: employee.location?.id || null,
          locationName: employee.location?.name || 'Unassigned',
          employeeCount: 0,
        });
      }
      row.locations.get(locationKey)!.employeeCount += 1;
    });

    return Array.from(matrix.values()).map(row => ({
      departmentId: row.departmentId,
      departmentName: row.departmentName,
      totalEmployees: row.totalEmployees,
      managers: row.managers,
      locations: Array.from(row.locations.values()).sort((left, right) =>
        left.locationName.localeCompare(right.locationName)
      ),
    }));
  }

  private buildOrgChartList(
    employees: Array<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      reportingManagerId: string | null;
      secondaryManagerId: string | null;
      designation: { name: string } | null;
      department: { id: string; name: string } | null;
      location: { id: string; name: string } | null;
    }>
  ) {
    const employeeMap = new Map(
      employees.map(employee => [
        employee.id,
        {
          id: employee.id,
          employeeCode: employee.employeeCode,
          firstName: employee.firstName,
          lastName: employee.lastName,
        },
      ])
    );

    return employees
      .map(employee => ({
        id: employee.id,
        employeeCode: employee.employeeCode,
        firstName: employee.firstName,
        lastName: employee.lastName,
        designation: employee.designation,
        department: employee.department,
        location: employee.location,
        reportingManagerId: employee.reportingManagerId,
        reportingManager: employee.reportingManagerId
          ? employeeMap.get(employee.reportingManagerId) || null
          : null,
        secondaryManagerId: employee.secondaryManagerId,
        secondaryManager: employee.secondaryManagerId
          ? employeeMap.get(employee.secondaryManagerId) || null
          : null,
      }))
      .sort((left, right) => left.firstName.localeCompare(right.firstName));
  }

  private async getOrgChartVacancies(
    companyId: string,
    departmentId?: string,
    locationId?: string
  ) {
    const positions = await this.prisma.position.findMany({
      where: {
        companyId,
        isActive: true,
        ...(departmentId ? { departmentId } : {}),
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        code: true,
        title: true,
        departmentId: true,
        locationId: true,
        headcount: true,
        filledCount: true,
        status: true,
        workflowStatus: true,
      },
      orderBy: { title: 'asc' },
    });

    const vacancies = positions
      .map(position => ({
        ...position,
        vacancyCount: Math.max(0, position.headcount - position.filledCount),
      }))
      .filter(position => position.vacancyCount > 0);

    if (vacancies.length === 0) {
      return [];
    }

    const departmentIds = [
      ...new Set(vacancies.map(position => position.departmentId).filter(Boolean) as string[]),
    ];
    const locationIds = [
      ...new Set(vacancies.map(position => position.locationId).filter(Boolean) as string[]),
    ];

    const [departments, locations] = await Promise.all([
      departmentIds.length > 0
        ? this.prisma.department.findMany({
            where: { id: { in: departmentIds } },
            select: { id: true, name: true, code: true },
          })
        : [],
      locationIds.length > 0
        ? this.prisma.location.findMany({
            where: { id: { in: locationIds } },
            select: { id: true, name: true, code: true },
          })
        : [],
    ]);

    const departmentMap = new Map(departments.map(item => [item.id, item]));
    const locationMap = new Map(locations.map(item => [item.id, item]));

    return vacancies.map(position => ({
      ...position,
      department: position.departmentId ? departmentMap.get(position.departmentId) || null : null,
      location: position.locationId ? locationMap.get(position.locationId) || null : null,
    }));
  }

  // Org chart data
  async getOrgChart(
    companyId: string,
    rootEmployeeIdOrOptions?:
      | string
      | {
          rootEmployeeId?: string;
          departmentId?: string;
          locationId?: string;
          viewMode?: 'tree' | 'matrix' | 'list';
          includeVacancies?: boolean;
          includeDottedLines?: boolean;
        },
    maybeOptions?: {
      departmentId?: string;
      locationId?: string;
      viewMode?: 'tree' | 'matrix' | 'list';
      includeVacancies?: boolean;
      includeDottedLines?: boolean;
    }
  ) {
    const options =
      typeof rootEmployeeIdOrOptions === 'string' || rootEmployeeIdOrOptions === undefined
        ? {
            rootEmployeeId: rootEmployeeIdOrOptions,
            ...(maybeOptions || {}),
          }
        : rootEmployeeIdOrOptions;

    const {
      rootEmployeeId,
      departmentId,
      locationId,
      viewMode = 'tree',
      includeVacancies = false,
      includeDottedLines = false,
    } = options;

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        ...(departmentId ? { departmentId } : {}),
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        profilePhoto: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        designation: { select: { name: true } },
        department: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
      },
    });

    const isLegacyMode =
      viewMode === 'tree' &&
      !departmentId &&
      !locationId &&
      !includeVacancies &&
      !includeDottedLines &&
      (typeof rootEmployeeIdOrOptions === 'string' || rootEmployeeIdOrOptions === undefined);

    const vacancies = includeVacancies
      ? await this.getOrgChartVacancies(companyId, departmentId, locationId)
      : [];

    if (viewMode === 'matrix') {
      return {
        viewMode,
        data: this.buildOrgChartMatrix(
          employees.map(employee => ({
            id: employee.id,
            employeeCode: employee.employeeCode,
            firstName: employee.firstName,
            lastName: employee.lastName,
            reportingManagerId: employee.reportingManagerId,
            department: employee.department,
            location: employee.location,
          }))
        ),
        meta: {
          totalEmployees: employees.length,
          filteredBy: { departmentId: departmentId || null, locationId: locationId || null },
        },
        ...(includeVacancies ? { vacancies } : {}),
      };
    }

    if (viewMode === 'list') {
      return {
        viewMode,
        data: this.buildOrgChartList(employees),
        meta: {
          totalEmployees: employees.length,
          filteredBy: { departmentId: departmentId || null, locationId: locationId || null },
        },
        ...(includeVacancies ? { vacancies } : {}),
      };
    }

    const tree = this.buildOrgChartTree(employees, rootEmployeeId, includeDottedLines);
    if (isLegacyMode) {
      return tree;
    }

    return {
      viewMode: 'tree',
      data: tree,
      meta: {
        totalEmployees: employees.length,
        filteredBy: { departmentId: departmentId || null, locationId: locationId || null },
        rootEmployeeId: rootEmployeeId || null,
      },
      ...(includeVacancies ? { vacancies } : {}),
    };
  }

  async exportOrgChart(
    companyId: string,
    options?: {
      rootEmployeeId?: string;
      departmentId?: string;
      locationId?: string;
      includeVacancies?: boolean;
      includeDottedLines?: boolean;
      format?: 'PDF' | 'SVG';
      title?: string;
    }
  ) {
    const format = options?.format || 'PDF';
    const exportTitle = options?.title?.trim() || 'Organization Chart Export';
    const orgChart = await this.getOrgChart(companyId, {
      rootEmployeeId: options?.rootEmployeeId,
      departmentId: options?.departmentId,
      locationId: options?.locationId,
      viewMode: 'tree',
      includeVacancies: options?.includeVacancies,
      includeDottedLines: options?.includeDottedLines,
    });

    const tree =
      Array.isArray(orgChart) || !orgChart || !('data' in orgChart)
        ? (orgChart as any[])
        : (orgChart.data as any[]);
    const rows = this.flattenOrgChartRows(tree);
    const vacancyCount =
      !Array.isArray(orgChart) &&
      orgChart &&
      'vacancies' in orgChart &&
      Array.isArray(orgChart.vacancies)
        ? orgChart.vacancies.length
        : 0;

    const summaryLine = [
      `Generated ${new Date().toISOString()}`,
      `${rows.length} employees`,
      `${vacancyCount} vacancies`,
      options?.departmentId ? `department ${options.departmentId}` : null,
      options?.locationId ? `location ${options.locationId}` : null,
      options?.rootEmployeeId ? `root ${options.rootEmployeeId}` : null,
    ]
      .filter(Boolean)
      .join(' • ');

    const date = new Date().toISOString().split('T')[0];
    if (format === 'SVG') {
      return {
        buffer: this.buildOrgChartSvgBuffer(rows, exportTitle, summaryLine),
        contentType: 'image/svg+xml; charset=utf-8',
        fileName: `org-chart-${date}.svg`,
      };
    }

    return {
      buffer: await this.buildOrgChartPdfBuffer(rows, exportTitle, summaryLine),
      contentType: 'application/pdf',
      fileName: `org-chart-${date}.pdf`,
    };
  }

  async analyzeOrgChartScenario(dto: AnalyzeOrgChartScenarioDto) {
    const employees = await this.prisma.employee.findMany({
      where: { companyId: dto.companyId, isActive: true },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        profilePhoto: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        departmentId: true,
        locationId: true,
        designation: { select: { name: true } },
        department: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
      },
    });

    const employeeMap = new Map(employees.map(employee => [employee.id, { ...employee }]));
    const invalidChanges: Array<{ employeeId: string; reason: string }> = [];

    dto.changes.forEach(change => {
      const target = employeeMap.get(change.employeeId);
      if (!target) {
        invalidChanges.push({ employeeId: change.employeeId, reason: 'Employee not found' });
        return;
      }

      if (change.reportingManagerId && !employeeMap.has(change.reportingManagerId)) {
        invalidChanges.push({
          employeeId: change.employeeId,
          reason: `Reporting manager ${change.reportingManagerId} not found`,
        });
        return;
      }

      if (change.secondaryManagerId && !employeeMap.has(change.secondaryManagerId)) {
        invalidChanges.push({
          employeeId: change.employeeId,
          reason: `Secondary manager ${change.secondaryManagerId} not found`,
        });
        return;
      }

      if (change.reportingManagerId !== undefined) {
        target.reportingManagerId = change.reportingManagerId;
      }

      if (change.secondaryManagerId !== undefined) {
        target.secondaryManagerId = change.secondaryManagerId;
      }

      if (change.departmentId !== undefined) {
        target.departmentId = change.departmentId;
      }

      if (change.locationId !== undefined) {
        target.locationId = change.locationId;
      }
    });

    const adjustedEmployees = Array.from(employeeMap.values()) as OrgChartEmployeeRecord[];
    const tree = this.buildOrgChartTree(
      adjustedEmployees,
      undefined,
      dto.includeDottedLines !== false
    );
    const matrix = this.buildOrgChartMatrix(adjustedEmployees);
    const list = this.buildOrgChartList(adjustedEmployees);

    return {
      summary: {
        totalEmployees: adjustedEmployees.length,
        requestedChanges: dto.changes.length,
        appliedChanges: dto.changes.length - invalidChanges.length,
        invalidChanges,
      },
      tree,
      matrix,
      list,
    };
  }

  async createOrgChartScenario(dto: CreateOrgChartScenarioDto, createdByEmployeeId?: string) {
    const analysis = await this.analyzeOrgChartScenario({
      companyId: dto.companyId,
      changes: dto.changes,
      includeDottedLines: true,
    });

    const scenario = await this.prisma.orgChartScenario.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        description: dto.description?.trim(),
        changes: this.toJsonValue(dto.changes) ?? Prisma.JsonNull,
        createdByEmployeeId,
      },
    });

    return { scenario, analysis };
  }

  async listOrgChartScenarios(filterDto: OrgChartScenarioFilterDto) {
    const {
      companyId,
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = filterDto;
    const skip = (page - 1) * limit;

    const where = {
      companyId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { description: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [scenarios, total] = await Promise.all([
      this.prisma.orgChartScenario.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, ORG_CHART_SCENARIO_SORT_FIELDS, 'createdAt', sortOrder),
      }),
      this.prisma.orgChartScenario.count({ where }),
    ]);

    const creatorIds = [
      ...new Set(
        scenarios.map(scenario => scenario.createdByEmployeeId).filter(Boolean) as string[]
      ),
    ];
    const creators =
      creatorIds.length > 0
        ? await this.prisma.employee.findMany({
            where: { id: { in: creatorIds } },
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          })
        : [];
    const creatorMap = new Map(creators.map(creator => [creator.id, creator]));

    const enriched = scenarios.map(scenario => ({
      ...scenario,
      createdBy: scenario.createdByEmployeeId
        ? creatorMap.get(scenario.createdByEmployeeId) || null
        : null,
      changeCount: Array.isArray(scenario.changes) ? scenario.changes.length : 0,
    }));

    return new PaginatedResponseDto(enriched, total, page, limit);
  }

  async getOrgChartScenario(id: string) {
    const scenario = await this.prisma.orgChartScenario.findUnique({ where: { id } });
    if (!scenario) {
      throw new NotFoundException('Org chart scenario not found');
    }
    return scenario;
  }

  async updateOrgChartScenario(id: string, dto: UpdateOrgChartScenarioDto) {
    const scenario = await this.prisma.orgChartScenario.findUnique({ where: { id } });
    if (!scenario) {
      throw new NotFoundException('Org chart scenario not found');
    }

    return this.prisma.orgChartScenario.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.changes !== undefined
          ? { changes: this.toJsonValue(dto.changes) ?? Prisma.JsonNull }
          : {}),
      },
    });
  }

  async deleteOrgChartScenario(id: string) {
    const scenario = await this.prisma.orgChartScenario.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!scenario) {
      throw new NotFoundException('Org chart scenario not found');
    }
    await this.prisma.orgChartScenario.delete({ where: { id } });
    return { message: 'Org chart scenario deleted successfully' };
  }

  // Get reportees of a manager
  async getReportees(managerId: string, direct = true, options?: { canViewPrivate?: boolean }) {
    // Non-privileged callers only see directory-visible reportees (PRIVATE
    // profiles are excluded), mirroring getDirectory. Privileged/self callers
    // (canViewPrivate) see the full set.
    const visibilityFilter: Prisma.EmployeeWhereInput =
      options?.canViewPrivate === false
        ? { directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE } }
        : {};

    if (direct) {
      return this.prisma.employee.findMany({
        where: { reportingManagerId: managerId, isActive: true, ...visibilityFilter },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          profilePhoto: true,
          designation: { select: { name: true } },
          department: { select: { name: true } },
        },
      });
    }

    // Get all reportees iteratively (BFS) with batched queries. A visited set
    // guards against cyclic reporting lines (A->B->A) that would otherwise recurse
    // until the call stack overflows, and batching avoids per-node N+1 queries.
    const allReporteeIds: string[] = [];
    const visited = new Set<string>([managerId]);
    let frontier = [managerId];

    while (frontier.length > 0) {
      const reportees = await this.prisma.employee.findMany({
        where: { reportingManagerId: { in: frontier }, isActive: true },
        select: { id: true },
      });

      const nextFrontier: string[] = [];
      for (const reportee of reportees) {
        if (visited.has(reportee.id)) {
          continue;
        }
        visited.add(reportee.id);
        allReporteeIds.push(reportee.id);
        nextFrontier.push(reportee.id);
      }
      frontier = nextFrontier;
    }

    return this.prisma.employee.findMany({
      where: { id: { in: allReporteeIds }, ...visibilityFilter },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        profilePhoto: true,
        designation: { select: { name: true } },
        department: { select: { name: true } },
        reportingManager: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  // Add/update employee address

  async getHeadcountStats(companyId: string) {
    const recentWindow = new Date();
    recentWindow.setDate(recentWindow.getDate() - 30);

    const [
      total,
      active,
      probation,
      noticePeriod,
      byDepartment,
      byLocation,
      byEmploymentType,
      recentEmployees,
      recentApprovedLeaves,
      recentAttendance,
      recentProfileUpdates,
    ] = await Promise.all([
      this.prisma.employee.count({ where: { companyId } }),
      this.prisma.employee.count({
        where: { companyId, isActive: true, employmentStatus: 'ACTIVE' },
      }),
      this.prisma.employee.count({
        where: { companyId, isActive: true, employmentStatus: 'PROBATION' },
      }),
      this.prisma.employee.count({
        where: { companyId, isActive: true, employmentStatus: 'NOTICE_PERIOD' },
      }),
      this.prisma.employee.groupBy({
        by: ['departmentId'],
        where: { companyId, isActive: true },
        _count: true,
      }),
      this.prisma.employee.groupBy({
        by: ['locationId'],
        where: { companyId, isActive: true },
        _count: true,
      }),
      this.prisma.employee.groupBy({
        by: ['employmentType'],
        where: { companyId, isActive: true },
        _count: true,
      }),
      this.prisma.employee.findMany({
        where: {
          companyId,
          createdAt: { gte: recentWindow },
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          createdAt: true,
          department: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          approvedAt: { not: null, gte: recentWindow },
          employee: { companyId },
        },
        select: {
          id: true,
          approvedAt: true,
          employee: {
            select: {
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
        },
        orderBy: { approvedAt: 'desc' },
        take: 20,
      }),
      this.prisma.attendance.findMany({
        where: {
          createdAt: { gte: recentWindow },
          employee: { companyId },
          checkInTime: { not: null },
        },
        select: {
          id: true,
          createdAt: true,
          employee: {
            select: {
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.employee.findMany({
        where: {
          companyId,
          updatedAt: { gte: recentWindow },
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          createdAt: true,
          updatedAt: true,
          department: { select: { name: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
    ]);

    const departmentIds = byDepartment
      .map(entry => entry.departmentId)
      .filter((departmentId): departmentId is string => Boolean(departmentId));

    const departments = departmentIds.length
      ? await this.prisma.department.findMany({
          where: { id: { in: departmentIds } },
          select: { id: true, name: true },
        })
      : [];

    const departmentMap = new Map(departments.map(department => [department.id, department.name]));
    const departmentDistribution = byDepartment
      .map(entry => ({
        departmentId: entry.departmentId,
        name: entry.departmentId
          ? departmentMap.get(entry.departmentId) || 'Unknown'
          : 'Unassigned',
        count: entry._count,
      }))
      .sort((a, b) => b.count - a.count);

    type ActivityItem = {
      id: string;
      action: string;
      name: string;
      dept: string;
      timestamp: Date;
      type: string;
    };

    const recentActivity: ActivityItem[] = [
      ...recentEmployees.map(employee => ({
        id: `employee-${employee.id}`,
        action: 'New employee joined',
        name: `${employee.firstName} ${employee.lastName}`.trim(),
        dept: employee.department?.name || 'Unassigned',
        timestamp: employee.createdAt,
        type: 'EMPLOYEE_CREATED',
      })),
      ...recentApprovedLeaves
        .filter(leave => Boolean(leave.approvedAt))
        .map(leave => ({
          id: `leave-${leave.id}`,
          action: 'Leave approved',
          name: `${leave.employee.firstName} ${leave.employee.lastName}`.trim(),
          dept: leave.employee.department?.name || 'Unassigned',
          timestamp: leave.approvedAt as Date,
          type: 'LEAVE_APPROVED',
        })),
      ...recentAttendance.map(attendance => ({
        id: `attendance-${attendance.id}`,
        action: 'Attendance marked',
        name: `${attendance.employee.firstName} ${attendance.employee.lastName}`.trim(),
        dept: attendance.employee.department?.name || 'Unassigned',
        timestamp: attendance.createdAt,
        type: 'ATTENDANCE_MARKED',
      })),
      ...recentProfileUpdates
        .filter(employee => employee.updatedAt.getTime() - employee.createdAt.getTime() > 60_000)
        .map(employee => ({
          id: `employee-update-${employee.id}`,
          action: 'Profile updated',
          name: `${employee.firstName} ${employee.lastName}`.trim(),
          dept: employee.department?.name || 'Unassigned',
          timestamp: employee.updatedAt,
          type: 'EMPLOYEE_UPDATED',
        })),
    ]
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, 12)
      .map(item => ({
        ...item,
        name: item.name || 'Unknown Employee',
      }));

    return {
      total,
      active,
      probation,
      noticePeriod,
      byDepartment,
      byLocation,
      byEmploymentType,
      departmentDistribution,
      recentActivity: recentActivity.map(item => ({
        id: item.id,
        action: item.action,
        name: item.name,
        dept: item.dept,
        timestamp: item.timestamp.toISOString(),
        type: item.type,
      })),
    };
  }

  async updateDirectoryPrivacy(employeeId: string, data: UpdateDirectoryPrivacyDto) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return this.prisma.employee.update({
      where: { id: employeeId },
      data,
      select: {
        id: true,
        employeeCode: true,
        directoryVisibility: true,
        showEmailInDirectory: true,
        showPhoneInDirectory: true,
        showBirthdayInDirectory: true,
        showWorkAnniversaryInDirectory: true,
      },
    });
  }

  async getBirthdays(companyId: string, month?: number, limit = 50) {
    const targetMonth = month || new Date().getMonth() + 1;

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        dateOfBirth: { not: null },
        showBirthdayInDirectory: true,
        directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE },
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        dateOfBirth: true,
        profilePhoto: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
      },
      // Month cannot be pushed to the DB cheaply via Prisma, but the scan must
      // still be bounded so a large tenant cannot pull every employee row into
      // memory on each directory-widget request.
      orderBy: [{ dateOfBirth: 'asc' }, { id: 'asc' }],
      take: DIRECTORY_CELEBRATION_SCAN_CAP,
    });

    return employees
      .filter(employee => {
        if (!employee.dateOfBirth) return false;
        return employee.dateOfBirth.getMonth() + 1 === targetMonth;
      })
      .sort((a, b) => a.dateOfBirth!.getDate() - b.dateOfBirth!.getDate())
      .slice(0, Math.max(1, limit))
      .map(employee => ({
        ...employee,
        age: this.calculateAge(employee.dateOfBirth),
      }));
  }

  async getWorkAnniversaries(companyId: string, month?: number, limit = 50) {
    const targetMonth = month || new Date().getMonth() + 1;

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        dateOfJoining: { not: null },
        showWorkAnniversaryInDirectory: true,
        directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE },
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        dateOfJoining: true,
        profilePhoto: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
      },
      // Month cannot be pushed to the DB cheaply via Prisma, but the scan must
      // still be bounded so a large tenant cannot pull every employee row into
      // memory on each directory-widget request.
      orderBy: [{ dateOfJoining: 'asc' }, { id: 'asc' }],
      take: DIRECTORY_CELEBRATION_SCAN_CAP,
    });

    return employees
      .filter(employee => {
        if (!employee.dateOfJoining) return false;
        return employee.dateOfJoining.getMonth() + 1 === targetMonth;
      })
      .sort((a, b) => a.dateOfJoining!.getDate() - b.dateOfJoining!.getDate())
      .slice(0, Math.max(1, limit))
      .map(employee => ({
        ...employee,
        yearsOfService: this.calculateYearsOfService(employee.dateOfJoining),
      }));
  }

  async getNewJoinees(companyId: string, days = 30, limit = 50) {
    const windowStart = new Date();
    windowStart.setDate(windowStart.getDate() - Math.max(1, days));

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        dateOfJoining: { gte: windowStart },
        directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE },
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        dateOfJoining: true,
        profilePhoto: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        workEmail: true,
        mobileWork: true,
        showEmailInDirectory: true,
        showPhoneInDirectory: true,
      },
      orderBy: { dateOfJoining: 'desc' },
      take: Math.max(1, limit),
    });

    return employees.map(employee => ({
      ...employee,
      workEmail: employee.showEmailInDirectory ? employee.workEmail : null,
      mobileWork: employee.showPhoneInDirectory ? employee.mobileWork : null,
      tenureDays: this.getTenureDays(employee.dateOfJoining),
    }));
  }

  async whoIsWhoLookup(companyId: string, query: string) {
    const keyword = query.trim();
    if (!keyword) {
      throw new BadRequestException('Lookup query is required');
    }

    const employee = await this.prisma.employee.findFirst({
      where: {
        companyId,
        isActive: true,
        directoryVisibility: { not: EmployeeDirectoryVisibility.PRIVATE },
        OR: [
          { employeeCode: { equals: keyword, mode: 'insensitive' } },
          ...buildEmployeeContactExactClauses(keyword, ['workEmail', 'mobileWork']),
          { firstName: { contains: keyword, mode: 'insensitive' } },
          { lastName: { contains: keyword, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        profilePhoto: true,
        workEmail: true,
        mobileWork: true,
        dateOfJoining: true,
        showEmailInDirectory: true,
        showPhoneInDirectory: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        location: { select: { id: true, name: true, city: true } },
        reportingManager: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: [{ employeeCode: 'asc' }],
    });

    if (!employee) {
      throw new NotFoundException('Employee not found in directory');
    }

    return {
      ...employee,
      workEmail: employee.showEmailInDirectory ? employee.workEmail : null,
      mobileWork: employee.showPhoneInDirectory ? employee.mobileWork : null,
      tenureDays: this.getTenureDays(employee.dateOfJoining),
    };
  }
}
