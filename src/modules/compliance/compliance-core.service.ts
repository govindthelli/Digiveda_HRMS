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
import { createHash, randomUUID } from 'crypto';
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
  ipAddress?: string;
  userAgent?: string;
};

type SecureArtifact = {
  filePath: string | null;
  downloadUrl: string | null;
};

@Injectable()
export abstract class ComplianceCoreService {
  constructor(
    protected readonly prisma: PrismaService,
    protected readonly notificationsService: NotificationsService,
    protected readonly fileUploadService: FileUploadService
  ) {}

  async getMetadata(ctx: ComplianceActorContext) {
    return {
      enums: {
        consentTypes: Object.values(ConsentType),
        consentStatuses: Object.values(ConsentStatus),
        dataRequestTypes: Object.values(DataRequestType),
        dataRequestStatuses: Object.values(DataRequestStatus),
        complianceAreas: Object.values(ComplianceArea),
        complianceFrequencies: Object.values(ComplianceFrequency),
        complianceRequirementStatuses: Object.values(ComplianceRequirementStatus),
        breachStatuses: Object.values(BreachIncidentStatus),
        privacyRiskLevels: Object.values(PrivacyRiskLevel),
        privacyAssessmentStatuses: Object.values(PrivacyAssessmentStatus),
        internalAuditStatuses: Object.values(InternalAuditStatus),
        internalAuditSeverities: Object.values(InternalAuditSeverity),
        checklistStatuses: [...COMPLIANCE_AUDIT_CHECKLIST_STATUSES],
        findingStatuses: [...COMPLIANCE_AUDIT_FINDING_STATUSES],
        correctiveActionStatuses: [...COMPLIANCE_CORRECTIVE_ACTION_STATUSES],
      },
      permissions: {
        canViewAuditLogs: this.isCompanyComplianceViewer(ctx),
        canManageAuditRetention: this.isSuperAdmin(ctx),
        canManageConsents: this.isComplianceAdmin(ctx),
        canViewConsents: this.isComplianceAdmin(ctx) || Boolean(ctx.employeeId),
        canSubmitDataRequests: Boolean(ctx.employeeId),
        canManageDataRequests: this.isComplianceAdmin(ctx),
        canManageStatutory: STATUTORY_ADMIN_ROLES.has(
          String(ctx.roleCode || '')
            .trim()
            .toUpperCase()
        ),
        canManagePrivacyIncidents: this.isComplianceAdmin(ctx),
        canManageInternalAudits: this.isComplianceAdmin(ctx),
      },
    };
  }

  async createConsent(dto: CreateConsentRecordDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    await this.assertEmployeeInCompany(dto.employeeId, companyId);

    return this.prisma.employeeConsentRecord.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        consentType: dto.consentType,
        status: dto.status ?? ConsentStatus.GRANTED,
        purpose: dto.purpose,
        source: dto.source,
        grantedAt: dto.status === ConsentStatus.WITHDRAWN ? undefined : new Date(),
        withdrawnAt: dto.status === ConsentStatus.WITHDRAWN ? new Date() : undefined,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        metadata: this.toJsonValue(dto.metadata),
        ipAddress: ctx.ipAddress ?? null,
        userAgent: ctx.userAgent ?? null,
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }

