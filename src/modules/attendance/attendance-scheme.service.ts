import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { UpsertAttendanceSchemeDto } from './dto/attendance-scheme.dto';
import { FeatureEntitlementsService, PLAN_LOCKED_MESSAGE } from './feature-entitlements.service';
import {
  pickScheme,
  schemeAllows,
  storedMethodForSwipe,
  swipeFromCheckInMethod,
  type SchemeRecord,
  type SwipeMethod,
} from './attendance-scheme.util';

@Injectable()
export class AttendanceSchemeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeatureEntitlementsService
  ) {}

  async list(companyId: string) {
    return this.prisma.attendanceScheme.findMany({
      where: { companyId },
      orderBy: { name: 'asc' },
    });
  }

  async create(companyId: string, dto: UpsertAttendanceSchemeDto) {
    this.assertMethods(dto);
    return this.prisma.attendanceScheme.create({
      data: this.toData(companyId, dto),
    });
  }

  async update(companyId: string, id: string, dto: UpsertAttendanceSchemeDto) {
    const existing = await this.prisma.attendanceScheme.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Attendance scheme not found');
    this.assertMethods({ ...existing, ...dto });
    return this.prisma.attendanceScheme.update({
      where: { id },
      data: this.toData(companyId, dto),
    });
  }

  async forEmployee(companyId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true, departmentId: true, locationId: true, gradeId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const schemes = await this.prisma.attendanceScheme.findMany({ where: { companyId, isActive: true } });
    const scheme = pickScheme(schemes as SchemeRecord[], employee);
    const plan = await this.features.list(companyId);
    const enabled = new Map(plan.map(row => [row.featureKey, row.enabled]));
    const methods = (['WEB_SIGN_IN', 'MANUAL_MOBILE', 'GEOFENCE', 'GEOMARK', 'SELFIE', 'GPS_TRACKING'] as SwipeMethod[]).map(
      code => {
        const planLocked = code === 'GPS_TRACKING' && !enabled.get('attendance.gps_tracking');
        const planMessage =
          planLocked || (code === 'GEOMARK' && !enabled.get('attendance.geomark'))
            ? PLAN_LOCKED_MESSAGE
            : null;
        return {
          code,
          allowedByScheme: schemeAllows(scheme, code),
          planLocked,
          planMessage,
          requiresGeoMark: code === 'GPS_TRACKING',
        };
      }
    );
    return {
      scheme,
      usingCompanyDefault: !scheme,
      methods,
    };
  }

  async assertPunchAllowed(input: {
    companyId: string;
    employeeId: string;
    method?: string | null;
    swipeMethod?: string | null;
    photo?: string | null;
  }) {
    const swipe = swipeFromCheckInMethod(input.method, input.swipeMethod);
    const resolved = await this.forEmployee(input.companyId, input.employeeId);
    const chosen = resolved.methods.find(item => item.code === swipe);
    if (!chosen?.allowedByScheme) {
      throw new ForbiddenException('Your attendance scheme does not allow this swipe method');
    }
    if (chosen.planLocked) {
      throw new ForbiddenException(PLAN_LOCKED_MESSAGE);
    }
    if (swipe === 'SELFIE' && !String(input.photo || '').trim()) {
      throw new BadRequestException('This attendance scheme requires a selfie with the punch');
    }
    return { swipe, storedMethod: storedMethodForSwipe(swipe) };
  }

  private assertMethods(dto: {
    webSignIn?: boolean;
    manualMobile?: boolean;
    geofence?: boolean;
    geoMark?: boolean;
    selfie?: boolean;
    gpsTracking?: boolean;
  }) {
    if (dto.gpsTracking && !dto.geoMark) {
      throw new BadRequestException('GPS live tracking requires GeoMark on the same scheme');
    }
    if (!dto.webSignIn && !dto.manualMobile && !dto.geofence && !dto.geoMark && !dto.selfie) {
      throw new BadRequestException('Choose at least one swipe method');
    }
  }

  private toData(companyId: string, dto: UpsertAttendanceSchemeDto): Prisma.AttendanceSchemeUncheckedCreateInput {
    return {
      companyId,
      name: dto.name.trim(),
      isActive: dto.isActive !== false,
      webSignIn: Boolean(dto.webSignIn),
      manualMobile: Boolean(dto.manualMobile),
      geofence: Boolean(dto.geofence),
      geoMark: Boolean(dto.geoMark),
      selfie: Boolean(dto.selfie),
      gpsTracking: Boolean(dto.gpsTracking) && Boolean(dto.geoMark),
      employeeFilter: (dto.employeeFilter || {}) as Prisma.InputJsonValue,
      effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : null,
      effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
    };
  }
}
