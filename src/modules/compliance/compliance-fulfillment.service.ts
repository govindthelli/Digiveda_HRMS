import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BreachIncidentStatus,
  ComplianceArea,
  ComplianceFrequency,
  ComplianceRequirementStatus,
  ConsentStatus,
  ConsentType,
  DataRequestStatus,
  DataRequestType,
  DocumentCategory,
  InternalAuditSeverity,
  InternalAuditStatus,
  Prisma,
  PrivacyAssessmentStatus,
  PrivacyRiskLevel,
  StatutoryFilingStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { FileType, SignedFileAccessContext } from '../file-upload/interfaces/file-upload.interface';
import { NotificationsService } from '../notifications/notifications.service';
import {
  COMPLIANCE_AUDIT_CHECKLIST_STATUSES,
  COMPLIANCE_AUDIT_FINDING_STATUSES,
  COMPLIANCE_CORRECTIVE_ACTION_STATUSES,
  CompleteStatutoryComplianceRequirementDto,
  ComplianceAuditChecklistItemDto,
  ComplianceAuditFindingDto,
  ComplianceCorrectiveActionDto,
  ComplianceFiltersDto,
  CreateConsentRecordDto,
  CreateDataBreachIncidentDto,
  CreateDataSubjectRequestDto,
  CreateInternalAuditDto,
  CreatePrivacyImpactAssessmentDto,
  CreateStatutoryComplianceRequirementDto,
  InternalAuditReportFiltersDto,
  NotifyDataBreachIncidentDto,
  SendStatutoryReminderDto,
  UpdateConsentRecordDto,
  UpdateDataBreachIncidentDto,
  UpdateDataSubjectRequestDto,
  UpdateInternalAuditDto,
  UpdatePrivacyImpactAssessmentDto,
  UpdateStatutoryComplianceRequirementDto,
} from './dto';

const COMPLIANCE_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER']);
const STATUTORY_ADMIN_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'FINANCE_ADMIN',
]);

type ComplianceActorContext = {
  userId?: string;
  employeeId?: string;
  companyId?: string;
  roleCode?: string;
  sessionId?: string;
};

type SecureArtifact = {
  filePath: string | null;
  downloadUrl: string | null;
};

import { ComplianceCoreService } from './compliance-core.service';

@Injectable()
export abstract class ComplianceFulfillmentService extends ComplianceCoreService {
  async sendStatutoryReminder(
    id: string,
    dto: SendStatutoryReminderDto | undefined,
    ctx: ComplianceActorContext
  ) {
    this.assertStatutoryAdmin(ctx);
    const requirement = await this.ensureStatutoryRequirementExists(id, ctx);
    const dispatch = await this.dispatchStatutoryReminder(requirement, dto);
    await this.prisma.statutoryComplianceRequirement.update({
      where: { id },
      data: { lastReminderSentAt: new Date() },
    });

    return {
      requirementId: id,
      dispatch,
    };
  }

