import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { PIPEscalationStatus, PIPMidReviewStatus, PIPStatus, Prisma } from '@prisma/client';
import {
  AddCheckInDto,
  CompletePIPMidReviewDto,
  CreatePIPDto,
  CreatePIPMidReviewDto,
  EscalatePIPDto,
  ExtendPIPDto,
  UpdatePIPEscalationDto,
  UpdatePIPOutcomeDto,
} from './dto';
import { NotificationsService } from '../notifications/notifications.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  applyEmployeeIdScope,
  AuthorizationService,
} from '../../common/authorization/authorization.service';

@Injectable()
export class PipService {
  constructor(
    private prisma: PrismaService,
    @Optional() private notificationsService?: NotificationsService,
    @Optional() private readonly domainEvents?: DomainEventsService,
    @Optional() private readonly authorization?: AuthorizationService
  ) {}

  private async validateLinkedReview(reviewId: string | undefined, employeeId: string) {
    if (!reviewId) {
      return;
    }

    const review = await this.prisma.performanceReview.findUnique({
      where: { id: reviewId },
      select: { id: true, employeeId: true },
    });
    if (!review) {
      throw new NotFoundException('Performance review not found');
    }
    if (review.employeeId !== employeeId) {
      throw new BadRequestException('PIP reviewId must reference a review for the same employee');
    }
  }

