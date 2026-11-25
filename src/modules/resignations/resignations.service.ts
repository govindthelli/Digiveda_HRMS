import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  DEFAULT_APP_LOCALE,
  formatLocaleDate,
  resolveCompanyLocale,
} from '../../common/utils/locale.util';
import {
  SubmitResignationDto,
  UpdateResignationDto,
  ProcessResignationDto,
  UpsertKnowledgeTransferPlanDto,
  CreateHandoverTaskDto,
  UpdateHandoverTaskDto,
  SubmitExitSurveyDto,
} from './dto';
import {
  Prisma,
  ResignationStatus,
  ClearanceDepartment,
  ClearanceStatus,
  ExitDocumentType,
  OffboardingTaskStatus,
  AlumniStatus,
} from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
const PRIVILEGED_RESIGNATION_SUBMITTER_ROLES = new Set(['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER']);
/**
 * Roles that read a colleague's resignation in the payroll F&F workspace through
 * the finance view (Q3): settlement-relevant fields stay, the exit interview,
 * exit survey and approver comments are removed.
 */
const FNF_FINANCE_VIEW_ROLES = new Set(['FINANCE_ADMIN']);

export type ResignationActor = {
  userId?: string;
  employeeId?: string;
  roleCode?: string;
  companyId?: string | null;
  activeCompanyId?: string | null;
  isSuperAdmin?: boolean;
};

/**
 * The request-user fields read by `toResignationActor`. Both the common
 * `AuthenticatedUser` and the narrower request-user type declared in
 * `ResignationsController` satisfy it.
 */
type ResignationActorSource = {
  id?: string;
  isSuperAdmin?: unknown;
  companyId?: string | null;
  activeCompanyId?: unknown;
  role?: { code?: string } | null;
  employee?: { id?: string; companyId?: string | null; activeCompanyId?: unknown } | null;
};

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const optionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/**
 * Build the actor context used for resignation authorization and tenant
 * scoping from an authenticated request user. Resignation models have no
 * companyId column and are not covered by the tenant-isolation middleware, so
 * this context is the only thing keeping the data scoped to the caller's
 * company. Shared by `ResignationsController` and the payroll F&F wrappers so
 * both build the same actor.
 */
export function toResignationActor(
  user?: AuthenticatedUser | ResignationActorSource | null
): ResignationActor {
  return {
    userId: user?.id,
    employeeId: user?.employee?.id,
    roleCode: user?.role?.code,
    companyId: user?.employee?.companyId ?? user?.companyId,
    activeCompanyId:
      optionalString(user?.activeCompanyId) ??
      optionalString(user?.employee?.activeCompanyId) ??
      user?.employee?.companyId,
    isSuperAdmin: optionalBoolean(user?.isSuperAdmin),
  };
}

@Injectable()
export class ResignationsService {
  constructor(private prisma: PrismaService) {}