  async sendDueStatutoryReminders(daysAhead = 30) {
    await this.refreshOverdueRequirements();
    const today = this.startOfDay(new Date());
    const limitDate = new Date(today);
    limitDate.setDate(limitDate.getDate() + Math.max(0, Math.min(365, daysAhead)));

    const candidates = await this.prisma.statutoryComplianceRequirement.findMany({
      where: {
        status: {
          in: [
            ComplianceRequirementStatus.PENDING,
            ComplianceRequirementStatus.IN_PROGRESS,
            ComplianceRequirementStatus.OVERDUE,
          ],
        },
        dueDate: { lte: limitDate },
        OR: [{ lastReminderSentAt: null }, { lastReminderSentAt: { lt: today } }],
      },
      orderBy: { dueDate: 'asc' },
    });

    let remindersSent = 0;
    const failed: Array<{ requirementId: string; error: string }> = [];

    for (const requirement of candidates) {
      const deadline = new Date(today);
      deadline.setDate(deadline.getDate() + requirement.reminderDaysBefore);
      if (
        requirement.dueDate > deadline &&
        requirement.status !== ComplianceRequirementStatus.OVERDUE
      ) {
        continue;
      }

      try {
        await this.dispatchStatutoryReminder(requirement);
        await this.prisma.statutoryComplianceRequirement.update({
          where: { id: requirement.id },
          data: { lastReminderSentAt: new Date() },
        });
        remindersSent += 1;
      } catch (error) {
        failed.push({
          requirementId: requirement.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      totalCandidates: candidates.length,
      remindersSent,
      remindersFailed: failed.length,
      failed,
    };
  }

  async getStatutoryCalendar(
    params: { companyId?: string; month?: number; year?: number },
    ctx: ComplianceActorContext
  ) {
    this.assertStatutoryAdmin(ctx);
    await this.refreshOverdueRequirements();
    const companyId = this.resolveCompanyScope(params.companyId, ctx);
    const dateWindow = this.resolveCalendarWindow(params.month, params.year);

    const [requirements, filings] = await Promise.all([
      this.prisma.statutoryComplianceRequirement.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          dueDate: {
            gte: dateWindow.start,
            lte: dateWindow.end,
          },
        },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.payrollStatutoryFiling.findMany({
        where: {
          dueDate: {
            not: null,
            gte: dateWindow.start,
            lte: dateWindow.end,
          },
          ...(companyId ? { payrollRun: { companyId } } : {}),
        },
        include: {
          payrollRun: {
            select: {
              companyId: true,
              month: true,
              year: true,
            },
          },
        },
        orderBy: { dueDate: 'asc' },
      }),
    ]);

    const requirementEntries = requirements.map(item => ({
      source: 'STATUTORY_REQUIREMENT',
      id: item.id,
      companyId: item.companyId,
      code: item.complianceCode,
      title: item.title,
      area: item.area,
      status: item.status,
      dueDate: item.dueDate,
      referenceNumber: item.referenceNumber,
      documentCount: this.readStringArray(item.documentUrls).length,
      remarks: item.remarks,
    }));

    const filingEntries = filings.map(item => ({
      source: 'PAYROLL_STATUTORY_FILING',
      id: item.id,
      companyId: item.payrollRun.companyId,
      code: item.filingType,
      title: `${item.filingType} - ${item.filingMonth}/${item.filingYear}`,
      area: ComplianceArea.PF_ESI_COMPLIANCE,
      status: item.filingStatus,
      dueDate: item.dueDate,
      referenceNumber: item.referenceNumber,
      documentCount: item.fileUrl ? 1 : 0,
      remarks: item.remarks,
    }));

    const calendar = [...requirementEntries, ...filingEntries].sort((a, b) => {
      const aTime = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

    return {
      window: dateWindow,
      totalEntries: calendar.length,
      entries: calendar,
    };
  }

  async getStatutoryDueTracking(companyId: string | undefined, ctx: ComplianceActorContext) {
    this.assertStatutoryAdmin(ctx);
    await this.refreshOverdueRequirements();
    const resolvedCompanyId = this.resolveCompanyScope(companyId, ctx);
    const today = this.startOfDay(new Date());
    const sevenDaysOut = new Date(today);
    sevenDaysOut.setDate(sevenDaysOut.getDate() + 7);

    const requirementWhere: Prisma.StatutoryComplianceRequirementWhereInput = {
      ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
    };

    const [
      total,
      pending,
      inProgress,
      overdue,
      completed,
      dueIn7Days,
      filingPending,
      filingOverdue,
    ] = await Promise.all([
      this.prisma.statutoryComplianceRequirement.count({ where: requirementWhere }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...requirementWhere, status: ComplianceRequirementStatus.PENDING },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...requirementWhere, status: ComplianceRequirementStatus.IN_PROGRESS },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...requirementWhere, status: ComplianceRequirementStatus.OVERDUE },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...requirementWhere, status: ComplianceRequirementStatus.COMPLETED },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: {
          ...requirementWhere,
          status: {
            in: [
              ComplianceRequirementStatus.PENDING,
              ComplianceRequirementStatus.IN_PROGRESS,
              ComplianceRequirementStatus.OVERDUE,
            ],
          },
          dueDate: {
            gte: today,
            lte: sevenDaysOut,
          },
        },
      }),
      this.prisma.payrollStatutoryFiling.count({
        where: {
          filingStatus: { in: [StatutoryFilingStatus.DRAFT, StatutoryFilingStatus.GENERATED] },
          ...(resolvedCompanyId ? { payrollRun: { companyId: resolvedCompanyId } } : {}),
        },
      }),
      this.prisma.payrollStatutoryFiling.count({
        where: {
          filingStatus: { in: [StatutoryFilingStatus.DRAFT, StatutoryFilingStatus.GENERATED] },
          dueDate: { lt: today },
          ...(resolvedCompanyId ? { payrollRun: { companyId: resolvedCompanyId } } : {}),
        },
      }),
    ]);

