import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import {
  assertRecordInTenant,
  resolveScopedCompanyId,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateBiometricDeviceDto,
  UpdateBiometricHealthDto,
  CreateBiometricSyncLogDto,
  CreateBiometricEnrollmentDto,
} from './dto';

@Injectable()
export class BiometricService {
  constructor(private prisma: PrismaService) {}

  private tenantScope(actor?: AuthenticatedUser): string | null {
    return resolveTenantScopeCompanyId(actor);
  }

  /**
   * Load an enrollment with its tenant scoping relations and enforce the actor's
   * company boundary. Throws NotFound (not Forbidden) so existence is not leaked
   * across tenants. Returns the enrollment when access is allowed.
   */
  private async loadScopedEnrollment(id: string, actor?: AuthenticatedUser) {
    const enrollment = await this.prisma.biometricEnrollment.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true } } },
    });
    if (!enrollment) {
      throw new NotFoundException(`Biometric enrollment with ID ${id} not found`);
    }
    const scope = this.tenantScope(actor);
    if (scope && enrollment.employee?.companyId && enrollment.employee.companyId !== scope) {
      throw new NotFoundException(`Biometric enrollment with ID ${id} not found`);
    }
    return enrollment;
  }

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }

  async createDevice(dto: CreateBiometricDeviceDto, actor?: AuthenticatedUser) {
    // Reject (not silently rewrite) a cross-tenant companyId; a tenant-bound actor
    // can only create devices in their own company.
    const companyId = resolveScopedCompanyId(actor, dto.companyId) ?? dto.companyId;
    return this.prisma.biometricDevice.create({
      data: {
        companyId,
        name: dto.name,
        code: dto.code,
        deviceType: dto.deviceType,
        provider: dto.provider,
        locationId: dto.locationId,
        config: (dto.config || {}) as Prisma.InputJsonValue,
        syncMode: dto.syncMode || 'REAL_TIME',
        fallbackMethods: (dto.fallbackMethods || []) as Prisma.InputJsonValue,
      },
    });
  }

  async findAllDevices(companyId: string, actor?: AuthenticatedUser) {
    // A tenant-bound actor is constrained to their own company; a mismatching
    // companyId is rejected rather than serving another tenant's devices.
    const effectiveCompanyId = resolveScopedCompanyId(actor, companyId) ?? companyId;
    return this.prisma.biometricDevice.findMany({
      where: { companyId: effectiveCompanyId },
      include: {
        _count: {
          select: {
            enrollments: true,
            syncLogs: true,
          },
        },
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  async findDevice(id: string, actor?: AuthenticatedUser) {
    const device = await this.prisma.biometricDevice.findUnique({
      where: { id },
      include: {
        syncLogs: {
          orderBy: { startedAt: 'desc' },
          take: 20,
        },
      },
    });

    if (!device) {
      throw new NotFoundException(`Biometric device with ID ${id} not found`);
    }

    // Enforce the actor's tenant boundary explicitly (throws NotFound on a
    // cross-tenant device so existence is not leaked), not just via middleware.
    assertRecordInTenant(this.tenantScope(actor), device.companyId);

    return device;
  }

  async updateHealth(id: string, dto: UpdateBiometricHealthDto, actor?: AuthenticatedUser) {
    await this.findDevice(id, actor);
    return this.prisma.biometricDevice.update({
      where: { id },
      data: {
        healthStatus: dto.healthStatus,
        isActive: dto.isActive,
        lastHeartbeatAt: new Date(),
      },
    });
  }

  async createSyncLog(id: string, dto: CreateBiometricSyncLogDto, actor?: AuthenticatedUser) {
    await this.findDevice(id, actor);

    const log = await this.prisma.biometricSyncLog.create({
      data: {
        deviceId: id,
        syncType: dto.syncType,
        status: dto.status,
        recordsTotal: dto.recordsTotal || 0,
        recordsSuccess: dto.recordsSuccess || 0,
        recordsFailed: dto.recordsFailed || 0,
        errorMessage: dto.errorMessage,
        payload: (dto.payload || {}) as Prisma.InputJsonValue,
        endedAt: new Date(),
      },
    });

    await this.prisma.biometricDevice.update({
      where: { id },
      data: {
        lastSyncAt: new Date(),
      },
    });

    return log;
  }

  async enrollEmployee(dto: CreateBiometricEnrollmentDto, actor?: AuthenticatedUser) {
    // Enforce that the enrolled employee (and the target device) belong to the
    // actor's tenant; biometric enrollment is column-less and not middleware-scoped.
    const scope = this.tenantScope(actor);
    if (scope) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: { companyId: true },
      });
      if (!employee || employee.companyId !== scope) {
        throw new ForbiddenException('Cannot enroll an employee outside your company');
      }
      if (dto.deviceId) {
        const device = await this.prisma.biometricDevice.findUnique({
          where: { id: dto.deviceId },
          select: { companyId: true },
        });
        if (!device || device.companyId !== scope) {
          throw new ForbiddenException('Cannot enroll against a device outside your company');
        }
      }
    }

    const retentionUntil = dto.retentionDays
      ? new Date(Date.now() + dto.retentionDays * 24 * 60 * 60 * 1000)
      : null;

    return this.prisma.biometricEnrollment.create({
      data: {
        employeeId: dto.employeeId,
        deviceId: dto.deviceId,
        enrollmentType: dto.enrollmentType,
        templateReference: dto.templateReference,
        privacyConsent: (dto.privacyConsent || {}) as Prisma.InputJsonValue,
        retentionUntil,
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
        device: {
          select: {
            id: true,
            name: true,
            code: true,
            deviceType: true,
          },
        },
      },
    });
  }

  async getEnrollments(employeeId?: string, companyId?: string, actor?: AuthenticatedUser) {
    // Always constrain to the actor's company (super-admins => null scope => may use
    // the supplied companyId). This prevents an unfiltered cross-tenant enrollment dump.
    const scope = this.tenantScope(actor);
    const effectiveCompanyId = scope ?? companyId;
    const where: Prisma.BiometricEnrollmentWhereInput = {
      ...(employeeId ? { employeeId } : {}),
      ...(effectiveCompanyId ? { employee: { companyId: effectiveCompanyId } } : {}),
    };

    return this.prisma.biometricEnrollment.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            code: true,
            deviceType: true,
            healthStatus: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async updateEnrollment(
    id: string,
    dto: {
      templateReference?: string;
      privacyConsent?: Record<string, unknown>;
      isActive?: boolean;
    },
    actor?: AuthenticatedUser
  ) {
    await this.loadScopedEnrollment(id, actor);

    return this.prisma.biometricEnrollment.update({
      where: { id },
      data: {
        ...(dto.templateReference !== undefined
          ? { templateReference: dto.templateReference }
          : {}),
        ...(dto.privacyConsent !== undefined
          ? { privacyConsent: dto.privacyConsent as Prisma.InputJsonValue }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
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
        device: {
          select: {
            id: true,
            name: true,
            code: true,
            deviceType: true,
          },
        },
      },
    });
  }

  async deactivateEnrollment(id: string, actor?: AuthenticatedUser) {
    await this.loadScopedEnrollment(id, actor);

    return this.prisma.biometricEnrollment.update({
      where: { id },
      data: {
        isActive: false,
        templateReference: null,
      },
    });
  }

  async getHealthDashboard(companyId: string, actor?: AuthenticatedUser) {
    // Constrain to the actor's own company; a mismatching companyId is rejected.
    const effectiveCompanyId = resolveScopedCompanyId(actor, companyId) ?? companyId;
    const devices = await this.prisma.biometricDevice.findMany({
      where: { companyId: effectiveCompanyId },
      include: {
        _count: {
          select: {
            enrollments: true,
          },
        },
      },
    });

    const summary = {
      total: devices.length,
      online: devices.filter(d => d.healthStatus === 'ONLINE').length,
      offline: devices.filter(d => d.healthStatus === 'OFFLINE').length,
      degraded: devices.filter(d => d.healthStatus === 'DEGRADED').length,
      active: devices.filter(d => d.isActive).length,
    };

    return {
      summary,
      devices,
    };
  }

  async getRetentionDueEnrollments(
    companyId?: string,
    asOfDate?: string,
    actor?: AuthenticatedUser
  ) {
    const asOf = asOfDate ? new Date(asOfDate) : new Date();

    // Force the actor's own company scope; a tenant HR_ADMIN can never read
    // another tenant's enrollment PII by supplying a foreign companyId, nor by
    // omitting it (super-admins => null scope => may use the supplied id). SEC-009.
    const scope = this.tenantScope(actor);
    const effectiveCompanyId = scope ?? companyId;

    const enrollments = await this.prisma.biometricEnrollment.findMany({
      where: {
        isActive: true,
        retentionUntil: { not: null, lte: asOf },
        ...(effectiveCompanyId ? { employee: { companyId: effectiveCompanyId } } : {}),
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
        device: {
          select: {
            id: true,
            name: true,
            code: true,
            deviceType: true,
          },
        },
      },
      orderBy: [{ retentionUntil: 'asc' }],
    });

    return {
      asOf,
      totalDue: enrollments.length,
      enrollments,
    };
  }

  async enforceRetentionPolicy(
    params: {
      companyId?: string;
      asOfDate?: string;
      dryRun?: boolean;
      processedByEmployeeId?: string;
    },
    actor?: AuthenticatedUser
  ) {
    const dryRun = params.dryRun ?? true;
    if (!dryRun && !params.processedByEmployeeId) {
      throw new BadRequestException('processedByEmployeeId is required when dryRun is false');
    }

    // The due-list is already constrained to the actor's tenant; this prevents a
    // tenant HR_ADMIN from destructively purging another tenant's enrollments. SEC-009.
    const scope = this.tenantScope(actor);
    const due = await this.getRetentionDueEnrollments(params.companyId, params.asOfDate, actor);
    if (dryRun || due.totalDue === 0) {
      return {
        ...due,
        dryRun,
        processed: 0,
      };
    }

    const processedBy = await this.prisma.employee.findUnique({
      where: { id: params.processedByEmployeeId },
      select: { userId: true, companyId: true },
    });

    if (!processedBy) {
      throw new NotFoundException(`Employee with ID ${params.processedByEmployeeId} not found`);
    }

    // The acting employee must belong to the actor's tenant; a foreign
    // processor id cannot be used to attribute a cross-tenant purge.
    if (scope && processedBy.companyId !== scope) {
      throw new ForbiddenException('processedByEmployeeId must belong to your company');
    }

    const now = new Date();

    await this.prisma.$transaction(
      due.enrollments.map(enrollment =>
        this.prisma.biometricEnrollment.update({
          where: { id: enrollment.id },
          data: {
            isActive: false,
            templateReference: null,
            privacyConsent: this.toJsonValue({
              ...(enrollment.privacyConsent &&
              typeof enrollment.privacyConsent === 'object' &&
              !Array.isArray(enrollment.privacyConsent)
                ? (enrollment.privacyConsent as Record<string, unknown>)
                : {}),
              retentionPurgedAt: now.toISOString(),
              retentionPurgeReason: 'RETENTION_POLICY_EXPIRED',
            }),
          },
        })
      )
    );

    await Promise.all(
      due.enrollments.map(enrollment =>
        this.prisma.auditLog.create({
          data: {
            companyId: enrollment.employee?.companyId || params.companyId || undefined,
            userId: processedBy?.userId || undefined,
            action: 'RETENTION_PURGE',
            module: 'biometric',
            entityId: enrollment.id,
            entityType: 'BiometricEnrollment',
            oldValue: this.toJsonValue({
              isActive: enrollment.isActive,
              templateReference: enrollment.templateReference,
              retentionUntil: enrollment.retentionUntil?.toISOString() || null,
            }),
            newValue: this.toJsonValue({
              isActive: false,
              templateReference: null,
              retentionPurgedAt: now.toISOString(),
            }),
          },
        })
      )
    );

    return {
      ...due,
      dryRun,
      processed: due.totalDue,
      processedAt: now,
    };
  }
}
