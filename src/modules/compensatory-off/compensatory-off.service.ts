import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  CreateCompOffDto,
  UpdateCompOffDto,
  ApproveCompOffDto,
  UtilizeCompOffDto,
  ProcessCompOffExpiryAlertsDto,
} from './dto';
import { CompOffStatus, Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import {
  resolveTenantScopeCompanyId,
  resolveScopedCompanyId,
} from '@common/utils/tenant-scope.util';

const COMP_OFF_HR_ROLE_CODES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'];

@Injectable()
export class CompensatoryOffService {
  private readonly defaultValidityDays = 90;
  private readonly expiryAlertWindowDays = 7;

  constructor(
    private prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  private normalizeDate(value: Date) {
    // Normalize to UTC midnight, not LOCAL midnight. The inputs are date-only values
    // parsed as UTC midnight; setHours() (local) on a host ahead of UTC rolls the
    // instant back to the previous UTC calendar day, which Prisma then truncates to the
    // wrong @db.Date (earnedDate/expiryDate stored one day early).
    const date = new Date(value);
    date.setUTCHours(0, 0, 0, 0);
    return date;
  }

  private isWeekend(value: Date) {
    const day = value.getDay();
    return day === 0 || day === 6;
  }

  private addDays(value: Date, days: number) {
    const date = this.normalizeDate(value);
    date.setDate(date.getDate() + days);
    return date;
  }

  private toDateLabel(value: Date) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'N/A';
    }
    return date.toISOString().slice(0, 10);
  }

  private async sendNotification(payload: {
    subject: string;
    message: string;
    emailRecipients?: Array<string | null | undefined>;
    smsRecipients?: Array<string | null | undefined>;
    context?: Record<string, unknown>;
  }) {
    await this.notificationsService.sendSystemNotification({
      subject: payload.subject,
      message: payload.message,
      emailRecipients: (payload.emailRecipients ?? []).filter((value): value is string =>
        Boolean(value)
      ),
      smsRecipients: (payload.smsRecipients ?? []).filter((value): value is string =>
        Boolean(value)
      ),
      context: payload.context,
    });
  }

  private isHrRole(user: AuthenticatedUser): boolean {
    const roleCode = String(user.role?.code ?? '')
      .trim()
      .toUpperCase();
    return COMP_OFF_HR_ROLE_CODES.includes(roleCode);
  }

  private isManagerRole(user: AuthenticatedUser): boolean {
    const roleCode = String(user.role?.code ?? '')
      .trim()
      .toUpperCase();
    return roleCode === 'MANAGER';
  }

  /**
   * Resolve the acting employee (id + company) from the JWT-authenticated user.
   */
  private async resolveActingEmployee(
    user: AuthenticatedUser
  ): Promise<{ id: string; companyId: string }> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: user.id },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new ForbiddenException('Employee record not found for the authenticated user');
    }
    return employee;
  }

  /**
   * Assert that the target employee belongs to the acting user's tenant. Returns
   * the actor's resolved scope (null = super-admin/global). Cross-tenant targets
   * are reported as not-found to avoid leaking existence.
   */
  private async assertEmployeeInTenant(
    user: AuthenticatedUser,
    employeeId: string
  ): Promise<string | null> {
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId === null) {
      return null;
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found');
    }
    return companyId;
  }

  // ============================================
  // CREATE & EARN COMP-OFF
  // ============================================

  /**
   * Create a new comp-off entry when employee works on holiday/weekend.
   */
  async create(dto: CreateCompOffDto, user: AuthenticatedUser) {
    // Self-service binds the comp-off to the authenticated employee. Only
    // MANAGER/HR may act on behalf of another employee or pre-approve.
    const actingEmployee = await this.resolveActingEmployee(user);
    const isPrivileged = this.isHrRole(user) || this.isManagerRole(user);
    if (!isPrivileged) {
      // Ignore any employeeId/approvedById supplied by a plain employee.
      dto = {
        ...dto,
        employeeId: actingEmployee.id,
        approvedById: undefined,
      } as CreateCompOffDto;
    } else if (!dto.employeeId) {
      dto = { ...dto, employeeId: actingEmployee.id } as CreateCompOffDto;
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: {
        id: true,
        companyId: true,
        locationId: true,
        reportingManagerId: true,
        firstName: true,
        lastName: true,
        workEmail: true,
        mobileWork: true,
        reportingManager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            workEmail: true,
            mobileWork: true,
          },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // A privileged actor acting on behalf of another employee must remain within
    // their own tenant.
    if (employee.id !== actingEmployee.id && employee.companyId !== actingEmployee.companyId) {
      throw new ForbiddenException('Cannot create a comp-off for an employee in another company');
    }

    const rawEarnedDate = new Date(dto.earnedDate);
    if (Number.isNaN(rawEarnedDate.getTime())) {
      throw new BadRequestException('Invalid earned date.');
    }

    if (rawEarnedDate.getTime() > Date.now()) {
      throw new BadRequestException('Earned date cannot be in the future');
    }

    const earnedDate = this.normalizeDate(rawEarnedDate);

    const holidayCandidates = await this.prisma.holiday.findMany({
      where: {
        companyId: employee.companyId,
        isActive: true,
        date: earnedDate,
        OR: [{ locationId: null }, { locationId: employee.locationId ?? undefined }],
        ...(dto.earnedOnHolidayId ? { id: dto.earnedOnHolidayId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const holiday =
      holidayCandidates.find(item => item.locationId && item.locationId === employee.locationId) ??
      holidayCandidates[0];

    const workedOnWeekend = this.isWeekend(earnedDate);
    if (!workedOnWeekend && !holiday) {
      throw new BadRequestException('Comp-off can be accrued only for holiday or weekend work.');
    }

    if (dto.earnedOnHolidayId && !holiday) {
      throw new BadRequestException('Provided holiday is not valid for the employee/date.');
    }

    const requiresApproval = holiday?.requiresHolidayWorkApproval ?? true;

    if (dto.approvedById) {
      const approver = await this.prisma.employee.findUnique({
        where: { id: dto.approvedById },
        select: { id: true, companyId: true },
      });
      if (!approver || approver.companyId !== employee.companyId) {
        throw new BadRequestException('Provided approver is invalid for this employee.');
      }
    }

    const expiryDate = dto.expiryDate
      ? this.normalizeDate(new Date(dto.expiryDate))
      : this.addDays(earnedDate, holiday?.defaultCompOffValidityDays ?? this.defaultValidityDays);

    if (Number.isNaN(expiryDate.getTime())) {
      throw new BadRequestException('Invalid expiry date.');
    }

    if (expiryDate <= earnedDate) {
      throw new BadRequestException('Expiry date must be after earned date');
    }

    const existingCompOff = await this.prisma.compOff.findFirst({
      where: {
        employeeId: dto.employeeId,
        earnedDate,
        status: { in: [CompOffStatus.AVAILABLE, CompOffStatus.UTILIZED, CompOffStatus.EXPIRED] },
      },
      select: { id: true },
    });

    if (existingCompOff) {
      throw new BadRequestException('Comp-off already exists for this date');
    }

    const isAutoApproved = Boolean(dto.approvedById) || !requiresApproval;
    const approvedById =
      dto.approvedById ??
      (isAutoApproved && employee.reportingManagerId ? employee.reportingManagerId : undefined);

    // The findFirst existence check above is racy (two concurrent requests for the
    // same employee/earnedDate can both pass it), which would double-credit the
    // employee's comp-off balance. The robust guard is a DB unique constraint on
    // (employeeId, earnedDate) for non-cancelled comp-offs — see schema note in the
    // audit; once present the duplicate insert fails with P2002 and is translated
    // into the same BadRequestException below so concurrent duplicates cannot both
    // persist.
    let created;
    try {
      created = await this.prisma.compOff.create({
        data: {
          employeeId: dto.employeeId,
          earnedDate,
          workReason: dto.workReason,
          hoursWorked: dto.hoursWorked,
          earnedOnHolidayId: holiday?.id ?? dto.earnedOnHolidayId,
          expiryDate,
          status: CompOffStatus.AVAILABLE,
          approvedById,
          approvedAt: isAutoApproved ? new Date() : undefined,
          approvalComments:
            dto.approvalComments ??
            (isAutoApproved && !dto.approvedById
              ? 'Auto-approved per holiday compensation policy.'
              : undefined),
        },
        include: {
          employee: {
            select: { firstName: true, lastName: true, employeeCode: true },
          },
          approvedBy: {
            select: { firstName: true, lastName: true },
          },
          earnedOnHoliday: {
            select: { id: true, name: true, date: true },
          },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('Comp-off already exists for this date');
      }
      throw error;
    }

    if (!created?.id) {
      throw new BadRequestException('Comp-off could not be created.');
    }

    if (isAutoApproved) {
      await this.sendNotification({
        subject: 'Comp-off Credited',
        message: `Your comp-off for ${this.toDateLabel(earnedDate)} is available until ${this.toDateLabel(expiryDate)}.`,
        emailRecipients: [employee.workEmail],
        smsRecipients: [employee.mobileWork],
        context: {
          module: 'comp_off',
          compOffId: created.id,
          event: 'AUTO_APPROVED',
        },
      });
    } else {
      await this.sendNotification({
        subject: 'Comp-off Approval Required',
        message: `${employee.firstName} ${employee.lastName} requested comp-off for ${this.toDateLabel(earnedDate)}. Please review.`,
        emailRecipients: [employee.reportingManager?.workEmail],
        smsRecipients: [employee.reportingManager?.mobileWork],
        context: {
          module: 'comp_off',
          compOffId: created.id,
          event: 'PENDING_APPROVAL',
        },
      });
    }

    return created;
  }

  // ============================================
  // QUERY COMP-OFFS
  // ============================================

  /**
   * Get all comp-offs for an employee. The target employee must share the
   * acting user's tenant.
   */
  async findByEmployee(employeeId: string, user: AuthenticatedUser, status?: CompOffStatus) {
    await this.assertEmployeeInTenant(user, employeeId);
    return this.prisma.compOff.findMany({
      where: {
        employeeId,
        ...(status && { status }),
      },
      include: {
        approvedBy: {
          select: { firstName: true, lastName: true },
        },
        usedOnLeaveRequests: {
          select: { id: true, fromDate: true, toDate: true, status: true },
        },
      },
      orderBy: { earnedDate: 'desc' },
    });
  }

  /**
   * Get available approved comp-offs for an employee.
   */
  async findAvailable(employeeId: string) {
    const today = this.normalizeDate(new Date());

    return this.prisma.compOff.findMany({
      where: {
        employeeId,
        status: CompOffStatus.AVAILABLE,
        approvedAt: { not: null },
        expiryDate: { gte: today },
      },
      orderBy: { expiryDate: 'asc' },
    });
  }

  /**
   * Internal loader for a comp-off by ID. NOT tenant-scoped on its own — callers
   * that expose this to end users must verify ownership/role and company.
   */
  private async loadCompOffById(id: string) {
    const compOff = await this.prisma.compOff.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
            reportingManagerId: true,
            workEmail: true,
            mobileWork: true,
          },
        },
        approvedBy: {
          select: { firstName: true, lastName: true },
        },
        earnedOnHoliday: {
          select: { id: true, name: true, date: true },
        },
        usedOnLeaveRequests: {
          select: { id: true, fromDate: true, toDate: true, status: true, reason: true },
        },
      },
    });

    if (!compOff) {
      throw new NotFoundException('Comp-off not found');
    }

    return compOff;
  }

  /**
   * Get a comp-off by ID, scoped and authorized to the requesting user.
   * - Cross-tenant ids are reported as not found (no existence leak).
   * - A plain employee may only read their own comp-off; managers may read
   *   their reportees'; HR/super-admin may read any within their tenant.
   */
  async findById(id: string, user: AuthenticatedUser) {
    const compOff = await this.loadCompOffById(id);

    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId !== null && compOff.employee.companyId !== companyId) {
      throw new NotFoundException('Comp-off not found');
    }

    const actingEmployee = await this.resolveActingEmployee(user);
    const isOwner = compOff.employeeId === actingEmployee.id;
    const isReportingManager = compOff.employee.reportingManagerId === actingEmployee.id;
    if (!isOwner && !isReportingManager && !this.isHrRole(user)) {
      throw new ForbiddenException('You are not authorized to view this comp-off');
    }

    return compOff;
  }

  /**
   * Get pending approval comp-offs (for managers).
   */
  async findPendingApprovals(managerId: string) {
    const reportees = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerId },
      select: { id: true },
    });
    const reporteeIds = reportees.map(row => row.id);
    if (reporteeIds.length === 0) {
      return [];
    }

    return this.prisma.compOff.findMany({
      where: {
        employeeId: { in: reporteeIds },
        approvedAt: null,
        status: CompOffStatus.AVAILABLE,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Get all comp-offs for a company (HR view). The caller-supplied companyId is
   * reconciled against the actor's tenant (a tenant user always gets their own
   * company; a mismatching explicit companyId is rejected).
   */
  async findByCompany(
    companyId: string,
    user: AuthenticatedUser,
    status?: CompOffStatus,
    page = 1,
    limit = 20
  ) {
    const scopedCompanyId = resolveScopedCompanyId(user, companyId);
    const skip = (page - 1) * limit;
    const where: Prisma.CompOffWhereInput = {
      ...(scopedCompanyId ? { employee: { companyId: scopedCompanyId } } : {}),
      ...(status && { status }),
    };

    const [data, total] = await Promise.all([
      this.prisma.compOff.findMany({
        where,
        include: {
          employee: {
            select: { firstName: true, lastName: true, employeeCode: true },
          },
          approvedBy: {
            select: { firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.compOff.count({ where }),
    ]);

    return {
      data,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ============================================
  // UPDATE COMP-OFF
  // ============================================

  async update(id: string, dto: UpdateCompOffDto) {
    const compOff = await this.loadCompOffById(id);

    if (compOff.status === CompOffStatus.UTILIZED) {
      throw new BadRequestException('Cannot update a utilized comp-off');
    }
    if (compOff.status === CompOffStatus.EXPIRED) {
      throw new BadRequestException('Cannot update an expired comp-off');
    }

    const updateData: Prisma.CompOffUpdateInput = {};

    if (dto.workReason !== undefined) {
      updateData.workReason = dto.workReason;
    }
    if (dto.hoursWorked !== undefined) {
      updateData.hoursWorked = dto.hoursWorked;
    }
    if (dto.expiryDate !== undefined) {
      const newExpiry = this.normalizeDate(new Date(dto.expiryDate));
      if (newExpiry < this.normalizeDate(new Date(compOff.earnedDate))) {
        throw new BadRequestException('Expiry date must be after earned date');
      }
      updateData.expiryDate = newExpiry;
    }
    if (dto.status !== undefined) {
      updateData.status = dto.status;
    }
    if (dto.approvalComments !== undefined) {
      updateData.approvalComments = dto.approvalComments;
    }

    return this.prisma.compOff.update({
      where: { id },
      data: updateData,
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
        approvedBy: {
          select: { firstName: true, lastName: true },
        },
      },
    });
  }

  // ============================================
  // APPROVE COMP-OFF
  // ============================================

  async approve(id: string, approverUserId: string, dto: ApproveCompOffDto) {
    const compOff = await this.loadCompOffById(id);

    if (compOff.status !== CompOffStatus.AVAILABLE) {
      throw new BadRequestException(
        `Comp-off is not in approvable status (current: ${compOff.status})`
      );
    }
    if (compOff.approvedAt) {
      throw new BadRequestException('Comp-off has already been approved/rejected');
    }

    const [employee, approverEmployee] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: compOff.employeeId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          reportingManagerId: true,
          workEmail: true,
          mobileWork: true,
        },
      }),
      this.prisma.employee.findFirst({
        where: { userId: approverUserId },
        include: { user: { include: { role: true } } },
      }),
    ]);

    if (!employee) {
      throw new NotFoundException('Employee not found for this comp-off');
    }
    if (!approverEmployee) {
      throw new ForbiddenException('Approver employee record not found');
    }

    // Defense-in-depth: the approver must belong to the same tenant as the
    // comp-off owner (the HR path would otherwise not compare companies).
    if (approverEmployee.companyId !== compOff.employee.companyId) {
      throw new ForbiddenException('You are not authorized to approve this comp-off');
    }

    const roleCode = approverEmployee.user?.role?.code ?? '';
    const isHrApprover = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);
    const isReportingManager = employee.reportingManagerId === approverEmployee.id;
    if (!isHrApprover && !isReportingManager) {
      throw new ForbiddenException('Only reporting manager or HR can approve this comp-off');
    }

    // Strict boolean check: only a literal `true` approves. Any other value
    // (including the string 'false' or 'true', or a missing/coerced value)
    // follows the reject path so type confusion cannot bypass a rejection.
    if (dto.approved !== true) {
      const rejected = await this.prisma.compOff.update({
        where: { id },
        data: {
          status: CompOffStatus.CANCELLED,
          approvedById: approverEmployee.id,
          approvedAt: new Date(),
          approvalComments: dto.comments,
        },
        include: {
          employee: {
            select: { firstName: true, lastName: true, employeeCode: true },
          },
          approvedBy: {
            select: { firstName: true, lastName: true },
          },
        },
      });

      await this.sendNotification({
        subject: 'Comp-off Rejected',
        message: `Your comp-off request for ${this.toDateLabel(new Date(compOff.earnedDate))} was rejected.`,
        emailRecipients: [employee.workEmail],
        smsRecipients: [employee.mobileWork],
        context: {
          module: 'comp_off',
          compOffId: id,
          event: 'REJECTED',
        },
      });

      return rejected;
    }

    const approved = await this.prisma.compOff.update({
      where: { id },
      data: {
        approvedById: approverEmployee.id,
        approvedAt: new Date(),
        status: CompOffStatus.AVAILABLE,
        approvalComments: dto.comments,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
        approvedBy: {
          select: { firstName: true, lastName: true },
        },
      },
    });

    await this.sendNotification({
      subject: 'Comp-off Approved',
      message: `Your comp-off request for ${this.toDateLabel(new Date(compOff.earnedDate))} is now available.`,
      emailRecipients: [employee.workEmail],
      smsRecipients: [employee.mobileWork],
      context: {
        module: 'comp_off',
        compOffId: id,
        event: 'APPROVED',
      },
    });

    return approved;
  }

  // ============================================
  // UTILIZE COMP-OFF
  // ============================================

  async utilize(id: string, dto: UtilizeCompOffDto, user: AuthenticatedUser) {
    const compOff = await this.loadCompOffById(id);

    // Tenant + ownership binding: cross-tenant ids are reported not found; a
    // plain employee may only utilize their own comp-off (HR may act for any in
    // their tenant).
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId !== null && compOff.employee.companyId !== companyId) {
      throw new NotFoundException('Comp-off not found');
    }
    const actingEmployee = await this.resolveActingEmployee(user);
    const isOwner = compOff.employeeId === actingEmployee.id;
    if (!isOwner && !this.isHrRole(user)) {
      throw new ForbiddenException('You can only utilize your own comp-off');
    }

    if (compOff.status !== CompOffStatus.AVAILABLE) {
      throw new BadRequestException(
        `Comp-off is not available (current status: ${compOff.status})`
      );
    }
    if (!compOff.approvedAt) {
      throw new BadRequestException('Comp-off is pending approval and cannot be utilized.');
    }

    const today = this.normalizeDate(new Date());
    if (this.normalizeDate(new Date(compOff.expiryDate)) < today) {
      await this.prisma.compOff.update({
        where: { id },
        data: { status: CompOffStatus.EXPIRED },
      });
      throw new BadRequestException('Comp-off has expired');
    }

    const leaveRequest = await this.prisma.leaveRequest.findUnique({
      where: { id: dto.leaveRequestId },
      select: { id: true, employeeId: true, status: true, compOffId: true },
    });

    if (!leaveRequest) {
      throw new NotFoundException('Leave request not found');
    }
    if (leaveRequest.employeeId !== compOff.employeeId) {
      throw new ForbiddenException('Comp-off can only be used by the earning employee');
    }
    if (!['PENDING', 'APPROVED'].includes(leaveRequest.status)) {
      throw new BadRequestException(
        `Comp-off can only be linked to pending/approved leave (current: ${leaveRequest.status}).`
      );
    }
    if (leaveRequest.compOffId && leaveRequest.compOffId !== id) {
      throw new BadRequestException('Leave request is already linked to another comp-off.');
    }

    // Guard against double-spend: re-check AVAILABLE *inside* the transaction with
    // a status-guarded conditional update. Two concurrent utilize calls both pass
    // the earlier read-time check; only the one that flips AVAILABLE -> UTILIZED
    // (count === 1) wins — the loser aborts.
    const utilized = await this.prisma.$transaction(async tx => {
      const claim = await tx.compOff.updateMany({
        where: { id, status: CompOffStatus.AVAILABLE },
        data: {
          status: CompOffStatus.UTILIZED,
          utilizedAt: new Date(),
        },
      });

      if (claim.count === 0) {
        throw new BadRequestException('Comp-off is no longer available for utilization');
      }

      return tx.compOff.update({
        where: { id },
        data: {
          usedOnLeaveRequests: {
            connect: { id: dto.leaveRequestId },
          },
        },
        include: {
          employee: {
            select: {
              firstName: true,
              lastName: true,
              employeeCode: true,
              workEmail: true,
              mobileWork: true,
            },
          },
          usedOnLeaveRequests: {
            select: { id: true, fromDate: true, toDate: true },
          },
        },
      });
    });

    await this.sendNotification({
      subject: 'Comp-off Utilized',
      message: `Your comp-off for ${this.toDateLabel(new Date(compOff.earnedDate))} has been utilized.`,
      emailRecipients: [utilized.employee.workEmail],
      smsRecipients: [utilized.employee.mobileWork],
      context: {
        module: 'comp_off',
        compOffId: id,
        leaveRequestId: dto.leaveRequestId,
        event: 'UTILIZED',
      },
    });

    return utilized;
  }

  // ============================================
  // DELETE / CANCEL COMP-OFF
  // ============================================

  async cancel(id: string, employeeId: string) {
    const compOff = await this.loadCompOffById(id);

    if (compOff.employeeId !== employeeId) {
      throw new ForbiddenException('You can only cancel your own comp-off');
    }
    if (compOff.status === CompOffStatus.UTILIZED) {
      throw new BadRequestException('Cannot cancel a utilized comp-off');
    }

    return this.prisma.compOff.update({
      where: { id },
      data: { status: CompOffStatus.CANCELLED },
    });
  }

  // ============================================
  // EXPIRE / ALERTS
  // ============================================

  /**
   * Mark all expired comp-offs as EXPIRED and send lapse notifications.
   * This should run as a scheduled job (daily).
   */
  async processExpiredCompOffs() {
    const today = this.normalizeDate(new Date());

    const expiredCandidates = await this.prisma.compOff.findMany({
      where: {
        status: CompOffStatus.AVAILABLE,
        expiryDate: { lt: today },
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, workEmail: true, mobileWork: true },
        },
      },
    });

    let notifiedCount = 0;
    for (const compOff of expiredCandidates) {
      await this.prisma.compOff.update({
        where: { id: compOff.id },
        data: {
          status: CompOffStatus.EXPIRED,
          lapseNotifiedAt: new Date(),
        },
      });

      await this.sendNotification({
        subject: 'Comp-off Lapsed',
        message: `Your comp-off earned on ${this.toDateLabel(new Date(compOff.earnedDate))} has lapsed.`,
        emailRecipients: [compOff.employee.workEmail],
        smsRecipients: [compOff.employee.mobileWork],
        context: {
          module: 'comp_off',
          compOffId: compOff.id,
          event: 'LAPSED',
        },
      });
      notifiedCount += 1;
    }

    return {
      expiredCount: expiredCandidates.length,
      notifiedCount,
    };
  }

  async processExpiryAlerts(dto: ProcessCompOffExpiryAlertsDto, user?: AuthenticatedUser) {
    const today = this.normalizeDate(new Date());
    const expiryWindowEnd = this.addDays(today, this.expiryAlertWindowDays);

    // Reconcile the caller-supplied companyId against the actor's tenant: a tenant
    // user is always scoped to their own company (and a mismatching companyId is
    // rejected); a super-admin (or the internal scheduler with no actor) may target
    // a specific company or all (null).
    const scopedCompanyId = resolveScopedCompanyId(user, dto.companyId);

    const candidates = await this.prisma.compOff.findMany({
      where: {
        status: CompOffStatus.AVAILABLE,
        approvedAt: { not: null },
        expiryDate: { gte: today, lte: expiryWindowEnd },
        expiryAlertSentAt: null,
        ...(scopedCompanyId
          ? {
              employee: {
                companyId: scopedCompanyId,
              },
            }
          : {}),
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, workEmail: true, mobileWork: true },
        },
      },
    });

    let alertedCount = 0;
    for (const compOff of candidates) {
      await this.sendNotification({
        subject: 'Comp-off Expiry Alert',
        message: `Your comp-off earned on ${this.toDateLabel(new Date(compOff.earnedDate))} will expire on ${this.toDateLabel(new Date(compOff.expiryDate))}.`,
        emailRecipients: [compOff.employee.workEmail],
        smsRecipients: [compOff.employee.mobileWork],
        context: {
          module: 'comp_off',
          compOffId: compOff.id,
          event: 'EXPIRY_ALERT',
        },
      });

      await this.prisma.compOff.update({
        where: { id: compOff.id },
        data: { expiryAlertSentAt: new Date() },
      });
      alertedCount += 1;
    }

    return {
      windowDays: this.expiryAlertWindowDays,
      totalCandidates: candidates.length,
      alertedCount,
    };
  }

  // ============================================
  // STATISTICS
  // ============================================

  async getEmployeeStats(employeeId: string, user: AuthenticatedUser) {
    await this.assertEmployeeInTenant(user, employeeId);
    const today = this.normalizeDate(new Date());

    const [pending, available, utilized, expired, total] = await Promise.all([
      this.prisma.compOff.count({
        where: {
          employeeId,
          status: CompOffStatus.AVAILABLE,
          approvedAt: null,
          expiryDate: { gte: today },
        },
      }),
      this.prisma.compOff.count({
        where: {
          employeeId,
          status: CompOffStatus.AVAILABLE,
          approvedAt: { not: null },
          expiryDate: { gte: today },
        },
      }),
      this.prisma.compOff.count({
        where: { employeeId, status: CompOffStatus.UTILIZED },
      }),
      this.prisma.compOff.count({
        where: { employeeId, status: CompOffStatus.EXPIRED },
      }),
      this.prisma.compOff.count({
        where: { employeeId },
      }),
    ]);

    const upcomingExpiry = await this.prisma.compOff.findMany({
      where: {
        employeeId,
        status: CompOffStatus.AVAILABLE,
        approvedAt: { not: null },
        expiryDate: {
          gte: today,
          lte: this.addDays(today, 30),
        },
      },
      select: { id: true, earnedDate: true, expiryDate: true },
      orderBy: { expiryDate: 'asc' },
    });

    return {
      pending,
      available,
      utilized,
      expired,
      total,
      upcomingExpiry,
    };
  }
}
