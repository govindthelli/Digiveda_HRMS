import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { isBackgroundJobsEnabled } from '../../common/utils/background-jobs.util';
import { assessLocationCoordinates, describeGeoIssues } from './attendance-geo.util';

export type SetupStatus = 'OK' | 'MISSING' | 'INVALID' | 'BUG';

export type SetupFinding = {
  id: string;
  status: SetupStatus;
  title: string;
  evidence: string;
  fix: string;
  count?: number;
};

@Injectable()
export class AttendanceSetupService {
  constructor(private readonly prisma: PrismaService) {}

  async getSetupHealth(companyId: string) {
    const now = new Date();
    const [
      locations,
      activeEmployees,
      employeesWithoutLocation,
      employeesWithoutShift,
      employeesWithoutManager,
      policy,
      holidayCount,
    ] = await Promise.all([
      this.prisma.location.findMany({
        where: { companyId, isActive: true },
        select: {
          id: true,
          name: true,
          code: true,
          latitude: true,
          longitude: true,
          radiusMeters: true,
          timezone: true,
          geoFenceEnabled: true,
        },
      }),
      this.prisma.employee.count({ where: { companyId, isActive: true } }),
      this.prisma.employee.findMany({
        where: { companyId, isActive: true, locationId: null },
        select: { id: true, employeeCode: true, firstName: true, lastName: true },
        take: 50,
      }),
      this.prisma.employee.findMany({
        where: {
          companyId,
          isActive: true,
          shifts: {
            none: {
              isActive: true,
              effectiveFrom: { lte: now },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
            },
          },
        },
        select: { id: true, employeeCode: true, firstName: true, lastName: true },
        take: 50,
      }),
      this.prisma.employee.findMany({
        where: {
          companyId,
          isActive: true,
          reportingManagerId: null,
          secondaryManagerId: null,
          hrPartnerId: null,
          skipLevelManagerId: null,
        },
        select: { id: true, employeeCode: true, firstName: true, lastName: true },
        take: 50,
      }),
      this.prisma.attendancePolicy.findUnique({ where: { companyId } }),
      this.prisma.holiday.count({ where: { companyId } }),
    ]);

    const locationFindings = locations.map(location => {
      if (location.geoFenceEnabled === false) {
        return {
          id: location.id,
          code: location.code,
          name: location.name,
          status: 'OK' as SetupStatus,
          detail: 'Geo-fence explicitly disabled for this office',
        };
      }
      const assessed = assessLocationCoordinates({
        latitude: location.latitude,
        longitude: location.longitude,
        radiusMeters: location.radiusMeters,
      });
      return {
        id: location.id,
        code: location.code,
        name: location.name,
        timezone: location.timezone,
        status: assessed.ok ? ('OK' as SetupStatus) : ('INVALID' as SetupStatus),
        detail: assessed.ok
          ? `radius ${location.radiusMeters}m`
          : describeGeoIssues(assessed.issues),
        issues: assessed.issues,
      };
    });

    const invalidLocations = locationFindings.filter(row => row.status !== 'OK');

    const findings: SetupFinding[] = [
      {
        id: 'locations.geo',
        status: locations.length === 0 ? 'MISSING' : invalidLocations.length ? 'INVALID' : 'OK',
        title: 'Office geo-fence coordinates',
        evidence: `locations where companyId=${companyId} isActive=true`,
        fix: invalidLocations.length
          ? 'Import a CSV of name,latitude,longitude,radius_m,timezone (dry-run first) or edit Organization → Locations. Do not invent coordinates.'
          : 'All active offices have usable coordinates or an explicit geo-fence-off flag.',
        count: invalidLocations.length,
      },
      {
        id: 'employees.location',
        status: employeesWithoutLocation.length ? 'MISSING' : 'OK',
        title: 'Active employees assigned to an office',
        evidence: 'Employee.locationId',
        fix: 'Assign each active employee a location on their profile.',
        count: employeesWithoutLocation.length,
      },
      {
        id: 'employees.shift',
        status: employeesWithoutShift.length ? 'MISSING' : 'OK',
        title: 'Active employees with a current shift',
        evidence: 'EmployeeShift isActive and effectiveFrom/To covering today',
        fix: 'Assign a shift on Attendance → Shifts.',
        count: employeesWithoutShift.length,
      },
      {
        id: 'employees.approver',
        status: employeesWithoutManager.length ? 'MISSING' : 'OK',
        title: 'Approver (manager or HR partner) exists',
        evidence: 'reportingManagerId / secondaryManagerId / hrPartnerId',
        fix: 'Set a reporting manager or HR partner so late/regularization/WFH can be approved.',
        count: employeesWithoutManager.length,
      },
      {
        id: 'policy',
        status: policy ? 'OK' : 'MISSING',
        title: 'Company attendance policy',
        evidence: 'AttendancePolicy.companyId unique row',
        fix: policy
          ? 'Policy row exists. Review grace, overtime, regularization limits, and requireSelfieOnPunch.'
          : 'Create a policy on Attendance → Policies.',
      },
      {
        id: 'holidays',
        status: holidayCount > 0 ? 'OK' : 'MISSING',
        title: 'Holiday calendar',
        evidence: 'Holiday.companyId count',
        fix: 'Add holidays so payroll/attendance do not treat festival days as LOP.',
        count: holidayCount,
      },
      {
        id: 'jobs',
        status: isBackgroundJobsEnabled() ? 'OK' : 'MISSING',
        title: 'Background jobs (shift rotation and related)',
        evidence: 'BACKGROUND_JOBS_ENABLED',
        fix: 'Set BACKGROUND_JOBS_ENABLED=true and provide Redis. Shift rotation is a no-op while this is false.',
      },
      {
        id: 'weekOff',
        status: 'MISSING',
        title: 'Per-employee week-off rule',
        evidence: 'schema.prisma — no Employee.weekOff field; weekends come from shift/calendar logic',
        fix: 'Week-off is not a separate employee field. Confirm shift definitions and holiday calendar instead.',
      },
    ];

    return {
      companyId,
      generatedAt: new Date().toISOString(),
      strictSetup: this.isStrictSetupEnabled(),
      backgroundJobsEnabled: isBackgroundJobsEnabled(),
      totals: {
        activeEmployees,
        activeLocations: locations.length,
        invalidLocations: invalidLocations.length,
        employeesWithoutLocation: employeesWithoutLocation.length,
        employeesWithoutShift: employeesWithoutShift.length,
        employeesWithoutManager: employeesWithoutManager.length,
      },
      findings,
      locations: locationFindings,
      samples: {
        employeesWithoutLocation,
        employeesWithoutShift,
        employeesWithoutManager,
      },
      policy: policy
        ? {
            id: policy.id,
            requireSelfieOnPunch: policy.requireSelfieOnPunch,
            autoDeductionEnabled: policy.autoDeductionEnabled,
            lateMonthlyLimit: policy.lateMonthlyLimit,
            regularizationMonthlyLimit: policy.regularizationMonthlyLimit,
            overtimeMaxHoursPerDay: policy.overtimeMaxHoursPerDay,
          }
        : null,
    };
  }

  private isStrictSetupEnabled() {
    const raw = String(process.env.ATTENDANCE_STRICT_SETUP ?? 'true')
      .trim()
      .toLowerCase();
    return raw !== 'false' && raw !== '0' && raw !== 'off';
  }
}