    return {
      totalRequirements: total,
      pendingRequirements: pending,
      inProgressRequirements: inProgress,
      overdueRequirements: overdue,
      completedRequirements: completed,
      requirementsDueIn7Days: dueIn7Days,
      pendingPayrollFilings: filingPending,
      overduePayrollFilings: filingOverdue,
    };
  }

  async getStatutoryDocumentRepository(
    companyId: string | undefined,
    ctx: ComplianceActorContext,
    pagination: { skip?: number | string; take?: number | string } = {}
  ) {
    this.assertStatutoryAdmin(ctx);
    const resolvedCompanyId = this.resolveCompanyScope(companyId, ctx);
    // Least-privilege: a FINANCE_ADMIN whose only statutory mandate is payroll
    // filings must not receive signed download URLs for HR/legal-owned statutory
    // requirement documents (which can bind employee PII via ownerEmployeeId) or
    // general compliance-vault documents. Restrict such actors to payroll filings
    // and skip fetching/signing the non-payroll sources entirely. Actors who also
    // hold a compliance/HR/super-admin role keep full repository visibility.
    const payrollFilingsOnly = this.isFinanceOnlyStatutoryActor(ctx);
    const [requirements, filings, complianceDocuments] = await Promise.all([
      payrollFilingsOnly
        ? Promise.resolve([])
        : this.prisma.statutoryComplianceRequirement.findMany({
            where: {
              ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
            },
            orderBy: { updatedAt: 'desc' },
          }),
      this.prisma.payrollStatutoryFiling.findMany({
        where: {
          fileUrl: { not: null },
          ...(resolvedCompanyId ? { payrollRun: { companyId: resolvedCompanyId } } : {}),
        },
        include: {
          payrollRun: {
            select: {
              companyId: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      payrollFilingsOnly
        ? Promise.resolve([])
        : this.prisma.document.findMany({
            where: {
              category: DocumentCategory.COMPLIANCE,
              ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
            },
            select: {
              id: true,
              companyId: true,
              title: true,
              fileUrl: true,
              updatedAt: true,
              fileName: true,
            },
            orderBy: { updatedAt: 'desc' },
          }),
    ]);

    // Assemble the (unsigned) artifact descriptors first. Signed-URL generation
    // (a storage round-trip per artifact via resolveSecureArtifact) is deferred
    // until after sorting + pagination so we only sign the page the caller asked
    // for, rather than every artifact across all three sources up front.
    const descriptors: Array<{
      source: string;
      sourceId: string;
      companyId: string | null;
      title: string;
      artifactPath: string | null | undefined;
      referenceNumber: string | null;
      uploadedAt: Date;
      fileName: string;
    }> = [
      ...requirements.flatMap(item =>
        this.readStringArray(item.documentUrls).map((path, index) => ({
          source: 'STATUTORY_REQUIREMENT',
          sourceId: item.id,
          companyId: item.companyId,
          title: item.title,
          artifactPath: path,
          referenceNumber: item.referenceNumber,
          uploadedAt: item.updatedAt,
          fileName: `${this.slugify(item.complianceCode || item.title)}-${index + 1}`,
        }))
      ),
      ...filings.map(item => ({
        source: 'PAYROLL_STATUTORY_FILING',
        sourceId: item.id,
        companyId: item.payrollRun.companyId,
        title: item.filingType,
        artifactPath: item.fileUrl,
        referenceNumber: item.referenceNumber,
        uploadedAt: item.updatedAt,
        fileName: item.filingType,
      })),
      ...complianceDocuments.map(item => ({
        source: 'DOCUMENT_VAULT_COMPLIANCE',
        sourceId: item.id,
        companyId: item.companyId,
        title: item.title,
        artifactPath: item.fileUrl,
        referenceNumber: null,
        uploadedAt: item.updatedAt,
        fileName: item.fileName,
      })),
    ].sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    const total = descriptors.length;
    const skip = this.normalizeRepositorySkip(pagination.skip);
    const take = this.normalizeRepositoryTake(pagination.take);
    const pageDescriptors =
      take === undefined ? descriptors.slice(skip) : descriptors.slice(skip, skip + take);

    const documents = (
      await Promise.all(
        pageDescriptors.map(async descriptor => {
          const secure = await this.resolveSecureArtifact(descriptor.artifactPath, ctx);
          const { artifactPath: _artifactPath, ...rest } = descriptor;
          return {
            ...rest,
            filePath: secure.filePath,
            fileUrl: secure.downloadUrl,
            downloadUrl: secure.downloadUrl,
          };
        })
      )
    ).filter(item => item.downloadUrl);

    return {
      total,
      skip,
      take,
      documents,
    };
  }

  private normalizeRepositorySkip(value: number | string | undefined): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
  }

  private normalizeRepositoryTake(value: number | string | undefined): number | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return undefined;
    }
    // Cap the page size so a single request can never fan out an unbounded
    // number of signed-URL/storage round-trips.
    return Math.min(Math.trunc(parsed), 200);
  }

  async createInternalAudit(dto: CreateInternalAuditDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    if (dto.ownerId) {
      await this.assertEmployeeInCompany(dto.ownerId, companyId);
    }

    const normalized = await this.normalizeInternalAuditPayload(dto, companyId);
    return this.hydrateInternalAudit(
      await this.prisma.internalComplianceAudit.create({
        data: {
          companyId,
          auditCode: dto.auditCode,
          title: dto.title,
          scope: dto.scope,
          status: dto.status ?? InternalAuditStatus.PLANNED,
          severity: dto.severity ?? InternalAuditSeverity.MEDIUM,
          scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
          ownerId: dto.ownerId,
          findingsSummary: dto.findingsSummary || normalized.generatedSummary,
          checklistItems: this.toJsonValue(normalized.checklistItems),
          findings: this.toJsonValue(normalized.findings),
          correctiveActions: this.toJsonValue(normalized.correctiveActions),
          actionItems: this.toJsonValue(normalized.actionItems),
          evidenceUrls: this.toJsonValue(normalized.evidenceUrls),
        },
        include: {
          company: { select: { id: true, name: true, code: true } },
          owner: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      })
    );
  }

  async listInternalAudits(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.resolveCompanyScope(filters.companyId, ctx);

    const audits = await this.prisma.internalComplianceAudit.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        ...(filters.auditStatus ? { status: filters.auditStatus } : {}),
      },
      include: {
        company: { select: { id: true, name: true, code: true } },
        owner: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: [{ scheduledDate: 'desc' }, { createdAt: 'desc' }],
    });

    return audits.map(item => this.hydrateInternalAudit(item));
  }

  async updateInternalAudit(id: string, dto: UpdateInternalAuditDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    const existing = await this.ensureInternalAuditExists(id, ctx);
    if (dto.ownerId) {
      await this.assertEmployeeInCompany(dto.ownerId, companyId);
    }

    const normalized = await this.normalizeInternalAuditPayload(dto, companyId);
    const status = dto.status ?? existing.status;

    return this.hydrateInternalAudit(
      await this.prisma.internalComplianceAudit.update({
        where: { id },
        data: {
          title: dto.title,
          scope: dto.scope,
          status,
          severity: dto.severity,
          scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
          ownerId: dto.ownerId,
          findingsSummary:
            dto.findingsSummary || normalized.generatedSummary || existing.findingsSummary,
          checklistItems:
            dto.checklistItems !== undefined
              ? this.toJsonValue(normalized.checklistItems)
              : undefined,
          findings: dto.findings !== undefined ? this.toJsonValue(normalized.findings) : undefined,
          correctiveActions:
            dto.correctiveActions !== undefined
              ? this.toJsonValue(normalized.correctiveActions)
              : undefined,
          actionItems:
            dto.actionItems !== undefined ? this.toJsonValue(normalized.actionItems) : undefined,
          evidenceUrls:
            dto.evidenceUrls !== undefined ? this.toJsonValue(normalized.evidenceUrls) : undefined,
          ...(status === InternalAuditStatus.IN_PROGRESS && !existing.startedAt
            ? { startedAt: new Date() }
            : {}),
          ...(status === InternalAuditStatus.COMPLETED && !existing.completedAt
            ? { completedAt: new Date() }
            : {}),
          ...(status === InternalAuditStatus.CLOSED && !existing.closedAt
            ? { closedAt: new Date() }
            : {}),
        },
        include: {
          company: { select: { id: true, name: true, code: true } },
          owner: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      })
    );
  }

  async getInternalAuditReport(
    filters: InternalAuditReportFiltersDto,
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.resolveCompanyScope(filters.companyId, ctx);
    const startDate = filters.startDate ? new Date(filters.startDate) : undefined;
    const endDate = filters.endDate ? new Date(filters.endDate) : undefined;
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException('endDate cannot be earlier than startDate');
    }

    const where: Prisma.InternalComplianceAuditWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(startDate || endDate
        ? {
            scheduledDate: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {}),
            },
          }
        : {}),
    };

    const [audits, groupedByStatus, groupedBySeverity] = await Promise.all([
      this.prisma.internalComplianceAudit.findMany({
        where,
        orderBy: [{ scheduledDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          company: { select: { id: true, name: true, code: true } },
          owner: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.internalComplianceAudit.groupBy({
        by: ['status'],
        where,
        _count: { id: true },
      }),
      this.prisma.internalComplianceAudit.groupBy({
        by: ['severity'],
        where,
        _count: { id: true },
      }),
    ]);

    const hydrated = audits.map(item => this.hydrateInternalAudit(item));
    const aggregated = hydrated.reduce(
      (acc, audit) => {
        acc.totalChecklistItems += audit.metrics.totalChecklistItems;
        acc.completedChecklistItems += audit.metrics.completedChecklistItems;
        acc.totalFindings += audit.metrics.totalFindings;
        acc.openFindings += audit.metrics.openFindings;
        acc.totalCorrectiveActions += audit.metrics.totalCorrectiveActions;
        acc.completedCorrectiveActions += audit.metrics.completedCorrectiveActions;
        acc.overdueCorrectiveActions += audit.metrics.overdueCorrectiveActions;
        return acc;
      },
      {
        totalChecklistItems: 0,
        completedChecklistItems: 0,
        totalFindings: 0,
        openFindings: 0,
        totalCorrectiveActions: 0,
        completedCorrectiveActions: 0,
        overdueCorrectiveActions: 0,
      }
    );

    return {
      filters: {
        ...filters,
        companyId: companyId ?? filters.companyId,
      },
      totalAudits: hydrated.length,
      byStatus: groupedByStatus.map(item => ({
        status: item.status,
        count: item._count.id,
      })),
      bySeverity: groupedBySeverity.map(item => ({
        severity: item.severity,
        count: item._count.id,
      })),
      checklistCompletionRate:
        aggregated.totalChecklistItems > 0
          ? Number(
              ((aggregated.completedChecklistItems / aggregated.totalChecklistItems) * 100).toFixed(
                2
              )
            )
          : 0,
      totalFindings: aggregated.totalFindings,
      openFindings: aggregated.openFindings,
      totalCorrectiveActions: aggregated.totalCorrectiveActions,
      completedCorrectiveActions: aggregated.completedCorrectiveActions,
      overdueCorrectiveActions: aggregated.overdueCorrectiveActions,
      audits: hydrated,
    };
  }

  async getComplianceDashboard(companyId: string | undefined, ctx: ComplianceActorContext) {
    await this.refreshOverdueRequirements();

    if (!this.isCompanyComplianceViewer(ctx) && ctx.employeeId) {
      const [totalConsents, withdrawnConsents, openRequests, overdueRequests] = await Promise.all([
        this.prisma.employeeConsentRecord.count({ where: { employeeId: ctx.employeeId } }),
        this.prisma.employeeConsentRecord.count({
          where: { employeeId: ctx.employeeId, status: ConsentStatus.WITHDRAWN },
        }),
        this.prisma.dataSubjectRequest.count({
          where: {
            employeeId: ctx.employeeId,
            status: {
              in: [DataRequestStatus.OPEN, DataRequestStatus.IN_REVIEW, DataRequestStatus.APPROVED],
            },
          },
        }),
        this.prisma.dataSubjectRequest.count({
          where: {
            employeeId: ctx.employeeId,
            status: { not: DataRequestStatus.COMPLETED },
            dueDate: { lt: new Date() },
          },
        }),
      ]);

      return {
        scope: 'EMPLOYEE',
        totalConsents,
        withdrawnConsents,
        activeConsents: totalConsents - withdrawnConsents,
        openDataSubjectRequests: openRequests,
        overdueDataSubjectRequests: overdueRequests,
        openInternalAudits: 0,
        completedInternalAudits: 0,
        pendingStatutoryRequirements: 0,
        overdueStatutoryRequirements: 0,
        openBreachIncidents: 0,
        highRiskPrivacyAssessments: 0,
      };
    }

    const resolvedCompanyId = this.resolveCompanyScope(companyId, ctx);

    const [
      totalConsents,
      withdrawnConsents,
      openRequests,
      overdueRequests,
      openAudits,
      completedAudits,
    ] = await Promise.all([
      this.prisma.employeeConsentRecord.count({
        where: resolvedCompanyId ? { companyId: resolvedCompanyId } : undefined,
      }),
      this.prisma.employeeConsentRecord.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: ConsentStatus.WITHDRAWN,
        },
      }),
      this.prisma.dataSubjectRequest.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: {
            in: [DataRequestStatus.OPEN, DataRequestStatus.IN_REVIEW, DataRequestStatus.APPROVED],
          },
        },
      }),
      this.prisma.dataSubjectRequest.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: { not: DataRequestStatus.COMPLETED },
          dueDate: { lt: new Date() },
        },
      }),
      this.prisma.internalComplianceAudit.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: { in: [InternalAuditStatus.PLANNED, InternalAuditStatus.IN_PROGRESS] },
        },
      }),
      this.prisma.internalComplianceAudit.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: { in: [InternalAuditStatus.COMPLETED, InternalAuditStatus.CLOSED] },
        },
      }),
    ]);

    const [
      pendingRequirements,
      overdueRequirements,
      openBreachIncidents,
      highRiskPrivacyAssessments,
    ] = await Promise.all([
      this.prisma.statutoryComplianceRequirement.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: {
            in: [ComplianceRequirementStatus.PENDING, ComplianceRequirementStatus.IN_PROGRESS],
          },
        },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: ComplianceRequirementStatus.OVERDUE,
        },
      }),
      this.prisma.dataBreachIncident.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          status: { in: [BreachIncidentStatus.OPEN, BreachIncidentStatus.INVESTIGATING] },
        },
      }),
      this.prisma.privacyImpactAssessment.count({
        where: {
          ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
          riskLevel: { in: [PrivacyRiskLevel.HIGH, PrivacyRiskLevel.CRITICAL] },
          status: { not: PrivacyAssessmentStatus.CLOSED },
        },
      }),
    ]);

    return {
      scope: 'COMPANY',
      companyId: resolvedCompanyId ?? null,
      totalConsents,
      withdrawnConsents,
      activeConsents: totalConsents - withdrawnConsents,
      openDataSubjectRequests: openRequests,
      overdueDataSubjectRequests: overdueRequests,
      openInternalAudits: openAudits,
      completedInternalAudits: completedAudits,
      pendingStatutoryRequirements: pendingRequirements,
      overdueStatutoryRequirements: overdueRequirements,
      openBreachIncidents,
      highRiskPrivacyAssessments,
    };
  }
}
