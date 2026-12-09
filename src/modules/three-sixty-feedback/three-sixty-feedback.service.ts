import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { DomainEventsService } from '../notifications/domain-events.service';
import { Prisma } from '@prisma/client';
import {
  ApproveParticipantDto,
  CreateCycleDto,
  CreateQuestionBankItemDto,
  CreateRequestDto,
  EnrollSubjectsDto,
  GenerateGapAnalysisDto,
  NominateParticipantDto,
  SubmitResponseDto,
  UpdateQuestionBankItemDto,
} from './dto';

@Injectable()
export class ThreeSixtyFeedbackService {
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly domainEvents?: DomainEventsService
  ) {}

  private formatEnumLabel(value?: string | null) {
    return String(value || '')
      .split('_')
      .map(segment => (segment ? segment.charAt(0) + segment.slice(1).toLowerCase() : segment))
      .join(' ')
      .trim();
  }

  private async ensureCycleExists(cycleId: string) {
    const cycle = await this.prisma.threeSixtyFeedbackCycle.findUnique({
      where: { id: cycleId },
      select: { id: true, isCompleted: true, questionnaire: true },
    });
    if (!cycle) {
      throw new NotFoundException('360 feedback cycle not found');
    }
    if (cycle.isCompleted) {
      throw new BadRequestException('Cannot modify a completed 360 feedback cycle');
    }
    return cycle;
  }

  private async ensureEmployeeExists(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
  }

  /**
   * SEC-024: 360 subjects/reviewers are bare employee id strings (no Prisma relation),
   * so tenant scope is enforced by resolving the employee's company. Verifies the given
   * employee exists AND belongs to the actor's company. Throws NotFound (no existence
   * leak) on a cross-tenant employee. Super-admins / unscoped callers (companyId null) pass.
   */
  private async assertEmployeeInCompany(employeeId: string, companyId?: string | null) {
    if (!companyId) {
      return;
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    });
    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found');
    }
  }

  /**
   * SEC: the multi-rater report (and the gap analysis derived from it) exposes averaged
   * ratings AND verbatim reviewer comments for the subject. Tenant scope alone is not
   * enough — any manager in the tenant would otherwise read every employee's confidential
   * 360. Restrict disclosure to: the subject themself, the subject's reporting / skip-level
   * manager, or an HR admin. Resolves the subject once (company + manager line) so the
   * check also enforces tenant scope (NotFound on a cross-tenant subject, no existence leak).
   */
  private async assertReportAccess(
    employeeId: string,
    companyId?: string | null,
    viewer?: { actorEmployeeId?: string; actorIsHrAdmin?: boolean }
  ) {
    // HR admins / super-admins keep full governance visibility — only the tenant-scope
    // guard applies for them (and super-admins with companyId null bypass that too).
    const isHrViewer = !viewer || viewer.actorIsHrAdmin;

    // Resolve the subject (company + manager line) only when a check actually needs it,
    // so super-admin/HR cross-tenant reads keep their existing pass-through behavior.
    if (!companyId && isHrViewer) {
      return;
    }

    const subject = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true, reportingManagerId: true, skipLevelManagerId: true },
    });

    // Tenant scope: cross-tenant (or missing) subject is hidden. Super-admins
    // (companyId null) skip the company match.
    if (!subject || (companyId && subject.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }

    if (isHrViewer) {
      return;
    }

    const actorEmployeeId = viewer?.actorEmployeeId;
    const isSubject = !!actorEmployeeId && actorEmployeeId === employeeId;
    const isSubjectManager =
      !!actorEmployeeId &&
      (subject.reportingManagerId === actorEmployeeId ||
        subject.skipLevelManagerId === actorEmployeeId);

    if (!isSubject && !isSubjectManager) {
      throw new ForbiddenException(
        "Only the subject, the subject's manager, or an HR admin can access this report"
      );
    }
  }

  private normalizeQuestionBankItem(item: {
    id?: string;
    questionText: string;
    competencyCode: string;
    competencyName?: string | null;
    category?: string | null;
    scale?: unknown;
  }) {
    return {
      id: item.id,
      questionText: item.questionText,
      competencyCode: item.competencyCode,
      competencyName: item.competencyName || undefined,
      category: item.category || undefined,
      scale: item.scale || undefined,
    };
  }

  private async getQuestionBankItemsByIds(ids?: string[]) {
    if (!ids?.length) {
      return [];
    }

    const uniqueIds = [...new Set(ids)];
    const items = await this.prisma.threeSixtyQuestionBankItem.findMany({
      where: {
        id: { in: uniqueIds },
        isActive: true,
      },
    });
    if (items.length !== uniqueIds.length) {
      throw new NotFoundException('One or more 360 question bank items were not found');
    }
    return items.map(item => this.normalizeQuestionBankItem(item));
  }

  // Cycle Management
  async createCycle(dto: CreateCycleDto) {
    const bankItems = await this.getQuestionBankItemsByIds(dto.questionBankItemIds);
    const questionnaire =
      dto.questionnaire ||
      (bankItems.length > 0 ? bankItems : undefined) ||
      (dto.questionBank || []).map(item => ({
        ...item,
        competencyMap: dto.competencyMap || {},
      }));

    return this.prisma.threeSixtyFeedbackCycle.create({
      data: {
        name: dto.name,
        description: dto.description,
        year: dto.year,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        isAnonymous: dto.isAnonymous ?? true,
        minResponses: dto.minResponses ?? 3,
        questionnaire: questionnaire || [],
      },
    });
  }

  async findAllCycles(year?: number, companyId?: string | null) {
    const where: Prisma.ThreeSixtyFeedbackCycleWhereInput = {};
    if (year) {
      where.year = year;
    }
    // Scope by the cycle's own tenant column. It must NOT be scoped transitively
    // through its requests: a cycle is created empty, so a "has a request whose
    // subject is in my company" filter hides every freshly created cycle from the
    // HR admin who just created it (and requests can only be added from the cycle
    // once it is selectable). null companyId (super-admin) => no scope.
    if (companyId) {
      where.companyId = companyId;
    }
    return this.prisma.threeSixtyFeedbackCycle.findMany({
      where,
      include: {
        _count: { select: { requests: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * 360 feedback subjects/reviewers are stored as bare employee id strings (no Prisma
   * relation), so tenant scope is enforced by resolving the company's employee ids.
   */
  private async resolveCompanyEmployeeIds(companyId: string): Promise<string[]> {
    const employees = await this.prisma.employee.findMany({
      where: { companyId },
      select: { id: true },
    });
    return employees.map(employee => employee.id);
  }

  /**
   * SEC: a cycle belongs to the tenant named by its own companyId column (set on
   * create by the Prisma tenant middleware, and enforced by DB RLS). Throws
   * NotFound (no existence leak) on a cross-tenant cycle. Super-admins / unscoped
   * callers (companyId null) pass.
   */
  private async assertCycleInCompany(cycleId: string, companyId?: string | null) {
    if (!companyId) {
      return;
    }
    const cycle = await this.prisma.threeSixtyFeedbackCycle.findFirst({
      where: { id: cycleId, companyId },
      select: { id: true },
    });
    if (!cycle) {
      throw new NotFoundException('360 feedback cycle not found');
    }
  }

  private readonly employeeSummarySelect = {
    id: true,
    firstName: true,
    lastName: true,
    employeeCode: true,
    workEmail: true,
    reportingManagerId: true,
  } as const;

  private async loadEmployeeSummaries(ids: string[]) {
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return new Map<string, {
        id: string;
        firstName: string | null;
        lastName: string | null;
        employeeCode: string | null;
        workEmail: string | null;
        reportingManagerId: string | null;
      }>();
    }
    const employees = (await this.prisma.employee.findMany({
      where: { id: { in: uniqueIds } },
      select: this.employeeSummarySelect,
    })) || [];
    return new Map(employees.map(employee => [employee.id, employee]));
  }

  private async withEmployeeSummaries<
    T extends {
      subjectEmployeeId?: string;
      reviewerEmployeeId?: string;
      nominatedById?: string | null;
    },
  >(rows: T[]) {
    const map = await this.loadEmployeeSummaries(
      rows.flatMap(row =>
        [row.subjectEmployeeId, row.reviewerEmployeeId, row.nominatedById].filter(
          (id): id is string => Boolean(id)
        )
      )
    );
    return rows.map(row => ({
      ...row,
      subjectEmployee: row.subjectEmployeeId ? map.get(row.subjectEmployeeId) || null : null,
      reviewerEmployee: row.reviewerEmployeeId ? map.get(row.reviewerEmployeeId) || null : null,
    }));
  }

  private summarizeCycleProgress(
    requests: Array<{
      isCompleted?: boolean | null;
      isDeclined?: boolean | null;
      nominatedById?: string | null;
      approvedById?: string | null;
    }>
  ) {
    const total = requests.length;
    const completed = requests.filter(request => request.isCompleted).length;
    const declined = requests.filter(request => request.isDeclined).length;
    const pendingApproval = requests.filter(
      request =>
        Boolean(request.nominatedById) &&
        !request.approvedById &&
        !request.isCompleted &&
        !request.isDeclined
    ).length;
    const pending = Math.max(0, total - completed - declined - pendingApproval);
    return { total, completed, declined, pendingApproval, pending };
  }

  async findCycle(id: string, companyId?: string | null) {
    // SEC: scope by the cycle's company so a caller cannot read another tenant's
    // cycle / its request roster.
    await this.assertCycleInCompany(id, companyId);
    const cycle = await this.prisma.threeSixtyFeedbackCycle.findUnique({
      where: { id },
      include: {
        requests: {
          include: {
            _count: { select: { responses: true } },
          },
        },
      },
    });

    if (!cycle) throw new NotFoundException('360 feedback cycle not found');
    const requests = await this.withEmployeeSummaries(cycle.requests || []);
    return {
      ...cycle,
      requests,
      progress: this.summarizeCycleProgress(requests),
    };
  }

  /** Formally close a 360 cycle so no further modifications/responses are accepted. */
  async completeCycle(id: string, companyId?: string | null) {
    // SEC: a caller may only complete a cycle that belongs to their tenant.
    await this.assertCycleInCompany(id, companyId);
    await this.ensureCycleExists(id);
    return this.prisma.threeSixtyFeedbackCycle.update({
      where: { id },
      data: { isCompleted: true },
    });
  }

  /** Reopen a previously completed 360 cycle. */
  async reopenCycle(id: string, companyId?: string | null) {
    // SEC: a caller may only reopen a cycle that belongs to their tenant.
    await this.assertCycleInCompany(id, companyId);
    const cycle = await this.prisma.threeSixtyFeedbackCycle.findUnique({ where: { id } });
    if (!cycle) throw new NotFoundException('360 feedback cycle not found');
    return this.prisma.threeSixtyFeedbackCycle.update({
      where: { id },
      data: { isCompleted: false },
    });
  }

  // Request Management
  async createRequest(cycleId: string, dto: CreateRequestDto, companyId?: string | null) {
    await this.ensureCycleExists(cycleId);
    if (
      dto.subjectEmployeeId === dto.reviewerEmployeeId &&
      dto.reviewerType.toUpperCase() !== 'SELF'
    ) {
      throw new BadRequestException('subjectEmployeeId and reviewerEmployeeId must be different');
    }

    // SEC-024: subject/reviewer/nominator must all belong to the actor's company so a
    // caller cannot create cross-tenant feedback requests with arbitrary employee ids.
    await Promise.all([
      this.assertEmployeeInCompany(dto.subjectEmployeeId, companyId),
      this.assertEmployeeInCompany(dto.reviewerEmployeeId, companyId),
      dto.nominatedById
        ? this.assertEmployeeInCompany(dto.nominatedById, companyId)
        : Promise.resolve(),
    ]);

    const requiresManagerApproval =
      Boolean(dto.nominatedById) &&
      ['PEER', 'DIRECT_REPORT', 'EXTERNAL'].includes(dto.reviewerType.toUpperCase());

    const created = await this.prisma.threeSixtyFeedbackRequest.create({
      data: {
        cycleId,
        subjectEmployeeId: dto.subjectEmployeeId,
        reviewerEmployeeId: dto.reviewerEmployeeId,
        reviewerType: dto.reviewerType.toUpperCase(),
        nominatedById: dto.nominatedById,
        approvedById: requiresManagerApproval ? null : dto.subjectEmployeeId,
      },
    });
    if (this.domainEvents && companyId) {
      const nominated = Boolean(dto.nominatedById);
      await this.domainEvents.enqueue(this.prisma, {
        companyId,
        eventKey: nominated
          ? 'three_sixty.nomination_requested'
          : 'three_sixty.evaluation_requested',
        idempotencyKey: `${nominated ? 'three_sixty.nomination_requested' : 'three_sixty.evaluation_requested'}:${created.id}`,
        payload: {
          recipientEmployeeIds: [dto.reviewerEmployeeId],
          entityType: '360_request',
          entityId: created.id,
          link: '/performance/360-feedback',
          privacy: 'SENSITIVE',
          variables: { title: '360 evaluation' },
        },
      });
      this.domainEvents.kick();
    }
    return created;
  }

  async createBulkRequests(
    cycleId: string,
    requests: CreateRequestDto[],
    companyId?: string | null
  ) {
    await this.ensureCycleExists(cycleId);

    // SEC-024: validate every subject/reviewer/nominator belongs to the actor's company
    // before bulk-creating requests (prevents cross-tenant enrollment).
    if (companyId) {
      const employeeIds = [
        ...new Set(
          requests.flatMap(
            req =>
              [req.subjectEmployeeId, req.reviewerEmployeeId, req.nominatedById].filter(
                Boolean
              ) as string[]
          )
        ),
      ];
      const companyEmployeeIds = new Set(await this.resolveCompanyEmployeeIds(companyId));
      const foreign = employeeIds.find(id => !companyEmployeeIds.has(id));
      if (foreign) {
        throw new NotFoundException('Employee not found');
      }
    }

    const data = requests.map(req => ({
      cycleId,
      subjectEmployeeId: req.subjectEmployeeId,
      reviewerEmployeeId: req.reviewerEmployeeId,
      reviewerType: req.reviewerType.toUpperCase(),
      nominatedById: req.nominatedById,
      approvedById:
        req.nominatedById &&
        ['PEER', 'DIRECT_REPORT', 'EXTERNAL'].includes(req.reviewerType.toUpperCase())
          ? null
          : req.subjectEmployeeId,
    }));

    await this.prisma.threeSixtyFeedbackRequest.createMany({
      data,
      skipDuplicates: true,
    });

    return { created: data.length };
  }

  /**
   * greytHR-style kickoff: pick subjects, then auto-create Self + Manager
   * (and optional Direct Report) requests so reviewers immediately see pending work.
   */
  async enrollSubjects(cycleId: string, dto: EnrollSubjectsDto, companyId?: string | null) {
    await this.ensureCycleExists(cycleId);
    await this.assertCycleInCompany(cycleId, companyId);

    const subjectIds = [...new Set((dto.subjectEmployeeIds || []).filter(Boolean))];
    if (subjectIds.length === 0) {
      throw new BadRequestException('subjectEmployeeIds is required');
    }

    const subjects = await this.prisma.employee.findMany({
      where: {
        id: { in: subjectIds },
        ...(companyId ? { companyId } : {}),
      },
      select: { id: true, reportingManagerId: true },
    });
    if (subjects.length !== subjectIds.length) {
      throw new NotFoundException('Employee not found');
    }

    const includeSelf = dto.includeSelf !== false;
    const includeManager = dto.includeManager !== false;
    const includeDirectReports = Boolean(dto.includeDirectReports);

    const requests: Array<{
      cycleId: string;
      subjectEmployeeId: string;
      reviewerEmployeeId: string;
      reviewerType: string;
      approvedById: string;
    }> = [];

    for (const subject of subjects) {
      if (includeSelf) {
        requests.push({
          cycleId,
          subjectEmployeeId: subject.id,
          reviewerEmployeeId: subject.id,
          reviewerType: 'SELF',
          approvedById: subject.id,
        });
      }
      if (
        includeManager &&
        subject.reportingManagerId &&
        subject.reportingManagerId !== subject.id
      ) {
        if (companyId) {
          await this.assertEmployeeInCompany(subject.reportingManagerId, companyId);
        }
        requests.push({
          cycleId,
          subjectEmployeeId: subject.id,
          reviewerEmployeeId: subject.reportingManagerId,
          reviewerType: 'MANAGER',
          approvedById: subject.id,
        });
      }
    }

    if (includeDirectReports) {
      const reports = await this.prisma.employee.findMany({
        where: {
          reportingManagerId: { in: subjectIds },
          isActive: true,
          ...(companyId ? { companyId } : {}),
        },
        select: { id: true, reportingManagerId: true },
      });
      for (const report of reports) {
        if (!report.reportingManagerId || report.id === report.reportingManagerId) {
          continue;
        }
        requests.push({
          cycleId,
          subjectEmployeeId: report.reportingManagerId,
          reviewerEmployeeId: report.id,
          reviewerType: 'DIRECT_REPORT',
          approvedById: report.reportingManagerId,
        });
      }
    }

    if (requests.length === 0) {
      return { created: 0, requested: 0 };
    }

    const result = await this.prisma.threeSixtyFeedbackRequest.createMany({
      data: requests,
      skipDuplicates: true,
    });

    return { created: result.count, requested: requests.length };
  }

  async getPendingRequests(reviewerEmployeeId: string, companyId?: string | null) {
    // SEC-024: a reviewer's pending queue may only be read by the reviewer themselves or
    // an HR admin within the same tenant. Verify the reviewer belongs to the actor company.
    await this.assertEmployeeInCompany(reviewerEmployeeId, companyId);
    const pending = await this.prisma.threeSixtyFeedbackRequest.findMany({
      where: {
        reviewerEmployeeId,
        isCompleted: false,
        isDeclined: false,
        OR: [{ nominatedById: null }, { approvedById: { not: null } }],
        cycle: { isCompleted: false },
      },
      include: {
        cycle: {
          select: { id: true, name: true, isAnonymous: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return this.withEmployeeSummaries(pending);
  }

  /**
   * greytHR-style ESS: cycles the employee is enrolled in as the person being
   * reviewed, with rater progress so they can nominate peers and open a report.
   */
  async getMyParticipation(employeeId: string, companyId?: string | null) {
    await this.assertEmployeeInCompany(employeeId, companyId);
    const requests = await this.prisma.threeSixtyFeedbackRequest.findMany({
      where: { subjectEmployeeId: employeeId },
      include: {
        cycle: {
          select: {
            id: true,
            name: true,
            year: true,
            startDate: true,
            endDate: true,
            isCompleted: true,
            isAnonymous: true,
            minResponses: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const hydrated = await this.withEmployeeSummaries(requests);
    const byCycle = new Map<string, typeof hydrated>();
    for (const request of hydrated) {
      const list = byCycle.get(request.cycleId) || [];
      list.push(request);
      byCycle.set(request.cycleId, list);
    }

    return {
      cycles: [...byCycle.values()].map(cycleRequests => {
        const cycle = cycleRequests[0]?.cycle;
        const isAnonymous = Boolean(cycle?.isAnonymous);
        const progress = this.summarizeCycleProgress(cycleRequests);
        return {
          cycleId: cycle?.id || cycleRequests[0]?.cycleId,
          name: cycle?.name,
          year: cycle?.year,
          startDate: cycle?.startDate,
          endDate: cycle?.endDate,
          isCompleted: Boolean(cycle?.isCompleted),
          isAnonymous,
          minResponses: cycle?.minResponses ?? 0,
          progress,
          meetsMinimum: progress.completed >= (cycle?.minResponses || 0),
          requests: cycleRequests.map(request => {
            const hideReviewer =
              isAnonymous &&
              !['SELF', 'PEER', 'EXTERNAL'].includes(
                String(request.reviewerType || '').toUpperCase()
              );
            return hideReviewer
              ? { ...request, reviewerEmployee: null, redactReviewer: true }
              : { ...request, redactReviewer: false };
          }),
        };
      }),
    };
  }

  async nominateParticipant(
    cycleId: string,
    nominatedById: string,
    dto: NominateParticipantDto,
    companyId?: string | null,
    options?: { actorIsHrAdmin?: boolean }
  ) {
    if (!options?.actorIsHrAdmin && nominatedById !== dto.subjectEmployeeId) {
      const subject = await this.prisma.employee.findUnique({
        where: { id: dto.subjectEmployeeId },
        select: { reportingManagerId: true, skipLevelManagerId: true },
      });
      const isManager =
        !!subject &&
        (subject.reportingManagerId === nominatedById ||
          subject.skipLevelManagerId === nominatedById);
      if (!isManager) {
        throw new ForbiddenException(
          'You can only nominate reviewers for yourself or your direct reports'
        );
      }
    }
    return this.createRequest(
      cycleId,
      {
        ...dto,
        nominatedById,
      },
      companyId
    );
  }

  async approveParticipant(
    requestId: string,
    approvedById: string,
    dto?: ApproveParticipantDto,
    options?: { actorIsHrAdmin?: boolean; companyId?: string | null }
  ) {
    const request = await this.prisma.threeSixtyFeedbackRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Feedback request not found');
    }

    if (request.isDeclined) {
      throw new BadRequestException('Cannot approve a declined request');
    }

    // 360 subjects are stored as bare employee id strings (no Prisma relation).
    // Resolve the subject once when either tenant scope or the manager-line check
    // needs it, so the leaf write cannot be performed cross-tenant.
    const needsSubject = !!options?.companyId || !options?.actorIsHrAdmin;
    const subject = needsSubject
      ? await this.prisma.employee.findUnique({
          where: { id: request.subjectEmployeeId },
          select: { companyId: true, reportingManagerId: true, skipLevelManagerId: true },
        })
      : null;

    // Enforce tenant scope via the subject's company. Do not leak existence of
    // cross-tenant requests (even to an HR admin bound to another company).
    if (options?.companyId && subject?.companyId !== options.companyId) {
      throw new NotFoundException('Feedback request not found');
    }

    // Spec 8.5: participant nominations are approved by the subject's manager.
    // Verify the approver is the reporting / skip-level manager of the subject
    // (or an HR admin); otherwise an unrelated manager could approve raters.
    if (!options?.actorIsHrAdmin) {
      const isSubjectManager =
        !!subject &&
        (subject.reportingManagerId === approvedById ||
          subject.skipLevelManagerId === approvedById);
      if (!isSubjectManager) {
        throw new ForbiddenException(
          "Only the subject's manager or an HR admin can approve this participant"
        );
      }
    }

    // Only record the approver. Do NOT write the approval note into declineReason —
    // that column means "why a request was declined" (set together with isDeclined=true by
    // declineRequest), so storing an approval note there left approved, never-declined
    // requests carrying a bogus decline reason. There is no approval-notes column; the note
    // is intentionally not persisted here rather than corrupting decline semantics.
    return this.prisma.threeSixtyFeedbackRequest.update({
      where: { id: requestId },
      data: {
        approvedById,
      },
    });
  }

  // Response submission
  async submitResponses(
    requestId: string,
    responses: SubmitResponseDto[],
    reviewerEmployeeId: string
  ) {
    const request = await this.prisma.threeSixtyFeedbackRequest.findUnique({
      where: { id: requestId },
      include: {
        cycle: {
          select: { id: true, isCompleted: true },
        },
      },
    });

    if (!request) throw new NotFoundException('Feedback request not found');
    if (request.reviewerEmployeeId !== reviewerEmployeeId) {
      throw new BadRequestException('You can only respond to feedback requests assigned to you');
    }
    if (request.isCompleted) {
      throw new BadRequestException('Feedback request is already completed');
    }
    if (request.isDeclined) {
      throw new BadRequestException('Cannot respond to a declined request');
    }
    if (request.nominatedById && !request.approvedById) {
      throw new BadRequestException('Participant nomination is pending manager approval');
    }
    if (request.cycle.isCompleted) {
      throw new BadRequestException('Cannot submit responses for a completed cycle');
    }

    // Create responses
    await this.prisma.threeSixtyFeedbackResponse.createMany({
      data: responses.map(r => ({
        requestId,
        questionId: r.questionId,
        questionText: r.questionText,
        competencyCode: r.competencyCode,
        rating: r.rating,
        comment: r.comment,
      })),
    });

    // Mark request as completed
    await this.prisma.threeSixtyFeedbackRequest.update({
      where: { id: requestId },
      data: {
        isCompleted: true,
        completedAt: new Date(),
      },
    });

    return { submitted: responses.length };
  }

  async declineRequest(requestId: string, reason?: string, reviewerEmployeeId?: string) {
    const request = await this.prisma.threeSixtyFeedbackRequest.findUnique({
      where: { id: requestId },
      select: { id: true, reviewerEmployeeId: true, cycle: { select: { isCompleted: true } } },
    });
    if (!request) {
      throw new NotFoundException('Feedback request not found');
    }
    if (!reviewerEmployeeId || request.reviewerEmployeeId !== reviewerEmployeeId) {
      throw new BadRequestException('You can only decline feedback requests assigned to you');
    }
    if (request.cycle.isCompleted) {
      throw new BadRequestException('Cannot decline a request in a completed cycle');
    }

    return this.prisma.threeSixtyFeedbackRequest.update({
      where: { id: requestId },
      data: {
        isDeclined: true,
        declineReason: reason,
      },
    });
  }

  async getQuestionBank(cycleId: string, companyId?: string | null) {
    // SEC: scope by the cycle's company so a caller cannot read another tenant's
    // cycle questionnaire.
    await this.assertCycleInCompany(cycleId, companyId);
    const cycle = await this.prisma.threeSixtyFeedbackCycle.findUnique({
      where: { id: cycleId },
      select: { id: true, questionnaire: true },
    });
    if (!cycle) {
      throw new NotFoundException('360 feedback cycle not found');
    }
    return {
      cycleId,
      questionnaire: Array.isArray(cycle.questionnaire) ? cycle.questionnaire : [],
    };
  }

  // Report generation
  async getEmployeeReport(
    cycleId: string,
    employeeId: string,
    companyId?: string | null,
    viewer?: { actorEmployeeId?: string; actorIsHrAdmin?: boolean }
  ) {
    // SEC-024 + SEC: the multi-rater report exposes averaged ratings + verbatim comments
    // for the subject; only disclose it to the subject, the subject's manager, or HR
    // admin (and only when the subject belongs to the actor's company).
    await this.assertReportAccess(employeeId, companyId, viewer);
    const [cycle, requests] = await Promise.all([
      this.prisma.threeSixtyFeedbackCycle.findUnique({
        where: { id: cycleId },
        select: { questionnaire: true, minResponses: true },
      }),
      this.prisma.threeSixtyFeedbackRequest.findMany({
        where: {
          cycleId,
          subjectEmployeeId: employeeId,
        },
        include: {
          responses: true,
        },
      }),
    ]);

    if (!cycle) {
      throw new NotFoundException('360 feedback cycle not found');
    }

    const completedRequests = requests.filter(request => request.isCompleted);
    const declinedRequests = requests.filter(request => request.isDeclined);
    const meetsMinimum = completedRequests.length >= cycle.minResponses;

    // Aggregate responses by question
    const questionAggregates: Record<
      string,
      {
        questionText: string;
        ratings: number[];
        comments: string[];
        byType: Record<string, number[]>;
      }
    > = {};

    for (const request of completedRequests) {
      for (const response of request.responses) {
        if (!questionAggregates[response.questionId]) {
          questionAggregates[response.questionId] = {
            questionText: response.questionText,
            ratings: [],
            comments: [],
            byType: {},
          };
        }

        const agg = questionAggregates[response.questionId];
        if (response.rating) agg.ratings.push(response.rating);
        if (response.comment) agg.comments.push(response.comment);

        if (!agg.byType[request.reviewerType]) {
          agg.byType[request.reviewerType] = [];
        }
        if (response.rating) {
          agg.byType[request.reviewerType].push(response.rating);
        }
      }
    }

    const questionnaire = Array.isArray(cycle.questionnaire) ? cycle.questionnaire : [];
    const competencyByQuestion: Record<string, string> = {};
    for (const entry of questionnaire) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue;
      }
      const item = entry as Record<string, unknown>;
      if (item.id && item.competencyCode) {
        competencyByQuestion[String(item.id)] = String(item.competencyCode);
      }
    }

    // Calculate averages
    const report = Object.entries(questionAggregates).map(([qId, agg]) => ({
      questionId: qId,
      questionText: agg.questionText,
      averageRating:
        agg.ratings.length > 0 ? agg.ratings.reduce((a, b) => a + b, 0) / agg.ratings.length : null,
      totalResponses: agg.ratings.length,
      comments: agg.comments,
      competencyCode:
        competencyByQuestion[qId] ||
        requests.flatMap(request => request.responses).find(response => response.questionId === qId)
          ?.competencyCode ||
        null,
      ratingsByType: Object.entries(agg.byType).reduce(
        (acc, [type, ratings]) => ({
          ...acc,
          [type]: ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
        }),
        {}
      ),
    }));

    const gapAnalysis = report
      .filter(item => item.averageRating !== null && item.averageRating < 3)
      .map(item => ({
        questionId: item.questionId,
        competencyCode: item.competencyCode,
        averageRating: item.averageRating,
        recommendedAction: item.competencyCode
          ? `Create a focused development action plan for ${this.formatEnumLabel(item.competencyCode)} and reassess next cycle.`
          : 'Create a focused development action plan and reassess next cycle.',
      }));

    return {
      employeeId,
      cycleId,
      totalReviewers: requests.filter(request => !request.isDeclined).length,
      completedResponses: completedRequests.length,
      pendingResponses: requests.filter(request => !request.isCompleted && !request.isDeclined)
        .length,
      declinedResponses: declinedRequests.length,
      minResponses: cycle.minResponses,
      meetsMinimum,
      questions: report,
      gapAnalysis: meetsMinimum ? gapAnalysis : [],
    };
  }

  async listQuestionBank(activeOnly = true) {
    return this.prisma.threeSixtyQuestionBankItem.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: [{ competencyCode: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async createQuestionBankItem(createdById: string | undefined, dto: CreateQuestionBankItemDto) {
    return this.prisma.threeSixtyQuestionBankItem.create({
      data: {
        questionText: dto.questionText,
        competencyCode: dto.competencyCode.trim().toUpperCase(),
        competencyName: dto.competencyName,
        category: dto.category,
        scale: JSON.parse(JSON.stringify(dto.scale || {})),
        createdById,
      },
    });
  }

  async updateQuestionBankItem(id: string, dto: UpdateQuestionBankItemDto) {
    const existing = await this.prisma.threeSixtyQuestionBankItem.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('360 question bank item not found');
    }

    return this.prisma.threeSixtyQuestionBankItem.update({
      where: { id },
      data: {
        questionText: dto.questionText,
        competencyCode: dto.competencyCode?.trim().toUpperCase(),
        competencyName: dto.competencyName,
        category: dto.category,
        scale:
          dto.scale === undefined
            ? undefined
            : (JSON.parse(JSON.stringify(dto.scale)) as Prisma.InputJsonValue),
        isActive: dto.isActive,
      },
    });
  }

  async generateGapAnalysis(
    cycleId: string,
    employeeId: string,
    generatedById: string | undefined,
    dto: GenerateGapAnalysisDto = {},
    companyId?: string | null,
    viewer?: { actorEmployeeId?: string; actorIsHrAdmin?: boolean }
  ) {
    // SEC-024 + SEC: getEmployeeReport enforces both tenant scope and that the actor is
    // the subject, the subject's manager, or an HR admin before disclosing comments.
    const report = await this.getEmployeeReport(cycleId, employeeId, companyId, viewer);
    if (!report.meetsMinimum) {
      throw new BadRequestException(
        `Minimum ${report.minResponses} completed responses are required for report generation`
      );
    }
    const threshold = dto.threshold ?? 3;
    const competencyGroups = new Map<
      string,
      { ratings: number[]; questionIds: string[]; questionTexts: string[] }
    >();

    for (const question of report.questions) {
      if (question.averageRating === null) {
        continue;
      }
      const competencyCode = question.competencyCode || `QUESTION_${question.questionId}`;
      const group =
        competencyGroups.get(competencyCode) ||
        ({ ratings: [], questionIds: [], questionTexts: [] } as {
          ratings: number[];
          questionIds: string[];
          questionTexts: string[];
        });
      group.ratings.push(question.averageRating);
      group.questionIds.push(question.questionId);
      group.questionTexts.push(question.questionText);
      competencyGroups.set(competencyCode, group);
    }

    const competencyAverages = [...competencyGroups.entries()].map(([competencyCode, group]) => {
      const averageRating =
        group.ratings.reduce((sum, rating) => sum + rating, 0) / group.ratings.length;
      return {
        competencyCode,
        averageRating,
        questionIds: group.questionIds,
        questionTexts: group.questionTexts,
        recommendedAction:
          averageRating < threshold
            ? `Create a focused development action plan for ${this.formatEnumLabel(
                competencyCode
              )} and reassess next cycle.`
            : null,
      };
    });

    const competencyGaps = competencyAverages.filter(item => item.averageRating < threshold);
    const ratedQuestions = report.questions.filter(item => item.averageRating !== null);
    const overallAverage =
      ratedQuestions.length > 0
        ? ratedQuestions.reduce((sum, item) => sum + Number(item.averageRating), 0) /
          ratedQuestions.length
        : null;

    return this.prisma.threeSixtyGapAnalysis.upsert({
      where: {
        cycleId_employeeId: {
          cycleId,
          employeeId,
        },
      },
      update: {
        generatedById,
        overallAverage,
        minResponses: report.totalReviewers,
        competencyGaps,
        summary: {
          threshold,
          totalQuestions: report.questions.length,
          totalCompetencies: competencyAverages.length,
          gapCount: competencyGaps.length,
        },
      },
      create: {
        cycleId,
        employeeId,
        generatedById,
        overallAverage,
        minResponses: report.totalReviewers,
        competencyGaps,
        summary: {
          threshold,
          totalQuestions: report.questions.length,
          totalCompetencies: competencyAverages.length,
          gapCount: competencyGaps.length,
        },
      },
    });
  }

  async getStoredGapAnalysis(
    cycleId: string,
    employeeId: string,
    companyId?: string | null,
    viewer?: { actorEmployeeId?: string; actorIsHrAdmin?: boolean }
  ) {
    // SEC-024 + SEC: the stored gap analysis is derived from the subject's multi-rater
    // report; only disclose it to the subject, the subject's manager, or HR admin within
    // the actor's company.
    await this.assertReportAccess(employeeId, companyId, viewer);
    const analysis = await this.prisma.threeSixtyGapAnalysis.findUnique({
      where: {
        cycleId_employeeId: {
          cycleId,
          employeeId,
        },
      },
    });
    if (!analysis) {
      throw new NotFoundException('360 gap analysis not found');
    }
    return analysis;
  }
}
