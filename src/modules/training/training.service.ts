import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { TrainingStatus, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import {
  CreateTrainingLocationDto,
  CreateTrainingSessionDto,
  CreateTrainingTrainerDto,
  MarkTrainingAttendanceDto,
  UpdateTrainingSessionDto,
  UpdateTrainingLocationDto,
  NominateEmployeeDto,
  UpdateNominationDto,
  UpdateTrainingTrainerDto,
  TRAINING_LOCATION_TYPES,
  TRAINING_NOMINATION_STATUSES,
} from './dto';

@Injectable()
export class TrainingService {
  constructor(private prisma: PrismaService) {}

  /**
   * Resolve the target employee through the tenant-scoped `employee` table and
   * assert it belongs to the caller's company before creating a (non-tenant-scoped)
   * trainingNomination. A `null` company scope (super-admin) skips the company
   * match; no user context (internal callers / existing tests) skips the check.
   */
  private async assertEmployeeInScope(employeeId: string, user?: AuthenticatedUser) {
    if (!user) return;
    const companyId = resolveTenantScopeCompanyId(user);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || (companyId !== null && employee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }
  }

  /**
   * `TrainingSession` has no own companyId and relates to employees only through
   * its nominations — scope catalogue/list/calendar queries to the caller's
   * company via `nominations: { some: { employee: { companyId } } }` (the same
   * pattern used by learning-analytics.service.ts). Returns `{}` for super-admins /
   * unbound actors (companyId null) so they keep the global, cross-tenant view.
   */
  private trainingSessionCompanyFilter(
    companyId: string | null
  ): Prisma.TrainingSessionWhereInput {
    return companyId ? { nominations: { some: { employee: { companyId } } } } : {};
  }

  private validateDateRange(startDate: Date, endDate: Date) {
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw new BadRequestException('Invalid startDate or endDate');
    }
    if (endDate < startDate) {
      throw new BadRequestException('endDate cannot be before startDate');
    }
  }

  private validateCapacities(minCapacity: number, maxCapacity: number) {
    if (minCapacity < 1) {
      throw new BadRequestException('minCapacity must be at least 1');
    }
    if (maxCapacity < 1) {
      throw new BadRequestException('maxCapacity must be at least 1');
    }
    if (minCapacity > maxCapacity) {
      throw new BadRequestException('minCapacity cannot be greater than maxCapacity');
    }
  }

  private validateLocationFields(
    locationType?: string | null,
    venue?: string | null,
    meetingUrl?: string | null
  ) {
    if (!locationType) return;

    if (!TRAINING_LOCATION_TYPES.some(type => type === locationType)) {
      throw new BadRequestException(`Invalid locationType: ${locationType}`);
    }

    if (locationType === 'PHYSICAL' && !venue) {
      throw new BadRequestException('venue is required for PHYSICAL sessions');
    }

    if (locationType === 'VIRTUAL' && !meetingUrl) {
      throw new BadRequestException('meetingUrl is required for VIRTUAL sessions');
    }

    if (locationType === 'HYBRID' && !venue && !meetingUrl) {
      throw new BadRequestException('HYBRID sessions require venue or meetingUrl');
    }
  }

  private validateManagedLocationPayload(
    locationType: string,
    venue?: string | null,
    meetingUrl?: string | null,
    address?: string | null
  ) {
    this.validateLocationFields(locationType, venue || address, meetingUrl);
  }

  private async findManagedLocation(locationId?: string | null) {
    if (!locationId) return null;

    const location = await this.prisma.trainingLocation.findUnique({
      where: { id: locationId },
    });
    if (!location || !location.isActive) {
      throw new NotFoundException('Training location not found');
    }

    return location;
  }

  private async findManagedTrainer(trainerId?: string | null) {
    if (!trainerId) return null;

    const trainer = await this.prisma.trainingTrainer.findUnique({
      where: { id: trainerId },
    });
    if (!trainer || !trainer.isActive) {
      throw new NotFoundException('Training trainer not found');
    }

    return trainer;
  }

  private deriveVenue(location: { name: string; venue?: string | null; address?: string | null }) {
    return location.venue || location.address || location.name;
  }

  private ensureLocationCapacity(
    location: { capacity?: number | null } | null,
    maxCapacity: number
  ) {
    if (location?.capacity && maxCapacity > location.capacity) {
      throw new BadRequestException(
        `maxCapacity cannot exceed selected location capacity (${location.capacity})`
      );
    }
  }

  // ---- Managed Training Locations ----

  async createLocation(dto: CreateTrainingLocationDto) {
    this.validateManagedLocationPayload(dto.locationType, dto.venue, dto.meetingUrl, dto.address);

    return this.prisma.trainingLocation.create({
      data: {
        name: dto.name,
        locationType: dto.locationType,
        venue: dto.venue,
        meetingUrl: dto.meetingUrl,
        address: dto.address,
        capacity: dto.capacity,
        notes: dto.notes,
      },
      include: { _count: { select: { sessions: true } } },
    });
  }

  async findAllLocations(params: { search?: string; includeInactive?: boolean }) {
    const where: Prisma.TrainingLocationWhereInput = params.includeInactive
      ? {}
      : { isActive: true };
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { venue: { contains: params.search, mode: 'insensitive' } },
        { address: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    return this.prisma.trainingLocation.findMany({
      where,
      include: { _count: { select: { sessions: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async findOneLocation(id: string) {
    const location = await this.prisma.trainingLocation.findUnique({
      where: { id },
      include: { sessions: { select: { id: true, title: true, startDate: true, status: true } } },
    });
    if (!location) throw new NotFoundException('Training location not found');
    return location;
  }

  async updateLocation(id: string, dto: UpdateTrainingLocationDto) {
    const existing = await this.findOneLocation(id);
    const nextLocationType = dto.locationType || existing.locationType;
    const nextVenue = dto.venue ?? existing.venue;
    const nextMeetingUrl = dto.meetingUrl ?? existing.meetingUrl;
    const nextAddress = dto.address ?? existing.address;
    this.validateManagedLocationPayload(nextLocationType, nextVenue, nextMeetingUrl, nextAddress);

    return this.prisma.trainingLocation.update({
      where: { id },
      data: {
        name: dto.name,
        locationType: dto.locationType,
        venue: dto.venue,
        meetingUrl: dto.meetingUrl,
        address: dto.address,
        capacity: dto.capacity,
        notes: dto.notes,
        isActive: dto.isActive,
      },
      include: { _count: { select: { sessions: true } } },
    });
  }

  // ---- Managed Training Trainers ----

  async createTrainer(dto: CreateTrainingTrainerDto) {
    return this.prisma.trainingTrainer.create({
      data: {
        name: dto.name,
        email: dto.email,
        bio: dto.bio,
        expertise: dto.expertise as Prisma.JsonArray | undefined,
        phone: dto.phone,
      },
      include: { _count: { select: { sessions: true } } },
    });
  }

  async findAllTrainers(params: { search?: string; includeInactive?: boolean }) {
    const where: Prisma.TrainingTrainerWhereInput = params.includeInactive
      ? {}
      : { isActive: true };
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { email: { contains: params.search, mode: 'insensitive' } },
        { bio: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    return this.prisma.trainingTrainer.findMany({
      where,
      include: { _count: { select: { sessions: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async findOneTrainer(id: string) {
    const trainer = await this.prisma.trainingTrainer.findUnique({
      where: { id },
      include: { sessions: { select: { id: true, title: true, startDate: true, status: true } } },
    });
    if (!trainer) throw new NotFoundException('Training trainer not found');
    return trainer;
  }

  async updateTrainer(id: string, dto: UpdateTrainingTrainerDto) {
    await this.findOneTrainer(id);

    return this.prisma.trainingTrainer.update({
      where: { id },
      data: {
        name: dto.name,
        email: dto.email,
        bio: dto.bio,
        expertise: dto.expertise as Prisma.JsonArray | undefined,
        phone: dto.phone,
        isActive: dto.isActive,
      },
      include: { _count: { select: { sessions: true } } },
    });
  }

  async createSession(dto: CreateTrainingSessionDto) {
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    this.validateDateRange(startDate, endDate);

    const location = await this.findManagedLocation(dto.locationId);
    const trainer = await this.findManagedTrainer(dto.trainerId);

    const maxCapacity = dto.maxCapacity || location?.capacity || 30;
    const minCapacity = dto.minCapacity || Math.min(5, maxCapacity);
    this.validateCapacities(minCapacity, maxCapacity);
    this.ensureLocationCapacity(location, maxCapacity);

    const locationType = dto.locationType || location?.locationType;
    const venue = dto.venue || (location ? this.deriveVenue(location) : undefined);
    const meetingUrl = dto.meetingUrl || location?.meetingUrl;
    this.validateLocationFields(locationType, venue, meetingUrl);

    return this.prisma.trainingSession.create({
      data: {
        title: dto.title,
        description: dto.description,
        courseId: dto.courseId,
        sessionType: dto.sessionType || 'ILT',
        startDate,
        endDate,
        startTime: dto.startTime,
        endTime: dto.endTime,
        locationId: dto.locationId,
        locationType,
        venue,
        meetingUrl,
        trainerId: dto.trainerId,
        trainerName: dto.trainerName || trainer?.name,
        trainerEmail: dto.trainerEmail || trainer?.email,
        trainerBio: dto.trainerBio || trainer?.bio,
        maxCapacity,
        minCapacity,
        costPerPerson: dto.costPerPerson,
        totalBudget: dto.totalBudget,
      },
      include: {
        location: true,
        trainer: true,
        _count: { select: { nominations: true } },
      },
    });
  }

  async findAllSessions(
    params: {
      skip?: number;
      take?: number;
      status?: TrainingStatus;
      search?: string;
    },
    user?: AuthenticatedUser
  ) {
    // TrainingSession has no own companyId; scope the catalogue (incl. budgets/
    // trainer PII) to the caller's tenant via its nominations' employee relation.
    const companyId = resolveTenantScopeCompanyId(user);
    const where: Prisma.TrainingSessionWhereInput = {
      ...this.trainingSessionCompanyFilter(companyId),
    };
    if (params.status) where.status = params.status;
    if (params.search) {
      where.OR = [
        { title: { contains: params.search, mode: 'insensitive' } },
        { trainerName: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.trainingSession.findMany({
        where,
        skip: params.skip ? Number(params.skip) : undefined,
        // Default + hard-cap page size so an omitted/oversized take cannot
        // return the entire session catalog in one response.
        take: Math.min(params.take ? Number(params.take) : 50, 100),
        include: {
          location: true,
          trainer: true,
          _count: { select: { nominations: true } },
        },
        orderBy: { startDate: 'asc' },
      }),
      this.prisma.trainingSession.count({ where }),
    ]);

    return { data, total };
  }

  async findOneSession(id: string, user?: AuthenticatedUser) {
    // Scope the employee PII embedded in a session (nominees + attendance) to the
    // caller's company so a tenant cannot enumerate other tenants' learners via a
    // shared training session. super-admins (companyId null) see everything.
    const companyId = resolveTenantScopeCompanyId(user);
    const employeeScope = companyId ? { employee: { companyId } } : undefined;
    const session = await this.prisma.trainingSession.findUnique({
      where: { id },
      include: {
        location: true,
        trainer: true,
        nominations: {
          where: employeeScope,
          include: {
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
            attendanceRecords: { orderBy: { attendanceDate: 'asc' } },
          },
          orderBy: { nominationDate: 'desc' },
        },
        attendanceRecords: {
          where: employeeScope,
          include: {
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          },
          orderBy: [{ attendanceDate: 'asc' }, { employeeId: 'asc' }],
        },
      },
    });
    if (!session) throw new NotFoundException('Training session not found');
    return session;
  }

  async updateSession(id: string, dto: UpdateTrainingSessionDto, user?: AuthenticatedUser) {
    const existing = await this.findOneSession(id, user);

    // TrainingSession has no own companyId, so findOneSession (which only scopes
    // the embedded nominations) cannot reject a cross-tenant session by itself.
    // Tenant-verify the session belongs to the caller's company via its
    // nominations' employee relation before allowing any mutation. Super-admins
    // (companyId null) bypass the filter and may edit any tenant's session.
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId !== null) {
      const inTenant = await this.prisma.trainingSession.findFirst({
        where: { id, ...this.trainingSessionCompanyFilter(companyId) },
        select: { id: true },
      });
      if (!inTenant) {
        throw new NotFoundException('Training session not found');
      }
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const endDate = dto.endDate ? new Date(dto.endDate) : existing.endDate;
    this.validateDateRange(startDate, endDate);

    const location =
      dto.locationId !== undefined
        ? await this.findManagedLocation(dto.locationId)
        : existing.location;
    const trainer =
      dto.trainerId !== undefined ? await this.findManagedTrainer(dto.trainerId) : existing.trainer;

    const minCapacity = dto.minCapacity ?? existing.minCapacity;
    const maxCapacity = dto.maxCapacity ?? existing.maxCapacity;
    this.validateCapacities(minCapacity, maxCapacity);
    this.ensureLocationCapacity(location, maxCapacity);

    const locationType =
      dto.locationType ??
      (dto.locationId !== undefined ? location?.locationType : existing.locationType);
    const venue =
      dto.venue ??
      (dto.locationId !== undefined && location ? this.deriveVenue(location) : existing.venue);
    const meetingUrl =
      dto.meetingUrl ?? (dto.locationId !== undefined ? location?.meetingUrl : existing.meetingUrl);
    this.validateLocationFields(locationType, venue, meetingUrl);

    return this.prisma.trainingSession.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        courseId: dto.courseId,
        sessionType: dto.sessionType,
        status: dto.status,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        startTime: dto.startTime,
        endTime: dto.endTime,
        locationId: dto.locationId,
        locationType:
          dto.locationType !== undefined || dto.locationId !== undefined ? locationType : undefined,
        venue: dto.venue !== undefined || dto.locationId !== undefined ? venue : undefined,
        meetingUrl:
          dto.meetingUrl !== undefined || dto.locationId !== undefined ? meetingUrl : undefined,
        trainerId: dto.trainerId,
        trainerName:
          dto.trainerName !== undefined || dto.trainerId !== undefined
            ? dto.trainerName || trainer?.name
            : undefined,
        trainerEmail:
          dto.trainerEmail !== undefined || dto.trainerId !== undefined
            ? dto.trainerEmail || trainer?.email
            : undefined,
        trainerBio:
          dto.trainerBio !== undefined || dto.trainerId !== undefined
            ? dto.trainerBio || trainer?.bio
            : undefined,
        minCapacity: dto.minCapacity,
        maxCapacity: dto.maxCapacity,
        costPerPerson: dto.costPerPerson,
        totalBudget: dto.totalBudget,
      },
      include: {
        location: true,
        trainer: true,
        _count: { select: { nominations: true } },
      },
    });
  }

  async nominate(dto: NominateEmployeeDto, user?: AuthenticatedUser) {
    const session = await this.prisma.trainingSession.findUnique({
      where: { id: dto.sessionId },
      select: {
        id: true,
        title: true,
        status: true,
        maxCapacity: true,
      },
    });
    if (!session) throw new NotFoundException('Training session not found');

    if (
      session.status === TrainingStatus.CANCELLED ||
      session.status === TrainingStatus.COMPLETED
    ) {
      throw new BadRequestException('Cannot nominate for a cancelled or completed session');
    }

    // Verify the target employee belongs to the caller's company before creating
    // a (non-tenant-scoped) nomination.
    await this.assertEmployeeInScope(dto.employeeId, user);

    // The nominator is ALWAYS the authenticated actor — never a body-supplied
    // value (which could otherwise impersonate another employee). Falls back to
    // the validated target only when there is no actor employee profile.
    const nominatedById = user?.employee?.id ?? dto.employeeId;

    const existing = await this.prisma.trainingNomination.findUnique({
      where: {
        sessionId_employeeId: {
          sessionId: dto.sessionId,
          employeeId: dto.employeeId,
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Employee is already nominated for this session');
    }

    // Count approved nominations and create the new nomination atomically so
    // concurrent nominations derive their WAITLISTED/PENDING status from a
    // consistent count and cannot over-approve past maxCapacity.
    return this.prisma.$transaction(async tx => {
      const approvedCount = await tx.trainingNomination.count({
        where: {
          sessionId: dto.sessionId,
          status: 'APPROVED',
        },
      });

      const status = approvedCount >= session.maxCapacity ? 'WAITLISTED' : 'PENDING';

      return tx.trainingNomination.create({
        data: {
          sessionId: dto.sessionId,
          employeeId: dto.employeeId,
          nominatedById,
          status,
        },
        include: {
          session: { select: { id: true, title: true, startDate: true } },
          employee: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });
  }

  async updateNomination(nominationId: string, dto: UpdateNominationDto, user?: AuthenticatedUser) {
    const nomination = await this.prisma.trainingNomination.findUnique({
      where: { id: nominationId },
      include: {
        employee: { select: { id: true, companyId: true } },
        session: {
          select: {
            id: true,
            maxCapacity: true,
            status: true,
          },
        },
      },
    });
    if (!nomination) throw new NotFoundException('Training nomination not found');

    // Tenant-verify: the nomination (and thus its employee) must belong to the
    // caller's company. NotFound (not Forbidden) avoids leaking existence.
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (scopeCompanyId !== null && nomination.employee?.companyId !== scopeCompanyId) {
      throw new NotFoundException('Training nomination not found');
    }

    const data: Record<string, unknown> = {};
    const targetStatus = dto.status || nomination.status;

    if (dto.status && !TRAINING_NOMINATION_STATUSES.some(status => status === dto.status)) {
      throw new BadRequestException(`Invalid nomination status: ${dto.status}`);
    }

    if (dto.status) {
      data.status = dto.status;

      if (dto.status === 'APPROVED') {
        // The approver is ALWAYS the authenticated actor — never a body-supplied
        // value, which would otherwise let a caller attribute the approval to
        // someone else. When a user context is present the dto value is ignored
        // entirely (defense-in-depth: do not rely on the controller scrubbing it);
        // the dto fallback applies only to context-less service/system callers.
        const approvedById = user ? user.employee?.id : dto.approvedById;
        if (!approvedById) {
          throw new BadRequestException('An approver employee profile is required to approve');
        }

        // Capacity is re-validated inside the write transaction below so concurrent
        // approvals cannot both pass the check and exceed maxCapacity.
        data.approvedById = approvedById;
        data.approvalDate = new Date();
        data.rejectionReason = null;
      }

      if (dto.status === 'REJECTED') {
        if (!dto.rejectionReason) {
          throw new BadRequestException('rejectionReason is required when rejecting nomination');
        }
        data.rejectionReason = dto.rejectionReason;
        data.approvedById = null;
        data.approvalDate = null;
      }

      if (dto.status === 'WAITLISTED' || dto.status === 'PENDING') {
        data.approvedById = null;
        data.approvalDate = null;
      }
    }

    if (dto.rejectionReason && targetStatus !== 'REJECTED') {
      throw new BadRequestException('rejectionReason is only valid for REJECTED status');
    }

    if (dto.attended !== undefined) {
      if (dto.attended && targetStatus !== 'APPROVED') {
        throw new BadRequestException('Only approved nominations can be marked as attended');
      }
      data.attended = dto.attended;
      data.attendanceDate = dto.attended ? new Date() : null;
    }

    const isAttended = dto.attended !== undefined ? dto.attended : nomination.attended;

    if (
      (dto.feedbackRating !== undefined || dto.feedbackText || dto.effectiveness) &&
      !isAttended
    ) {
      throw new BadRequestException('Feedback can only be submitted for attended nominations');
    }

    if (dto.feedbackRating !== undefined) data.feedbackRating = dto.feedbackRating;
    if (dto.feedbackText) data.feedbackText = dto.feedbackText;
    if (dto.effectiveness) data.effectiveness = dto.effectiveness;

    const isApproving = dto.status === 'APPROVED';

    return this.prisma.$transaction(async tx => {
      if (isApproving) {
        const approvedCount = await tx.trainingNomination.count({
          where: {
            sessionId: nomination.sessionId,
            status: 'APPROVED',
            id: { not: nominationId },
          },
        });

        if (approvedCount >= nomination.session.maxCapacity) {
          throw new BadRequestException(
            'Cannot approve nomination because session capacity is full'
          );
        }
      }

      return tx.trainingNomination.update({
        where: { id: nominationId },
        data,
        include: {
          session: { select: { id: true, title: true } },
          employee: { select: { id: true, firstName: true, lastName: true } },
          attendanceRecords: { orderBy: { attendanceDate: 'asc' } },
        },
      });
    });
  }

  async getCalendar(year: number, month?: number, user?: AuthenticatedUser) {
    const startDate = new Date(year, month ? month - 1 : 0, 1);
    const endDate = month
      ? new Date(year, month, 0, 23, 59, 59)
      : new Date(year, 11, 31, 23, 59, 59);

    // Scope the calendar to the caller's tenant via the session's nominations'
    // employee relation (super-admins see all sessions).
    const companyId = resolveTenantScopeCompanyId(user);

    return this.prisma.trainingSession.findMany({
      where: {
        startDate: { gte: startDate, lte: endDate },
        ...this.trainingSessionCompanyFilter(companyId),
      },
      include: {
        location: true,
        trainer: true,
        _count: { select: { nominations: true } },
      },
      orderBy: { startDate: 'asc' },
    });
  }

  async getMyNominations(employeeId: string, user?: AuthenticatedUser) {
    // TrainingNomination has no companyId column and is not auto-scoped by the tenant
    // middleware/RLS; verify the target employee is in the caller's company before
    // reading their nominations (blocks cross-tenant by-employeeId IDOR).
    await this.assertEmployeeInScope(employeeId, user);
    return this.prisma.trainingNomination.findMany({
      where: { employeeId },
      include: {
        session: {
          select: {
            id: true,
            title: true,
            startDate: true,
            endDate: true,
            venue: true,
            trainerName: true,
            status: true,
          },
        },
        attendanceRecords: { orderBy: { attendanceDate: 'asc' } },
      },
      orderBy: { nominationDate: 'desc' },
    });
  }

  async getNominationRecord(nominationId: string) {
    const nomination = await this.prisma.trainingNomination.findUnique({
      where: { id: nominationId },
      select: { id: true, employeeId: true, sessionId: true, status: true },
    });
    if (!nomination) throw new NotFoundException('Training nomination not found');
    return nomination;
  }

  async getSessionAttendance(sessionId: string, user?: AuthenticatedUser) {
    await this.findOneSession(sessionId, user);
    const companyId = resolveTenantScopeCompanyId(user);
    return this.prisma.trainingAttendanceRecord.findMany({
      where: { sessionId, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        nomination: { select: { id: true, status: true } },
        markedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: [{ attendanceDate: 'asc' }, { employeeId: 'asc' }],
    });
  }

  async markAttendance(
    nominationId: string,
    dto: MarkTrainingAttendanceDto,
    user?: AuthenticatedUser
  ) {
    const nomination = await this.prisma.trainingNomination.findUnique({
      where: { id: nominationId },
      include: {
        employee: { select: { id: true, companyId: true } },
        session: {
          select: {
            id: true,
            startDate: true,
            endDate: true,
          },
        },
      },
    });
    if (!nomination) throw new NotFoundException('Training nomination not found');

    // Tenant-verify the nomination belongs to the caller's company.
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (scopeCompanyId !== null && nomination.employee?.companyId !== scopeCompanyId) {
      throw new NotFoundException('Training nomination not found');
    }

    // The marker is ALWAYS the authenticated actor — never a body-supplied value.
    // When a user context is present the dto value is ignored entirely
    // (defense-in-depth: do not rely on the controller scrubbing it); the dto
    // fallback applies only to context-less service/system callers.
    const markedById = (user ? user.employee?.id : dto.markedById) ?? null;
    if (nomination.status !== 'APPROVED') {
      throw new BadRequestException('Attendance can only be recorded for approved nominations');
    }

    const attendanceDate = this.toDateOnly(dto.attendanceDate);
    const sessionStart = this.toDateOnly(nomination.session.startDate);
    const sessionEnd = this.toDateOnly(nomination.session.endDate);
    if (attendanceDate < sessionStart || attendanceDate > sessionEnd) {
      throw new BadRequestException('Attendance date must fall within the training session dates');
    }

    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : undefined;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : undefined;
    if (checkInAt && Number.isNaN(checkInAt.getTime())) {
      throw new BadRequestException('Invalid checkInAt value');
    }
    if (checkOutAt && Number.isNaN(checkOutAt.getTime())) {
      throw new BadRequestException('Invalid checkOutAt value');
    }
    if (checkInAt && checkOutAt && checkOutAt < checkInAt) {
      throw new BadRequestException('checkOutAt cannot be before checkInAt');
    }

    const record = await this.prisma.trainingAttendanceRecord.upsert({
      where: {
        nominationId_attendanceDate: {
          nominationId,
          attendanceDate,
        },
      },
      update: {
        attended: dto.attended,
        checkInAt,
        checkOutAt,
        markedById,
        notes: dto.notes,
      },
      create: {
        nominationId,
        sessionId: nomination.sessionId,
        employeeId: nomination.employeeId,
        attendanceDate,
        attended: dto.attended,
        checkInAt,
        checkOutAt,
        markedById,
        notes: dto.notes,
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        markedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });

    await this.refreshNominationAttendanceSummary(
      nominationId,
      nomination.session.startDate,
      nomination.session.endDate
    );

    return record;
  }

  async getDashboardStats() {
    const [total, byStatus, nominations, attended, waitlisted] = await Promise.all([
      this.prisma.trainingSession.count(),
      this.prisma.trainingSession.groupBy({ by: ['status'], _count: true }),
      this.prisma.trainingNomination.count(),
      this.prisma.trainingNomination.count({ where: { attended: true } }),
      this.prisma.trainingNomination.count({ where: { status: 'WAITLISTED' } }),
    ]);

    return {
      totalSessions: total,
      totalNominations: nominations,
      totalAttended: attended,
      totalWaitlisted: waitlisted,
      byStatus: byStatus.reduce((acc, item) => ({ ...acc, [item.status]: item._count }), {}),
    };
  }

  private toDateOnly(value: string | Date) {
    const parsed = value instanceof Date ? new Date(value) : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid attendance date');
    }
    parsed.setHours(0, 0, 0, 0);
    return parsed;
  }

  private listSessionDates(startDate: Date, endDate: Date) {
    const dates: Date[] = [];
    const cursor = this.toDateOnly(startDate);
    const end = this.toDateOnly(endDate);

    while (cursor <= end) {
      dates.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }

    return dates;
  }

  private async refreshNominationAttendanceSummary(
    nominationId: string,
    startDate: Date,
    endDate: Date
  ) {
    const sessionDates = this.listSessionDates(startDate, endDate);
    const records = await this.prisma.trainingAttendanceRecord.findMany({
      where: { nominationId },
      select: { attendanceDate: true, attended: true },
    });
    const attendedByDate = new Map(
      records.map(record => [
        this.toDateOnly(record.attendanceDate).toISOString().slice(0, 10),
        record.attended,
      ])
    );
    const allDatesAttended = sessionDates.every(
      date => attendedByDate.get(date.toISOString().slice(0, 10)) === true
    );

    await this.prisma.trainingNomination.update({
      where: { id: nominationId },
      data: {
        attended: allDatesAttended,
        attendanceDate: allDatesAttended ? sessionDates[sessionDates.length - 1] : null,
      },
    });
  }
}
