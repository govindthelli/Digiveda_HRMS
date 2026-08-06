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

const LIFECYCLE_EVENT_SORT_FIELDS = [
  'effectiveDate',
  'createdAt',
  'updatedAt',
  'approvalStatus',
  'eventType',
  'approvedAt',
] as const;

const PROFILE_CHANGE_REQUEST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'reviewedAt',
  'status',
  'section',
] as const;

// Fields that an employee/HR may legitimately mutate on the Employee row via an
// approved profile change request. Privileged/relational keys (userId, companyId,
// isActive, *VerificationStatus, gradeId, payBand, careerTrack, etc.) are
// deliberately excluded so they cannot be smuggled in through proposedData.
const PERSONAL_PROFILE_ALLOWED_FIELDS = [
  'firstName',
  'middleName',
  'lastName',
  'dateOfBirth',
  'gender',
  'bloodGroup',
  'personalEmail',
  'secondaryEmail',
  'mobilePersonal',
  'mobileWork',
  'nationality',
  'citizenship',
  'visaStatus',
  'visaExpiryDate',
  'maritalStatus',
  'profilePhoto',
  'bio',
  'socialProfiles',
  'languagesKnown',
  'emergencyContactName',
  'emergencyContactNumber',
  'emergencyContactRelation',
] as const;

// Employment fields an employee may request changes to. Sensitive compensation /
// grade / status / lifecycle keys are intentionally excluded; those must flow
// through the lifecycle-event approval path, not a profile change request.
const EMPLOYMENT_DETAILS_ALLOWED_FIELDS = [
  'subDepartment',
  'businessUnit',
  'businessUnitId',
  'workstationNumber',
  'workMode',
  'hybridSchedule',
  'flexibleHoursAgreement',
] as const;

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

import { EmployeeRecordsService } from './employee-records.service';

export abstract class EmployeeChangeService extends EmployeeRecordsService {
  async createLifecycleEvent(
    employeeId: string,
    dto: CreateEmployeeLifecycleEventDto,
    requestedById?: string
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    let generatedLetterId = dto.generatedLetterId;
    if (!generatedLetterId && dto.letterTemplateId) {
      try {
        const generated = await this.lettersService.generateLetter(
          {
            employeeId,
            templateId: dto.letterTemplateId,
            effectiveDate: dto.effectiveDate,
            generatedById: requestedById,
          },
          {
            employeeId: requestedById,
            companyId: employee.companyId,
            roleCode: 'HR_ADMIN',
          }
        );
        generatedLetterId = generated.id;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to auto-generate lifecycle letter at request time: ${message}`);
      }
    }

    const auditMetadata = await this.buildLifecycleAuditMetadata(dto, employee.companyId);

    const created = await this.prisma.employeeLifecycleEvent.create({
      data: {
        employeeId,
        eventType: dto.eventType,
        effectiveDate: new Date(dto.effectiveDate),
        reason: dto.reason,
        comments: dto.comments,
        requestedById,
        supportingDocuments: this.toJsonValue(dto.supportingDocuments ?? []),
        letterTemplateId: dto.letterTemplateId,
        generatedLetterId,
        notificationRecipients: this.toJsonValue(dto.notificationRecipients ?? []),
        auditMetadata: this.toJsonValue(auditMetadata),
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            mobileWork: true,
            companyId: true,
          },
        },
        requestedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });

    await this.dispatchLifecycleNotification(created, 'created');

    return created;
  }

  async listLifecycleEvents(
    filterDto: EmployeeLifecycleEventFilterDto,
    scopeCompanyId?: string | null
  ) {
    const {
      page = 1,
      limit = 20,
      search,
      sortBy = 'effectiveDate',
      sortOrder = 'desc',
      employeeId,
      companyId,
      eventType,
      approvalStatus,
    } = filterDto;

    // Force the actor's tenant scope: EmployeeLifecycleEvent has no companyId
    // column and is NOT covered by the RLS middleware. A non-null scope always
    // wins over any client-supplied companyId; null => super-admin (no filter).
    const effectiveCompanyId =
      scopeCompanyId !== undefined && scopeCompanyId !== null ? scopeCompanyId : companyId;

    const where: Prisma.EmployeeLifecycleEventWhereInput = {
      ...(employeeId && { employeeId }),
      ...(effectiveCompanyId && { employee: { companyId: effectiveCompanyId } }),
      ...(eventType && { eventType }),
      ...(approvalStatus && { approvalStatus }),
      ...(search && {
        OR: [
          { reason: { contains: search, mode: 'insensitive' } },
          { comments: { contains: search, mode: 'insensitive' } },
          { employee: { firstName: { contains: search, mode: 'insensitive' } } },
          { employee: { lastName: { contains: search, mode: 'insensitive' } } },
          { employee: { employeeCode: { contains: search, mode: 'insensitive' } } },
        ],
      }),
    };

    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      this.prisma.employeeLifecycleEvent.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, LIFECYCLE_EVENT_SORT_FIELDS, 'effectiveDate', sortOrder),
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
              designation: { select: { name: true } },
            },
          },
          requestedBy: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          approver: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          generatedLetter: { select: { id: true, letterType: true, generatedAt: true } },
        },
      }),
      this.prisma.employeeLifecycleEvent.count({ where }),
    ]);

    return new PaginatedResponseDto(rows, total, page, limit);
  }

  async reviewLifecycleEvent(
    lifecycleEventId: string,
    dto: ReviewEmployeeLifecycleEventDto,
    approverId: string,
    scopeCompanyId?: string | null
  ) {
    if (
      dto.decision !== ApprovalWorkflowStatus.APPROVED &&
      dto.decision !== ApprovalWorkflowStatus.REJECTED
    ) {
      throw new BadRequestException('Decision must be APPROVED or REJECTED');
    }

    const existingEvent = await this.prisma.employeeLifecycleEvent.findUnique({
      where: { id: lifecycleEventId },
      include: {
        employee: {
          select: {
            id: true,
            companyId: true,
            dateOfJoining: true,
          },
        },
      },
    });

    if (!existingEvent) {
      throw new NotFoundException('Lifecycle event not found');
    }

    // Cross-tenant IDOR guard: EmployeeLifecycleEvent has no companyId column and
    // is not RLS-scoped, so an approver from another tenant could otherwise read
    // and reject this record. Treat a foreign-company record as not found so we
    // do not leak its existence. A null scope means a true super-admin.
    if (
      scopeCompanyId !== undefined &&
      scopeCompanyId !== null &&
      existingEvent.employee.companyId !== scopeCompanyId
    ) {
      throw new NotFoundException('Lifecycle event not found');
    }

    // Segregation of duties: the reviewer must not be the requester nor the
    // target employee of the event. Otherwise a privileged actor could raise a
    // lifecycle event for their own record (createLifecycleEvent permits self)
    // and then approve it, applying salary/grade/status changes with no second
    // person involved.
    if (
      approverId === existingEvent.requestedById ||
      approverId === existingEvent.employeeId
    ) {
      throw new ForbiddenException(
        'You cannot approve a request you raised or that targets your own record'
      );
    }

    if (existingEvent.approvalStatus !== ApprovalWorkflowStatus.PENDING) {
      throw new BadRequestException('Lifecycle event has already been processed');
    }

    let generatedLetterId = dto.generatedLetterId || existingEvent.generatedLetterId || undefined;
    if (
      dto.decision === ApprovalWorkflowStatus.APPROVED &&
      !generatedLetterId &&
      existingEvent.letterTemplateId
    ) {
      try {
        const generated = await this.lettersService.generateLetter(
          {
            employeeId: existingEvent.employeeId,
            templateId: existingEvent.letterTemplateId,
            effectiveDate: existingEvent.effectiveDate.toISOString(),
            generatedById: approverId,
          },
          {
            employeeId: approverId,
            companyId: existingEvent.employee.companyId,
            roleCode: 'HR_ADMIN',
          }
        );
        generatedLetterId = generated.id;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to auto-generate lifecycle letter at approval time: ${message}`);
      }
    }