  async listConsents(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const where: Prisma.EmployeeConsentRecordWhereInput = { companyId };

    if (this.isComplianceAdmin(ctx)) {
      if (filters.employeeId) {
        await this.assertEmployeeInCompany(filters.employeeId, companyId);
        where.employeeId = filters.employeeId;
      }
    } else if (ctx.employeeId) {
      where.employeeId = ctx.employeeId;
    } else {
      throw new ForbiddenException('Employee profile is required to view consent records');
    }

    if (filters.consentType) {
      where.consentType = filters.consentType;
    }

    return this.prisma.employeeConsentRecord.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async updateConsent(id: string, dto: UpdateConsentRecordDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const existing = await this.ensureConsentExists(id, ctx);

    return this.prisma.employeeConsentRecord.update({
      where: { id },
      data: {
        consentType: dto.consentType,
        status: dto.status,
        purpose: dto.purpose,
        source: dto.source,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        metadata: this.toJsonValue(dto.metadata),
        // Refresh request-origin provenance to reflect the latest consent action.
        ...(ctx.ipAddress ? { ipAddress: ctx.ipAddress } : {}),
        ...(ctx.userAgent ? { userAgent: ctx.userAgent } : {}),
        ...(dto.status === ConsentStatus.WITHDRAWN
          ? { withdrawnAt: existing.withdrawnAt ?? new Date() }
          : dto.status === ConsentStatus.GRANTED && !existing.grantedAt
            ? { grantedAt: new Date(), withdrawnAt: null }
            : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }

  async withdrawConsent(id: string, ctx: ComplianceActorContext) {
    const existing = await this.ensureConsentExists(id, ctx);
    if (!this.isComplianceAdmin(ctx) && existing.employeeId !== ctx.employeeId) {
      throw new ForbiddenException('You can only withdraw your own consent');
    }

    return this.prisma.employeeConsentRecord.update({
      where: { id },
      data: {
        status: ConsentStatus.WITHDRAWN,
        withdrawnAt: new Date(),
      },
    });
  }

  async createDataSubjectRequest(dto: CreateDataSubjectRequestDto, ctx: ComplianceActorContext) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const employeeId = await this.resolveRequestEmployeeId(dto.employeeId, ctx, companyId);

    return this.withSecureDataSubjectRequest(
      await this.prisma.dataSubjectRequest.create({
        data: {
          companyId,
          employeeId,
          requestType: dto.requestType,
          details: dto.details,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
          evidenceUrls: this.toJsonValue(
            this.normalizeStoredFilePathList(dto.evidenceUrls, 'Evidence')
          ),
          status: DataRequestStatus.OPEN,
        },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          assignedTo: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      }),
      ctx
    );
  }

  async listDataSubjectRequests(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const where: Prisma.DataSubjectRequestWhereInput = { companyId };

    if (this.isComplianceAdmin(ctx)) {
      if (filters.employeeId) {
        await this.assertEmployeeInCompany(filters.employeeId, companyId);
        where.employeeId = filters.employeeId;
      }
    } else if (ctx.employeeId) {
      where.employeeId = ctx.employeeId;
    } else {
      throw new ForbiddenException('Employee profile is required to view data subject requests');
    }

    if (filters.requestStatus) {
      where.status = filters.requestStatus;
    }

    const records = await this.prisma.dataSubjectRequest.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        assignedTo: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: [{ submittedAt: 'desc' }],
    });

    return Promise.all(records.map(item => this.withSecureDataSubjectRequest(item, ctx)));
  }

  async getDataSubjectRequestDownloadDetails(id: string, ctx: ComplianceActorContext) {
    const request = await this.ensureDataSubjectRequestExists(id, ctx);
    if (!this.canAccessDataRequest(request, ctx)) {
      throw new ForbiddenException('Insufficient access to this data subject request');
    }

    const artifactPath = this.extractStoragePath(request.fulfillmentArtifactPath);
    if (!artifactPath) {
      throw new NotFoundException(
        'No fulfillment artifact is available for this data subject request'
      );
    }

    const signed = await this.resolveSecureArtifact(artifactPath, ctx);
    if (!signed.downloadUrl) {
      throw new NotFoundException('Fulfillment artifact is not available in secure storage');
    }

    return {
      id: request.id,
      requestType: request.requestType,
      status: request.status,
      filePath: signed.filePath,
      downloadUrl: signed.downloadUrl,
      mimeType: request.fulfillmentArtifactMimeType,
      resolvedAt: request.resolvedAt,
    };
  }

  async updateDataSubjectRequest(
    id: string,
    dto: UpdateDataSubjectRequestDto,
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const existing = await this.ensureDataSubjectRequestExists(id, ctx);
    const companyId = this.requireCompanyId(ctx.companyId);

    if (dto.assignedToId) {
      await this.assertEmployeeInCompany(dto.assignedToId, companyId);
    }

    const nextStatus = dto.status ?? existing.status;
    this.assertDataRequestTransitionAllowed(existing, nextStatus, ctx);
    if (nextStatus === DataRequestStatus.COMPLETED) {
      this.assertErasureCompletionAllowed(existing, dto, ctx);
      return this.fulfillDataSubjectRequest(existing, dto, ctx);
    }

    return this.withSecureDataSubjectRequest(
      await this.prisma.dataSubjectRequest.update({
        where: { id },
        data: {
          status: nextStatus,
          assignedToId: dto.assignedToId,
          resolutionNotes: dto.resolutionNotes,
          resolvedAt: nextStatus === DataRequestStatus.REJECTED ? new Date() : undefined,
          // Record the approving actor so the destructive completion step can be
          // enforced as dual-control (completer must differ from approver).
          approvedByEmployeeId:
            nextStatus === DataRequestStatus.APPROVED && existing.status !== DataRequestStatus.APPROVED
              ? (ctx.employeeId ?? null)
              : undefined,
        },
        include: {
          employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          assignedTo: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      }),
      ctx
    );
  }

  /**
   * Enforce a forward-only workflow state machine for data subject requests.
   * Already-finalised (COMPLETED/REJECTED) requests can no longer change state.
   * For irreversible ERASURE requests, COMPLETED must be reached through an
   * explicit APPROVED state (no OPEN/IN_REVIEW -> COMPLETED short-circuit), so
   * the approval decision and the destructive fulfilment are distinct,
   * auditable steps. Lower-risk request types (ACCESS/PORTABILITY/...) keep
   * their existing single-step completion behaviour.
   */
  protected assertDataRequestTransitionAllowed(
    existing: { status: DataRequestStatus; requestType: DataRequestType },
    nextStatus: DataRequestStatus,
    _ctx: ComplianceActorContext
  ) {
    const current = existing.status;
    if (current === nextStatus) {
      return;
    }

    if (current === DataRequestStatus.COMPLETED || current === DataRequestStatus.REJECTED) {
      throw new BadRequestException(
        'This data subject request has already been finalised and can no longer change state'
      );
    }

    // Irreversible ERASURE must never be completed straight from OPEN/IN_REVIEW;
    // it has to pass through an explicit APPROVED gate first so that approval
    // and destructive fulfilment are separate, dual-control steps.
    if (
      nextStatus === DataRequestStatus.COMPLETED &&
      existing.requestType === DataRequestType.ERASURE &&
      current !== DataRequestStatus.APPROVED
    ) {
      throw new BadRequestException(
        'An ERASURE request must be explicitly APPROVED before it can be completed'
      );
    }
  }

  /**
   * Segregation-of-duties + dual-control gate for irreversible ERASURE
   * completion. The actor completing the erasure must:
   *   - hold an elevated role (HR_MANAGER cannot self-complete erasures; only
   *     HR_ADMIN/ADMIN/SUPER_ADMIN may finalise the destructive operation),
   *   - not be the data subject of the request (cannot erase their own record),
   *   - supply an explicit `confirmErasure` confirmation flag,
   *   - be a different person than the approver who moved the request to
   *     APPROVED (four-eyes / dual-control so erasure is not single-actor).
   */
  protected assertErasureCompletionAllowed(
    existing: {
      employeeId: string;
      assignedToId?: string | null;
      requestType: DataRequestType;
      approvedByEmployeeId?: string | null;
    },
    dto: UpdateDataSubjectRequestDto,
    ctx: ComplianceActorContext
  ) {
    if (existing.requestType !== DataRequestType.ERASURE) {
      return;
    }

    if (!this.isErasureApprover(ctx)) {
      throw new ForbiddenException(
        'Completing an ERASURE request requires HR_ADMIN, ADMIN, or SUPER_ADMIN authority'
      );
    }

    if (dto.confirmErasure !== true) {
      throw new BadRequestException(
        'Completing an ERASURE request requires explicit confirmation (confirmErasure=true)'
      );
    }

    const actorEmployeeId = String(ctx.employeeId || '').trim();
    if (actorEmployeeId && actorEmployeeId === existing.employeeId) {
      throw new ForbiddenException('Cannot approve your own request');
    }

    const approverEmployeeId = String(existing.approvedByEmployeeId || '').trim();
    if (approverEmployeeId && actorEmployeeId && approverEmployeeId === actorEmployeeId) {
      throw new ForbiddenException(
        'Erasure must be completed by a different person than the approver'
      );
    }
  }

  protected isErasureApprover(ctx: ComplianceActorContext) {
    const roleCode = String(ctx.roleCode || '')
      .trim()
      .toUpperCase();
    return roleCode === 'SUPER_ADMIN' || roleCode === 'ADMIN' || roleCode === 'HR_ADMIN';
  }

  async createDataBreachIncident(dto: CreateDataBreachIncidentDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    if (dto.ownerEmployeeId) {
      await this.assertEmployeeInCompany(dto.ownerEmployeeId, companyId);
    }

    return this.prisma.dataBreachIncident.create({
      data: {
        companyId,
        incidentCode: dto.incidentCode,
        title: dto.title,
        description: dto.description,
        status: dto.status ?? BreachIncidentStatus.OPEN,
        riskLevel: dto.riskLevel,
        detectedAt: dto.detectedAt ? new Date(dto.detectedAt) : new Date(),
        affectedRecords: dto.affectedRecords,
        ownerEmployeeId: dto.ownerEmployeeId,
        rootCause: dto.rootCause,
        mitigationPlan: dto.mitigationPlan,
        remediationStatus: dto.remediationStatus,
        metadata: this.toJsonValue(dto.metadata),
      },
    });
  }

  async listDataBreachIncidents(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.resolveCompanyScope(filters.companyId, ctx);

    return this.prisma.dataBreachIncident.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        ...(filters.breachStatus ? { status: filters.breachStatus } : {}),
        ...(filters.riskLevel ? { riskLevel: filters.riskLevel } : {}),
      },
      orderBy: [{ detectedAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async updateDataBreachIncident(
    id: string,
    dto: UpdateDataBreachIncidentDto,
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    await this.ensureDataBreachExists(id, ctx);
    if (dto.ownerEmployeeId) {
      await this.assertEmployeeInCompany(dto.ownerEmployeeId, companyId);
    }

    return this.prisma.dataBreachIncident.update({
      where: { id },
      data: {
        incidentCode: dto.incidentCode,
        title: dto.title,
        description: dto.description,
        status: dto.status,
        riskLevel: dto.riskLevel,
        detectedAt: dto.detectedAt ? new Date(dto.detectedAt) : undefined,
        reportedAt: dto.reportedAt ? new Date(dto.reportedAt) : undefined,
        authorityNotifiedAt: dto.authorityNotifiedAt
          ? new Date(dto.authorityNotifiedAt)
          : undefined,
        dataSubjectsNotifiedAt: dto.dataSubjectsNotifiedAt
          ? new Date(dto.dataSubjectsNotifiedAt)
          : undefined,
        affectedRecords: dto.affectedRecords,
        ownerEmployeeId: dto.ownerEmployeeId,
        rootCause: dto.rootCause,
        mitigationPlan: dto.mitigationPlan,
        remediationStatus: dto.remediationStatus,
        metadata: this.toJsonValue(dto.metadata),
      },
    });
  }

  async notifyDataBreachIncident(
    id: string,
    dto: NotifyDataBreachIncidentDto = {},
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const incident = await this.ensureDataBreachExists(id, ctx);
    const [owner, hrUsers] = await Promise.all([
      incident.ownerEmployeeId
        ? this.prisma.employee.findUnique({
            where: { id: incident.ownerEmployeeId },
            select: {
              workEmail: true,
              personalEmail: true,
              mobileWork: true,
              mobilePersonal: true,
            },
          })
        : null,
      this.prisma.user.findMany({
        where: {
          isActive: true,
          role: { code: { in: ['HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN'] } },
          employee: incident.companyId ? { companyId: incident.companyId } : undefined,
        },
        include: {
          employee: {
            select: {
              workEmail: true,
              mobileWork: true,
            },
          },
        },
      }),
    ]);

    const emailRecipients = this.uniqueStrings([
      ...(dto.emailRecipients ?? []),
      ...(owner?.workEmail ? [owner.workEmail] : []),
      ...(owner?.personalEmail ? [owner.personalEmail] : []),
      ...(hrUsers.map(item => item.employee?.workEmail || item.email).filter(Boolean) as string[]),
    ]);
    const smsRecipients = this.uniqueStrings([
      ...(dto.smsRecipients ?? []),
      ...(owner?.mobileWork ? [owner.mobileWork] : []),
      ...(owner?.mobilePersonal ? [owner.mobilePersonal] : []),
      ...(hrUsers.map(item => item.employee?.mobileWork).filter(Boolean) as string[]),
    ]);

    const notifyAuthority = dto.notifyAuthority !== false;
    const notifyDataSubjects = dto.notifyDataSubjects !== false;
    const dispatch = await this.notificationsService.sendSystemNotification({
      subject: `Breach Notification: ${incident.incidentCode}`,
      message:
        dto.message ||
        [
          `Incident: ${incident.title}`,
          `Status: ${incident.status}`,
          `Risk: ${incident.riskLevel}`,
          `Detected At: ${incident.detectedAt.toISOString()}`,
          `Incident ID: ${incident.id}`,
        ].join('\n'),
      emailRecipients,
      smsRecipients,
      context: {
        breachIncidentId: incident.id,
      },
    });

    const now = new Date();
    const updatedIncident = await this.prisma.dataBreachIncident.update({
      where: { id: incident.id },
      data: {
        reportedAt: incident.reportedAt ?? now,
        ...(notifyAuthority ? { authorityNotifiedAt: now } : {}),
        ...(notifyDataSubjects ? { dataSubjectsNotifiedAt: now } : {}),
        ...(incident.status === BreachIncidentStatus.OPEN
          ? { status: BreachIncidentStatus.REPORTED }
          : {}),
      },
    });

    return {
      incidentId: incident.id,
      notificationStamped: {
        authority: notifyAuthority,
        dataSubjects: notifyDataSubjects,
      },
      dispatch,
      incident: updatedIncident,
    };
  }

  async createPrivacyImpactAssessment(
    dto: CreatePrivacyImpactAssessmentDto,
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    if (dto.assessorEmployeeId) {
      await this.assertEmployeeInCompany(dto.assessorEmployeeId, companyId);
    }

    return this.prisma.privacyImpactAssessment.create({
      data: {
        companyId,
        assessmentCode: dto.assessmentCode,
        title: dto.title,
        processingActivity: dto.processingActivity,
        status: dto.status ?? PrivacyAssessmentStatus.DRAFT,
        riskLevel: dto.riskLevel,
        assessorEmployeeId: dto.assessorEmployeeId,
        assessmentDate: dto.assessmentDate ? new Date(dto.assessmentDate) : new Date(),
        reviewDueDate: dto.reviewDueDate ? new Date(dto.reviewDueDate) : undefined,
        findingsSummary: dto.findingsSummary,
        recommendations: this.toJsonValue(dto.recommendations),
        controls: this.toJsonValue(dto.controls),
        metadata: this.toJsonValue(dto.metadata),
      },
    });
  }

  async listPrivacyImpactAssessments(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.resolveCompanyScope(filters.companyId, ctx);

    return this.prisma.privacyImpactAssessment.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        ...(filters.privacyAssessmentStatus ? { status: filters.privacyAssessmentStatus } : {}),
        ...(filters.riskLevel ? { riskLevel: filters.riskLevel } : {}),
      },
      orderBy: [{ reviewDueDate: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async updatePrivacyImpactAssessment(
    id: string,
    dto: UpdatePrivacyImpactAssessmentDto,
    ctx: ComplianceActorContext
  ) {
    this.assertComplianceAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    await this.ensurePrivacyAssessmentExists(id, ctx);
    if (dto.assessorEmployeeId) {
      await this.assertEmployeeInCompany(dto.assessorEmployeeId, companyId);
    }

    return this.prisma.privacyImpactAssessment.update({
      where: { id },
      data: {
        assessmentCode: dto.assessmentCode,
        title: dto.title,
        processingActivity: dto.processingActivity,
        status: dto.status,
        riskLevel: dto.riskLevel,
        assessorEmployeeId: dto.assessorEmployeeId,
        assessmentDate: dto.assessmentDate ? new Date(dto.assessmentDate) : undefined,
        reviewDueDate: dto.reviewDueDate ? new Date(dto.reviewDueDate) : undefined,
        findingsSummary: dto.findingsSummary,
        recommendations: this.toJsonValue(dto.recommendations),
        controls: this.toJsonValue(dto.controls),
        metadata: this.toJsonValue(dto.metadata),
      },
    });
  }

  async createStatutoryRequirement(
    dto: CreateStatutoryComplianceRequirementDto,
    ctx: ComplianceActorContext
  ) {
    this.assertStatutoryAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    if (dto.ownerEmployeeId) {
      await this.assertEmployeeInCompany(dto.ownerEmployeeId, companyId);
    }
    const createdByEmployeeId = dto.createdByEmployeeId || ctx.employeeId;
    if (createdByEmployeeId) {
      await this.assertEmployeeInCompany(createdByEmployeeId, companyId);
    }

    return this.prisma.statutoryComplianceRequirement.create({
      data: {
        companyId,
        complianceCode: dto.complianceCode,
        area: dto.area,
        title: dto.title,
        description: dto.description,
        frequency: dto.frequency ?? ComplianceFrequency.MONTHLY,
        status: dto.status ?? ComplianceRequirementStatus.PENDING,
        dueDate: new Date(dto.dueDate),
        nextDueDate: dto.nextDueDate ? new Date(dto.nextDueDate) : undefined,
        ownerEmployeeId: dto.ownerEmployeeId,
        createdByEmployeeId,
        reminderDaysBefore: dto.reminderDaysBefore ?? 7,
        documentUrls: this.toJsonValue(
          this.normalizeStoredFilePathList(dto.documentUrls, 'Document')
        ),
        referenceNumber: dto.referenceNumber,
        remarks: dto.remarks,
        metadata: this.toJsonValue(dto.metadata),
      },
    });
  }

  async listStatutoryRequirements(filters: ComplianceFiltersDto, ctx: ComplianceActorContext) {
    this.assertStatutoryAdmin(ctx);
    await this.refreshOverdueRequirements();
    const companyId = this.resolveCompanyScope(filters.companyId, ctx);

    return this.prisma.statutoryComplianceRequirement.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        ...(filters.area ? { area: filters.area } : {}),
        ...(filters.requirementStatus ? { status: filters.requirementStatus } : {}),
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async updateStatutoryRequirement(
    id: string,
    dto: UpdateStatutoryComplianceRequirementDto,
    ctx: ComplianceActorContext
  ) {
    this.assertStatutoryAdmin(ctx);
    const companyId = this.requireCompanyId(ctx.companyId);
    const existing = await this.ensureStatutoryRequirementExists(id, ctx);

    if (dto.ownerEmployeeId) {
      await this.assertEmployeeInCompany(dto.ownerEmployeeId, companyId);
    }

    return this.prisma.statutoryComplianceRequirement.update({
      where: { id },
      data: {
        complianceCode: dto.complianceCode,
        area: dto.area,
        title: dto.title,
        description: dto.description,
        frequency: dto.frequency,
        status: dto.status,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        nextDueDate: dto.nextDueDate ? new Date(dto.nextDueDate) : undefined,
        ownerEmployeeId: dto.ownerEmployeeId,
        reminderDaysBefore: dto.reminderDaysBefore,
        documentUrls:
          dto.documentUrls !== undefined
            ? this.toJsonValue(this.normalizeStoredFilePathList(dto.documentUrls, 'Document'))
            : undefined,
        referenceNumber: dto.referenceNumber,
        remarks: dto.remarks,
        metadata: this.toJsonValue(dto.metadata),
        ...(dto.status === ComplianceRequirementStatus.COMPLETED && !existing.completedAt
          ? { completedAt: new Date() }
          : {}),
      },
    });
  }

  async completeStatutoryRequirement(
    id: string,
    dto: CompleteStatutoryComplianceRequirementDto,
    ctx: ComplianceActorContext
  ) {
    this.assertStatutoryAdmin(ctx);
    const existing = await this.ensureStatutoryRequirementExists(id, ctx);
    const completedAt = dto.completedAt ? new Date(dto.completedAt) : new Date();
    const rollingDueDate = dto.nextDueDate
      ? new Date(dto.nextDueDate)
      : this.computeNextDueDate(existing.dueDate, existing.frequency);
    const shouldRollForward =
      existing.frequency !== ComplianceFrequency.ONE_TIME && Boolean(rollingDueDate);
    const updatedDueDate = shouldRollForward && rollingDueDate ? rollingDueDate : existing.dueDate;
    const nextDueDate = shouldRollForward ? null : (rollingDueDate ?? null);

    return this.prisma.statutoryComplianceRequirement.update({
      where: { id },
      data: {
        status: shouldRollForward
          ? ComplianceRequirementStatus.PENDING
          : ComplianceRequirementStatus.COMPLETED,
        completedAt,
        dueDate: updatedDueDate,
        nextDueDate,
        referenceNumber: dto.referenceNumber ?? existing.referenceNumber,
        remarks: dto.remarks ?? existing.remarks,
        ...(dto.documentUrls !== undefined
          ? {
              documentUrls: this.toJsonValue(
                this.normalizeStoredFilePathList(dto.documentUrls, 'Document')
              ),
            }
          : {}),
      },
    });
  }

  protected async fulfillDataSubjectRequest(
    existing: any,
    dto: UpdateDataSubjectRequestDto,
    ctx: ComplianceActorContext
  ) {
    const previousArtifactPath = this.extractStoragePath(existing.fulfillmentArtifactPath);
    let fulfillmentArtifactPath: string | null = previousArtifactPath;
    let fulfillmentArtifactMimeType: string | null = existing.fulfillmentArtifactMimeType ?? null;
    let resolutionData: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined =
      this.toJsonValue(existing.resolutionData);

    if (
      existing.requestType === DataRequestType.ACCESS ||
      existing.requestType === DataRequestType.PORTABILITY
    ) {
      const artifact = await this.buildDataAccessArtifact(existing);
      fulfillmentArtifactPath = artifact.artifactPath;
      fulfillmentArtifactMimeType = artifact.mimeType;
      resolutionData = this.toJsonValue(artifact.resolutionData);
    } else if (existing.requestType === DataRequestType.ERASURE) {
      const artifact = await this.executeErasureRequest(existing, ctx);
      fulfillmentArtifactPath = artifact.artifactPath;
      fulfillmentArtifactMimeType = artifact.mimeType;
      resolutionData = this.toJsonValue(artifact.resolutionData);
    } else {
      resolutionData = this.toJsonValue({
        requestType: existing.requestType,
        completedAt: new Date().toISOString(),
        artifactPath: fulfillmentArtifactPath,
        processedByEmployeeId: ctx.employeeId ?? dto.assignedToId ?? existing.assignedToId ?? null,
      });
    }

    if (
      previousArtifactPath &&
      fulfillmentArtifactPath &&
      previousArtifactPath !== fulfillmentArtifactPath
    ) {
      await this.cleanupStoredArtifacts([previousArtifactPath]);
    }

    const updated = await this.prisma.dataSubjectRequest.update({
      where: { id: existing.id },
      data: {
        status: DataRequestStatus.COMPLETED,
        assignedToId: dto.assignedToId ?? existing.assignedToId ?? ctx.employeeId ?? null,
        resolutionNotes: dto.resolutionNotes ?? existing.resolutionNotes,
        resolvedAt: new Date(),
        fulfillmentArtifactPath,
        fulfillmentArtifactMimeType,
        resolutionData,
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        assignedTo: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });

    return this.withSecureDataSubjectRequest(updated, ctx);
  }

  protected async buildDataAccessArtifact(request: {
    id: string;
    companyId: string;
    employeeId: string;
    requestType: DataRequestType;
  }) {
    const employee = await this.getEmployeeDataExportPayload(request.employeeId, request.companyId);
    const artifactPayload = {
      scope: request.requestType,
      generatedAt: new Date().toISOString(),
      companyId: request.companyId,
      employee,
    };

    const artifactPath = await this.persistDataRequestArtifact(
      request.id,
      `${this.slugify(employee.employeeCode || request.employeeId)}-${request.requestType.toLowerCase()}-package.json`,
      artifactPayload
    );

    return {
      artifactPath,
      mimeType: 'application/json',
      resolutionData: {
        packageType: request.requestType,
        exportedAt: new Date().toISOString(),
        artifactPath,
        includedSections: Object.keys(employee),
      },
    };
  }

  protected async executeErasureRequest(
    request: { id: string; companyId: string; employeeId: string },
    ctx: ComplianceActorContext
  ) {
    // GDPR Art.17 erasure integrity: we deliberately do NOT snapshot the
    // pre-erasure PII into the downloadable fulfilment artifact. Persisting the
    // full personal data set (DOB, contacts, addresses, family, documents, ...)
    // would re-expose exactly the data the subject asked to have erased
    // (CWE-359). The artifact below contains only a non-PII attestation
    // (counts, hashed subject id, timestamps, processor id).
    const employeeIdHash = createHash('sha256').update(request.employeeId).digest('hex');
    const redactionToken = `erased-${request.employeeId.slice(0, 8)}`;
    const redactedEmail = `${redactionToken}@redacted.local`;

    const [employeeDocuments, vaultDocuments] = await Promise.all([
      this.prisma.employeeDocument.findMany({
        where: { employeeId: request.employeeId },
        select: { filePath: true },
      }),
      this.prisma.document.findMany({
        where: {
          companyId: request.companyId,
          employeeId: request.employeeId,
        },
        select: {
          fileUrl: true,
          signatureReference: true,
        },
      }),
    ]);

    // Capture the manifest of physical files to remove, but do NOT delete them
    // yet: file deletion is irreversible, so doing it before the DB transaction
    // would leave dangling document rows + un-redacted PII if the tx rolls back.
    // We delete the blobs only after the transaction has committed successfully.
    const filesToDelete: Array<string | null | undefined> = [
      ...employeeDocuments.map(item => item.filePath),
      ...vaultDocuments.map(item => item.fileUrl),
      ...vaultDocuments.map(item => item.signatureReference),
    ];

    const summary = await this.prisma.$transaction(async tx => {
      const employee = await tx.employee.findFirst({
        where: {
          id: request.employeeId,
          companyId: request.companyId,
        },
        select: {
          id: true,
          userId: true,
        },
      });

      if (!employee) {
        throw new NotFoundException('Employee not found for erasure request');
      }

      await tx.employee.update({
        where: { id: request.employeeId },
        data: {
          firstName: 'Erased',
          lastName: redactionToken,
          middleName: null,
          dateOfBirth: null,
          gender: null,
          bloodGroup: null,
          personalEmail: null,
          secondaryEmail: null,
          workEmail: null,
          mobilePersonal: null,
          mobileWork: null,
          nationality: null,
          citizenship: null,
          visaStatus: null,
          visaExpiryDate: null,
          maritalStatus: null,
          profilePhoto: null,
          bio: null,
          socialProfiles: Prisma.JsonNull,
          languagesKnown: Prisma.JsonNull,
          emergencyContactName: null,
          emergencyContactNumber: null,
          emergencyContactRelation: null,
          profileVerificationNotes: `Personal data erased on ${new Date().toISOString()} via DSR`,
        },
      });

      if (employee.userId) {
        await tx.user.update({
          where: { id: employee.userId },
          data: {
            email: redactedEmail,
            isActive: false,
            isVerified: false,
          },
        });
      }

      const [
        addressesDeleted,
        bankAccountsDeleted,
        familyDeleted,
        educationDeleted,
        experienceDeleted,
        employeeDocumentsDeleted,
        vaultDocumentsDeleted,
        withdrawnConsents,
      ] = await Promise.all([
        tx.employeeAddress.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.employeeBankAccount.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.employeeFamily.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.employeeEducation.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.employeeExperience.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.employeeDocument.deleteMany({ where: { employeeId: request.employeeId } }),
        tx.document.deleteMany({
          where: {
            companyId: request.companyId,
            employeeId: request.employeeId,
          },
        }),
        // Withdraw any still-active consents AND strip request-origin PII
        // (IP/user-agent/free-text metadata) that is not required to evidence the
        // consent decision. The consent status + purpose/source + timestamps are
        // preserved as the durable record of the consent decision (CWE-359).
        tx.employeeConsentRecord.updateMany({
          where: {
            companyId: request.companyId,
            employeeId: request.employeeId,
            status: { not: ConsentStatus.WITHDRAWN },
          },
          data: {
            status: ConsentStatus.WITHDRAWN,
            withdrawnAt: new Date(),
            ipAddress: null,
            userAgent: null,
            metadata: Prisma.DbNull,
          },
        }),
      ]);

      // Records already in WITHDRAWN state keep their original status/withdrawnAt
      // evidence, but their provenance PII must still be redacted on erasure.
      await tx.employeeConsentRecord.updateMany({
        where: {
          companyId: request.companyId,
          employeeId: request.employeeId,
          status: ConsentStatus.WITHDRAWN,
        },
        data: {
          ipAddress: null,
          userAgent: null,
          metadata: Prisma.DbNull,
        },
      });

      return {
        employeeId: request.employeeId,
        companyId: request.companyId,
        redactionToken,
        redactedEmail: employee.userId ? redactedEmail : null,
        deletedCounts: {
          addresses: addressesDeleted.count,
          bankAccounts: bankAccountsDeleted.count,
          familyMembers: familyDeleted.count,
          educationRecords: educationDeleted.count,
          experienceRecords: experienceDeleted.count,
          employeeDocuments: employeeDocumentsDeleted.count,
          vaultDocuments: vaultDocumentsDeleted.count,
          withdrawnConsents: withdrawnConsents.count,
        },
        retainedData: [
          'employment relationship identifiers',
          'attendance, payroll, and statutory records retained for legal or contractual obligations',
          'audit and privacy request history',
        ],
      };
    });

    // The DB transaction has committed (PII redacted, document rows removed).
    // Now it is safe to irreversibly delete the underlying blobs. cleanupStoredArtifacts
    // is idempotent (treats "File not found" as success), so a retry converges.
    await this.cleanupStoredArtifacts(filesToDelete);

    const erasureAttestation = {
      attestation: 'GDPR/DPDP erasure completed',
      generatedAt: new Date().toISOString(),
      processedByEmployeeId: ctx.employeeId ?? null,
      // Non-reversible reference to the subject; no raw PII is retained here.
      employeeIdHash,
      summary,
    };

    const artifactPath = await this.persistDataRequestArtifact(
      request.id,
      `erasure-attestation-${employeeIdHash.slice(0, 16)}.json`,
      erasureAttestation
    );

    return {
      artifactPath,
      mimeType: 'application/json',
      resolutionData: {
        summary,
        artifactPath,
        processedByEmployeeId: ctx.employeeId ?? null,
      },
    };
  }

  protected async getEmployeeDataExportPayload(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        companyId,
      },
      select: {
        id: true,
        companyId: true,
        employeeCode: true,
        firstName: true,
        middleName: true,
        lastName: true,
        dateOfBirth: true,
        gender: true,
        bloodGroup: true,
        personalEmail: true,
        secondaryEmail: true,
        workEmail: true,
        mobilePersonal: true,
        mobileWork: true,
        nationality: true,
        citizenship: true,
        visaStatus: true,
        visaExpiryDate: true,
        maritalStatus: true,
        profilePhoto: true,
        bio: true,
        socialProfiles: true,
        languagesKnown: true,
        emergencyContactName: true,
        emergencyContactNumber: true,
        emergencyContactRelation: true,
        profileVerificationStatus: true,
        profileVerifiedAt: true,
        profileVerificationScore: true,
        profileVerificationNotes: true,
        employmentType: true,
        employmentStatus: true,
        subDepartment: true,
        businessUnit: true,
        workstationNumber: true,
        dateOfJoining: true,
        confirmationDate: true,
        probationEndDate: true,
        contractStartDate: true,
        contractEndDate: true,
        lastPromotionDate: true,
        lastIncrementDate: true,
        noticePeriodStartDate: true,
        lastWorkingDate: true,
        workMode: true,
        hybridSchedule: true,
        remoteWorkAgreementAcceptedAt: true,
        flexibleHoursAgreement: true,
        payBand: true,
        careerTrack: true,
        directoryVisibility: true,
        showEmailInDirectory: true,
        showPhoneInDirectory: true,
        showBirthdayInDirectory: true,
        showWorkAnniversaryInDirectory: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        company: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        department: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        designation: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        grade: {
          select: {
            id: true,
            code: true,
            name: true,
            level: true,
          },
        },
        location: {
          select: {
            id: true,
            code: true,
            name: true,
            city: true,
            state: true,
            country: true,
          },
        },
        division: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        costCenter: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        reportingManager: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        user: {
          select: {
            id: true,
            email: true,
            isActive: true,
            isVerified: true,
            role: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        addresses: {
          orderBy: { createdAt: 'asc' },
        },
        documents: {
          orderBy: { createdAt: 'desc' },
        },
        bankAccounts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
        },
        familyMembers: {
          orderBy: { createdAt: 'asc' },
        },
        education: {
          orderBy: { createdAt: 'desc' },
        },
        experience: {
          orderBy: { createdAt: 'desc' },
        },
        consentRecords: {
          orderBy: { createdAt: 'desc' },
        },
        dataSubjectRequests: {
          orderBy: { submittedAt: 'desc' },
        },
        employeeDocVault: {
          select: {
            id: true,
            title: true,
            category: true,
            documentType: true,
            fileName: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        generatedLetters: {
          select: {
            id: true,
            letterType: true,
            subject: true,
            effectiveDate: true,
            generatedAt: true,
            isDelivered: true,
            isSigned: true,
          },
          orderBy: { generatedAt: 'desc' },
        },
        documentFormSubmissions: {
          select: {
            id: true,
            status: true,
            submittedAt: true,
            signedAt: true,
            reviewedAt: true,
            template: {
              select: {
                id: true,
                name: true,
                purpose: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        policyAcknowledgements: {
          select: {
            id: true,
            acknowledgedAt: true,
            ipAddress: true,
            userAgent: true,
            policy: {
              select: {
                id: true,
                policyCode: true,
                title: true,
                version: true,
                category: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  protected async persistDataRequestArtifact(
    requestId: string,
    fileName: string,
    payload: Record<string, unknown>
  ) {
    const artifactBuffer = Buffer.from(JSON.stringify(payload, null, 2), 'utf-8');
    const result = await this.fileUploadService.uploadFile(
      {
        originalname: fileName,
        mimetype: 'text/plain',
        size: artifactBuffer.length,
        buffer: artifactBuffer,
      } as Express.Multer.File,
      {
        folder: `compliance/data-requests/${this.slugify(requestId)}`,
        allowedTypes: [FileType.DOCUMENT],
        isPublic: false,
      }
    );

    if (!result.success || !result.file?.path) {
      throw new BadRequestException(
        result.error || 'Failed to persist data subject request artifact'
      );
    }

    return result.file.path;
  }

  protected async normalizeInternalAuditPayload(
    dto: Partial<CreateInternalAuditDto>,
    companyId: string,
    baseFindings?: Array<Record<string, unknown>>
  ) {
    const normalizedChecklistItems =
      dto.checklistItems !== undefined
        ? await this.normalizeChecklistItems(dto.checklistItems, companyId)
        : undefined;
    const normalizedFindings =
      dto.findings !== undefined
        ? await this.normalizeFindings(dto.findings, companyId)
        : undefined;
    const findingsForActions = normalizedFindings ?? baseFindings ?? [];
    const normalizedCorrectiveActions =
      dto.correctiveActions !== undefined
        ? await this.normalizeCorrectiveActions(
            dto.correctiveActions,
            companyId,
            findingsForActions
          )
        : undefined;
    const normalizedActionItems =
      dto.actionItems !== undefined
        ? await this.normalizeCorrectiveActions(dto.actionItems, companyId, findingsForActions)
        : undefined;
    const normalizedEvidenceUrls =
      dto.evidenceUrls !== undefined
        ? this.normalizeStoredFilePathList(dto.evidenceUrls, 'Audit evidence')
        : undefined;

    return {
      checklistItems: normalizedChecklistItems ?? [],
      findings: normalizedFindings ?? [],
      correctiveActions: normalizedCorrectiveActions ?? [],
      actionItems: normalizedActionItems ?? [],
      evidenceUrls: normalizedEvidenceUrls ?? [],
      generatedSummary: this.buildInternalAuditSummary(normalizedFindings ?? [], [
        ...(normalizedCorrectiveActions ?? []),
        ...(normalizedActionItems ?? []),
      ]),
    };
  }

  protected async normalizeChecklistItems(
    items: ComplianceAuditChecklistItemDto[],
    _companyId: string
  ) {
    return items.map(item => ({
      id: String(item.id || randomUUID()),
      title: item.title.trim(),
      description: this.normalizeString(item.description),
      status: this.normalizeStatus(item.status, COMPLIANCE_AUDIT_CHECKLIST_STATUSES, 'PENDING'),
      dueDate: item.dueDate ? new Date(item.dueDate).toISOString() : null,
      completedAt: item.completedAt ? new Date(item.completedAt).toISOString() : null,
      evidenceUrls: this.normalizeStoredFilePathList(item.evidenceUrls, 'Checklist evidence') ?? [],
    }));
  }

  protected async normalizeFindings(findings: ComplianceAuditFindingDto[], companyId: string) {
    const normalized: Array<Record<string, unknown>> = [];
    for (const item of findings) {
      if (item.ownerEmployeeId) {
        await this.assertEmployeeInCompany(item.ownerEmployeeId, companyId);
      }

      normalized.push({
        id: String(item.id || randomUUID()),
        title: item.title.trim(),
        description: this.normalizeString(item.description),
        severity: item.severity ?? InternalAuditSeverity.MEDIUM,
        status: this.normalizeStatus(item.status, COMPLIANCE_AUDIT_FINDING_STATUSES, 'OPEN'),
        ownerEmployeeId: item.ownerEmployeeId ?? null,
        targetDate: item.targetDate ? new Date(item.targetDate).toISOString() : null,
        resolvedAt: item.resolvedAt ? new Date(item.resolvedAt).toISOString() : null,
        impact: this.normalizeString(item.impact),
        evidenceUrls: this.normalizeStoredFilePathList(item.evidenceUrls, 'Finding evidence') ?? [],
      });
    }

    return normalized;
  }

  protected async normalizeCorrectiveActions(
    actions: ComplianceCorrectiveActionDto[],
    companyId: string,
    findings: Array<Record<string, unknown>>
  ) {
    const findingIds = new Set(findings.map(item => String(item.id || '').trim()).filter(Boolean));

    const normalized: Array<Record<string, unknown>> = [];
    for (const item of actions) {
      if (item.ownerEmployeeId) {
        await this.assertEmployeeInCompany(item.ownerEmployeeId, companyId);
      }

      const linkedFindingId = this.normalizeString(item.linkedFindingId);
      if (linkedFindingId && findingIds.size > 0 && !findingIds.has(linkedFindingId)) {
        throw new BadRequestException(
          `Linked finding ${linkedFindingId} does not exist in this audit payload`
        );
      }

      const dueDate = item.dueDate ? new Date(item.dueDate) : null;
      const completedAt = item.completedAt ? new Date(item.completedAt) : null;
      let status = this.normalizeStatus(item.status, COMPLIANCE_CORRECTIVE_ACTION_STATUSES, 'OPEN');

      if (
        dueDate &&
        dueDate.getTime() < Date.now() &&
        status !== 'COMPLETED' &&
        status !== 'VERIFIED'
      ) {
        status = 'OVERDUE';
      }

      normalized.push({
        id: String(item.id || randomUUID()),
        title: item.title.trim(),
        description: this.normalizeString(item.description),
        status,
        ownerEmployeeId: item.ownerEmployeeId ?? null,
        dueDate: dueDate ? dueDate.toISOString() : null,
        completedAt: completedAt ? completedAt.toISOString() : null,
        verificationNotes: this.normalizeString(item.verificationNotes),
        linkedFindingId,
      });
    }

    return normalized;
  }

  protected hydrateInternalAudit(audit: any) {
    const checklistItems = this.readObjectArray(audit.checklistItems);
    const findings = this.readObjectArray(audit.findings);
    const correctiveActions = this.readObjectArray(audit.correctiveActions);
    const actionItems = this.readObjectArray(audit.actionItems);
    const evidenceUrls = this.readStringArray(audit.evidenceUrls);
    const metrics = this.computeInternalAuditMetrics(
      checklistItems,
      findings,
      correctiveActions,
      actionItems
    );

    return {
      ...audit,
      checklistItems,
      findings,
      correctiveActions,
      actionItems,
      evidenceUrls,
      generatedSummary:
        audit.findingsSummary ||
        this.buildInternalAuditSummary(findings, [...correctiveActions, ...actionItems]),
      metrics,
    };
  }

  protected computeInternalAuditMetrics(
    checklistItems: Array<Record<string, unknown>>,
    findings: Array<Record<string, unknown>>,
    correctiveActions: Array<Record<string, unknown>>,
    actionItems: Array<Record<string, unknown>>
  ) {
    const allActions = [...correctiveActions, ...actionItems];
    const completedChecklistItems = checklistItems.filter(
      item => item.status === 'COMPLETED'
    ).length;
    const openFindings = findings.filter(
      item => item.status !== 'RESOLVED' && item.status !== 'CLOSED'
    ).length;
    const completedCorrectiveActions = allActions.filter(
      item => item.status === 'COMPLETED' || item.status === 'VERIFIED'
    ).length;
    const overdueCorrectiveActions = allActions.filter(item => item.status === 'OVERDUE').length;

    return {
      totalChecklistItems: checklistItems.length,
      completedChecklistItems,
      checklistCompletionRate:
        checklistItems.length > 0
          ? Number(((completedChecklistItems / checklistItems.length) * 100).toFixed(2))
          : 0,
      totalFindings: findings.length,
      openFindings,
      totalCorrectiveActions: allActions.length,
      completedCorrectiveActions,
      overdueCorrectiveActions,
    };
  }

  protected buildInternalAuditSummary(
    findings: Array<Record<string, unknown>>,
    correctiveActions: Array<Record<string, unknown>>
  ) {
    if (findings.length === 0 && correctiveActions.length === 0) {
      return null;
    }

    const criticalOrHighFindings = findings.filter(
      item =>
        item.severity === InternalAuditSeverity.CRITICAL ||
        item.severity === InternalAuditSeverity.HIGH
    ).length;
    const overdueActions = correctiveActions.filter(item => item.status === 'OVERDUE').length;

    return [
      `${findings.length} finding${findings.length === 1 ? '' : 's'}`,
      `${criticalOrHighFindings} high/critical`,
      `${overdueActions} overdue corrective action${overdueActions === 1 ? '' : 's'}`,
    ].join(', ');
  }

  protected async ensureConsentExists(id: string, ctx: ComplianceActorContext) {
    const record = await this.prisma.employeeConsentRecord.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!record) {
      throw new NotFoundException('Consent record not found');
    }

    return record;
  }

  protected async ensureDataSubjectRequestExists(id: string, ctx: ComplianceActorContext) {
    const request = await this.prisma.dataSubjectRequest.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!request) {
      throw new NotFoundException('Data subject request not found');
    }

    return request;
  }

  protected canAccessDataRequest(request: { employeeId: string }, ctx: ComplianceActorContext) {
    return this.isComplianceAdmin(ctx) || request.employeeId === ctx.employeeId;
  }

  protected async ensureStatutoryRequirementExists(id: string, ctx: ComplianceActorContext) {
    const requirement = await this.prisma.statutoryComplianceRequirement.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!requirement) {
      throw new NotFoundException('Statutory compliance requirement not found');
    }

    return requirement;
  }

  protected async ensureDataBreachExists(id: string, ctx: ComplianceActorContext) {
    const incident = await this.prisma.dataBreachIncident.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!incident) {
      throw new NotFoundException('Data breach incident not found');
    }

    return incident;
  }

  protected async ensurePrivacyAssessmentExists(id: string, ctx: ComplianceActorContext) {
    const assessment = await this.prisma.privacyImpactAssessment.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!assessment) {
      throw new NotFoundException('Privacy impact assessment not found');
    }

    return assessment;
  }

  protected async ensureInternalAuditExists(id: string, ctx: ComplianceActorContext) {
    const audit = await this.prisma.internalComplianceAudit.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });

    if (!audit) {
      throw new NotFoundException('Internal audit not found');
    }

    return audit;
  }

  protected async refreshOverdueRequirements() {
    await this.prisma.statutoryComplianceRequirement.updateMany({
      where: {
        status: {
          in: [ComplianceRequirementStatus.PENDING, ComplianceRequirementStatus.IN_PROGRESS],
        },
        dueDate: { lt: this.startOfDay(new Date()) },
      },
      data: {
        status: ComplianceRequirementStatus.OVERDUE,
      },
    });
  }

  protected resolveCalendarWindow(month?: number, year?: number) {
    const now = new Date();
    const resolvedMonth =
      Number.isInteger(month) && month! >= 1 && month! <= 12 ? Number(month) : now.getMonth() + 1;
    const resolvedYear =
      Number.isInteger(year) && year! >= 2000 && year! <= 3000 ? Number(year) : now.getFullYear();
    const start = new Date(Date.UTC(resolvedYear, resolvedMonth - 1, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(resolvedYear, resolvedMonth, 0, 23, 59, 59, 999));

    return {
      month: resolvedMonth,
      year: resolvedYear,
      start,
      end,
    };
  }

  protected computeNextDueDate(dueDate: Date, frequency: ComplianceFrequency) {
    const nextDate = new Date(dueDate);

    switch (frequency) {
      case ComplianceFrequency.ONE_TIME:
        return null;
      case ComplianceFrequency.MONTHLY:
        nextDate.setMonth(nextDate.getMonth() + 1);
        return nextDate;
      case ComplianceFrequency.QUARTERLY:
        nextDate.setMonth(nextDate.getMonth() + 3);
        return nextDate;
      case ComplianceFrequency.HALF_YEARLY:
        nextDate.setMonth(nextDate.getMonth() + 6);
        return nextDate;
      case ComplianceFrequency.ANNUAL:
        nextDate.setFullYear(nextDate.getFullYear() + 1);
        return nextDate;
      case ComplianceFrequency.CUSTOM:
      default:
        return null;
    }
  }

  protected startOfDay(date: Date) {
    const normalized = new Date(date);
    normalized.setHours(0, 0, 0, 0);
    return normalized;
  }

  protected async dispatchStatutoryReminder(requirement: any, dto?: SendStatutoryReminderDto) {
    const owner = requirement.ownerEmployeeId
      ? await this.prisma.employee.findFirst({
          where: {
            id: requirement.ownerEmployeeId,
            companyId: requirement.companyId,
          },
          select: {
            firstName: true,
            lastName: true,
            workEmail: true,
            personalEmail: true,
            mobileWork: true,
            mobilePersonal: true,
          },
        })
      : null;

    const emailRecipients = this.uniqueStrings([
      ...(dto?.emailRecipients ?? []),
      owner?.workEmail,
      owner?.personalEmail,
    ]);
    const smsRecipients = this.uniqueStrings([
      ...(dto?.smsRecipients ?? []),
      owner?.mobileWork,
      owner?.mobilePersonal,
    ]);

    return this.notificationsService.sendSystemNotification({
      companyId: requirement.companyId,
      subject: `Compliance reminder: ${requirement.title}`,
      message:
        dto?.message ||
        `Requirement ${requirement.complianceCode} is due on ${new Date(requirement.dueDate).toISOString().slice(0, 10)}.`,
      emailRecipients,
      smsRecipients,
      channels: ['EMAIL', 'SMS', 'PUSH'],
    });
  }

  protected async resolveSecureArtifact(
    pathOrUrl: string | null | undefined,
    ctx: ComplianceActorContext
  ): Promise<SecureArtifact> {
    const filePath = this.extractStoragePath(pathOrUrl);
    if (!filePath) {
      return {
        filePath: null,
        downloadUrl: null,
      };
    }

    const exists = await this.fileUploadService.fileExists(filePath);
    if (!exists) {
      return {
        filePath,
        downloadUrl: null,
      };
    }

    return {
      filePath,
      downloadUrl: await this.fileUploadService.getSignedUrl(
        filePath,
        3600,
        this.toSignedDownloadAccess(ctx)
      ),
    };
  }

  protected async withSecureDataSubjectRequest<
    T extends {
      fulfillmentArtifactPath?: string | null;
      fulfillmentArtifactMimeType?: string | null;
    },
  >(request: T, ctx: ComplianceActorContext) {
    const secureArtifact = await this.resolveSecureArtifact(request.fulfillmentArtifactPath, ctx);
    return {
      ...request,
      artifactPath: secureArtifact.filePath,
      artifactDownloadUrl: secureArtifact.downloadUrl,
      artifactMimeType: request.fulfillmentArtifactMimeType ?? null,
    };
  }

  protected toSignedDownloadAccess(ctx: ComplianceActorContext): SignedFileAccessContext {
    const userId = String(ctx.userId || '').trim();
    if (!userId) {
      throw new BadRequestException('Authenticated user context is required for signed downloads');
    }

    return {
      userId,
      companyId: ctx.companyId,
      sessionId: ctx.sessionId,
    };
  }

  protected normalizeStoredFilePathList(values?: string[] | null, fieldName = 'File') {
    if (values === undefined) {
      return undefined;
    }

    if (values === null) {
      return [];
    }

    return values.map(value => {
      const storedPath = this.extractStoragePath(value);
      if (!storedPath) {
        throw new BadRequestException(`${fieldName} files must be uploaded through secure storage`);
      }
      return storedPath;
    });
  }

  protected extractStoragePath(value?: string | null) {
    const raw = String(value || '').trim();
    if (!raw) {
      return null;
    }

    const uploadsSegment = '/uploads/';
    if (/^https?:\/\//i.test(raw)) {
      const index = raw.toLowerCase().indexOf(uploadsSegment);
      if (index < 0) {
        return null;
      }
      return raw.slice(index + uploadsSegment.length).replace(/^\/+/, '');
    }

    if (raw.startsWith(uploadsSegment)) {
      return raw.slice(uploadsSegment.length).replace(/^\/+/, '');
    }

    return raw.replace(/^\/+/, '');
  }

  protected async cleanupStoredArtifacts(paths: Array<string | null | undefined>) {
    for (const filePath of this.uniqueStrings(paths.map(item => this.extractStoragePath(item)))) {
      const result = await this.fileUploadService.deleteFile(filePath);
      if (!result.success && result.error && result.error !== 'File not found') {
        throw new BadRequestException(
          `Failed to delete stored artifact ${filePath}: ${result.error}`
        );
      }
    }
  }

  protected readStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .map(item => this.normalizeString(item))
      .filter((item): item is string => Boolean(item));
  }

  protected readObjectArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    );
  }

  protected normalizeStatus<T extends readonly string[]>(
    value: string | undefined,
    allowed: T,
    fallback: T[number]
  ): T[number] {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    return (allowed.includes(normalized as T[number]) ? normalized : fallback) as T[number];
  }

  protected normalizeString(value: unknown) {
    const normalized = String(value ?? '').trim();
    return normalized || null;
  }

  protected uniqueStrings(values: Array<string | null | undefined>) {
    return Array.from(new Set(values.map(item => String(item || '').trim()).filter(Boolean)));
  }

  protected async resolveRequestEmployeeId(
    requestedEmployeeId: string | undefined,
    ctx: ComplianceActorContext,
    companyId: string
  ) {
    if (this.isComplianceAdmin(ctx)) {
      const employeeId = requestedEmployeeId || ctx.employeeId;
      if (!employeeId) {
        throw new BadRequestException('employeeId is required for this request');
      }
      await this.assertEmployeeInCompany(employeeId, companyId);
      return employeeId;
    }

    if (!ctx.employeeId) {
      throw new ForbiddenException('Employee profile is required to submit data subject requests');
    }

    if (requestedEmployeeId && requestedEmployeeId !== ctx.employeeId) {
      throw new ForbiddenException(
        'You can only submit data subject requests for your own employee profile'
      );
    }

    return ctx.employeeId;
  }

  protected async assertEmployeeInCompany(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
      },
    });

    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found in the current company');
    }
  }

  protected resolveCompanyScope(
    requestedCompanyId: string | undefined,
    ctx: ComplianceActorContext
  ) {
    if (this.isSuperAdmin(ctx)) {
      return requestedCompanyId ? String(requestedCompanyId).trim() || undefined : undefined;
    }

    const actorCompanyId = this.requireCompanyId(ctx.companyId);
    if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }

    return actorCompanyId;
  }

  protected requireCompanyId(companyId?: string | null) {
    const resolvedCompanyId = String(companyId || '').trim();
    if (!resolvedCompanyId) {
      throw new BadRequestException('Company context is required for compliance operations');
    }
    return resolvedCompanyId;
  }

  protected isSuperAdmin(ctx: ComplianceActorContext) {
    return (
      String(ctx.roleCode || '')
        .trim()
        .toUpperCase() === 'SUPER_ADMIN'
    );
  }

  protected isComplianceAdmin(ctx: ComplianceActorContext) {
    return COMPLIANCE_ADMIN_ROLES.has(
      String(ctx.roleCode || '')
        .trim()
        .toUpperCase()
    );
  }

  protected isCompanyComplianceViewer(ctx: ComplianceActorContext) {
    const roleCode = String(ctx.roleCode || '')
      .trim()
      .toUpperCase();
    return this.isComplianceAdmin(ctx) || roleCode === 'FINANCE_ADMIN' || this.isSuperAdmin(ctx);
  }

  protected assertComplianceAdmin(ctx: ComplianceActorContext) {
    if (!this.isComplianceAdmin(ctx)) {
      throw new ForbiddenException('Compliance administrator access is required');
    }
  }

  protected assertStatutoryAdmin(ctx: ComplianceActorContext) {
    if (
      !STATUTORY_ADMIN_ROLES.has(
        String(ctx.roleCode || '')
          .trim()
          .toUpperCase()
      )
    ) {
      throw new ForbiddenException('Statutory compliance administrator access is required');
    }
  }

  /**
   * True when the actor's statutory mandate is limited to payroll (FINANCE_ADMIN)
   * and they do NOT also hold a broader compliance/HR or super-admin role. Used to
   * scope statutory document access down to payroll filings for finance-only users.
   */
  protected isFinanceOnlyStatutoryActor(ctx: ComplianceActorContext) {
    const roleCode = String(ctx.roleCode || '')
      .trim()
      .toUpperCase();
    return roleCode === 'FINANCE_ADMIN' && !this.isComplianceAdmin(ctx) && !this.isSuperAdmin(ctx);
  }

  protected toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return Prisma.JsonNull;
    }

    try {
      return JSON.parse(
        JSON.stringify(value, (_key, currentValue) => {
          if (currentValue instanceof Date) {
            return currentValue.toISOString();
          }
          if (typeof currentValue === 'bigint') {
            return currentValue.toString();
          }
          return currentValue;
        })
      ) as Prisma.InputJsonValue;
    } catch {
      return {
        serializationError: true,
      } as Prisma.InputJsonValue;
    }
  }

  protected slugify(value: string) {
    return (
      String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'document'
    );
  }
}
