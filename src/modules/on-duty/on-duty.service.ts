import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RequestStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { toCalendarDate } from '../../common/utils/calendar-date.util';
import { CreateOnDutyDto, DecideOnDutyDto } from './dto/on-duty.dto';

const HR_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'];
const ZONE = 'Asia/Kolkata';

const personSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
} as const;

@Injectable()
export class OnDutyService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateOnDutyDto, user: AuthenticatedUser) {
    const actor = await this.actor(user);
    const targetId = this.isHr(user) && dto.employeeId ? dto.employeeId : actor.id;
    const employee = await this.prisma.employee.findUnique({
      where: { id: targetId },
      select: { id: true, companyId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (employee.companyId !== actor.companyId) {
      throw new ForbiddenException('You can only file on-duty for your own company');
    }

    const fromDate = toCalendarDate(dto.fromDate, ZONE);
    const toDate = toCalendarDate(dto.toDate, ZONE);
    if (toDate < fromDate) {
      throw new BadRequestException('The end date is before the start date');
    }

    const overlap = await this.prisma.onDutyRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        fromDate: { lte: toDate },
        toDate: { gte: fromDate },
      },
      select: { id: true },
    });
    if (overlap) {
      throw new BadRequestException('These dates overlap another on-duty request');
    }

    return this.prisma.onDutyRequest.create({
      data: {
        companyId: employee.companyId,
        employeeId: employee.id,
        fromDate,
        toDate,
        reason: dto.reason.trim(),
      },
      include: { employee: { select: personSelect } },
    });
  }

  async list(user: AuthenticatedUser, status?: string) {
    const requestStatus = this.parseStatus(status);
    const companyId = resolveTenantScopeCompanyId(user);
    const role = this.role(user);
    const actor = await this.actor(user);

    const where: Prisma.OnDutyRequestWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(requestStatus ? { status: requestStatus } : {}),
    };
    if (this.isHr(user)) {
      // company filter above
    } else if (role === 'MANAGER') {
      where.employee = {
        OR: [{ id: actor.id }, { reportingManagerId: actor.id }],
      };
    } else {
      where.employeeId = actor.id;
    }

    return this.prisma.onDutyRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { employee: { select: personSelect } },
    });
  }

  async decide(id: string, user: AuthenticatedUser, approved: boolean, dto: DecideOnDutyDto) {
    const request = await this.loadForDecision(id, user);
    if (request.status !== 'PENDING') {
      throw new BadRequestException('This request is no longer waiting');
    }
    const actor = await this.actor(user);
    return this.prisma.onDutyRequest.update({
      where: { id },
      data: {
        status: approved ? 'APPROVED' : 'REJECTED',
        approverId: actor.id,
        decidedAt: new Date(),
        comments: dto.comments?.trim() || null,
      },
      include: { employee: { select: personSelect } },
    });
  }

  async cancel(id: string, user: AuthenticatedUser) {
    const actor = await this.actor(user);
    const request = await this.prisma.onDutyRequest.findUnique({
      where: { id },
      select: { id: true, employeeId: true, companyId: true, status: true },
    });
    if (!request) throw new NotFoundException('On-duty request not found');
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId && request.companyId !== companyId) {
      throw new NotFoundException('On-duty request not found');
    }
    if (request.employeeId !== actor.id) {
      throw new ForbiddenException('You can only cancel your own on-duty request');
    }
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only a waiting request can be cancelled');
    }
    return this.prisma.onDutyRequest.update({
      where: { id },
      data: { status: 'CANCELLED', decidedAt: new Date() },
      include: { employee: { select: personSelect } },
    });
  }

  private async loadForDecision(id: string, user: AuthenticatedUser) {
    const request = await this.prisma.onDutyRequest.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, companyId: true, reportingManagerId: true } },
      },
    });
    if (!request) throw new NotFoundException('On-duty request not found');
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId && request.companyId !== companyId) {
      throw new NotFoundException('On-duty request not found');
    }
    const actor = await this.actor(user);
    const manages = request.employee.reportingManagerId === actor.id;
    if (!manages && !this.isHr(user)) {
      throw new ForbiddenException('You cannot decide this on-duty request');
    }
    if (request.employee.id === actor.id) {
      throw new ForbiddenException('You cannot decide your own on-duty request');
    }
    return request;
  }

  private async actor(user: AuthenticatedUser) {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: user.id },
      select: { id: true, companyId: true },
    });
    if (!employee) throw new ForbiddenException('Employee record not found');
    return employee;
  }

  private role(user: AuthenticatedUser) {
    return String(user.role?.code ?? '')
      .trim()
      .toUpperCase();
  }

  private isHr(user: AuthenticatedUser) {
    return HR_ROLES.includes(this.role(user));
  }

  private parseStatus(status?: string): RequestStatus | undefined {
    if (!status) return undefined;
    const normalized = status.trim().toUpperCase();
    if (!Object.values(RequestStatus).includes(normalized as RequestStatus)) {
      throw new BadRequestException('Unknown request status');
    }
    return normalized as RequestStatus;
  }
}