    const processed = await this.prisma.$transaction(async tx => {
      const event = await tx.employeeLifecycleEvent.update({
        where: { id: lifecycleEventId },
        data: {
          approvalStatus: dto.decision,
          approverId,
          approvedAt: new Date(),
          rejectionReason:
            dto.decision === ApprovalWorkflowStatus.REJECTED
              ? dto.rejectionReason || dto.reviewComments
              : null,
          comments:
            dto.reviewComments && dto.reviewComments.trim()
              ? [existingEvent.comments, dto.reviewComments.trim()].filter(Boolean).join('\n')
              : existingEvent.comments,
          generatedLetterId,
          appliedAt: dto.decision === ApprovalWorkflowStatus.APPROVED ? new Date() : null,
        },
      });

      if (dto.decision === ApprovalWorkflowStatus.APPROVED) {
        await this.applyLifecycleEventToEmployee(tx, existingEvent);
      }

      await tx.auditLog.create({
        data: {
          companyId: existingEvent.employee.companyId,
          action:
            dto.decision === ApprovalWorkflowStatus.APPROVED
              ? 'EMPLOYEE_LIFECYCLE_EVENT_APPROVED'
              : 'EMPLOYEE_LIFECYCLE_EVENT_REJECTED',
          module: 'employees',
          entityId: lifecycleEventId,
          entityType: 'EmployeeLifecycleEvent',
          newValue: this.toJsonValue({
            eventType: existingEvent.eventType,
            decision: dto.decision,
            reviewComments: dto.reviewComments,
            rejectionReason: dto.rejectionReason,
          }),
        },
      });

      return event;
    });