  private async ensureEmployeeExists(employeeId: string, message = 'Employee not found') {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        workEmail: true,
        personalEmail: true,
        companyId: true,
      },
    });
    if (!employee) {
      throw new NotFoundException(message);
    }
    return employee;
  }

  private assertDateWithinPip(date: Date, pip: { startDate: Date; currentEndDate: Date }) {
    if (date < pip.startDate || date > pip.currentEndDate) {
      throw new BadRequestException('review/check-in date must be within the PIP timeline');
    }
  }

  async create(
    managerId: string,
    hrPartnerId: string | null,
    dto: CreatePIPDto,
    companyId?: string | null
  ) {
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);

    if (endDate <= startDate) {
      throw new BadRequestException('endDate must be after startDate');
    }

    if (!Array.isArray(dto.improvementAreas) || dto.improvementAreas.length === 0) {
      throw new BadRequestException('At least one improvement area is required');
    }

    // SEC-M27: PIP has no companyId column — validate the target employee exists AND
    // belongs to the actor's company before opening a plan against them.
    const employee = await this.ensureEmployeeExists(dto.employeeId);
    if (companyId && employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found');
    }

    await this.validateLinkedReview(dto.reviewId, dto.employeeId);

    const created = await this.prisma.pIP.create({
      data: {
        employeeId: dto.employeeId,
        managerId,
        hrPartnerId,
        reason: dto.reason,
        performanceGaps: dto.performanceGaps || [],
        improvementAreas: (dto.improvementAreas ?? []) as unknown as Prisma.InputJsonValue,
        supportPlan: dto.supportPlan,
        resources: dto.resources || [],
        startDate,
        originalEndDate: endDate,
        currentEndDate: endDate,
        checkInFrequency: dto.checkInFrequency,
        reviewId: dto.reviewId,
        status: PIPStatus.ACTIVE,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
    });
    if (this.domainEvents && employee.companyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: employee.companyId,
        eventKey: 'pip.assigned',
        idempotencyKey: `pip.assigned:${created.id}`,
        payload: {
          recipientEmployeeIds: [dto.employeeId],
          entityType: 'pip',
          entityId: created.id,
          link: '/performance',
          privacy: 'SENSITIVE',
          variables: { title: 'Performance plan' },
        },
      });
      this.domainEvents.kick();
    }
    return created;
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    employeeId?: string;
    managerId?: string;
    status?: PIPStatus;
    companyId?: string | null;
    actor?: AuthenticatedUser | null;
  }) {
    const { skip, take, employeeId, managerId, status, companyId, actor } = params;

    const where: Prisma.PIPWhereInput = {};
    if (managerId) where.managerId = managerId;
    if (status) where.status = status;
    if (actor && this.authorization) {
      const scope = await this.authorization.scopeWhere(actor, 'performance.pip.read');
      const scoped = applyEmployeeIdScope(employeeId, scope);
      if (scoped) where.employeeId = scoped;
    } else if (employeeId) {
      where.employeeId = employeeId;
    }
    // PIP has no companyId column; scope through the tenant-isolated employee relation.
    if (companyId) where.employee = { companyId };

    const [data, total] = await Promise.all([
      this.prisma.pIP.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          _count: { select: { checkIns: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.pIP.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findOne(id: string, companyId?: string | null) {
    const pip = await this.prisma.pIP.findUnique({
      where: { id },
      include: {
        employee: true,
        review: {
          select: { id: true, reviewCycleId: true, finalRating: true, status: true },
        },
        checkIns: {
          orderBy: { checkInDate: 'desc' },
        },
        midReviews: {
          orderBy: { reviewDate: 'desc' },
        },
        escalations: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // PIP has no companyId column; enforce tenant scope via the owning employee and
    // do not leak existence of cross-tenant records.
    if (!pip || (companyId && pip.employee?.companyId !== companyId)) {
      throw new NotFoundException('PIP not found');
    }
    return pip;
  }

  async addCheckIn(
    id: string,
    conductedById: string,
    dto: AddCheckInDto,
    companyId?: string | null
  ) {
    const pip = await this.findOne(id, companyId);
    const checkInDate = new Date(dto.checkInDate);
    this.assertDateWithinPip(checkInDate, pip);

    return this.prisma.pIPCheckIn.create({
      data: {
        pipId: id,
        checkInDate,
        conductedById,
        progressNotes: dto.isMidReview
          ? `[MID_PIP_REVIEW] ${dto.progressNotes}`
          : dto.progressNotes,
        areasImproved: dto.areasImproved || [],
        areasNeedingWork: dto.areasNeedingWork || [],
        overallProgress: dto.overallProgress,
        nextSteps: dto.nextSteps,
        nextCheckInDate: dto.nextCheckInDate ? new Date(dto.nextCheckInDate) : undefined,
      },
    });
  }

  async updateOutcome(id: string, dto: UpdatePIPOutcomeDto, companyId?: string | null) {
    await this.findOne(id, companyId);
    if (
      dto.status !== PIPStatus.PASSED &&
      dto.status !== PIPStatus.FAILED &&
      dto.status !== PIPStatus.CANCELLED
    ) {
      throw new BadRequestException('Outcome status must be one of PASSED, FAILED, or CANCELLED');
    }

    return this.prisma.pIP.update({
      where: { id },
      data: {
        status: dto.status,
        outcome: dto.outcome,
        outcomeNotes: dto.outcomeNotes,
        outcomeDate: new Date(),
      },
    });
  }

  async extend(id: string, dto: ExtendPIPDto, companyId?: string | null) {
    const pip = await this.findOne(id, companyId);
    const newEndDate = new Date(dto.newEndDate);
    if (newEndDate <= pip.currentEndDate) {
      throw new BadRequestException('newEndDate must be later than currentEndDate');
    }

    return this.prisma.pIP.update({
      where: { id },
      data: {
        currentEndDate: newEndDate,
        extensionCount: pip.extensionCount + 1,
        status: PIPStatus.EXTENDED,
        outcomeNotes: dto.reason
          ? [pip.outcomeNotes, `Extension reason: ${dto.reason}`].filter(Boolean).join('\n')
          : pip.outcomeNotes,
      },
    });
  }

  async getActivePIPs(companyId?: string | null) {
    // PIP has no companyId column; scope through the tenant-isolated employee relation.
    const where: Prisma.PIPWhereInput = { status: PIPStatus.ACTIVE };
    if (companyId) where.employee = { companyId };

    return this.prisma.pIP.findMany({
      where,
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: { currentEndDate: 'asc' },
    });
  }

  async getDashboardStats(companyId?: string | null) {
    // PIP has no companyId column; scope counts/groupBy through the tenant-isolated
    // employee relation so dashboard stats never aggregate across tenants.
    const where: Prisma.PIPWhereInput = companyId ? { employee: { companyId } } : {};

    const [total, byStatus] = await Promise.all([
      this.prisma.pIP.count({ where }),
      this.prisma.pIP.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
    ]);

    const byStatusMap = byStatus.reduce(
      (acc, item) => ({ ...acc, [item.status]: item._count }),
      {} as Record<string, number>
    );
    const completedCount =
      (byStatusMap[PIPStatus.PASSED] || 0) + (byStatusMap[PIPStatus.FAILED] || 0);

    return {
      total,
      byStatus: byStatusMap,
      totalPIPs: total,
      activePIPs: byStatusMap[PIPStatus.ACTIVE] || 0,
      completionRate: total > 0 ? Math.round((completedCount / total) * 100) : 0,
    };
  }

  async createMidReview(
    id: string,
    conductedById: string | undefined,
    dto: CreatePIPMidReviewDto,
    companyId?: string | null
  ) {
    const pip = await this.findOne(id, companyId);
    const reviewDate = new Date(dto.reviewDate);
    this.assertDateWithinPip(reviewDate, pip);

    return this.prisma.pIPMidReview.create({
      data: {
        pipId: id,
        reviewDate,
        conductedById,
        progressSummary: dto.progressSummary,
        notes: dto.notes,
        status: PIPMidReviewStatus.SCHEDULED,
      },
    });
  }

  async completeMidReview(
    midReviewId: string,
    conductedById: string,
    dto: CompletePIPMidReviewDto,
    companyId?: string | null
  ) {
    const midReview = await this.prisma.pIPMidReview.findUnique({
      where: { id: midReviewId },
      include: { pip: { include: { employee: { select: { companyId: true } } } } },
    });
    // PIPMidReview has no companyId column; enforce tenant scope via the owning
    // PIP's employee and do not leak existence of cross-tenant records.
    if (!midReview || (companyId && midReview.pip?.employee?.companyId !== companyId)) {
      throw new NotFoundException('PIP mid-review not found');
    }

    const status = dto.status || PIPMidReviewStatus.COMPLETED;
    if (status !== PIPMidReviewStatus.COMPLETED && status !== PIPMidReviewStatus.ESCALATED) {
      throw new BadRequestException('Mid-review completion status must be COMPLETED or ESCALATED');
    }

    return this.prisma.pIPMidReview.update({
      where: { id: midReviewId },
      data: {
        conductedById,
        progressSummary: dto.progressSummary,
        decision: dto.decision,
        notes: dto.notes,
        status,
      },
    });
  }

  async escalateToHr(
    id: string,
    escalatedById: string,
    dto: EscalatePIPDto,
    companyId?: string | null
  ) {
    const [pip, hrEmployee] = await Promise.all([
      this.findOne(id, companyId),
      this.ensureEmployeeExists(dto.escalatedToHrId, 'HR employee not found'),
    ]);

    const escalation = await this.prisma.pIPEscalation.create({
      data: {
        pipId: id,
        escalatedById,
        escalatedToHrId: dto.escalatedToHrId,
        reason: dto.reason,
        status: PIPEscalationStatus.OPEN,
      },
    });

    if (this.notificationsService) {
      await this.notificationsService.sendSystemNotification({
        eventCode: 'PIP_HR_ESCALATION',
        subject: 'PIP escalation requires HR review',
        message: `PIP for employee ${pip.employeeId} was escalated: ${dto.reason}`,
        emailRecipients: [hrEmployee.workEmail || hrEmployee.personalEmail].filter(
          Boolean
        ) as string[],
        channels: ['EMAIL'],
        companyId: hrEmployee.companyId,
        context: {
          pipId: id,
          escalationId: escalation.id,
          employeeId: pip.employeeId,
          escalatedById,
        },
      });
    }

    return escalation;
  }

  async updateEscalation(
    escalationId: string,
    dto: UpdatePIPEscalationDto,
    companyId?: string | null
  ) {
    const escalation = await this.prisma.pIPEscalation.findUnique({
      where: { id: escalationId },
      include: { pip: { include: { employee: { select: { companyId: true } } } } },
    });
    // PIPEscalation has no companyId column; enforce tenant scope via the owning
    // PIP's employee and do not leak existence of cross-tenant records.
    if (!escalation || (companyId && escalation.pip?.employee?.companyId !== companyId)) {
      throw new NotFoundException('PIP escalation not found');
    }

    return this.prisma.pIPEscalation.update({
      where: { id: escalationId },
      data: {
        status: dto.status,
        acknowledgedAt:
          dto.status === PIPEscalationStatus.ACKNOWLEDGED && !escalation.acknowledgedAt
            ? new Date()
            : undefined,
        resolvedAt: dto.status === PIPEscalationStatus.RESOLVED ? new Date() : undefined,
        resolutionNotes: dto.resolutionNotes,
      },
    });
  }
}
