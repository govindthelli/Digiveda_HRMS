import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

export const ATTENDANCE_PLAN_FEATURES = [
  'attendance.geomark',
  'attendance.gps_tracking',
  'attendance.selfie_verification',
  'attendance.visage_kiosk',
] as const;

export type AttendancePlanFeature = (typeof ATTENDANCE_PLAN_FEATURES)[number];

export const PLAN_LOCKED_MESSAGE = 'Not included in your plan';

const FEATURE_LABELS: Record<AttendancePlanFeature, string> = {
  'attendance.geomark': 'GeoMark',
  'attendance.gps_tracking': 'GPS live tracking',
  'attendance.selfie_verification': 'Selfie verification',
  'attendance.visage_kiosk': 'Visage kiosk',
};

@Injectable()
export class FeatureEntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string) {
    const rows = await this.prisma.companyFeatureEntitlement.findMany({
      where: { companyId },
    });
    const enabled = new Map(rows.map(row => [row.featureKey, row.enabled]));
    return ATTENDANCE_PLAN_FEATURES.map(featureKey => ({
      featureKey,
      label: FEATURE_LABELS[featureKey],
      enabled: Boolean(enabled.get(featureKey)),
      requires: featureKey === 'attendance.gps_tracking' ? 'attendance.geomark' : null,
    }));
  }

  async assertEnabled(companyId: string, featureKey: AttendancePlanFeature) {
    if (featureKey === 'attendance.gps_tracking') {
      await this.assertEnabled(companyId, 'attendance.geomark');
    }
    const row = await this.prisma.companyFeatureEntitlement.findUnique({
      where: { companyId_featureKey: { companyId, featureKey } },
    });
    if (!row?.enabled) {
      throw new ForbiddenException(
        `${FEATURE_LABELS[featureKey]} is not included in your plan`
      );
    }
  }

  async setEnabled(
    actor: AuthenticatedUser,
    companyId: string,
    featureKey: AttendancePlanFeature,
    enabled: boolean
  ) {
    if (!this.canManageCompanyPlan(actor, companyId)) {
      throw new ForbiddenException('Only a company super admin can change plan features');
    }
    if (!ATTENDANCE_PLAN_FEATURES.includes(featureKey)) {
      throw new ForbiddenException('Unknown attendance plan feature');
    }
    return this.prisma.companyFeatureEntitlement.upsert({
      where: { companyId_featureKey: { companyId, featureKey } },
      create: { companyId, featureKey, enabled, updatedByUserId: actor.id },
      update: { enabled, updatedByUserId: actor.id },
    });
  }

  private canManageCompanyPlan(actor: AuthenticatedUser, companyId: string) {
    if (actor.isSuperAdmin) return true;
    const roleCode = actor.role?.effectiveCode || actor.role?.systemKey || actor.role?.code;
    const actorCompanyId = actor.employee?.companyId || actor.companyId;
    return roleCode === 'SUPER_ADMIN' && Boolean(actorCompanyId) && actorCompanyId === companyId;
  }
}