  async submit(dto: SubmitResignationDto, actor: ResignationActor = {}) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: {
        id: true,
        companyId: true,
      },
    });

    if (!employee) {
      throw new NotFoundException(`Employee with ID ${dto.employeeId} not found`);
    }

    this.assertSubmitAccess(employee, actor);

    // Check if employee already has a resignation
    const existing = await this.prisma.resignation.findUnique({
      where: { employeeId: dto.employeeId },
    });

    if (existing) {
      throw new BadRequestException('Employee already has a resignation on record');
    }

    const submissionDate = new Date(dto.submissionDate);
    const requestedLWD = new Date(dto.requestedLWD);
    const noticePeriodDays = dto.noticePeriodDays ?? 30;
    const calculatedNoticeEndDate = this.calculateNoticeEndDate(submissionDate, noticePeriodDays);

    if (requestedLWD < submissionDate) {
      throw new BadRequestException('Requested last working day cannot be before submission date');
    }

    if (requestedLWD < calculatedNoticeEndDate) {
      throw new BadRequestException(
        'Requested last working day cannot be earlier than the required notice period end date'
      );
    }

    // Create resignation with clearances for all departments
    const resignation = await this.prisma.resignation.create({
      data: {
        employeeId: dto.employeeId,
        submissionDate,
        reason: dto.reason,
        reasonCategory: dto.reasonCategory,
        requestedLWD,
        noticePeriodDays,
        status: ResignationStatus.SUBMITTED,
        clearances: {
          create: Object.values(ClearanceDepartment).map(dept => ({
            department: dept,
            status: ClearanceStatus.PENDING,
          })),
        },
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
          },
        },
        clearances: true,
      },
    });

    return {
      ...resignation,
      noticeCalculation: {
        calculatedNoticeEndDate,
        isRequestedLwdBeforeNoticeEnd: requestedLWD < calculatedNoticeEndDate,
      },
    };
  }

  private assertSubmitAccess(
    employee: {
      id: string;
      companyId?: string | null;
    },
    actor: ResignationActor
  ) {
    const normalizedRoleCode = String(actor.roleCode || '')
      .trim()
      .toUpperCase();
    const actorCompanyId = String(actor.activeCompanyId || actor.companyId || '').trim() || null;

    if (actor.isSuperAdmin || PRIVILEGED_RESIGNATION_SUBMITTER_ROLES.has(normalizedRoleCode)) {
      if (!actor.isSuperAdmin) {
        if (!actorCompanyId) {
          throw new ForbiddenException(
            'Company context is required to submit resignations for other employees'
          );
        }

        if (employee.companyId && employee.companyId !== actorCompanyId) {
          throw new ForbiddenException(
            'You can only submit resignations for employees in your active company'
          );
        }
      }

      return;
    }

    if (!actor.employeeId || actor.employeeId !== employee.id) {
      throw new ForbiddenException('You can only submit your own resignation');
    }
  }

  /**
   * Resignation and its child models (ExitInterview/ExitDocument/AlumniProfile)
   * have no own companyId column and are NOT auto-scoped by tenant isolation
   * middleware. We therefore scope every query through the employee relation.
   * Returns the company id a non-super-admin actor is restricted to, or null
   * for super-admins / internal callers with no actor context.
   */
  private resolveScopeCompanyId(actor?: ResignationActor): string | null {
    if (!actor || actor.isSuperAdmin) {
      return null;
    }
    const companyId = String(actor.activeCompanyId || actor.companyId || '').trim();
    if (!companyId) {
      throw new ForbiddenException('Company context is required to access resignations');
    }
    return companyId;
  }

  /** True when the actor is HR/super-admin (may read confidential exit data). */
  private hasManageAccess(actor?: ResignationActor): boolean {
    if (!actor || actor.isSuperAdmin) {
      return true;
    }
    const roleCode = String(actor.roleCode || '')
      .trim()
      .toUpperCase();
    return PRIVILEGED_RESIGNATION_SUBMITTER_ROLES.has(roleCode);
  }

  /** Only HR/super-admin may manage (approve, edit, run offboarding for) a resignation. */
  private assertManageAccess(actor?: ResignationActor) {
    if (!this.hasManageAccess(actor)) {
      throw new ForbiddenException('You are not allowed to manage resignations');
    }
  }

  /**
   * Strip HR-confidential fields from a resignation before returning it to the
   * resigning employee themselves. The exit interview (ratings, rehire
   * eligibility, private notes), approver comments and notice-buyout figures are
   * management-only and must never reach the departing employee.
   */
  private redactResignationForOwner<
    T extends {
      exitInterview?: unknown;
      approverComments?: unknown;
      isNoticeBuyout?: unknown;
      noticeBuyoutAmount?: unknown;
      isNoticeWaived?: unknown;
    },
  >(resignation: T): Omit<
    T,
    | 'exitInterview'
    | 'approverComments'
    | 'isNoticeBuyout'
    | 'noticeBuyoutAmount'
    | 'isNoticeWaived'
  > {
    const {
      exitInterview: _exitInterview,
      approverComments: _approverComments,
      isNoticeBuyout: _isNoticeBuyout,
      noticeBuyoutAmount: _noticeBuyoutAmount,
      isNoticeWaived: _isNoticeWaived,
      ...rest
    } = resignation;
    return rest;
  }

  /**
   * Strip the HR-confidential fields from a colleague's resignation for a
   * finance reader of the payroll F&F workspace (Q3). The notice-buyout and
   * waiver figures stay because the settlement depends on them; the exit
   * interview, exit survey and approver comments are removed.
   */
  private redactResignationForFinance<
    T extends {
      exitInterview?: unknown;
      exitSurvey?: unknown;
      approverComments?: unknown;
    },
  >(resignation: T): Omit<T, 'exitInterview' | 'exitSurvey' | 'approverComments'> {
    const {
      exitInterview: _exitInterview,
      exitSurvey: _exitSurvey,
      approverComments: _approverComments,
      ...rest
    } = resignation;
    return rest;
  }

  /**
   * The F&F entry points require a caller. Elsewhere in this service a missing
   * actor means "internal caller, unscoped, full access"; these methods must
   * never fall back to that.
   */
  private assertActorPresent(
    actor: ResignationActor | null | undefined
  ): asserts actor is ResignationActor {
    if (!actor) {
      throw new ForbiddenException('Caller context is required to access resignations');
    }
  }

  /** HR/super-admin OR the resigning employee themselves (e.g. withdraw, exit survey). */
  private assertOwnerOrManageAccess(resignation: { employeeId: string }, actor?: ResignationActor) {
    if (!actor || actor.isSuperAdmin) {
      return;
    }
    const roleCode = String(actor.roleCode || '')
      .trim()
      .toUpperCase();
    if (PRIVILEGED_RESIGNATION_SUBMITTER_ROLES.has(roleCode)) {
      return;
    }
    if (actor.employeeId && actor.employeeId === resignation.employeeId) {
      return;
    }
    throw new ForbiddenException('You can only manage your own resignation');
  }

  async findAll(
    params: {
      skip?: number;
      take?: number;
      status?: ResignationStatus;
      search?: string;
    },
    actor?: ResignationActor
  ) {
    // Listing all resignations is an HR/management operation — an ordinary
    // employee may only ever see their own (via findByEmployee/findOne). Without
    // this gate any authenticated EMPLOYEE could enumerate every resignation in
    // their company.
    this.assertManageAccess(actor);

    const { skip, take, status, search } = params;
    const scopeCompanyId = this.resolveScopeCompanyId(actor);

    const where: Prisma.ResignationWhereInput = {};
    if (status) where.status = status;
    const employeeFilter: Prisma.EmployeeWhereInput = {};
    if (scopeCompanyId) {
      employeeFilter.companyId = scopeCompanyId;
    }
    if (search) {
      employeeFilter.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { employeeCode: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (Object.keys(employeeFilter).length > 0) {
      where.employee = employeeFilter;
    }

    const [data, total] = await Promise.all([
      this.prisma.resignation.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
              department: true,
            },
          },
          clearances: true,
          _count: {
            select: { exitDocuments: true, handoverTasks: true },
          },
        },
        orderBy: { submissionDate: 'desc' },
      }),
      this.prisma.resignation.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  /**
   * Load the full, unredacted resignation after scoping it to the actor's
   * company and enforcing owner-or-manage access. Used by internal callers
   * (process/withdraw/notice-calculation/exit-survey, etc.) that need every
   * field. The public read paths (findOne/findByEmployee) redact HR-confidential
   * fields on top of this for the resigning employee.
   */
  private async loadResignation(id: string, actor?: ResignationActor) {
    const scopeCompanyId = this.resolveScopeCompanyId(actor);
    const resignation = await this.prisma.resignation.findUnique({
      where: { id },
      include: {
        employee: true,
        exitInterview: true,
        clearances: true,
        exitDocuments: true,
        knowledgeTransferPlan: true,
        handoverTasks: {
          orderBy: { displayOrder: 'asc' },
        },
        exitSurvey: true,
        alumniProfile: {
          include: {
            communications: {
              orderBy: { sentAt: 'desc' },
              take: 10,
            },
          },
        },
      },
    });

    if (!resignation || (scopeCompanyId && resignation.employee?.companyId !== scopeCompanyId)) {
      throw new NotFoundException(`Resignation with ID ${id} not found`);
    }

    // A resignation (reason, buyout amounts, approver comments, exit survey, exit
    // interview, knowledge-transfer plan) is sensitive HR data. Only HR/super-admin
    // or the resigning employee themselves may read it — same-company colleagues
    // must not be able to enumerate it.
    this.assertOwnerOrManageAccess(resignation, actor);

    return resignation;
  }

  async findOne(id: string, actor?: ResignationActor) {
    const resignation = await this.loadResignation(id, actor);

    // The resigning employee may read their own record but NOT the HR-confidential
    // exit-interview ratings/rehire data, approver comments or buyout figures.
    if (!this.hasManageAccess(actor)) {
      return this.redactResignationForOwner(resignation);
    }

    return resignation;
  }

  /**
   * Load an employee's full, unredacted resignation after scoping it to the
   * actor's company. Does no owner or manage check: callers decide which view
   * the actor gets. A missing row and a row in another company both give the
   * same 404, so the response does not reveal that the other company's row
   * exists.
   */
  private async loadByEmployee(employeeId: string, actor?: ResignationActor) {
    const scopeCompanyId = this.resolveScopeCompanyId(actor);
    const resignation = await this.prisma.resignation.findUnique({
      where: { employeeId },
      include: {
        employee: { select: { companyId: true } },
        exitInterview: true,
        clearances: true,
        exitDocuments: true,
        knowledgeTransferPlan: true,
        handoverTasks: {
          orderBy: { displayOrder: 'asc' },
        },
        exitSurvey: true,
        alumniProfile: {
          include: {
            communications: {
              orderBy: { sentAt: 'desc' },
              take: 10,
            },
          },
        },
      },
    });

    if (!resignation || (scopeCompanyId && resignation.employee?.companyId !== scopeCompanyId)) {
      throw new NotFoundException(`Resignation for employee ${employeeId} not found`);
    }

    return resignation;
  }

  async findByEmployee(employeeId: string, actor?: ResignationActor) {
    const resignation = await this.loadByEmployee(employeeId, actor);

    // Restrict to HR/super-admin or the resigning employee themselves.
    this.assertOwnerOrManageAccess({ employeeId }, actor);

    // Redact HR-confidential fields (exit interview, approver comments, buyout
    // figures) for the resigning employee viewing their own record.
    if (!this.hasManageAccess(actor)) {
      return this.redactResignationForOwner(resignation);
    }

    return resignation;
  }

  /**
   * The resignation part of the payroll F&F offboarding workspace.
   *
   * Order of checks: company scope first (403 without company context, 404 for
   * a missing row or another company's row), then the view:
   * - HR / tenant SUPER_ADMIN / platform isSuperAdmin: full view.
   * - The resigning employee (any role, owner wins): owner view, the same body
   *   as `GET /resignations/employee/{own}`.
   * - FINANCE_ADMIN on a colleague: finance view.
   * - Anyone else: 403.
   *
   * `noticeCalculation` is computed on the unredacted row and has the same
   * shape as `getNoticeCalculation()`. For the owner it keeps `isNoticeWaived`,
   * as `GET /resignations/{id}/notice-calculation` already does.
   */
  async getFnfWorkspaceView(employeeId: string, actor: ResignationActor) {
    this.assertActorPresent(actor);
    const row = await this.loadByEmployee(employeeId, actor);
    const resignation = this.toFnfWorkspaceResignationView(row, actor);
    const noticeCalculation = this.calculateNoticeSummary(
      row.submissionDate,
      row.noticePeriodDays,
      row.approvedLWD || row.requestedLWD,
      Boolean(row.isNoticeWaived)
    );

    return { resignation, noticeCalculation };
  }

  private toFnfWorkspaceResignationView<
    T extends {
      employeeId: string;
      exitInterview?: unknown;
      exitSurvey?: unknown;
      approverComments?: unknown;
      isNoticeBuyout?: unknown;
      noticeBuyoutAmount?: unknown;
      isNoticeWaived?: unknown;
    },
  >(resignation: T, actor: ResignationActor) {
    if (this.hasManageAccess(actor)) {
      return resignation;
    }

    if (actor.employeeId && actor.employeeId === resignation.employeeId) {
      return this.redactResignationForOwner(resignation);
    }

    const roleCode = String(actor.roleCode || '')
      .trim()
      .toUpperCase();
    if (FNF_FINANCE_VIEW_ROLES.has(roleCode)) {
      return this.redactResignationForFinance(resignation);
    }

    throw new ForbiddenException('You are not allowed to view this resignation');
  }

  /**
   * Company-scope check for a resignation id, with no owner or manage check.
   * Gives 403 when a tenant-bound actor has no company context and 404 when the
   * row is missing or belongs to another company. Callers run it before a
   * manage check so another company's resignation answers 404, not 403.
   */
  async assertResignationInScope(resignationId: string, actor: ResignationActor): Promise<void> {
    this.assertActorPresent(actor);
    const scopeCompanyId = this.resolveScopeCompanyId(actor);
    const resignation = await this.prisma.resignation.findUnique({
      where: { id: resignationId },
      select: { id: true, employee: { select: { companyId: true } } },
    });

    if (!resignation || (scopeCompanyId && resignation.employee?.companyId !== scopeCompanyId)) {
      throw new NotFoundException(`Resignation with ID ${resignationId} not found`);
    }
  }

  async update(id: string, dto: UpdateResignationDto, actor?: ResignationActor) {
    this.assertManageAccess(actor);
    await this.findOne(id, actor);

    // Build an explicit payload: the employee link is immutable (employeeId is
    // omitted from the DTO) and date strings must be coerced to Date instances.
    const data: Prisma.ResignationUpdateInput = {};
    if (dto.submissionDate !== undefined) data.submissionDate = new Date(dto.submissionDate);
    if (dto.requestedLWD !== undefined) data.requestedLWD = new Date(dto.requestedLWD);
    if (dto.reason !== undefined) data.reason = dto.reason;
    if (dto.reasonCategory !== undefined) data.reasonCategory = dto.reasonCategory;
    if (dto.noticePeriodDays !== undefined) data.noticePeriodDays = dto.noticePeriodDays;

    return this.prisma.resignation.update({
      where: { id },
      data,
      include: {
        employee: true,
        clearances: true,
      },
    });
  }

  async process(
    id: string,
    dto: ProcessResignationDto,
    approvedById: string,
    actor?: ResignationActor
  ) {
    this.assertManageAccess(actor);
    const resignation = await this.loadResignation(id, actor);

    if (
      resignation.status !== ResignationStatus.SUBMITTED &&
      resignation.status !== ResignationStatus.PENDING_APPROVAL
    ) {
      throw new BadRequestException('Resignation cannot be processed in current status');
    }

    if (
      dto.isNoticeBuyout &&
      (dto.noticeBuyoutAmount === undefined || dto.noticeBuyoutAmount === null)
    ) {
      throw new BadRequestException('Notice buyout amount is required when buyout is selected');
    }

    const approvedLWDDate = dto.approved
      ? new Date(dto.approvedLWD || resignation.requestedLWD)
      : undefined;
    const noticeCalculation = this.calculateNoticeSummary(
      resignation.submissionDate,
      resignation.noticePeriodDays,
      approvedLWDDate || resignation.requestedLWD,
      Boolean(dto.isNoticeWaived)
    );

    if (dto.approved && !dto.isNoticeWaived && noticeCalculation.shortfallDays > 0) {
      throw new BadRequestException(
        `Approved last working day shortens notice period by ${noticeCalculation.shortfallDays} day(s). Mark notice waiver or set a later date.`
      );
    }

    const processed = await this.prisma.$transaction(async tx => {
      // Status-guarded write inside the transaction closes the check-then-act
      // race with withdraw(): only flip a still-pending resignation. A count of 0
      // means a concurrent transition won, so we surface a 409 conflict instead
      // of silently creating offboarding artifacts for a withdrawn resignation.
      const guard = await tx.resignation.updateMany({
        where: {
          id,
          status: { in: [ResignationStatus.SUBMITTED, ResignationStatus.PENDING_APPROVAL] },
        },
        data: {
          status: dto.approved ? ResignationStatus.ACCEPTED : ResignationStatus.REJECTED,
          approvedById,
          approvedAt: new Date(),
          approvedLWD: approvedLWDDate,
          approverComments: dto.comments,
          isNoticeBuyout: dto.isNoticeBuyout,
          noticeBuyoutAmount: dto.noticeBuyoutAmount,
          isNoticeWaived: dto.isNoticeWaived,
        },
      });

      if (guard.count === 0) {
        throw new ConflictException(
          'Resignation can no longer be processed; its status changed concurrently'
        );
      }

      const updated = await tx.resignation.findUniqueOrThrow({
        where: { id },
        include: {
          employee: true,
          clearances: true,
        },
      });

      if (dto.approved) {
        await tx.exitDocument.createMany({
          data: Object.values(ExitDocumentType).map(documentType => ({
            resignationId: id,
            documentType,
          })),
          skipDuplicates: true,
        });

        await tx.knowledgeTransferPlan.upsert({
          where: { resignationId: id },
          create: {
            resignationId: id,
            status: OffboardingTaskStatus.PENDING,
            summary: await this.buildKnowledgeTransferSummary(
              updated.employee.firstName,
              updated.employee.lastName,
              approvedLWDDate || resignation.requestedLWD,
              updated.employee.companyId
            ),
            dueDate: approvedLWDDate,
          },
          update: {
            summary: await this.buildKnowledgeTransferSummary(
              updated.employee.firstName,
              updated.employee.lastName,
              approvedLWDDate || resignation.requestedLWD,
              updated.employee.companyId
            ),
            dueDate: approvedLWDDate,
          },
        });

        await tx.alumniProfile.upsert({
          where: { resignationId: id },
          create: {
            resignationId: id,
            employeeId: resignation.employeeId,
            communicationEmail:
              updated.employee.workEmail || updated.employee.personalEmail || null,
            status: AlumniStatus.ACTIVE,
          },
          update: {
            communicationEmail:
              updated.employee.workEmail || updated.employee.personalEmail || null,
            status: AlumniStatus.ACTIVE,
          },
        });
      }

      return updated;
    });

    return {
      ...processed,
      noticeCalculation,
    };
  }

  async withdraw(id: string, actor?: ResignationActor) {
    const resignation = await this.loadResignation(id, actor);
    this.assertOwnerOrManageAccess(resignation, actor);

    if (
      resignation.status !== ResignationStatus.SUBMITTED &&
      resignation.status !== ResignationStatus.PENDING_APPROVAL
    ) {
      throw new BadRequestException('Only pending resignations can be withdrawn');
    }

    // Status-guarded write to close the check-then-act race with process(): the
    // status predicate in the where clause means a concurrent approval/rejection
    // makes this update affect 0 rows, which we surface as a 409 conflict rather
    // than overwriting the processed state with WITHDRAWN.
    const result = await this.prisma.resignation.updateMany({
      where: {
        id,
        status: { in: [ResignationStatus.SUBMITTED, ResignationStatus.PENDING_APPROVAL] },
      },
      data: {
        status: ResignationStatus.WITHDRAWN,
      },
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Resignation can no longer be withdrawn; its status changed concurrently'
      );
    }

    return this.prisma.resignation.findUniqueOrThrow({ where: { id } });
  }

  async getDashboardStats(actor?: ResignationActor) {
    // Dashboard stats aggregate every resignation in scope — restrict to HR /
    // super-admin so a plain employee cannot read org-wide attrition figures.
    this.assertManageAccess(actor);

    const scopeCompanyId = this.resolveScopeCompanyId(actor);
    const employeeScope: Prisma.EmployeeWhereInput | undefined = scopeCompanyId
      ? { companyId: scopeCompanyId }
      : undefined;
    const resignationScope = employeeScope ? { employee: employeeScope } : {};
    const clearanceScope = employeeScope ? { resignation: { employee: employeeScope } } : {};

    const [totalPending, approvedThisMonth, upcomingLWDs, pendingClearances] = await Promise.all([
      this.prisma.resignation.count({
        where: {
          ...resignationScope,
          status: { in: [ResignationStatus.SUBMITTED, ResignationStatus.PENDING_APPROVAL] },
        },
      }),
      this.prisma.resignation.count({
        where: {
          ...resignationScope,
          status: ResignationStatus.ACCEPTED,
          approvedAt: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
          },
        },
      }),
      this.prisma.resignation.count({
        where: {
          ...resignationScope,
          status: ResignationStatus.ACCEPTED,
          approvedLWD: {
            gte: new Date(),
            lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Next 30 days
          },
        },
      }),
      this.prisma.exitClearance.count({
        where: { ...clearanceScope, status: ClearanceStatus.PENDING },
      }),
    ]);

    return {
      totalPending,
      approvedThisMonth,
      upcomingLWDs,
      pendingClearances,
    };
  }

  async getNoticeCalculation(id: string, actor?: ResignationActor) {
    // Use the unredacted loader: isNoticeWaived feeds the calculation and is
    // stripped from the owner-facing findOne projection.
    const resignation = await this.loadResignation(id, actor);
    return this.calculateNoticeSummary(
      resignation.submissionDate,
      resignation.noticePeriodDays,
      resignation.approvedLWD || resignation.requestedLWD,
      Boolean(resignation.isNoticeWaived)
    );
  }

  async upsertKnowledgeTransferPlan(
    resignationId: string,
    dto: UpsertKnowledgeTransferPlanDto,
    actor?: ResignationActor
  ) {
    this.assertManageAccess(actor);
    await this.findOne(resignationId, actor);
    return this.prisma.knowledgeTransferPlan.upsert({
      where: { resignationId },
      create: {
        resignationId,
        summary: dto.summary,
        planDetails: dto.planDetails as Prisma.JsonObject | undefined,
        ownerId: dto.ownerId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        status: dto.status || OffboardingTaskStatus.PENDING,
      },
      update: {
        summary: dto.summary,
        planDetails: dto.planDetails as Prisma.JsonObject | undefined,
        ownerId: dto.ownerId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        status: dto.status,
        completedAt: dto.status === OffboardingTaskStatus.COMPLETED ? new Date() : undefined,
      },
    });
  }

  async getKnowledgeTransferPlan(resignationId: string, actor?: ResignationActor) {
    await this.findOne(resignationId, actor);
    return this.prisma.knowledgeTransferPlan.findUnique({
      where: { resignationId },
    });
  }

  async addHandoverTask(
    resignationId: string,
    dto: CreateHandoverTaskDto,
    actor?: ResignationActor
  ) {
    this.assertManageAccess(actor);
    await this.findOne(resignationId, actor);
    return this.prisma.handoverTask.create({
      data: {
        resignationId,
        title: dto.title,
        description: dto.description,
        department: dto.department,
        assigneeId: dto.assigneeId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        isRequired: dto.isRequired ?? true,
        displayOrder: dto.displayOrder ?? 0,
        remarks: dto.remarks,
      },
    });
  }

  async getHandoverTasks(resignationId: string, actor?: ResignationActor) {
    await this.findOne(resignationId, actor);
    return this.prisma.handoverTask.findMany({
      where: { resignationId },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async updateHandoverTask(
    resignationId: string,
    taskId: string,
    dto: UpdateHandoverTaskDto,
    actor?: ResignationActor
  ) {
    this.assertManageAccess(actor);
    await this.findOne(resignationId, actor);
    const existing = await this.prisma.handoverTask.findFirst({
      where: { id: taskId, resignationId },
    });
    if (!existing) {
      throw new NotFoundException(`Handover task with ID ${taskId} not found`);
    }
    return this.prisma.handoverTask.update({
      where: { id: taskId },
      data: {
        title: dto.title,
        description: dto.description,
        department: dto.department,
        assigneeId: dto.assigneeId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        isRequired: dto.isRequired,
        displayOrder: dto.displayOrder,
        remarks: dto.remarks,
        status: dto.status,
        completedAt: dto.status === OffboardingTaskStatus.COMPLETED ? new Date() : undefined,
      },
    });
  }

  async submitExitSurvey(
    resignationId: string,
    dto: SubmitExitSurveyDto,
    actor?: ResignationActor
  ) {
    const resignation = await this.loadResignation(resignationId, actor);
    this.assertOwnerOrManageAccess(resignation, actor);
    return this.prisma.exitSurvey.upsert({
      where: { resignationId },
      create: {
        resignationId,
        responses: dto.responses as Prisma.JsonObject | undefined,
        overallSatisfaction: dto.overallSatisfaction,
        wouldRecommendCompany: dto.wouldRecommendCompany,
        additionalComments: dto.additionalComments,
        submittedAt: new Date(),
      },
      update: {
        responses: dto.responses as Prisma.JsonObject | undefined,
        overallSatisfaction: dto.overallSatisfaction,
        wouldRecommendCompany: dto.wouldRecommendCompany,
        additionalComments: dto.additionalComments,
        submittedAt: new Date(),
      },
    });
  }

  async getExitSurvey(resignationId: string, actor?: ResignationActor) {
    await this.findOne(resignationId, actor);
    return this.prisma.exitSurvey.findUnique({
      where: { resignationId },
    });
  }

  private calculateNoticeEndDate(submissionDate: Date, noticePeriodDays: number) {
    return new Date(submissionDate.getTime() + Math.max(0, noticePeriodDays) * DAY_MS);
  }

  private calculateNoticeSummary(
    submissionDate: Date,
    noticePeriodDays: number,
    lwd: Date,
    isNoticeWaived: boolean
  ) {
    const calculatedNoticeEndDate = this.calculateNoticeEndDate(submissionDate, noticePeriodDays);
    const differenceMs = calculatedNoticeEndDate.getTime() - lwd.getTime();
    const shortfallDays = differenceMs > 0 ? Math.ceil(differenceMs / DAY_MS) : 0;

    return {
      submissionDate,
      noticePeriodDays,
      calculatedNoticeEndDate,
      requestedOrApprovedLWD: lwd,
      isNoticeWaived,
      shortfallDays: isNoticeWaived ? 0 : shortfallDays,
      buyoutDays: shortfallDays,
    };
  }

  private async buildKnowledgeTransferSummary(
    firstName?: string | null,
    lastName?: string | null,
    dueDate?: Date | string | null,
    companyId?: string | null
  ) {
    const employeeName = `${String(firstName || '').trim()} ${String(lastName || '').trim()}`
      .trim()
      .replace(/\s+/g, ' ');

    if (!dueDate) {
      return `${employeeName || 'Employee'} knowledge transfer plan initiated.`;
    }

    const locale = await resolveCompanyLocale(this.prisma, {
      companyId,
      fallbackLocale: DEFAULT_APP_LOCALE,
    });
    const formattedDueDate = formatLocaleDate(
      dueDate,
      locale,
      {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      },
      DEFAULT_APP_LOCALE
    );

    return `${employeeName || 'Employee'} knowledge transfer plan to be completed by ${formattedDueDate}.`;
  }
}
