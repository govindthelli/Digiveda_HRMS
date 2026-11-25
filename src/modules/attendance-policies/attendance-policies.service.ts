import { Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceAlertType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { UpsertAttendancePolicyDto, CreateAttendanceExportTemplateDto } from './dto';

const ATTENDANCE_ALERT_TYPES = Object.values(AttendanceAlertType);

@Injectable()
export class AttendancePoliciesService {
  constructor(private prisma: PrismaService) {}

  private parseAlertType(value?: string): AttendanceAlertType | undefined {
    if (!value) {
      return undefined;
    }

    return ATTENDANCE_ALERT_TYPES.find(type => type === value.trim().toUpperCase());
  }

  private normalizeCategory(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, '_');
  }

  private buildLatePenaltyRules(dto: UpsertAttendancePolicyDto): Prisma.InputJsonValue | undefined {
    const hasInlineRules =
      dto.latePenaltyRules !== undefined ||
      dto.lateReasonCategories !== undefined ||
      dto.lateReasonCategoryMappings !== undefined ||
      dto.latePerformanceImpactRules !== undefined;

    if (!hasInlineRules) {
      return undefined;
    }

    const baseRules =
      dto.latePenaltyRules && typeof dto.latePenaltyRules === 'object'
        ? { ...dto.latePenaltyRules }
        : {};

    if (Array.isArray(dto.lateReasonCategories)) {
      baseRules.allowedReasonCategories = dto.lateReasonCategories.map(category =>
        this.normalizeCategory(String(category))
      );
    }

    if (dto.lateReasonCategoryMappings && typeof dto.lateReasonCategoryMappings === 'object') {
      const normalizedMappings = Object.entries(dto.lateReasonCategoryMappings).reduce<
        Record<string, string>
      >((acc, [customCategory, systemCategory]) => {
        acc[this.normalizeCategory(customCategory)] = this.normalizeCategory(systemCategory);
        return acc;
      }, {});
      baseRules.reasonCategoryMappings = normalizedMappings;
    }

    if (dto.latePerformanceImpactRules && typeof dto.latePerformanceImpactRules === 'object') {
      baseRules.performanceImpactRules = dto.latePerformanceImpactRules;
    }

    return baseRules as Prisma.InputJsonValue;
  }

  async upsertPolicy(dto: UpsertAttendancePolicyDto) {
    const latePenaltyRules = this.buildLatePenaltyRules(dto);

    return this.prisma.attendancePolicy.upsert({
      where: { companyId: dto.companyId },
      update: {
        departmentGraceMinutes: dto.departmentGraceMinutes as Prisma.InputJsonValue,
        gradeGraceMinutes: dto.gradeGraceMinutes as Prisma.InputJsonValue,
        employeeGraceMinutes: dto.employeeGraceMinutes as Prisma.InputJsonValue,
        latePenaltyRules,
        autoDeductionEnabled: dto.autoDeductionEnabled,
        lateMonthlyLimit: dto.lateMonthlyLimit,
        lateYearlyLimit: dto.lateYearlyLimit,
        regularizationMonthlyLimit: dto.regularizationMonthlyLimit,
        regularizationAutoRejectBeyondLimit: dto.regularizationAutoRejectBeyondLimit,
        wfhEligibilityRules: dto.wfhEligibilityRules as Prisma.InputJsonValue,
        maxWfhDaysPerWeek: dto.maxWfhDaysPerWeek,
        maxWfhDaysPerMonth: dto.maxWfhDaysPerMonth,
        wfhAgreementUrl: dto.wfhAgreementUrl,
        overtimeEligibilityRules: dto.overtimeEligibilityRules as Prisma.InputJsonValue,
        overtimeMaxHoursPerDay:
          dto.overtimeMaxHoursPerDay !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerDay)
            : undefined,
        overtimeMaxHoursPerWeek:
          dto.overtimeMaxHoursPerWeek !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerWeek)
            : undefined,
        overtimeMaxHoursPerMonth:
          dto.overtimeMaxHoursPerMonth !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerMonth)
            : undefined,
        overtimeApprovalThresholdHours:
          dto.overtimeApprovalThresholdHours !== undefined
            ? new Prisma.Decimal(dto.overtimeApprovalThresholdHours)
            : undefined,
        autoEscalationRules: dto.autoEscalationRules as Prisma.InputJsonValue,
        requireSelfieOnPunch: dto.requireSelfieOnPunch,
      },
      create: {
        companyId: dto.companyId,
        departmentGraceMinutes: dto.departmentGraceMinutes as Prisma.InputJsonValue,
        gradeGraceMinutes: dto.gradeGraceMinutes as Prisma.InputJsonValue,
        employeeGraceMinutes: dto.employeeGraceMinutes as Prisma.InputJsonValue,
        latePenaltyRules: latePenaltyRules ?? Prisma.JsonNull,
        autoDeductionEnabled: dto.autoDeductionEnabled ?? false,
        lateMonthlyLimit: dto.lateMonthlyLimit,
        lateYearlyLimit: dto.lateYearlyLimit,
        regularizationMonthlyLimit: dto.regularizationMonthlyLimit,
        regularizationAutoRejectBeyondLimit: dto.regularizationAutoRejectBeyondLimit ?? false,
        wfhEligibilityRules: dto.wfhEligibilityRules as Prisma.InputJsonValue,
        maxWfhDaysPerWeek: dto.maxWfhDaysPerWeek,
        maxWfhDaysPerMonth: dto.maxWfhDaysPerMonth,
        wfhAgreementUrl: dto.wfhAgreementUrl,
        overtimeEligibilityRules: dto.overtimeEligibilityRules as Prisma.InputJsonValue,
        overtimeMaxHoursPerDay:
          dto.overtimeMaxHoursPerDay !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerDay)
            : null,
        overtimeMaxHoursPerWeek:
          dto.overtimeMaxHoursPerWeek !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerWeek)
            : null,
        overtimeMaxHoursPerMonth:
          dto.overtimeMaxHoursPerMonth !== undefined
            ? new Prisma.Decimal(dto.overtimeMaxHoursPerMonth)
            : null,
        overtimeApprovalThresholdHours:
          dto.overtimeApprovalThresholdHours !== undefined
            ? new Prisma.Decimal(dto.overtimeApprovalThresholdHours)
            : null,
        autoEscalationRules: dto.autoEscalationRules as Prisma.InputJsonValue,
        requireSelfieOnPunch: dto.requireSelfieOnPunch ?? false,
      },
    });
  }

  async getPolicy(companyId: string) {
    return this.prisma.attendancePolicy.findUnique({
      where: { companyId },
    });
  }

  async listAlerts(
    companyId: string,
    filters?: {
      isResolved?: boolean;
      alertType?: string;
      employeeId?: string;
      startDate?: string;
      endDate?: string;
    }
  ) {
    const alertType = this.parseAlertType(filters?.alertType);

    return this.prisma.attendanceAlert.findMany({
      where: {
        companyId,
        ...(filters?.isResolved !== undefined ? { isResolved: filters.isResolved } : {}),
        ...(alertType ? { alertType } : {}),
        ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters?.startDate && filters?.endDate
          ? {
              alertDate: {
                gte: new Date(filters.startDate),
                lte: new Date(filters.endDate),
              },
            }
          : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        resolvedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: [{ alertDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async resolveAlert(id: string, resolvedById: string) {
    const existing = await this.prisma.attendanceAlert.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Attendance alert with ID ${id} not found`);
    }

    return this.prisma.attendanceAlert.update({
      where: { id },
      data: {
        isResolved: true,
        resolvedAt: new Date(),
        resolvedById,
      },
    });
  }

  async createExportTemplate(dto: CreateAttendanceExportTemplateDto) {
    return this.prisma.attendanceExportTemplate.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        code: dto.code,
        description: dto.description,
        templateConfig: dto.templateConfig as Prisma.InputJsonValue,
        isPayrollFormat: dto.isPayrollFormat ?? false,
      },
    });
  }

  async getExportTemplates(companyId: string) {
    return this.prisma.attendanceExportTemplate.findMany({
      where: { companyId, isActive: true },
      orderBy: [{ name: 'asc' }],
    });
  }
}