    const eventWithContacts = await this.prisma.employeeLifecycleEvent.findUnique({
      where: { id: lifecycleEventId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            mobileWork: true,
            companyId: true,
          },
        },
        requestedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        approver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });
    if (eventWithContacts) {
      await this.dispatchLifecycleNotification(
        {
          ...eventWithContacts,
          reviewDecision: dto.decision,
          reviewComments: dto.reviewComments,
        },
        dto.decision === ApprovalWorkflowStatus.APPROVED ? 'approved' : 'rejected'
      );
    }

    return processed;
  }

  private async dispatchLifecycleNotification(
    event: {
      id: string;
      eventType: EmployeeLifecycleEventType;
      effectiveDate: Date;
      reason?: string | null;
      comments?: string | null;
      notificationRecipients?: Prisma.JsonValue | null;
      reviewDecision?: ApprovalWorkflowStatus;
      reviewComments?: string;
      employee?: {
        id: string;
        firstName: string;
        lastName: string;
        employeeCode?: string | null;
        workEmail?: string | null;
        mobileWork?: string | null;
        companyId?: string | null;
      } | null;
      requestedBy?: { id: string } | null;
      approver?: { id: string } | null;
    },
    stage: 'created' | 'approved' | 'rejected'
  ): Promise<void> {
    try {
      const subjectPrefix =
        stage === 'created'
          ? 'Lifecycle Event Raised'
          : stage === 'approved'
            ? 'Lifecycle Event Approved'
            : 'Lifecycle Event Rejected';
      const subject = `${subjectPrefix}: ${event.eventType}`;
      const message = this.buildLifecycleNotificationMessage(event, stage);

      const explicitRecipients = this.extractNotificationRecipients(event.notificationRecipients);
      const emailRecipients = new Set<string>();
      const smsRecipients = new Set<string>();
      const employeeIds = new Set<string>();

      for (const recipient of explicitRecipients) {
        if (this.isLikelyEmail(recipient)) {
          emailRecipients.add(recipient);
          continue;
        }
        if (this.isLikelyPhone(recipient)) {
          smsRecipients.add(recipient);
          continue;
        }
        if (/^[a-fA-F0-9-]{8,}$/.test(recipient)) {
          employeeIds.add(recipient);
        }
      }

      if (event.employee?.workEmail) {
        emailRecipients.add(event.employee.workEmail);
      }
      if (event.employee?.mobileWork) {
        smsRecipients.add(event.employee.mobileWork);
      }
      if (event.requestedBy?.id) {
        employeeIds.add(event.requestedBy.id);
      }
      if (event.approver?.id) {
        employeeIds.add(event.approver.id);
      }

      if (employeeIds.size > 0) {
        const relatedEmployees = await this.prisma.employee.findMany({
          where: { id: { in: Array.from(employeeIds) }, isActive: true },
          select: { id: true, workEmail: true, mobileWork: true },
        });

        for (const employee of relatedEmployees) {
          if (employee.workEmail) {
            emailRecipients.add(employee.workEmail);
          }
          if (employee.mobileWork) {
            smsRecipients.add(employee.mobileWork);
          }
        }
      }

      const result = await this.notificationsService.sendSystemNotification({
        subject,
        message,
        emailRecipients: Array.from(emailRecipients),
        smsRecipients: Array.from(smsRecipients),
        context: {
          lifecycleEventId: event.id,
          eventType: event.eventType,
          stage,
        },
      });

      if (result.emailSent > 0 || result.smsSent > 0) {
        await this.prisma.employeeLifecycleEvent.update({
          where: { id: event.id },
          data: { notificationSentAt: new Date() },
        });
      }

      if (result.errors.length > 0) {
        this.logger.warn(
          `Lifecycle notification completed with ${result.errors.length} error(s) for event ${event.id}`
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Lifecycle notification dispatch failed for event ${event.id}: ${message}`);
    }
  }

  private extractNotificationRecipients(value: Prisma.JsonValue | null | undefined): string[] {
    if (!Array.isArray(value)) return [];
    return value.map(entry => String(entry || '').trim()).filter(Boolean);
  }

  private isLikelyEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  private isLikelyPhone(value: string): boolean {
    const normalized = value.replace(/[^\d+]/g, '');
    return /^\+?[1-9]\d{7,14}$/.test(normalized);
  }

  private buildLifecycleNotificationMessage(
    event: {
      eventType: EmployeeLifecycleEventType;
      effectiveDate: Date;
      reason?: string | null;
      comments?: string | null;
      reviewComments?: string;
      employee?: {
        firstName: string;
        lastName: string;
        employeeCode?: string | null;
      } | null;
    },
    stage: 'created' | 'approved' | 'rejected'
  ): string {
    const employeeName =
      `${event.employee?.firstName || ''} ${event.employee?.lastName || ''}`.trim();
    const employeeLabel = event.employee?.employeeCode
      ? `${employeeName} (${event.employee.employeeCode})`
      : employeeName || 'Unknown Employee';

    const lines = [
      `Employee: ${employeeLabel}`,
      `Event: ${event.eventType}`,
      `Effective Date: ${new Date(event.effectiveDate).toISOString().split('T')[0]}`,
      `Status: ${stage.toUpperCase()}`,
    ];

    if (event.reason) {
      lines.push(`Reason: ${event.reason}`);
    }
    if (event.comments) {
      lines.push(`Comments: ${event.comments}`);
    }
    if (event.reviewComments) {
      lines.push(`Review Comments: ${event.reviewComments}`);
    }

    return lines.join('\n');
  }

  private async applyLifecycleEventToEmployee(
    tx: Prisma.TransactionClient,
    event: {
      employeeId: string;
      eventType: EmployeeLifecycleEventType;
      effectiveDate: Date;
      auditMetadata?: Prisma.JsonValue | null;
      employee?: { dateOfJoining: Date | null };
    }
  ) {
    const metadata = this.ensureObject(event.auditMetadata);
    const updateData = this.normalizeLifecycleEmployeeUpdateForPersistence(
      metadata && typeof metadata.employeeUpdate === 'object' && metadata.employeeUpdate
        ? (metadata.employeeUpdate as Record<string, unknown>)
        : metadata && typeof metadata.employeeUpdates === 'object' && metadata.employeeUpdates
          ? (metadata.employeeUpdates as Record<string, unknown>)
          : {}
    );

    switch (event.eventType) {
      case EmployeeLifecycleEventType.HIRING:
        updateData.employmentStatus = 'ACTIVE';
        if (!event.employee?.dateOfJoining) {
          updateData.dateOfJoining = event.effectiveDate;
        }
        break;
      case EmployeeLifecycleEventType.CONFIRMATION:
        updateData.employmentStatus = 'ACTIVE';
        updateData.confirmationDate = event.effectiveDate;
        break;
      case EmployeeLifecycleEventType.PROMOTION:
        updateData.lastPromotionDate = event.effectiveDate;
        updateData.employmentStatus = 'ACTIVE';
        break;
      case EmployeeLifecycleEventType.DEMOTION:
        updateData.employmentStatus = 'ACTIVE';
        break;
      case EmployeeLifecycleEventType.SALARY_REVISION:
        updateData.lastIncrementDate = event.effectiveDate;
        updateData.employmentStatus = 'ACTIVE';
        break;
      case EmployeeLifecycleEventType.LONG_LEAVE:
        updateData.employmentStatus = 'ON_LEAVE';
        break;
      case EmployeeLifecycleEventType.RETURN_FROM_LEAVE:
      case EmployeeLifecycleEventType.REINSTATEMENT:
        updateData.employmentStatus = 'ACTIVE';
        break;
      case EmployeeLifecycleEventType.SUSPENSION:
        updateData.employmentStatus = 'SUSPENDED';
        break;
      case EmployeeLifecycleEventType.RESIGNATION:
        updateData.employmentStatus = 'NOTICE_PERIOD';
        updateData.noticePeriodStartDate = event.effectiveDate;
        break;
      case EmployeeLifecycleEventType.TERMINATION:
        updateData.employmentStatus = 'TERMINATED';
        updateData.lastWorkingDate = event.effectiveDate;
        updateData.isActive = false;
        break;
      case EmployeeLifecycleEventType.RETIREMENT:
        updateData.employmentStatus = 'RETIRED';
        updateData.lastWorkingDate = event.effectiveDate;
        updateData.isActive = false;
        break;
      case EmployeeLifecycleEventType.REHIRE:
        updateData.employmentStatus = 'ACTIVE';
        updateData.isActive = true;
        updateData.dateOfJoining = event.effectiveDate;
        break;
      default:
        updateData.employmentStatus = 'ACTIVE';
        break;
    }

    await tx.employee.update({
      where: { id: event.employeeId },
      data: updateData,
    });
  }

  async createProfileChangeRequest(
    employeeId: string,
    dto: CreateEmployeeProfileChangeRequestDto,
    requestedById?: string
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        addresses: true,
        bankAccounts: true,
        documents: true,
        familyMembers: true,
        education: true,
        experience: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const proposedData = this.ensureObject(dto.proposedData);
    if (dto.section === EmployeeChangeRequestSection.EMPLOYMENT_DETAILS) {
      Object.assign(
        proposedData,
        await this.resolveBusinessUnitAssignment(employee.companyId, proposedData),
        await this.resolveCostCenterAssignment(employee.companyId, proposedData)
      );
    }
    if (Object.keys(proposedData).length === 0) {
      throw new BadRequestException('No proposed changes were provided');
    }

    return this.prisma.employeeProfileChangeRequest.create({
      data: {
        employeeId,
        section: dto.section,
        reason: dto.reason,
        comments: dto.comments,
        currentData: this.toJsonValue(this.extractCurrentSectionData(employee, dto.section)),
        proposedData: this.toJsonValue(proposedData) as Prisma.InputJsonObject,
        supportingDocuments: this.toJsonValue(dto.supportingDocuments ?? []),
        requestedById,
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        requestedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });
  }

  async listProfileChangeRequests(
    filterDto: EmployeeProfileChangeRequestFilterDto,
    scopeCompanyId?: string | null
  ) {
    const {
      page = 1,
      limit = 20,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      employeeId,
      companyId,
      section,
      status,
    } = filterDto;

    // Force the actor's tenant scope: EmployeeProfileChangeRequest has no
    // companyId column and is NOT covered by the RLS middleware. A non-null
    // scope always wins over any client-supplied companyId; null => super-admin.
    const effectiveCompanyId =
      scopeCompanyId !== undefined && scopeCompanyId !== null ? scopeCompanyId : companyId;

    const where: Prisma.EmployeeProfileChangeRequestWhereInput = {
      ...(employeeId && { employeeId }),
      ...(effectiveCompanyId && { employee: { companyId: effectiveCompanyId } }),
      ...(section && { section }),
      ...(status && { status }),
      ...(search && {
        OR: [
          { reason: { contains: search, mode: 'insensitive' } },
          { comments: { contains: search, mode: 'insensitive' } },
          { employee: { firstName: { contains: search, mode: 'insensitive' } } },
          { employee: { lastName: { contains: search, mode: 'insensitive' } } },
          { employee: { employeeCode: { contains: search, mode: 'insensitive' } } },
        ],
      }),
    };

    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      this.prisma.employeeProfileChangeRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, PROFILE_CHANGE_REQUEST_SORT_FIELDS, 'createdAt', sortOrder),
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              department: { select: { name: true } },
            },
          },
          requestedBy: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          approver: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
        },
      }),
      this.prisma.employeeProfileChangeRequest.count({ where }),
    ]);

    return new PaginatedResponseDto(rows, total, page, limit);
  }

  async reviewProfileChangeRequest(
    requestId: string,
    dto: ReviewEmployeeProfileChangeRequestDto,
    approverId: string,
    scopeCompanyId?: string | null
  ) {
    if (
      dto.decision !== ApprovalWorkflowStatus.APPROVED &&
      dto.decision !== ApprovalWorkflowStatus.REJECTED
    ) {
      throw new BadRequestException('Decision must be APPROVED or REJECTED');
    }

    const request = await this.prisma.employeeProfileChangeRequest.findUnique({
      where: { id: requestId },
      include: { employee: { select: { companyId: true } } },
    });

    if (!request) {
      throw new NotFoundException('Profile change request not found');
    }

    // Cross-tenant IDOR guard: EmployeeProfileChangeRequest has no companyId
    // column and is not RLS-scoped. Treat a foreign-company record as not found
    // so we neither leak its existence nor write an audit row into a foreign
    // tenant. A null scope means a true super-admin.
    if (
      scopeCompanyId !== undefined &&
      scopeCompanyId !== null &&
      request.employee.companyId !== scopeCompanyId
    ) {
      throw new NotFoundException('Profile change request not found');
    }

    // Segregation of duties: the reviewer must not be the requester nor the
    // target employee of the change request. An employee may raise a profile
    // change request for their own record, so without this check a privileged
    // actor could approve their own request unilaterally.
    if (approverId === request.requestedById || approverId === request.employeeId) {
      throw new ForbiddenException(
        'You cannot approve a request you raised or that targets your own record'
      );
    }

    if (request.status !== ApprovalWorkflowStatus.PENDING) {
      throw new BadRequestException('Profile change request has already been reviewed');
    }

    return this.prisma.$transaction(async tx => {
      if (dto.decision === ApprovalWorkflowStatus.APPROVED) {
        await this.applyProfileChangeRequest(tx, request);
      }

      const updatedRequest = await tx.employeeProfileChangeRequest.update({
        where: { id: requestId },
        data: {
          status: dto.decision,
          approverId,
          reviewedAt: new Date(),
          reviewComments: dto.reviewComments,
        },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              companyId: true,
            },
          },
          requestedBy: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          approver: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          companyId: updatedRequest.employee.companyId,
          action:
            dto.decision === ApprovalWorkflowStatus.APPROVED
              ? 'EMPLOYEE_PROFILE_CHANGE_APPROVED'
              : 'EMPLOYEE_PROFILE_CHANGE_REJECTED',
          module: 'employees',
          entityId: requestId,
          entityType: 'EmployeeProfileChangeRequest',
          newValue: this.toJsonValue({
            section: request.section,
            decision: dto.decision,
            reviewComments: dto.reviewComments,
          }),
        },
      });

      return updatedRequest;
    });
  }

  private async applyProfileChangeRequest(
    tx: Prisma.TransactionClient,
    request: {
      employeeId: string;
      section: EmployeeChangeRequestSection;
      proposedData: Prisma.JsonValue;
    }
  ) {
    const proposed = this.ensureObject(request.proposedData);

    if (
      request.section === EmployeeChangeRequestSection.PERSONAL_PROFILE ||
      request.section === EmployeeChangeRequestSection.EMPLOYMENT_DETAILS
    ) {
      // Mass-assignment guard: proposedData is only validated as @IsObject(), so
      // an employee could smuggle privileged keys (payBand, gradeId, careerTrack,
      // userId, isActive, employmentStatus, *VerificationStatus, ...) into an
      // otherwise-innocuous request that HR approves on the basis of the reason.
      // Strip everything not on the explicit per-section allow-list.
      const allowedFields =
        request.section === EmployeeChangeRequestSection.PERSONAL_PROFILE
          ? PERSONAL_PROFILE_ALLOWED_FIELDS
          : EMPLOYMENT_DETAILS_ALLOWED_FIELDS;
      const data = this.pickAllowedEmployeeFields(proposed, allowedFields);

      if (Object.keys(data).length === 0) {
        throw new BadRequestException('No permitted profile fields were provided for this change');
      }

      await tx.employee.update({
        where: { id: request.employeeId },
        data: data as Prisma.EmployeeUpdateInput,
      });
      return;
    }

    if (request.section === EmployeeChangeRequestSection.ADDRESS) {
      const type = this.parseAddressType(proposed.type);
      if (!type) {
        throw new BadRequestException('Address change request must include a valid address type');
      }

      const requestedAddressId =
        (typeof proposed.addressId === 'string' && proposed.addressId.trim()) ||
        (typeof proposed.id === 'string' && proposed.id.trim()) ||
        undefined;
      const shouldBeCurrent = proposed.isCurrent === undefined ? true : Boolean(proposed.isCurrent);

      const addressPayload: Prisma.EmployeeAddressUncheckedCreateInput = {
        employeeId: request.employeeId,
        type,
        addressLine1: String(proposed.addressLine1 || ''),
        addressLine2: typeof proposed.addressLine2 === 'string' ? proposed.addressLine2 : undefined,
        city: String(proposed.city || ''),
        state: String(proposed.state || ''),
        country: typeof proposed.country === 'string' ? proposed.country : 'India',
        pincode: String(proposed.pincode || ''),
        latitude:
          proposed.latitude !== undefined && proposed.latitude !== null
            ? String(proposed.latitude)
            : undefined,
        longitude:
          proposed.longitude !== undefined && proposed.longitude !== null
            ? String(proposed.longitude)
            : undefined,
        verificationStatus: this.parseVerificationStatus(proposed.verificationStatus),
        changeReason: typeof proposed.changeReason === 'string' ? proposed.changeReason : undefined,
      };

      if (requestedAddressId) {
        const existing = await tx.employeeAddress.findFirst({
          where: { id: requestedAddressId, employeeId: request.employeeId },
        });
        if (!existing) {
          throw new NotFoundException('Requested address not found');
        }

        const updated = await tx.employeeAddress.update({
          where: { id: existing.id },
          data: {
            ...addressPayload,
            isCurrent: shouldBeCurrent,
          },
        });

        await tx.employeeAddressChange.create({
          data: {
            addressId: existing.id,
            changeReason:
              typeof proposed.changeReason === 'string'
                ? proposed.changeReason
                : 'Address updated via approved change request',
            previousData: this.toJsonValue(JSON.parse(JSON.stringify(existing))),
            updatedData: this.toJsonValue(JSON.parse(JSON.stringify(updated))),
          },
        });

        if (updated.isCurrent) {
          await tx.employeeAddress.updateMany({
            where: {
              employeeId: request.employeeId,
              type,
              isCurrent: true,
              NOT: { id: updated.id },
            },
            data: { isCurrent: false },
          });
        }
      } else {
        if (shouldBeCurrent) {
          const existingCurrentAddresses = await tx.employeeAddress.findMany({
            where: { employeeId: request.employeeId, type, isCurrent: true },
          });
          if (existingCurrentAddresses.length > 0) {
            await tx.employeeAddress.updateMany({
              where: { employeeId: request.employeeId, type, isCurrent: true },
              data: { isCurrent: false },
            });

            for (const existingCurrentAddress of existingCurrentAddresses) {
              await tx.employeeAddressChange.create({
                data: {
                  addressId: existingCurrentAddress.id,
                  changeReason:
                    (typeof proposed.changeReason === 'string' && proposed.changeReason) ||
                    'Superseded by approved change request',
                  previousData: this.toJsonValue(
                    JSON.parse(JSON.stringify(existingCurrentAddress))
                  ),
                  updatedData: this.toJsonValue(
                    JSON.parse(
                      JSON.stringify({
                        ...existingCurrentAddress,
                        isCurrent: false,
                      })
                    )
                  ),
                },
              });
            }
          }
        }

        await tx.employeeAddress.create({
          data: {
            ...addressPayload,
            isCurrent: shouldBeCurrent,
          },
        });
      }
      return;
    }

    if (request.section === EmployeeChangeRequestSection.BANK_DETAILS) {
      const ifsc = String(proposed.ifscCode || '')
        .trim()
        .toUpperCase();
      if (!ifsc || !this.isValidIfscCode(ifsc)) {
        throw new BadRequestException('Valid IFSC code is required for bank detail changes');
      }
      const isPrimary = Boolean(proposed.isPrimary);
      if (isPrimary) {
        await tx.employeeBankAccount.updateMany({
          where: { employeeId: request.employeeId },
          data: { isPrimary: false },
        });
      }

      if (typeof proposed.id === 'string' && proposed.id) {
        const updatedCount = await tx.employeeBankAccount.updateMany({
          where: { id: proposed.id, employeeId: request.employeeId },
          data: {
            bankName: String(proposed.bankName || ''),
            branchName: typeof proposed.branchName === 'string' ? proposed.branchName : undefined,
            accountNumber: String(proposed.accountNumber || ''),
            ifscCode: ifsc,
            swiftCode: typeof proposed.swiftCode === 'string' ? proposed.swiftCode : undefined,
            iban: typeof proposed.iban === 'string' ? proposed.iban : undefined,
            bankCountry:
              typeof proposed.bankCountry === 'string' ? proposed.bankCountry : undefined,
            accountType: this.parseAccountType(proposed.accountType),
            isPrimary,
          },
        });
        if (updatedCount.count === 0) {
          throw new NotFoundException('Requested bank account not found');
        }
      } else {
        await tx.employeeBankAccount.create({
          data: {
            employeeId: request.employeeId,
            bankName: String(proposed.bankName || ''),
            branchName: typeof proposed.branchName === 'string' ? proposed.branchName : undefined,
            accountNumber: String(proposed.accountNumber || ''),
            ifscCode: ifsc,
            swiftCode: typeof proposed.swiftCode === 'string' ? proposed.swiftCode : undefined,
            iban: typeof proposed.iban === 'string' ? proposed.iban : undefined,
            bankCountry:
              typeof proposed.bankCountry === 'string' ? proposed.bankCountry : undefined,
            accountType: this.parseAccountType(proposed.accountType),
            isPrimary,
          },
        });
      }
      return;
    }

    if (request.section === EmployeeChangeRequestSection.DOCUMENTS) {
      await tx.employeeDocument.create({
        data: {
          employeeId: request.employeeId,
          documentType: this.parseDocumentType(proposed.documentType),
          documentName:
            typeof proposed.documentName === 'string' ? proposed.documentName : undefined,
          documentNumber:
            typeof proposed.documentNumber === 'string' ? proposed.documentNumber : undefined,
          issuedDate:
            typeof proposed.issuedDate === 'string' ? new Date(proposed.issuedDate) : undefined,
          expiryDate:
            typeof proposed.expiryDate === 'string' ? new Date(proposed.expiryDate) : undefined,
          filePath: typeof proposed.filePath === 'string' ? proposed.filePath : undefined,
        },
      });
      return;
    }

    if (request.section === EmployeeChangeRequestSection.FAMILY) {
      await tx.employeeFamily.create({
        data: {
          employeeId: request.employeeId,
          name: String(proposed.name || ''),
          relationship: this.parseRelationship(proposed.relationship),
          mobileNumber:
            typeof proposed.mobileNumber === 'string' ? proposed.mobileNumber : undefined,
          email: typeof proposed.email === 'string' ? proposed.email : undefined,
          isEmergencyContact: Boolean(proposed.isEmergencyContact),
          isDependent: Boolean(proposed.isDependent),
          isNominee: Boolean(proposed.isNominee),
          nomineePercentage:
            proposed.nomineePercentage !== undefined && proposed.nomineePercentage !== null
              ? String(proposed.nomineePercentage)
              : undefined,
        },
      });
      return;
    }

    if (request.section === EmployeeChangeRequestSection.EDUCATION) {
      await tx.employeeEducation.create({
        data: {
          employeeId: request.employeeId,
          qualificationType:
            typeof proposed.qualificationType === 'string' ? proposed.qualificationType : undefined,
          degree: String(proposed.degree || ''),
          institution: String(proposed.institution || ''),
          fieldOfStudy:
            typeof proposed.fieldOfStudy === 'string' ? proposed.fieldOfStudy : undefined,
          startYear: typeof proposed.startYear === 'number' ? proposed.startYear : undefined,
          endYear: typeof proposed.endYear === 'number' ? proposed.endYear : undefined,
          grade: typeof proposed.grade === 'string' ? proposed.grade : undefined,
          documentPath:
            typeof proposed.documentPath === 'string' ? proposed.documentPath : undefined,
        },
      });
      return;
    }

    if (request.section === EmployeeChangeRequestSection.EXPERIENCE) {
      await tx.employeeExperience.create({
        data: {
          employeeId: request.employeeId,
          companyName: String(proposed.companyName || ''),
          designation: String(proposed.designation || ''),
          startDate:
            typeof proposed.startDate === 'string' ? new Date(proposed.startDate) : undefined,
          endDate: typeof proposed.endDate === 'string' ? new Date(proposed.endDate) : undefined,
          description: typeof proposed.description === 'string' ? proposed.description : undefined,
          location: typeof proposed.location === 'string' ? proposed.location : undefined,
          referenceName:
            typeof proposed.referenceName === 'string' ? proposed.referenceName : undefined,
          referenceContact:
            typeof proposed.referenceContact === 'string' ? proposed.referenceContact : undefined,
          referenceEmail:
            typeof proposed.referenceEmail === 'string' ? proposed.referenceEmail : undefined,
          isCurrentJob: Boolean(proposed.isCurrentJob),
          documentPath:
            typeof proposed.documentPath === 'string' ? proposed.documentPath : undefined,
          experienceLetterPath:
            typeof proposed.experienceLetterPath === 'string'
              ? proposed.experienceLetterPath
              : undefined,
          backgroundVerificationStatus: this.parseVerificationStatus(
            proposed.backgroundVerificationStatus
          ),
        },
      });
      return;
    }

    throw new BadRequestException('Unsupported profile change request section');
  }

  /**
   * Project an untrusted proposedData object down to an allow-listed set of
   * Employee columns, coercing JSON/date/email fields the same way the direct
   * self-update path does. Keys outside the allow-list are dropped entirely so
   * privileged fields can never be persisted via an approved change request.
   */
  private pickAllowedEmployeeFields(
    proposed: Record<string, unknown>,
    allowedFields: readonly string[]
  ): Record<string, unknown> {
    const jsonFields = new Set([
      'socialProfiles',
      'languagesKnown',
      'hybridSchedule',
      'flexibleHoursAgreement',
    ]);
    const dateFields = new Set(['dateOfBirth', 'visaExpiryDate']);
    const emailFields = new Set(['personalEmail', 'secondaryEmail']);

    const data: Record<string, unknown> = {};
    for (const field of allowedFields) {
      if (!Object.prototype.hasOwnProperty.call(proposed, field)) {
        continue;
      }
      const value = proposed[field];

      if (jsonFields.has(field)) {
        if (value !== undefined) {
          data[field] = this.toJsonValue(value);
        }
        continue;
      }

      if (dateFields.has(field)) {
        if (value === null) {
          data[field] = null;
        } else if (typeof value === 'string' && value.trim()) {
          data[field] = new Date(value);
        } else if (value instanceof Date) {
          data[field] = value;
        }
        continue;
      }

      if (emailFields.has(field) && typeof value === 'string') {
        data[field] = this.normalizeOptionalEmail(value);
        continue;
      }

      data[field] = value;
    }

    return data;
  }

  private async buildLifecycleAuditMetadata(
    dto: CreateEmployeeLifecycleEventDto,
    companyId: string
  ) {
    const baseMetadata = this.ensureObject(dto.auditMetadata);
    // Mass-assignment guard: `auditMetadata` is free-form (@IsObject), so a
    // caller could embed `auditMetadata.employeeUpdate = { payBand, gradeId,
    // employmentStatus, ... }`. Persistence reads `metadata.employeeUpdate`, so
    // any client-supplied employee-update payload must be stripped here; only
    // the validated typed `dto.employeeUpdate` may drive the applied changes.
    delete baseMetadata.employeeUpdate;
    delete baseMetadata.employeeUpdates;
    const employeeUpdate = this.normalizeLifecycleEmployeeUpdateForAudit(dto.employeeUpdate);
    Object.assign(
      employeeUpdate,
      await this.resolveBusinessUnitAssignment(companyId, employeeUpdate),
      await this.resolveCostCenterAssignment(companyId, employeeUpdate)
    );
    const roleChangeEventTypes: EmployeeLifecycleEventType[] = [
      EmployeeLifecycleEventType.PROMOTION,
      EmployeeLifecycleEventType.DEMOTION,
      EmployeeLifecycleEventType.REDESIGNATION,
      EmployeeLifecycleEventType.ROLE_CHANGE,
    ];

    if (dto.eventType === EmployeeLifecycleEventType.TRANSFER) {
      const hasTransferTarget =
        employeeUpdate.departmentId ||
        employeeUpdate.locationId ||
        employeeUpdate.divisionId ||
        employeeUpdate.costCenterId ||
        employeeUpdate.businessUnitId ||
        employeeUpdate.businessUnit ||
        employeeUpdate.subDepartment;

      if (!hasTransferTarget) {
        throw new BadRequestException(
          'Transfer events require at least one organization or location change'
        );
      }
    }

    if (roleChangeEventTypes.includes(dto.eventType)) {
      const hasRoleChange =
        employeeUpdate.designationId ||
        employeeUpdate.gradeId ||
        employeeUpdate.payBand ||
        employeeUpdate.careerTrack;

      if (!hasRoleChange) {
        throw new BadRequestException(
          'Role-change lifecycle events require designation, grade, pay band, or career track updates'
        );
      }
    }

    if (
      dto.eventType === EmployeeLifecycleEventType.SALARY_REVISION &&
      !employeeUpdate.payBand &&
      !employeeUpdate.lastIncrementDate
    ) {
      employeeUpdate.lastIncrementDate = dto.effectiveDate;
    }

    return {
      ...baseMetadata,
      ...(Object.keys(employeeUpdate).length > 0 ? { employeeUpdate } : {}),
    };
  }

  private normalizeLifecycleEmployeeUpdateForAudit(
    payload?: EmployeeLifecycleEmployeeUpdateDto | Record<string, unknown> | null
  ): Record<string, unknown> {
    const source = this.ensureObject(payload as Record<string, unknown> | null | undefined);

    const update: Record<string, unknown> = {};

    const copyString = (key: string) => {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) {
        update[key] = value.trim();
      }
    };

    const copyDateString = (key: string) => {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) {
        update[key] = value.trim();
      }
    };

    [
      'departmentId',
      'designationId',
      'gradeId',
      'locationId',
      'divisionId',
      'costCenterId',
      'reportingManagerId',
      'secondaryManagerId',
      'hrPartnerId',
      'skipLevelManagerId',
      'mentorId',
      'employmentType',
      'employmentStatus',
      'workMode',
      'careerTrack',
      'payBand',
      'subDepartment',
      'businessUnitId',
      'businessUnit',
      'teamId',
      'profitCenterId',
      'workstationNumber',
    ].forEach(copyString);

    [
      'dateOfJoining',
      'confirmationDate',
      'probationEndDate',
      'contractStartDate',
      'contractEndDate',
      'lastPromotionDate',
      'lastIncrementDate',
      'noticePeriodStartDate',
      'lastWorkingDate',
    ].forEach(copyDateString);

    return update;
  }

  private normalizeLifecycleEmployeeUpdateForPersistence(
    payload?: Record<string, unknown> | null
  ): Prisma.EmployeeUncheckedUpdateInput {
    const source = this.normalizeLifecycleEmployeeUpdateForAudit(payload);
    const update: Prisma.EmployeeUncheckedUpdateInput = {};
    const mutableUpdate = update as unknown as Record<string, unknown>;

    const assign = (key: keyof Prisma.EmployeeUncheckedUpdateInput) => {
      if (source[key as string] !== undefined) {
        mutableUpdate[key as string] = source[key as string];
      }
    };

    [
      'departmentId',
      'designationId',
      'gradeId',
      'locationId',
      'divisionId',
      'costCenterId',
      'reportingManagerId',
      'secondaryManagerId',
      'hrPartnerId',
      'skipLevelManagerId',
      'mentorId',
      'employmentType',
      'employmentStatus',
      'workMode',
      'careerTrack',
      'payBand',
      'subDepartment',
      'businessUnitId',
      'businessUnit',
      'teamId',
      'profitCenterId',
      'workstationNumber',
    ].forEach(key => assign(key as keyof Prisma.EmployeeUncheckedUpdateInput));

    const assignDate = (key: keyof Prisma.EmployeeUncheckedUpdateInput) => {
      const raw = source[key as string];
      if (typeof raw === 'string' && raw.trim()) {
        mutableUpdate[key as string] = new Date(raw);
      }
    };

    [
      'dateOfJoining',
      'confirmationDate',
      'probationEndDate',
      'contractStartDate',
      'contractEndDate',
      'lastPromotionDate',
      'lastIncrementDate',
      'noticePeriodStartDate',
      'lastWorkingDate',
    ].forEach(key => assignDate(key as keyof Prisma.EmployeeUncheckedUpdateInput));

    return update;
  }

  private extractCurrentSectionData(employee: any, section: EmployeeChangeRequestSection) {
    if (section === EmployeeChangeRequestSection.PERSONAL_PROFILE) {
      return {
        firstName: employee.firstName,
        middleName: employee.middleName,
        lastName: employee.lastName,
        dateOfBirth: employee.dateOfBirth,
        gender: employee.gender,
        bloodGroup: employee.bloodGroup,
        personalEmail: employee.personalEmail,
        secondaryEmail: employee.secondaryEmail,
        workEmail: employee.workEmail,
        mobilePersonal: employee.mobilePersonal,
        mobileWork: employee.mobileWork,
        nationality: employee.nationality,
        citizenship: employee.citizenship,
        visaStatus: employee.visaStatus,
        visaExpiryDate: employee.visaExpiryDate,
        maritalStatus: employee.maritalStatus,
        profilePhoto: employee.profilePhoto,
        bio: employee.bio,
        socialProfiles: employee.socialProfiles,
        languagesKnown: employee.languagesKnown,
        emergencyContactName: employee.emergencyContactName,
        emergencyContactNumber: employee.emergencyContactNumber,
        emergencyContactRelation: employee.emergencyContactRelation,
      };
    }

    if (section === EmployeeChangeRequestSection.EMPLOYMENT_DETAILS) {
      return {
        employmentType: employee.employmentType,
        employmentStatus: employee.employmentStatus,
        subDepartment: employee.subDepartment,
        businessUnitId: employee.businessUnitId,
        businessUnit: employee.businessUnit,
        workstationNumber: employee.workstationNumber,
        dateOfJoining: employee.dateOfJoining,
        confirmationDate: employee.confirmationDate,
        probationEndDate: employee.probationEndDate,
        contractStartDate: employee.contractStartDate,
        contractEndDate: employee.contractEndDate,
        lastPromotionDate: employee.lastPromotionDate,
        lastIncrementDate: employee.lastIncrementDate,
        noticePeriodStartDate: employee.noticePeriodStartDate,
        lastWorkingDate: employee.lastWorkingDate,
        workMode: employee.workMode,
        hybridSchedule: employee.hybridSchedule,
        remoteWorkAgreementAcceptedAt: employee.remoteWorkAgreementAcceptedAt,
        flexibleHoursAgreement: employee.flexibleHoursAgreement,
        payBand: employee.payBand,
        careerTrack: employee.careerTrack,
      };
    }

    if (section === EmployeeChangeRequestSection.ADDRESS) return employee.addresses || [];
    if (section === EmployeeChangeRequestSection.BANK_DETAILS) return employee.bankAccounts || [];
    if (section === EmployeeChangeRequestSection.DOCUMENTS) return employee.documents || [];
    if (section === EmployeeChangeRequestSection.FAMILY) return employee.familyMembers || [];
    if (section === EmployeeChangeRequestSection.EDUCATION) return employee.education || [];
    if (section === EmployeeChangeRequestSection.EXPERIENCE) return employee.experience || [];

    return {};
  }
}
