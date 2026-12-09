import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  ApplicationStage,
  ApplicationStatus,
  EmploymentStatus,
  Gender,
  JoiningStatus,
  OfferStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { EmployeesService } from '../employees/employees.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { SalaryStructuresService } from '../salary-structures/salary-structures.service';
import { ConvertOfferDto, JoiningDateDto, RevokeHireDto } from './dto';

const CONVERT_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER']);

type MissingField = { field: string; label: string };

type DuplicateMatch = {
  employeeId: string;
  employeeCode: string;
  reason: 'email' | 'phone';
};

const offerInclude = {
  application: {
    include: {
      candidate: true,
      requisition: true,
    },
  },
  hiredEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true, workEmail: true },
  },
} satisfies Prisma.OfferInclude;

type OfferRow = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;

@Injectable()
export class OfferConversionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employeesService: EmployeesService,
    private readonly onboardingService: OnboardingService,
    private readonly salaryStructuresService: SalaryStructuresService,
    private readonly domainEvents: DomainEventsService
  ) {}

  async preview(offerId: string, overrides: ConvertOfferDto | undefined, actor?: AuthenticatedUser) {
    this.assertCanConvert(actor);
    const offer = await this.loadOffer(offerId, actor);
    return this.buildPreview(offer, overrides || {});
  }

  async convert(offerId: string, overrides: ConvertOfferDto | undefined, actor?: AuthenticatedUser) {
    this.assertCanConvert(actor);
    const dto = overrides || {};
    const loaded = await this.loadOffer(offerId, actor);
    const preview = await this.buildPreview(loaded, dto);
    if (loaded.status !== OfferStatus.ACCEPTED) {
      throw new BadRequestException('Offer must be accepted before it can be converted');
    }
    if (preview.missingFields.length > 0 && !loaded.hiredEmployeeId) {
      throw new BadRequestException({
        message: 'Hire conversion is missing required fields',
        missingFields: preview.missingFields,
      });
    }
    if (preview.duplicates.length > 0 && !dto.useExistingEmployeeId && !loaded.hiredEmployeeId) {
      throw new ConflictException({
        message: 'A matching employee already exists',
        duplicates: preview.duplicates,
      });
    }

    const salaryDraft = await this.buildSalaryDraft(loaded, preview.proposed.structureId);

    const result = await this.domainEvents.runInTransaction(this.prisma, async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "offers" WHERE "id" = ${offerId} FOR UPDATE`);
      const offer = await tx.offer.findUnique({ where: { id: offerId }, include: offerInclude });
      if (!offer) {
        throw new NotFoundException('Offer not found');
      }
      if (offer.status !== OfferStatus.ACCEPTED) {
        throw new BadRequestException('Offer must be accepted before it can be converted');
      }

      const companyId = offer.application.requisition.companyId;
      let employeeId = offer.hiredEmployeeId;
      let employeeCode = offer.hiredEmployee?.employeeCode || null;
      let createdEmployee = false;

      if (!employeeId) {
        if (dto.useExistingEmployeeId) {
          const allowed = preview.duplicates.some(
            match => match.employeeId === dto.useExistingEmployeeId
          );
          if (!allowed) {
            throw new ConflictException('Selected employee is not a duplicate of this candidate');
          }
          employeeId = dto.useExistingEmployeeId;
          const existing = await tx.employee.findFirst({
            where: { id: employeeId, companyId },
            select: { id: true, employeeCode: true },
          });
          if (!existing) {
            throw new NotFoundException('Employee not found');
          }
          employeeCode = existing.employeeCode;
        } else {
          const role = await tx.role.findFirst({
            where: {
              code: 'EMPLOYEE',
              OR: [{ companyId }, { companyId: null }],
            },
            orderBy: { companyId: 'desc' },
            select: { id: true },
          });
          if (!role) {
            throw new BadRequestException({
              message: 'Hire conversion is missing required fields',
              missingFields: [{ field: 'employeeRole', label: 'Employee role' }],
            });
          }
          const invitePassword = `Hire1!${randomBytes(18).toString('base64url')}`;
          const created = await this.employeesService.createWithinTransaction(
            {
              companyId,
              firstName: preview.proposed.firstName,
              lastName: preview.proposed.lastName,
              personalEmail: preview.proposed.email,
              workEmail: preview.proposed.email,
              mobilePersonal: preview.proposed.phone || undefined,
              gender: preview.proposed.gender as Gender | undefined,
              departmentId: preview.proposed.departmentId,
              locationId: preview.proposed.locationId,
              designationId: preview.proposed.designationId || undefined,
              reportingManagerId: preview.proposed.reportingManagerId || undefined,
              dateOfJoining: preview.proposed.joiningDate,
              employmentStatus: EmploymentStatus.PROBATION,
              createUserAccount: true,
              password: invitePassword,
              roleId: role.id,
            },
            tx
          );
          employeeId = created.id;
          employeeCode = created.employeeCode;
          createdEmployee = true;
        }
      }

      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          departmentId: true,
          designationId: true,
          companyId: true,
        },
      });
      if (!employee) {
        throw new NotFoundException('Employee not found');
      }

      const onboarding = await this.onboardingService.createCaseForHire(
        {
          employee,
          startDate: preview.proposed.joiningDate,
          templateId: dto.templateId,
          resumeUrl: offer.application.candidate.resumeUrl,
          actor: {
            companyId: companyId || undefined,
            employeeId: actor?.employee?.id,
            roleCode: actor?.role?.code || actor?.role?.name,
            isSuperAdmin: actor?.isSuperAdmin === true,
          },
        },
        tx
      );

      await tx.offer.update({
        where: { id: offer.id },
        data: {
          hiredEmployeeId: employee.id,
          joiningStatus: JoiningStatus.PRE_JOINING,
          salaryDraft: salaryDraft as Prisma.InputJsonValue,
          departmentId: preview.proposed.departmentId,
          locationId: preview.proposed.locationId,
          joiningDate: new Date(preview.proposed.joiningDate),
        },
      });

      await tx.auditLog.create({
        data: {
          companyId,
          userId: actor?.id,
          action: createdEmployee ? 'HIRE_CONVERTED' : 'HIRE_CONVERSION_REUSED',
          module: 'offers',
          entityId: offer.id,
          entityType: 'Offer',
          newValue: {
            employeeId: employee.id,
            employeeCode: employee.employeeCode,
            onboardingId: onboarding.id,
          },
        },
      });

      const recipientEmployeeIds = [
        employee.id,
        preview.proposed.reportingManagerId,
        actor?.employee?.id,
      ].filter((id): id is string => Boolean(id));

      await this.domainEvents.enqueue(tx, {
        companyId,
        eventKey: 'recruitment.hire.converted',
        idempotencyKey: `recruitment.hire.converted:${offer.id}:${employee.id}`,
        actorUserId: actor?.id,
        payload: {
          recipientEmployeeIds: [...new Set(recipientEmployeeIds)],
          actorUserId: actor?.id,
          actorEmployeeId: actor?.employee?.id,
          entityType: 'Offer',
          entityId: offer.id,
          link: '/recruitment/offers',
          confirmationToActor: true,
          variables: {
            title: offer.application.requisition.title,
            candidateName: `${employee.firstName} ${employee.lastName}`.trim(),
            employeeCode: employee.employeeCode,
            status: 'PRE_JOINING',
          },
        },
      });

      return {
        offerId: offer.id,
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        onboardingId: onboarding.id,
        joiningStatus: JoiningStatus.PRE_JOINING,
        createdEmployee,
        salaryDraft,
      };
    });

    if (result.createdEmployee && preview.proposed.email) {
      await this.employeesService.sendAccountWelcome({
        firstName: preview.proposed.firstName,
        lastName: preview.proposed.lastName,
        workEmail: preview.proposed.email,
        employeeCode: result.employeeCode,
        companyId: loaded.application.requisition.companyId,
        userId: result.employeeId,
      });
    }

    let salaryAssigned = false;
    let salaryWarning: string | null = null;
    if (salaryDraft.status === 'DRAFT' && salaryDraft.structureId) {
      try {
        await this.salaryStructuresService.assignSalary(
          {
            employeeId: result.employeeId,
            structureId: salaryDraft.structureId,
            annualCTC: salaryDraft.annualCtc,
            monthlyGross: salaryDraft.monthlyGross,
            revisionReason: `Offer ${offerId} converted`,
            effectiveFrom: preview.proposed.joiningDate,
            components: salaryDraft.components,
          },
          loaded.application.requisition.companyId
        );
        salaryAssigned = true;
      } catch (error) {
        salaryWarning = error instanceof Error ? error.message : String(error);
      }
    } else {
      salaryWarning = 'No active salary structure. The offer breakup is stored on the offer.';
    }

    return { ...result, salaryAssigned, salaryWarning };
  }

  async changeJoiningDate(offerId: string, dto: JoiningDateDto, actor?: AuthenticatedUser) {
    this.assertCanConvert(actor);
    const offer = await this.loadOffer(offerId, actor);
    if (offer.joiningStatus === JoiningStatus.JOINED || offer.joiningStatus === JoiningStatus.CANCELLED) {
      throw new BadRequestException('Joining date cannot change after the hire is closed');
    }
    const next = new Date(dto.joiningDate);
    const previous = new Date(offer.joiningDate);
    const delta = next.getTime() - previous.getTime();

    return this.prisma.$transaction(async tx => {
      await tx.offer.update({
        where: { id: offer.id },
        data: { joiningDate: next },
      });
      if (offer.hiredEmployeeId) {
        const onboarding = await tx.onboarding.findUnique({
          where: { employeeId: offer.hiredEmployeeId },
          select: { id: true, tasks: { select: { id: true, dueDate: true } } },
        });
        if (onboarding) {
          await tx.onboarding.update({
            where: { id: onboarding.id },
            data: { startDate: next },
          });
          for (const task of onboarding.tasks) {
            await tx.onboardingTask.update({
              where: { id: task.id },
              data: { dueDate: new Date(task.dueDate.getTime() + delta) },
            });
          }
        }
      }
      await tx.auditLog.create({
        data: {
          companyId: offer.application.requisition.companyId,
          userId: actor?.id,
          action: 'JOINING_DATE_CHANGED',
          module: 'offers',
          entityId: offer.id,
          entityType: 'Offer',
          oldValue: { joiningDate: previous.toISOString() },
          newValue: { joiningDate: next.toISOString() },
        },
      });
      return { offerId: offer.id, joiningDate: dto.joiningDate };
    });
  }

  async markNoShow(offerId: string, dto: RevokeHireDto, actor?: AuthenticatedUser) {
    return this.closeJoining(offerId, dto.reason, JoiningStatus.NO_SHOW, actor);
  }

  async markAdverseBackgroundCheck(offerId: string, dto: RevokeHireDto, actor?: AuthenticatedUser) {
    return this.closeJoining(offerId, dto.reason, JoiningStatus.CANCELLED, actor);
  }

  async revokeHire(offerId: string, dto: RevokeHireDto, actor?: AuthenticatedUser) {
    this.assertCanConvert(actor);
    const offer = await this.loadOffer(offerId, actor);
    if (offer.status !== OfferStatus.ACCEPTED) {
      throw new BadRequestException('Only an accepted offer can be revoked');
    }
    return this.prisma.$transaction(async tx => {
      await tx.offer.update({
        where: { id: offer.id },
        data: {
          status: OfferStatus.WITHDRAWN,
          joiningStatus: JoiningStatus.CANCELLED,
          withdrawnReason: dto.reason,
        },
      });
      await tx.jobApplication.update({
        where: { id: offer.applicationId },
        data: {
          stage: ApplicationStage.REJECTED,
          status: ApplicationStatus.REJECTED,
          rejectionReason: dto.reason,
          rejectedAt: new Date(),
        },
      });
      await this.stopEmployeeAndCase(tx, offer.hiredEmployeeId, JoiningStatus.CANCELLED, dto.reason);
      await tx.auditLog.create({
        data: {
          companyId: offer.application.requisition.companyId,
          userId: actor?.id,
          action: 'HIRE_REVOKED',
          module: 'offers',
          entityId: offer.id,
          entityType: 'Offer',
          newValue: { reason: dto.reason },
        },
      });
      return { offerId: offer.id, joiningStatus: JoiningStatus.CANCELLED };
    });
  }

  private async closeJoining(
    offerId: string,
    reason: string,
    joiningStatus: JoiningStatus,
    actor?: AuthenticatedUser
  ) {
    this.assertCanConvert(actor);
    const offer = await this.loadOffer(offerId, actor);
    if (!offer.hiredEmployeeId && offer.status !== OfferStatus.ACCEPTED) {
      throw new BadRequestException('Offer is not in pre-joining');
    }
    return this.prisma.$transaction(async tx => {
      await tx.offer.update({
        where: { id: offer.id },
        data: { joiningStatus, withdrawnReason: reason },
      });
      await this.stopEmployeeAndCase(tx, offer.hiredEmployeeId, joiningStatus, reason);
      await tx.auditLog.create({
        data: {
          companyId: offer.application.requisition.companyId,
          userId: actor?.id,
          action: joiningStatus === JoiningStatus.NO_SHOW ? 'HIRE_NO_SHOW' : 'HIRE_ADVERSE_BGV',
          module: 'offers',
          entityId: offer.id,
          entityType: 'Offer',
          newValue: { reason },
        },
      });
      return { offerId: offer.id, joiningStatus };
    });
  }

  private async stopEmployeeAndCase(
    tx: Prisma.TransactionClient,
    employeeId: string | null,
    joiningStatus: JoiningStatus,
    reason: string
  ) {
    if (!employeeId) {
      return;
    }
    await tx.employee.update({
      where: { id: employeeId },
      data: { employmentStatus: EmploymentStatus.SUSPENDED },
    });
    const onboarding = await tx.onboarding.findUnique({
      where: { employeeId },
      select: { id: true },
    });
    if (onboarding) {
      await tx.onboarding.update({
        where: { id: onboarding.id },
        data: {
          status: 'CANCELLED',
          joiningStatus,
          notes: reason,
        },
      });
    }
  }

  private assertCanConvert(actor?: AuthenticatedUser) {
    if (actor?.isSuperAdmin) {
      return;
    }
    const role = actor?.role?.code || actor?.role?.name || '';
    if (!CONVERT_ROLES.has(role)) {
      throw new ForbiddenException('You cannot convert an offer to an employee');
    }
  }

  private async loadOffer(offerId: string, actor?: AuthenticatedUser): Promise<OfferRow> {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      include: offerInclude,
    });
    if (!offer) {
      throw new NotFoundException('Offer not found');
    }
    const companyId = resolveTenantScopeCompanyId(actor);
    if (companyId && offer.application.requisition.companyId !== companyId) {
      throw new NotFoundException('Offer not found');
    }
    return offer;
  }

  private async buildPreview(offer: OfferRow, dto: ConvertOfferDto) {
    const candidate = offer.application.candidate;
    const companyId = offer.application.requisition.companyId;
    const email = (dto.email || candidate.email || '').trim().toLowerCase();
    const phone = (dto.phone || candidate.phone || '').trim();
    const firstName = (dto.firstName || candidate.firstName || '').trim();
    const lastName = (dto.lastName || candidate.lastName || '').trim();
    const departmentId = dto.departmentId || offer.departmentId;
    const locationId = dto.locationId || offer.locationId;
    const joiningDate = dto.joiningDate || offer.joiningDate.toISOString().split('T')[0];
    const reportingManagerId =
      dto.reportingManagerId || this.asUuid(offer.application.requisition.requesterId);

    let designationId = dto.designationId || null;
    if (!designationId && offer.designation) {
      const designation = await this.prisma.designation.findFirst({
        where: {
          companyId,
          isActive: true,
          deletedAt: null,
          name: { equals: offer.designation, mode: 'insensitive' },
        },
        select: { id: true },
      });
      designationId = designation?.id || null;
    }

    const structureId = await this.resolveStructureId(companyId, offer.salaryStructureId);
    const missingFields: MissingField[] = [];
    const require = (field: string, label: string, value?: string | null) => {
      if (!value) missingFields.push({ field, label });
    };
    require('firstName', 'First name', firstName);
    require('lastName', 'Last name', lastName);
    require('email', 'Work email', email);
    require('departmentId', 'Department', departmentId);
    require('locationId', 'Location', locationId);
    require('designationId', 'Designation', designationId);
    require('joiningDate', 'Joining date', joiningDate);
    require('reportingManagerId', 'Reporting manager', reportingManagerId);

    const duplicates: DuplicateMatch[] = [];
    if (email || phone) {
      const matches = await this.prisma.employee.findMany({
        where: {
          companyId,
          id: offer.hiredEmployeeId ? { not: offer.hiredEmployeeId } : undefined,
          OR: [
            ...(email ? [{ workEmail: email }, { personalEmail: email }] : []),
            ...(phone ? [{ mobilePersonal: phone }] : []),
          ],
        },
        select: { id: true, employeeCode: true, workEmail: true, personalEmail: true, mobilePersonal: true },
      });
      for (const match of matches) {
        const reason =
          phone && match.mobilePersonal === phone && match.workEmail !== email && match.personalEmail !== email
            ? 'phone'
            : 'email';
        if (!duplicates.some(item => item.employeeId === match.id)) {
          duplicates.push({ employeeId: match.id, employeeCode: match.employeeCode, reason });
        }
      }
    }

    return {
      offerId: offer.id,
      status: offer.status,
      joiningStatus: offer.joiningStatus,
      hiredEmployeeId: offer.hiredEmployeeId,
      missingFields: offer.hiredEmployeeId ? [] : missingFields,
      duplicates: offer.hiredEmployeeId ? [] : duplicates,
      proposed: {
        firstName,
        lastName,
        email,
        phone,
        departmentId,
        locationId,
        designationId,
        joiningDate,
        reportingManagerId,
        structureId,
        gender: this.asGender(candidate.gender),
      },
    };
  }

  private async buildSalaryDraft(offer: OfferRow, structureId: string | null) {
    const annualCtc = Number(offer.ctc || 0);
    const monthlyGross = annualCtc / 12;
    if (!structureId) {
      return {
        status: 'UNAVAILABLE' as const,
        structureId: null,
        annualCtc,
        monthlyGross,
        components: [] as Array<{ componentId: string; monthlyAmount: number; annualAmount: number }>,
      };
    }
    try {
      const breakdown = await this.salaryStructuresService.calculateSalaryBreakdown(
        monthlyGross,
        structureId
      );
      return {
        status: 'DRAFT' as const,
        structureId,
        annualCtc,
        monthlyGross,
        components: breakdown.map(item => ({
          componentId: item.componentId,
          monthlyAmount: item.monthly,
          annualAmount: item.annual,
        })),
      };
    } catch (error) {
      return {
        status: 'UNAVAILABLE' as const,
        structureId,
        annualCtc,
        monthlyGross,
        components: [] as Array<{ componentId: string; monthlyAmount: number; annualAmount: number }>,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async resolveStructureId(companyId: string, requestedId?: string | null) {
    if (requestedId) {
      const requested = await this.prisma.salaryStructure.findFirst({
        where: { id: requestedId, companyId, isActive: true },
        select: { id: true },
      });
      if (requested) return requested.id;
    }
    const fallback = await this.prisma.salaryStructure.findFirst({
      where: { companyId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    });
    return fallback?.id ?? null;
  }

  private asUuid(value?: string | null) {
    return value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
      ? value
      : null;
  }

  private asGender(value?: string | null) {
    if (value === 'MALE' || value === 'FEMALE' || value === 'OTHER') {
      return value;
    }
    return undefined;
  }
}
