import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { ShiftsService } from '../shifts/shifts.service';
import { CheckInDto, CheckOutDto, AttendanceFilterDto } from './dto';
import { createHash } from 'crypto';
import { CheckInMethod, Prisma } from '@prisma/client';
import { Workbook } from 'exceljs';
import PDFDocument from 'pdfkit';
import { getOptionalEnv, getRequiredBooleanEnv, getRequiredNumberEnv } from '../../config/env.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { calendarDateInZone, shiftAttendanceDate } from '../../common/utils/calendar-date.util';
import {
  assessLocationCoordinates,
  calculateDistanceMeters,
  describeGeoIssues,
  pointInPolygon as pointInPolygonUtil,
} from './attendance-geo.util';

interface AttendanceSecurityPayload {
  employeeId: string;
  companyId?: string;
  method?: string;
  deviceId?: string;
  biometricDeviceId?: string;
  fallbackMethod?: string;
  photo?: string;
  ipAddress?: string;
  remarks?: string;
  latitude?: number;
  longitude?: number;
  isMockLocation?: boolean;
  isVpnDetected?: boolean;
  isGpsSpoofingDetected?: boolean;
  deviceIntegrityStatus?: 'SAFE' | 'ROOTED' | 'JAILBROKEN' | 'EMULATOR' | 'UNKNOWN';
  isRooted?: boolean;
  isJailbroken?: boolean;
  wifiSsid?: string;
  bluetoothBeaconId?: string;
  locationAccuracyMeters?: number;
  livenessScore?: number;
  networkType?: 'WIFI' | 'MOBILE_DATA' | 'VPN' | 'UNKNOWN';
  qrToken?: string;
  nfcToken?: string;
  beaconId?: string;
}

type AttendanceCheckInRequest = CheckInDto & { employeeId: string };
type AttendanceCheckOutRequest = CheckOutDto & { employeeId: string };
type AttendanceWithShift = Prisma.AttendanceGetPayload<{ include: { shift: true } }>;
type EffectiveAttendanceMethod = {
  method?: string;
  deviceId?: string;
  biometricFallbackUsed: boolean;
  biometricDeviceId?: string;
};

@Injectable()
export class AttendanceService {
  private readonly teleportationSpeedThresholdKmh = getRequiredNumberEnv(
    'ATTENDANCE_MAX_TRAVEL_SPEED_KMH'
  );

  private readonly maxAllowedLocationAccuracyMeters = getRequiredNumberEnv(
    'ATTENDANCE_MAX_LOCATION_ACCURACY_METERS'
  );

  private readonly minLivenessScore = getRequiredNumberEnv('ATTENDANCE_MIN_LIVENESS_SCORE');
  private readonly rapidIpChangeWindowMinutes = getRequiredNumberEnv(
    'ATTENDANCE_IP_CHANGE_WINDOW_MINUTES'
  );
  private readonly requirePrivateIp = getRequiredBooleanEnv('ATTENDANCE_REQUIRE_PRIVATE_IP');

  /**
   * Legacy explicit GPS geofence flag. Combined with ATTENDANCE_STRICT_SETUP
   * (default on): GPS punches must send location + coordinates and pass the
   * server geofence. Set ATTENDANCE_STRICT_SETUP=false to restore the old
   * skip-when-omitted behaviour unless this flag is true.
   */
  private isRequireGeofenceForGpsEnabled() {
    return (
      String(getOptionalEnv('ATTENDANCE_REQUIRE_GEOFENCE_FOR_GPS') || '')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  private isStrictSetupEnabled() {
    const raw = String(process.env.ATTENDANCE_STRICT_SETUP ?? 'true')
      .trim()
      .toLowerCase();
    return raw !== 'false' && raw !== '0' && raw !== 'off';
  }

  private isGeofenceRequired() {
    return this.isStrictSetupEnabled() || this.isRequireGeofenceForGpsEnabled();
  }

  constructor(
    private prisma: PrismaService,
    private shiftsService: ShiftsService
  ) {}

  async assertAttendanceAccess(actor: AuthenticatedUser, employeeId: string): Promise<void> {
    const requestedEmployeeId = String(employeeId || '').trim();
    if (!requestedEmployeeId) {
      throw new BadRequestException('Employee ID is required');
    }

    const roleCode = String(actor?.role?.code || actor?.roleCode || '')
      .trim()
      .toUpperCase();
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const actorCompanyId =
      String(actor?.companyId || actor?.employee?.companyId || '').trim() || null;

    // Only a PLATFORM-global super admin (tenant-unbound; companyId null) may cross tenants.
    // A tenant-bound SUPER_ADMIN must still pass the company check below (CWE-639).
    if (roleCode === 'SUPER_ADMIN' && actorCompanyId === null) {
      return;
    }

    const targetEmployee = await this.prisma.employee.findUnique({
      where: { id: requestedEmployeeId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        hrPartnerId: true,
        skipLevelManagerId: true,
      },
    });

    if (!targetEmployee) {
      throw new NotFoundException('Employee not found');
    }

    if (actorCompanyId && targetEmployee.companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company attendance access is not allowed');
    }

    if (requestedEmployeeId === actorEmployeeId) {
      return;
    }

    // Tenant-bound SUPER_ADMIN / HR may access anyone within their (now company-verified) tenant.
    if (roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN' || roleCode === 'HR_MANAGER') {
      return;
    }

    if (roleCode === 'MANAGER' && actorEmployeeId) {
      const managesEmployee = [
        targetEmployee.reportingManagerId,
        targetEmployee.secondaryManagerId,
        targetEmployee.hrPartnerId,
        targetEmployee.skipLevelManagerId,
      ].includes(actorEmployeeId);

      if (managesEmployee) {
        return;
      }
    }

    throw new ForbiddenException('You are not allowed to access attendance for this employee');
  }

  /**
   * Calculate distance between two coordinates using Haversine formula
   * Returns distance in meters
   */
  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    return calculateDistanceMeters(lat1, lon1, lat2, lon2);
  }

  private readonly defaultAttendanceTimeZone = 'Asia/Kolkata';

  /**
   * Validate a IANA timezone id, falling back to the company default when the
   * configured value is missing or unsupported by the runtime ICU data.
   */
  private resolveTimeZone(timeZone?: string | null): string {
    const candidate = String(timeZone || '').trim();
    if (!candidate) return this.defaultAttendanceTimeZone;
    try {
      // Throws RangeError for an invalid/unknown timezone id.
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    } catch {
      return this.defaultAttendanceTimeZone;
    }
  }

  /**
   * Resolve the timezone that governs an employee's attendance day boundaries.
   * Precedence: assigned location → company → default. This avoids bucketing a
   * near-midnight check-in onto the wrong calendar day when the server's local
   * timezone differs from the employee's (multi-region tenants).
   */
  private async resolveEmployeeTimeZone(employeeId: string): Promise<string> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        location: { select: { timezone: true } },
        company: { select: { timezone: true } },
      },
    });
    return this.resolveTimeZone(employee?.location?.timezone || employee?.company?.timezone);
  }

  /**
   * Break a UTC instant into the wall-clock components observed in the given
   * timezone.
   */
  private getZonedParts(
    instant: Date,
    timeZone: string
  ): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(instant).reduce<Record<string, string>>((acc, part) => {
      if (part.type !== 'literal') acc[part.type] = part.value;
      return acc;
    }, {});
    // Intl emits "24" for midnight in hour12:false mode on some engines.
    const hour = Number(parts.hour) % 24;
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour,
      minute: Number(parts.minute),
      second: Number(parts.second),
    };
  }

  /**
   * The UTC offset (in minutes) that the given timezone is observing at the
   * supplied instant (accounts for DST).
   */
  private getTimeZoneOffsetMinutes(instant: Date, timeZone: string): number {
    const parts = this.getZonedParts(instant, timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    return Math.round((asUtc - instant.getTime()) / 60000);
  }

  /**
   * The instant of local midnight (00:00) for the calendar day that `instant`
   * falls on in `timeZone`. Used as the canonical `employeeId_date` bucket key so
   * a check-in just before/after midnight maps to the employee-local day, not the
   * server-local day.
   */
  private getZonedDayStart(instant: Date, timeZone: string): Date {
    // Every caller uses this as the `attendance.date` key, which is `@db.Date` and
    // therefore truncated in UTC. Returning the *instant* of local midnight (18:30Z
    // the previous day in IST) stamped every row a day early — see calendar-date.util.
    return calendarDateInZone(instant, timeZone);
  }

  /**
   * Build the instant corresponding to a given wall-clock HH:mm on the same
   * calendar day (in `timeZone`) that `reference` falls on. Used to anchor shift
   * start/end boundaries to the employee timezone instead of server local time.
   */
  private getZonedTimeOnDay(reference: Date, timeZone: string, hour: number, minute: number): Date {
    const parts = this.getZonedParts(reference, timeZone);
    const offsetMinutes = this.getTimeZoneOffsetMinutes(reference, timeZone);
    const targetUtcGuess = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, 0);
    return new Date(targetUtcGuess - offsetMinutes * 60000);
  }

  /** Wall-clock hour (0-23) observed in `timeZone` at `instant`. */
  private getZonedHour(instant: Date, timeZone: string): number {
    return this.getZonedParts(instant, timeZone).hour;
  }

  /**
   * Parse a report date string, rejecting missing/malformed values that would
   * otherwise become an Invalid Date (NaN) and silently corrupt Prisma range
   * filters and generated file names.
   */
  private parseReportDate(value: string | undefined | null, field: string): Date {
    const raw = String(value ?? '').trim();
    const parsed = new Date(raw);
    if (!raw || Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid or missing ${field}`);
    }
    return parsed;
  }

  private pointInPolygon(
    latitude: number,
    longitude: number,
    polygon: Array<{ latitude: number; longitude: number }>
  ): boolean {
    return pointInPolygonUtil(latitude, longitude, polygon);
  }

  private extractPolygonPoints(raw: unknown): Array<{ latitude: number; longitude: number }> {
    if (!raw || typeof raw !== 'object') return [];
    const payload = raw as Record<string, unknown>;

    if (
      payload.type === 'Polygon' &&
      Array.isArray(payload.coordinates) &&
      Array.isArray(payload.coordinates[0])
    ) {
      return (payload.coordinates[0] as unknown[])
        .map(item => {
          if (!Array.isArray(item) || item.length < 2) return null;
          const longitude = Number(item[0]);
          const latitude = Number(item[1]);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
          return { latitude, longitude };
        })
        .filter((item): item is { latitude: number; longitude: number } => item !== null);
    }

    if (payload.type === 'Feature' && payload.geometry && typeof payload.geometry === 'object') {
      return this.extractPolygonPoints(payload.geometry);
    }

    const directPoints = Array.isArray(payload.coordinates)
      ? payload.coordinates
      : Array.isArray(payload.points)
        ? payload.points
        : [];

    const points = directPoints
      .map(item => {
        if (!item || typeof item !== 'object') return null;
        const value = item as Record<string, unknown>;
        const latitude = Number(value.latitude ?? value.lat);
        const longitude = Number(value.longitude ?? value.lng ?? value.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        return { latitude, longitude };
      })
      .filter((item): item is { latitude: number; longitude: number } => item !== null);

    return points;
  }

  private getFloorZoneCenter(
    rawFloorZones: unknown,
    floorZoneName: string | undefined
  ): { latitude: number; longitude: number; radiusMeters: number } | null {
    if (!floorZoneName || !rawFloorZones || typeof rawFloorZones !== 'object') return null;
    const floorZones = rawFloorZones as Record<string, unknown>;
    const zones = Array.isArray(floorZones.zones) ? floorZones.zones : [];
    const matched = zones.find(zone => {
      if (!zone || typeof zone !== 'object') return false;
      const value = zone as Record<string, unknown>;
      return (
        String(value.name || '')
          .trim()
          .toLowerCase() === floorZoneName.trim().toLowerCase()
      );
    });

    if (!matched || typeof matched !== 'object') return null;
    const zone = matched as Record<string, unknown>;
    const center = (zone.center && typeof zone.center === 'object' ? zone.center : {}) as Record<
      string,
      unknown
    >;
    const latitude = Number(center.latitude ?? center.lat);
    const longitude = Number(center.longitude ?? center.lng ?? center.lon);
    const radiusMeters = Number(zone.radiusMeters ?? zone.radius ?? 100);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(radiusMeters)
    ) {
      return null;
    }
    return {
      latitude,
      longitude,
      radiusMeters,
    };
  }

  private parseListEnv(variableName: string): string[] {
    const raw = process.env[variableName];
    if (!raw) return [];
    return raw
      .split(',')
      .map(entry => entry.trim())
      .filter(Boolean);
  }

  private normalizeIpAddress(ip?: string): string | null {
    if (!ip) return null;
    const trimmed = ip.trim();
    if (!trimmed) return null;
    return trimmed.startsWith('::ffff:') ? trimmed.replace('::ffff:', '') : trimmed;
  }

  /**
   * Convert a dotted-quad IPv4 string to its 32-bit unsigned integer value, or
   * null when it is not a syntactically valid IPv4 address.
   */
  private ipv4ToLong(ip: string): number | null {
    const octets = ip.split('.');
    if (octets.length !== 4) return null;
    let result = 0;
    for (const octet of octets) {
      if (!/^\d{1,3}$/.test(octet)) return null;
      const value = Number(octet);
      if (value > 255) return null;
      result = result * 256 + value;
    }
    return result >>> 0;
  }

  /**
   * Test against the RFC1918 private ranges plus loopback using proper CIDR
   * boundary math rather than naive string prefixes (which both leaked public
   * addresses like 172.200.x.x and ignored the 172.16.0.0/12 boundary).
   */
  private isPrivateIp(ip: string): boolean {
    const normalized = String(ip || '').trim();
    if (!normalized) return false;
    if (normalized === '::1') return true; // IPv6 loopback

    const long = this.ipv4ToLong(normalized);
    if (long === null) return false;

    const inCidr = (baseIp: string, prefixBits: number): boolean => {
      const base = this.ipv4ToLong(baseIp);
      if (base === null) return false;
      const mask = prefixBits === 0 ? 0 : (0xffffffff << (32 - prefixBits)) >>> 0;
      return (long & mask) === (base & mask);
    };

    return (
      inCidr('10.0.0.0', 8) || // 10.0.0.0/8
      inCidr('172.16.0.0', 12) || // 172.16.0.0 - 172.31.255.255
      inCidr('192.168.0.0', 16) || // 192.168.0.0/16
      inCidr('127.0.0.0', 8) // 127.0.0.0/8 loopback
    );
  }

  private getTravelSpeedKmh(
    fromLatitude: number,
    fromLongitude: number,
    toLatitude: number,
    toLongitude: number,
    elapsedMinutes: number
  ): number {
    if (elapsedMinutes <= 0) return 0;
    const distanceMeters = this.calculateDistance(
      fromLatitude,
      fromLongitude,
      toLatitude,
      toLongitude
    );
    return distanceMeters / 1000 / (elapsedMinutes / 60);
  }

  private async flagPunch(
    companyId: string | undefined,
    employeeId: string,
    alertType: 'OUT_OF_FENCE' | 'LOW_ACCURACY' | 'MOCK_LOCATION' | 'IMPOSSIBLE_TRAVEL' | 'DEVICE_NOT_BOUND',
    message: string
  ) {
    if (!companyId) return;
    const alertDate = calendarDateInZone(new Date(), this.defaultAttendanceTimeZone);
    await this.prisma.attendanceAlert.create({
      data: { companyId, employeeId, alertType, severity: 'HIGH', alertDate, message },
    });
  }

  private async validateSecuritySignals(
    payload: AttendanceSecurityPayload,
    mode: 'check-in' | 'check-out'
  ) {
    if (payload.isMockLocation) {
      await this.flagPunch(payload.companyId, payload.employeeId, 'MOCK_LOCATION', `Mock location detected on ${mode}.`);
      throw new BadRequestException(`Mock location detected. ${mode} not allowed.`);
    }

    if (payload.isGpsSpoofingDetected) {
      throw new BadRequestException(`GPS spoofing detected. ${mode} not allowed.`);
    }

    if (payload.isVpnDetected || payload.networkType === 'VPN') {
      throw new BadRequestException(`VPN/Proxy detected. ${mode} not allowed.`);
    }

    if (payload.isRooted || payload.isJailbroken) {
      throw new BadRequestException(`Compromised device detected. ${mode} not allowed.`);
    }

    if (
      payload.deviceIntegrityStatus &&
      ['ROOTED', 'JAILBROKEN', 'EMULATOR'].includes(payload.deviceIntegrityStatus)
    ) {
      throw new BadRequestException(
        `Device integrity check failed (${payload.deviceIntegrityStatus}). ${mode} not allowed.`
      );
    }

    if (
      payload.locationAccuracyMeters !== undefined &&
      payload.locationAccuracyMeters > this.maxAllowedLocationAccuracyMeters
    ) {
      await this.flagPunch(
        payload.companyId,
        payload.employeeId,
        'LOW_ACCURACY',
        `Low location accuracy (${payload.locationAccuracyMeters}m) on ${mode}.`
      );
      throw new BadRequestException(
        `Low location accuracy (${payload.locationAccuracyMeters}m). ${mode} blocked for fraud safety.`
      );
    }

    if (
      payload.photo &&
      payload.livenessScore !== undefined &&
      payload.livenessScore < this.minLivenessScore
    ) {
      throw new BadRequestException(
        `Liveness verification failed (${payload.livenessScore.toFixed(2)}). ${mode} not allowed.`
      );
    }

    const allowedSsids = this.parseListEnv('ATTENDANCE_ALLOWED_WIFI_SSIDS');
    if (allowedSsids.length > 0) {
      if (!payload.wifiSsid) {
        throw new BadRequestException(`WiFi SSID is required for secure ${mode}.`);
      }
      if (!allowedSsids.includes(payload.wifiSsid)) {
        throw new BadRequestException(
          `WiFi SSID "${payload.wifiSsid}" is not allowed for secure ${mode}.`
        );
      }
    }

    const allowedBeacons = this.parseListEnv('ATTENDANCE_ALLOWED_BEACON_IDS');
    if (allowedBeacons.length > 0) {
      if (!payload.bluetoothBeaconId) {
        throw new BadRequestException(`Bluetooth beacon evidence is required for secure ${mode}.`);
      }
      if (!allowedBeacons.includes(payload.bluetoothBeaconId)) {
        throw new BadRequestException(
          `Beacon "${payload.bluetoothBeaconId}" is not recognized for secure ${mode}.`
        );
      }
    }

    if (payload.method === 'QR_CODE' && !payload.qrToken) {
      throw new BadRequestException(`QR token is required for ${mode} using QR_CODE method.`);
    }

    if (payload.method === 'NFC' && !payload.nfcToken) {
      throw new BadRequestException(`NFC token is required for ${mode} using NFC method.`);
    }
  }

  async punchFromKiosk(input: {
    employeeCode: string;
    kioskToken: string;
    mode: 'check-in' | 'check-out';
    photo: string;
    latitude: number;
    longitude: number;
    locationAccuracyMeters?: number;
    remarks?: string;
  }) {
    const tokenHash = createHash('sha256').update(input.kioskToken).digest('hex');
    const kiosk = await this.prisma.attendanceKiosk.findFirst({
      where: { tokenHash, revokedAt: null },
      select: { companyId: true },
    });
    if (!kiosk) throw new BadRequestException('Kiosk token is not valid');
    const employee = await this.prisma.employee.findFirst({
      where: { companyId: kiosk.companyId, employeeCode: input.employeeCode.trim(), isActive: true },
      select: { id: true, locationId: true },
    });
    if (!employee) throw new NotFoundException('Employee code was not found for this kiosk');
    const payload = {
      employeeId: employee.id,
      kioskToken: input.kioskToken,
      photo: input.photo,
      latitude: input.latitude,
      longitude: input.longitude,
      locationAccuracyMeters: input.locationAccuracyMeters,
      locationId: employee.locationId || undefined,
      method: 'GPS' as const,
      swipeMethod: 'SELFIE' as const,
      remarks: input.remarks,
    };
    return input.mode === 'check-out'
      ? this.checkOut(payload as AttendanceCheckOutRequest)
      : this.checkIn(payload as AttendanceCheckInRequest);
  }

  private async assertKioskToken(employeeId: string, token?: string) {
    if (!token) return;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    });
    if (!employee?.companyId) throw new BadRequestException('Kiosk token is not valid');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const kiosk = await this.prisma.attendanceKiosk.findFirst({
      where: { companyId: employee.companyId, tokenHash, revokedAt: null },
      select: { id: true },
    });
    if (!kiosk) throw new BadRequestException('Kiosk token is not valid');
  }

  private async enforceDeviceBinding(employeeId: string, deviceId?: string, companyId?: string): Promise<void> {
    if (!deviceId) return;

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { attendanceDeviceUnlockedAt: true },
    });
    const previous = await this.prisma.attendance.findFirst({
      where: {
        employeeId,
        OR: [{ checkInDevice: { not: null } }, { checkOutDevice: { not: null } }],
        ...(employee?.attendanceDeviceUnlockedAt
          ? { updatedAt: { gt: employee.attendanceDeviceUnlockedAt } }
          : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: { checkInDevice: true, checkOutDevice: true },
    });

    const boundDevice = previous?.checkInDevice || previous?.checkOutDevice;
    if (boundDevice && boundDevice !== deviceId) {
      await this.flagPunch(companyId, employeeId, 'DEVICE_NOT_BOUND', 'Punch device does not match the bound device.');
      throw new BadRequestException(
        `Device mismatch detected. Bound device does not match current device.`
      );
    }
  }

  private async enforceIpConsistency(
    employeeId: string,
    ipAddress: string | null,
    now: Date
  ): Promise<void> {
    if (!ipAddress) return;

    const previous = await this.prisma.attendance.findFirst({
      where: { employeeId, checkInIpAddress: { not: null }, checkInTime: { not: null } },
      orderBy: { checkInTime: 'desc' },
      select: { checkInIpAddress: true, checkInTime: true },
    });

    if (!previous?.checkInIpAddress || !previous.checkInTime) return;

    const previousIp = this.normalizeIpAddress(previous.checkInIpAddress);
    if (!previousIp || previousIp === ipAddress) return;

    const elapsedMinutes = (now.getTime() - previous.checkInTime.getTime()) / 60000;
    if (elapsedMinutes <= this.rapidIpChangeWindowMinutes) {
      throw new BadRequestException(
        `Rapid IP change detected within ${this.rapidIpChangeWindowMinutes} minutes. Attendance blocked.`
      );
    }

    if (this.requirePrivateIp && !this.isPrivateIp(ipAddress)) {
      throw new BadRequestException('Public IP is not allowed for attendance submission.');
    }
  }

  private async enforceTravelAnomaly(
    employeeId: string,
    latitude: number | undefined,
    longitude: number | undefined,
    now: Date,
    companyId?: string
  ): Promise<void> {
    if (latitude === undefined || longitude === undefined) return;

    const previous = await this.prisma.attendance.findFirst({
      where: {
        employeeId,
        checkInTime: { not: null },
        checkInLatitude: { not: null },
        checkInLongitude: { not: null },
      },
      orderBy: { checkInTime: 'desc' },
      select: {
        checkInLatitude: true,
        checkInLongitude: true,
        checkInTime: true,
      },
    });

    if (!previous?.checkInTime || !previous.checkInLatitude || !previous.checkInLongitude) {
      return;
    }

    const elapsedMinutes = (now.getTime() - previous.checkInTime.getTime()) / 60000;
    if (elapsedMinutes <= 0) return;

    const speed = this.getTravelSpeedKmh(
      Number(previous.checkInLatitude),
      Number(previous.checkInLongitude),
      latitude,
      longitude,
      elapsedMinutes
    );

    if (speed > this.teleportationSpeedThresholdKmh) {
      await this.flagPunch(
        companyId,
        employeeId,
        'IMPOSSIBLE_TRAVEL',
        `Location anomaly detected (${speed.toFixed(1)} km/h).`
      );
      throw new BadRequestException(
        `Location anomaly detected (${speed.toFixed(1)} km/h). Attendance blocked for fraud safety.`
      );
    }
  }

  private parseBiometricFallbackMethods(raw: unknown): string[] {
    const normalize = (value: unknown) =>
      String(value || '')
        .trim()
        .toUpperCase();

    if (Array.isArray(raw)) {
      return raw
        .map(item => {
          if (typeof item === 'string') return normalize(item);
          if (item && typeof item === 'object') {
            const candidate = item as Record<string, unknown>;
            if (candidate.enabled === false) return '';
            return normalize(candidate.method ?? candidate.type ?? candidate.code);
          }
          return '';
        })
        .filter(method => method && method !== 'BIOMETRIC');
    }

    if (raw && typeof raw === 'object') {
      const config = raw as Record<string, unknown>;
      const nested = config.methods ?? config.allowedMethods ?? config.fallbackMethods;
      if (Array.isArray(nested)) {
        return this.parseBiometricFallbackMethods(nested);
      }
      return Object.entries(config)
        .filter(([, enabled]) => enabled === true)
        .map(([method]) => normalize(method))
        .filter(method => method && method !== 'BIOMETRIC');
    }

    return [];
  }

  private inferFallbackMethod(payload: AttendanceSecurityPayload): string | null {
    if (payload.fallbackMethod) return payload.fallbackMethod.trim().toUpperCase();
    if (payload.qrToken) return 'QR_CODE';
    if (payload.nfcToken) return 'NFC';
    if (payload.wifiSsid) return 'WIFI';
    if (payload.latitude !== undefined && payload.longitude !== undefined) return 'GPS';
    if (payload.photo || payload.remarks) return 'MANUAL';
    return null;
  }

  private assertFallbackEvidence(
    method: string,
    payload: AttendanceSecurityPayload,
    mode: 'check-in' | 'check-out'
  ) {
    if (method === 'QR_CODE' && !payload.qrToken) {
      throw new BadRequestException(`QR token is required for biometric fallback ${mode}.`);
    }
    if (method === 'NFC' && !payload.nfcToken) {
      throw new BadRequestException(`NFC token is required for biometric fallback ${mode}.`);
    }
    if (method === 'WIFI' && !payload.wifiSsid) {
      throw new BadRequestException(`WiFi SSID is required for biometric fallback ${mode}.`);
    }
    if (method === 'GPS' && (payload.latitude === undefined || payload.longitude === undefined)) {
      throw new BadRequestException(`GPS coordinates are required for biometric fallback ${mode}.`);
    }
    if (method === 'MANUAL' && !payload.photo && !payload.remarks) {
      throw new BadRequestException(
        `Photo or remarks are required for manual biometric fallback ${mode}.`
      );
    }
  }

  private async createBiometricFallbackAlert(
    payload: AttendanceSecurityPayload,
    device: { id: string; code: string; healthStatus: string },
    fallbackMethod: string,
    mode: 'check-in' | 'check-out'
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: payload.employeeId },
      select: { companyId: true },
    });
    if (!employee?.companyId) return;

    await this.prisma.attendanceAlert.create({
      data: {
        companyId: employee.companyId,
        employeeId: payload.employeeId,
        alertType: 'BIOMETRIC_FALLBACK_USED',
        severity: device.healthStatus === 'OFFLINE' ? 'HIGH' : 'MEDIUM',
        alertDate: new Date(),
        message: `Biometric ${mode} used ${fallbackMethod} fallback because device ${device.code} was ${device.healthStatus}.`,
        metadata: {
          biometricDeviceId: device.id,
          biometricDeviceCode: device.code,
          healthStatus: device.healthStatus,
          fallbackMethod,
          mode,
        },
      },
    });
  }

  private async runAntiFraudChecks(
    payload: AttendanceSecurityPayload,
    mode: 'check-in' | 'check-out',
    now: Date
  ): Promise<EffectiveAttendanceMethod> {
    const effectivePayload: AttendanceSecurityPayload = { ...payload };
    const biometricDeviceId = payload.biometricDeviceId || payload.deviceId;

    if (payload.method === 'BIOMETRIC' || payload.biometricDeviceId) {
      if (!biometricDeviceId) {
        throw new BadRequestException(`Device ID is required for biometric ${mode}.`);
      }
      const device = await this.prisma.biometricDevice.findFirst({
        where: {
          OR: [{ id: biometricDeviceId }, { code: biometricDeviceId }],
          isActive: true,
        },
      });
      if (!device) {
        throw new BadRequestException(`Biometric device is not registered or inactive.`);
      }
      if (device.healthStatus !== 'ONLINE') {
        const allowedMethods = this.parseBiometricFallbackMethods(device.fallbackMethods);
        if (allowedMethods.length === 0) {
          throw new BadRequestException(
            `Biometric device health is ${device.healthStatus} and no fallback method is configured.`
          );
        }

        const fallbackMethod = this.inferFallbackMethod(payload);
        if (!fallbackMethod || !allowedMethods.includes(fallbackMethod)) {
          throw new BadRequestException(
            `Biometric device health is ${device.healthStatus}. Allowed fallback methods: ${allowedMethods.join(', ')}.`
          );
        }
        this.assertFallbackEvidence(fallbackMethod, payload, mode);
        effectivePayload.method = fallbackMethod;
        await this.createBiometricFallbackAlert(payload, device, fallbackMethod, mode);
      } else if (payload.method === 'BIOMETRIC') {
        effectivePayload.method = 'BIOMETRIC';
      }
    }

    await this.validateSecuritySignals(effectivePayload, mode);
    await this.enforceDeviceBinding(payload.employeeId, effectivePayload.deviceId, payload.companyId);
    await this.enforceTravelAnomaly(payload.employeeId, payload.latitude, payload.longitude, now, payload.companyId);
    const normalizedIp = this.normalizeIpAddress(payload.ipAddress);
    await this.enforceIpConsistency(payload.employeeId, normalizedIp, now);

    return {
      method: effectivePayload.method,
      deviceId: effectivePayload.deviceId,
      biometricFallbackUsed:
        Boolean(payload.method === 'BIOMETRIC' || payload.biometricDeviceId) &&
        effectivePayload.method !== 'BIOMETRIC',
      biometricDeviceId,
    };
  }

  /**
   * Verify if coordinates are within geo-fence of a location
   */
  async verifyGeoFence(
    latitude: number,
    longitude: number,
    locationId: string,
    floorZoneName?: string
  ): Promise<{
    isWithinFence: boolean;
    distance: number;
    allowedRadius: number;
    isWithinPolygon?: boolean;
    zone?: string | null;
  }> {
    const location = await this.prisma.location.findUnique({
      where: { id: locationId },
    });

    if (!location) {
      throw new BadRequestException('Location not found');
    }

    if (location.geoFenceEnabled === false) {
      return {
        isWithinFence: true,
        distance: 0,
        allowedRadius: location.radiusMeters,
        isWithinPolygon: undefined,
        zone: floorZoneName || null,
      };
    }

    const assessed = assessLocationCoordinates({
      latitude: location.latitude,
      longitude: location.longitude,
      radiusMeters: location.radiusMeters,
      minRadiusMeters: 50,
    });
    if (!assessed.ok || assessed.latitude === undefined || assessed.longitude === undefined) {
      await this.flagUnconfiguredLocation(location.companyId, location.id, location.name);
      throw new BadRequestException(describeGeoIssues(assessed.issues));
    }

    const distance = this.calculateDistance(
      latitude,
      longitude,
      assessed.latitude,
      assessed.longitude
    );

    const polygonPoints = this.extractPolygonPoints(location.polygonGeoJson);
    const isWithinPolygon =
      polygonPoints.length >= 3
        ? this.pointInPolygon(latitude, longitude, polygonPoints)
        : undefined;

    const floorZoneCenter = this.getFloorZoneCenter(location.floorZones, floorZoneName);
    const zoneDistance = floorZoneCenter
      ? this.calculateDistance(
          latitude,
          longitude,
          floorZoneCenter.latitude,
          floorZoneCenter.longitude
        )
      : null;
    const zoneRadius = floorZoneCenter ? floorZoneCenter.radiusMeters : null;
    const zonePass =
      zoneDistance !== null && zoneRadius !== null ? zoneDistance <= zoneRadius : true;

    const radiusPass = distance <= location.radiusMeters;
    const withinFence = Boolean(
      radiusPass && zonePass && (isWithinPolygon === undefined || isWithinPolygon)
    );

    return {
      isWithinFence: withinFence,
      distance: Math.round(distance),
      allowedRadius: location.radiusMeters,
      isWithinPolygon,
      zone: floorZoneName || null,
    };
  }

  /**
   * A GPS-class check-in/out relies on device coordinates (method GPS, or no
   * explicit method which defaults to GPS). QR/NFC/BIOMETRIC/WIFI/MANUAL carry
   * their own server-validated evidence and are not geofenced.
   */
  private isGpsClassMethod(method?: string): boolean {
    const normalized = String(method || '')
      .trim()
      .toUpperCase();
    return normalized === '' || normalized === 'GPS' || normalized === 'MOBILE_DATA' || normalized === 'GEOMARK';
  }

  /**
   * Enforce mandatory server-side geofencing for GPS-class submissions when the
   * deployment policy requires it. A forged client cannot bypass the geofence by
   * omitting locationId/coordinates: the absence itself is rejected here, then the
   * coordinates are re-verified against the location server-side.
   */
  private async enforceMandatoryGeofence(
    method: string | undefined,
    locationId: string | undefined,
    latitude: number | undefined,
    longitude: number | undefined,
    floorZoneName: string | undefined,
    mode: 'check-in' | 'check-out'
  ): Promise<void> {
    if (!this.isGeofenceRequired() || !this.isGpsClassMethod(method)) {
      return;
    }
    if (!locationId || latitude === undefined || longitude === undefined) {
      throw new BadRequestException(
        `Location and GPS coordinates are required for ${mode}; geofencing cannot be skipped.`
      );
    }
    const geoFenceResult = await this.verifyGeoFence(latitude, longitude, locationId, floorZoneName);
    if (!geoFenceResult.isWithinFence) {
      throw new BadRequestException(
        `You are ${geoFenceResult.distance}m away from office. Allowed radius is ${geoFenceResult.allowedRadius}m`
      );
    }
  }

  private async flagUnconfiguredLocation(
    companyId: string,
    locationId: string,
    locationName: string
  ) {
    const today = calendarDateInZone(new Date(), this.defaultAttendanceTimeZone);
    const existing = await this.prisma.attendanceAlert.findMany({
      where: {
        companyId,
        alertType: 'GEO_FENCE_UNCONFIGURED',
        isResolved: false,
        alertDate: today,
      },
      select: { metadata: true },
    });
    if (
      existing.some(row => {
        const metadata = row.metadata as { locationId?: string } | null;
        return metadata?.locationId === locationId;
      })
    ) {
      return;
    }
    await this.prisma.attendanceAlert.create({
      data: {
        companyId,
        alertType: 'GEO_FENCE_UNCONFIGURED',
        severity: 'HIGH',
        alertDate: today,
        message: `Office "${locationName}" is missing a usable geo-fence. GPS punches are blocked until HR sets coordinates or explicitly turns geo-fence off.`,
        metadata: { locationId, locationName },
      },
    });
  }

  private async enforceSelfieRequirement(
    companyId: string,
    photo: string | undefined,
    mode: 'check-in' | 'check-out'
  ) {
    if (!this.isStrictSetupEnabled()) {
      return;
    }
    const policy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId },
      select: { requireSelfieOnPunch: true },
    });
    if (policy?.requireSelfieOnPunch && !photo) {
      throw new BadRequestException(
        `A live selfie is required for ${mode}. Capture a photo and try again.`
      );
    }
  }

  private async enforceGpsAccuracy(
    method: string | undefined,
    accuracyMeters: number | undefined,
    mode: 'check-in' | 'check-out'
  ) {
    if (!this.isGeofenceRequired() || !this.isGpsClassMethod(method)) {
      return;
    }
    if (accuracyMeters === undefined) {
      throw new BadRequestException(
        `GPS accuracy is required for ${mode}. Enable high-accuracy location and retry.`
      );
    }
  }

  /**
   * Check-in for an employee
   */
  async checkIn(checkInDto: AttendanceCheckInRequest) {
    const {
      employeeId,
      latitude,
      longitude,
      locationId,
      method,
      deviceId,
      photo,
      ipAddress,
      remarks,
    } = checkInDto;
    await this.assertKioskToken(employeeId, checkInDto.kioskToken);
    const now = new Date();
    // Bucket the attendance day in the employee's (location/company) timezone, not
    // the server's local timezone, so a near-midnight check-in maps to the correct
    // calendar day in multi-region tenants.
    const timeZone = await this.resolveEmployeeTimeZone(employeeId);
    const shift = await this.shiftsService.getEmployeeCurrentShift(employeeId);
    const today = shiftAttendanceDate(now, timeZone, shift);

    // Check if already checked in today (an open session blocks duplicate check-in)
    const existingAttendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: today,
        },
      },
    });

    if (existingAttendance?.checkInTime && !existingAttendance.checkOutTime) {
      throw new BadRequestException('Already checked in today');
    }

    // Get employee's assigned location
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        gradeId: true,
        location: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const punchLocationId = locationId || employee.location?.id;
    await this.enforceSelfieRequirement(employee.companyId, photo, 'check-in');

    // Enforce mandatory server-side geofencing for GPS-class check-ins when the
    // deployment policy requires it (cannot be skipped by omitting coordinates).
    await this.enforceMandatoryGeofence(
      method,
      punchLocationId,
      latitude,
      longitude,
      checkInDto.floorZoneName,
      'check-in'
    );

    // Verify geo-fence if location is provided
    if (punchLocationId && latitude !== undefined && longitude !== undefined) {
      const geoFenceResult = await this.verifyGeoFence(
        latitude,
        longitude,
        punchLocationId,
        checkInDto.floorZoneName
      );

      if (!geoFenceResult.isWithinFence) {
        const outsidePolicy = await this.prisma.attendancePolicy.findUnique({
          where: { companyId: employee.companyId },
          select: { outsidePunchRequiresRemark: true },
        });
        await this.flagPunch(
          employee.companyId,
          employeeId,
          'OUT_OF_FENCE',
          `Outside the office by ${geoFenceResult.distance} m on check-in.`
        );
        const remarkOk = Boolean(outsidePolicy?.outsidePunchRequiresRemark && String(remarks || '').trim().length >= 10);
        if (!remarkOk) {
          throw new BadRequestException(
            `You are ${geoFenceResult.distance}m away from office. Allowed radius is ${geoFenceResult.allowedRadius}m`
          );
        }
      }
    }

    await this.enforceGpsAccuracy(method, checkInDto.locationAccuracyMeters, 'check-in');

    const checkInSecurity = await this.runAntiFraudChecks(
      {
        employeeId,
        companyId: employee.companyId,
        method,
        deviceId,
        biometricDeviceId: checkInDto.biometricDeviceId,
        fallbackMethod: checkInDto.fallbackMethod,
        photo,
        ipAddress,
        remarks,
        latitude,
        longitude,
        isMockLocation: checkInDto.isMockLocation,
        isVpnDetected: checkInDto.isVpnDetected,
        isGpsSpoofingDetected: checkInDto.isGpsSpoofingDetected,
        deviceIntegrityStatus: checkInDto.deviceIntegrityStatus,
        isRooted: checkInDto.isRooted,
        isJailbroken: checkInDto.isJailbroken,
        wifiSsid: checkInDto.wifiSsid,
        bluetoothBeaconId: checkInDto.bluetoothBeaconId,
        locationAccuracyMeters: checkInDto.locationAccuracyMeters,
        livenessScore: checkInDto.livenessScore,
        networkType: checkInDto.networkType,
        qrToken: checkInDto.qrToken,
        nfcToken: checkInDto.nfcToken,
        beaconId: checkInDto.bluetoothBeaconId,
      },
      'check-in',
      now
    );
    const effectiveCheckInMethod = checkInSecurity.method || method || 'GPS';
    const effectiveCheckInDevice = checkInSecurity.deviceId || deviceId;

    const attendancePolicy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId: employee.companyId },
    });

    // Calculate if late arrival
    let isLateArrival = false;
    let lateMinutes = 0;

    if (shift) {
      const [shiftHour, shiftMinute] = shift.startTime.split(':').map(Number);
      // Anchor the shift start to the shift's HH:mm in the EMPLOYEE timezone on
      // the current zoned day, instead of server-local setHours, so the late
      // calculation is correct regardless of the server's timezone.
      const shiftStart = this.getZonedTimeOnDay(now, timeZone, shiftHour, shiftMinute);

      // Cross-day / night shifts span midnight. When an employee checks in after
      // midnight for a shift that began the previous evening, the shift start must
      // be anchored to the previous day, otherwise the computed start sits far in
      // the future and a genuinely late arrival is missed.
      if (
        (shift.isCrossDayShift || shift.isNightShift) &&
        shiftStart.getTime() - now.getTime() > 12 * 60 * 60 * 1000
      ) {
        shiftStart.setTime(shiftStart.getTime() - 24 * 60 * 60 * 1000);
      }

      let applicableGraceMinutes = shift.gracePeriodMinutes;
      if (
        employee.location?.gracePeriodMinutes !== null &&
        employee.location?.gracePeriodMinutes !== undefined
      ) {
        applicableGraceMinutes = employee.location.gracePeriodMinutes;
      }

      const deptGraceMap =
        attendancePolicy?.departmentGraceMinutes &&
        typeof attendancePolicy.departmentGraceMinutes === 'object' &&
        !Array.isArray(attendancePolicy.departmentGraceMinutes)
          ? (attendancePolicy.departmentGraceMinutes as Record<string, unknown>)
          : {};
      const gradeGraceMap =
        attendancePolicy?.gradeGraceMinutes &&
        typeof attendancePolicy.gradeGraceMinutes === 'object' &&
        !Array.isArray(attendancePolicy.gradeGraceMinutes)
          ? (attendancePolicy.gradeGraceMinutes as Record<string, unknown>)
          : {};
      const employeeGraceMap =
        attendancePolicy?.employeeGraceMinutes &&
        typeof attendancePolicy.employeeGraceMinutes === 'object' &&
        !Array.isArray(attendancePolicy.employeeGraceMinutes)
          ? (attendancePolicy.employeeGraceMinutes as Record<string, unknown>)
          : {};

      if (employee.departmentId && deptGraceMap[employee.departmentId] !== undefined) {
        const value = Number(deptGraceMap[employee.departmentId]);
        if (Number.isFinite(value)) applicableGraceMinutes = value;
      }
      if (employee.gradeId && gradeGraceMap[employee.gradeId] !== undefined) {
        const value = Number(gradeGraceMap[employee.gradeId]);
        if (Number.isFinite(value)) applicableGraceMinutes = value;
      }
      if (employee.id && employeeGraceMap[employee.id] !== undefined) {
        const value = Number(employeeGraceMap[employee.id]);
        if (Number.isFinite(value)) applicableGraceMinutes = value;
      }

      // Add grace period
      const graceEndTime = new Date(shiftStart.getTime() + applicableGraceMinutes * 60000);

      if (now > graceEndTime) {
        isLateArrival = true;
        lateMinutes = Math.ceil((now.getTime() - shiftStart.getTime()) / 60000);
      }
    }

    const isReCheckIn = Boolean(existingAttendance?.checkInTime && existingAttendance.checkOutTime);

    // Create or update attendance record
    const attendance = await this.prisma.attendance.upsert({
      where: {
        employeeId_date: {
          employeeId,
          date: today,
        },
      },
      create: {
        employeeId,
        date: today,
        shiftId: shift?.id,
        checkInTime: now,
        // Use explicit null checks so a legitimate 0 coordinate (equator/prime
        // meridian) is preserved instead of being dropped by `0` being falsy.
        checkInLatitude:
          latitude !== undefined && latitude !== null ? new Prisma.Decimal(latitude) : null,
        checkInLongitude:
          longitude !== undefined && longitude !== null ? new Prisma.Decimal(longitude) : null,
        checkInLocationId: locationId,
        checkInMethod: effectiveCheckInMethod as CheckInMethod,
        checkInDevice: effectiveCheckInDevice,
        checkInPhoto: photo,
        checkInIpAddress: ipAddress,
        checkInQrToken: checkInDto.qrToken,
        checkInNfcToken: checkInDto.nfcToken,
        checkInBeaconId: checkInDto.bluetoothBeaconId,
        checkInRemarks: remarks,
        reverseGeocodedAddress: [employee.location?.addressLine1, employee.location?.city, employee.location?.name].filter(Boolean).join(', ') || null,
        locationVerificationLogs: {
          accuracyMeters: checkInDto.locationAccuracyMeters ?? null,
          latitude: latitude ?? null,
          longitude: longitude ?? null,
        },
        status: 'PRESENT',
        isLateArrival,
        lateMinutes,
        isMockLocation: Boolean(checkInDto.isMockLocation || checkInDto.isGpsSpoofingDetected),
        isVpnDetected: Boolean(checkInDto.isVpnDetected || checkInDto.networkType === 'VPN'),
      },
      update: {
        checkInTime: now,
        checkInLatitude:
          latitude !== undefined && latitude !== null ? new Prisma.Decimal(latitude) : null,
        checkInLongitude:
          longitude !== undefined && longitude !== null ? new Prisma.Decimal(longitude) : null,
        checkInLocationId: locationId,
        checkInMethod: effectiveCheckInMethod as CheckInMethod,
        checkInDevice: effectiveCheckInDevice,
        checkInPhoto: photo,
        checkInIpAddress: ipAddress,
        checkInQrToken: checkInDto.qrToken,
        checkInNfcToken: checkInDto.nfcToken,
        checkInBeaconId: checkInDto.bluetoothBeaconId,
        checkInRemarks: remarks,
        // Allow multiple sessions by reopening the day record after check-out.
        checkOutTime: null,
        checkOutLatitude: null,
        checkOutLongitude: null,
        checkOutLocationId: null,
        checkOutMethod: null,
        checkOutDevice: null,
        checkOutPhoto: null,
        checkOutIpAddress: null,
        checkOutRemarks: null,
        status: 'PRESENT',
        isLateArrival,
        lateMinutes,
        isMockLocation: Boolean(checkInDto.isMockLocation || checkInDto.isGpsSpoofingDetected),
        isVpnDetected: Boolean(checkInDto.isVpnDetected || checkInDto.networkType === 'VPN'),
      },
    });

    return {
      success: true,
      message: isReCheckIn
        ? 'Checked in successfully (new session started)'
        : isLateArrival
          ? `Checked in successfully. Late by ${lateMinutes} minutes.`
          : 'Checked in successfully',
      attendance,
      isLateArrival,
      lateMinutes,
    };
  }

  /**
   * Check-out for an employee
   */
  async checkOut(checkOutDto: AttendanceCheckOutRequest) {
    const {
      employeeId,
      latitude,
      longitude,
      locationId,
      method,
      deviceId,
      photo,
      ipAddress,
      remarks,
    } = checkOutDto;
    await this.assertKioskToken(employeeId, checkOutDto.kioskToken);
    // Resolve the attendance day in the employee timezone (see checkIn) so the
    // open session is found on the correct calendar day near midnight.
    const timeZone = await this.resolveEmployeeTimeZone(employeeId);
    const openShift = await this.shiftsService.getEmployeeCurrentShift(employeeId);
    const today = shiftAttendanceDate(new Date(), timeZone, openShift);

    // Find the open punch on the shift day. A night shift checked in before midnight
    // is stored on the previous calendar day.
    let attendance = (await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: today,
        },
      },
      include: { shift: true },
    })) as AttendanceWithShift | null;

    if (!attendance?.checkInTime) {
      const previous = new Date(today.getTime() - 24 * 60 * 60 * 1000);
      attendance = (await this.prisma.attendance.findUnique({
        where: { employeeId_date: { employeeId, date: previous } },
        include: { shift: true },
      })) as AttendanceWithShift | null;
    }

    if (!attendance) {
      throw new BadRequestException('No check-in found for today');
    }

    if (attendance.checkOutTime) {
      throw new BadRequestException('Already checked out today');
    }

    const now = new Date();
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, location: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const punchLocationId = locationId || employee.location?.id;
    await this.enforceSelfieRequirement(employee.companyId, photo, 'check-out');

    // Enforce mandatory server-side geofencing for GPS-class check-outs when the
    // deployment policy requires it (cannot be skipped by omitting coordinates).
    await this.enforceMandatoryGeofence(
      method,
      punchLocationId,
      latitude,
      longitude,
      checkOutDto.floorZoneName,
      'check-out'
    );

    if (punchLocationId && latitude !== undefined && longitude !== undefined) {
      const geoFenceResult = await this.verifyGeoFence(
        latitude,
        longitude,
        punchLocationId,
        checkOutDto.floorZoneName
      );
      if (!geoFenceResult.isWithinFence) {
        throw new BadRequestException(
          `You are ${geoFenceResult.distance}m away from office. Allowed radius is ${geoFenceResult.allowedRadius}m`
        );
      }
    }

    await this.enforceGpsAccuracy(method, checkOutDto.locationAccuracyMeters, 'check-out');

    const checkOutSecurity = await this.runAntiFraudChecks(
      {
        employeeId,
        method,
        deviceId,
        biometricDeviceId: checkOutDto.biometricDeviceId,
        fallbackMethod: checkOutDto.fallbackMethod,
        photo,
        ipAddress,
        remarks,
        latitude,
        longitude,
        isMockLocation: checkOutDto.isMockLocation,
        isVpnDetected: checkOutDto.isVpnDetected,
        isGpsSpoofingDetected: checkOutDto.isGpsSpoofingDetected,
        deviceIntegrityStatus: checkOutDto.deviceIntegrityStatus,
        isRooted: checkOutDto.isRooted,
        isJailbroken: checkOutDto.isJailbroken,
        wifiSsid: checkOutDto.wifiSsid,
        bluetoothBeaconId: checkOutDto.bluetoothBeaconId,
        locationAccuracyMeters: checkOutDto.locationAccuracyMeters,
        livenessScore: checkOutDto.livenessScore,
        networkType: checkOutDto.networkType,
        qrToken: checkOutDto.qrToken,
        nfcToken: checkOutDto.nfcToken,
        beaconId: checkOutDto.bluetoothBeaconId,
      },
      'check-out',
      now
    );
    const effectiveCheckOutMethod = checkOutSecurity.method || method || 'GPS';
    const effectiveCheckOutDevice = checkOutSecurity.deviceId || deviceId;

    // Calculate working hours
    const checkInTime = attendance.checkInTime!;
    const sessionWorkingMinutes = Math.floor((now.getTime() - checkInTime.getTime()) / 60000);
    const previousWorkingMinutes = attendance.totalWorkingMinutes || 0;
    const hasPreviousSession = previousWorkingMinutes > 0;
    const configuredBreakMinutes = attendance.shift?.breakDurationMinutes || 60;
    const breakMinutes = hasPreviousSession ? attendance.breakMinutes || 0 : configuredBreakMinutes;
    const netWorkingMinutes = hasPreviousSession
      ? previousWorkingMinutes + sessionWorkingMinutes
      : Math.max(0, sessionWorkingMinutes - breakMinutes);

    // Calculate overtime
    let overtimeMinutes = 0;
    if (attendance.shift && attendance.shift.isOvertimeEligible) {
      const minimumMinutes = Number(attendance.shift.minimumWorkingHours) * 60;
      if (netWorkingMinutes > minimumMinutes) {
        overtimeMinutes = netWorkingMinutes - minimumMinutes;
      }
    }

    // Check for early departure
    let isEarlyDeparture = false;
    let earlyMinutes = 0;
    if (attendance.shift) {
      const [endHour, endMinute] = attendance.shift.endTime.split(':').map(Number);
      // Anchor the shift end to the shift's HH:mm in the EMPLOYEE timezone on the
      // current zoned day instead of server-local setHours.
      const shiftEnd = this.getZonedTimeOnDay(now, timeZone, endHour, endMinute);

      // Cross-day / night shifts span midnight (end time is on the day AFTER the
      // start). If the employee is still on the start day (current zoned hour
      // at/after the shift start hour), the shift's end falls on the next calendar
      // day, so an early checkout on the start evening is correctly detected.
      const startHour =
        typeof attendance.shift.startTime === 'string'
          ? Number(attendance.shift.startTime.split(':')[0])
          : NaN;
      const spansMidnight =
        (attendance.shift.isCrossDayShift || attendance.shift.isNightShift) &&
        Number.isFinite(startHour) &&
        endHour < startHour;
      if (spansMidnight && this.getZonedHour(now, timeZone) >= startHour) {
        shiftEnd.setTime(shiftEnd.getTime() + 24 * 60 * 60 * 1000);
      }

      if (now < shiftEnd) {
        isEarlyDeparture = true;
        earlyMinutes = Math.ceil((shiftEnd.getTime() - now.getTime()) / 60000);
      }
    }

    // Update attendance
    const updatedAttendance = await this.prisma.attendance.update({
      where: { id: attendance.id },
      data: {
        checkOutTime: now,
        checkOutLatitude:
          latitude !== undefined && latitude !== null ? new Prisma.Decimal(latitude) : null,
        checkOutLongitude:
          longitude !== undefined && longitude !== null ? new Prisma.Decimal(longitude) : null,
        checkOutLocationId: locationId,
        checkOutMethod: effectiveCheckOutMethod as CheckInMethod,
        checkOutDevice: effectiveCheckOutDevice,
        checkOutPhoto: photo,
        checkOutIpAddress: ipAddress,
        checkOutQrToken: checkOutDto.qrToken,
        checkOutNfcToken: checkOutDto.nfcToken,
        checkOutBeaconId: checkOutDto.bluetoothBeaconId,
        checkOutRemarks: remarks,
        totalWorkingMinutes: netWorkingMinutes,
        overtimeMinutes,
        breakMinutes,
        isEarlyDeparture,
        earlyMinutes,
      },
    });

    return {
      success: true,
      message: 'Checked out successfully',
      attendance: updatedAttendance,
      workingHours: Math.floor(netWorkingMinutes / 60),
      workingMinutes: netWorkingMinutes % 60,
      overtimeMinutes,
      isEarlyDeparture,
      earlyMinutes,
    };
  }

  /**
   * Get today's attendance status for an employee
   */
  async getTodayStatus(employeeId: string) {
    const timeZone = await this.resolveEmployeeTimeZone(employeeId);
    const today = this.getZonedDayStart(new Date(), timeZone);

    const attendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: today,
        },
      },
      include: {
        shift: true,
        checkInLocation: { select: { name: true } },
        checkOutLocation: { select: { name: true } },
      },
    });

    if (!attendance) {
      return {
        status: 'NOT_MARKED',
        checkInTime: null,
        checkOutTime: null,
        message: 'Attendance not marked for today',
      };
    }

    return {
      status: attendance.checkOutTime ? 'COMPLETED' : 'CHECKED_IN',
      attendance,
    };
  }

  /**
   * Get attendance history for an employee
   */
  async getHistory(employeeId: string, filters: AttendanceFilterDto) {
    const { startDate, endDate, status, page = 1, limit = 10 } = filters;

    const where: Prisma.AttendanceWhereInput = {
      employeeId,
      ...(startDate &&
        endDate && {
          date: {
            gte: new Date(startDate),
            lte: new Date(endDate),
          },
        }),
      ...(status && { status }),
    };

    const [data, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          shift: { select: { name: true, startTime: true, endTime: true } },
          checkInLocation: { select: { name: true } },
          checkOutLocation: { select: { name: true } },
        },
      }),
      this.prisma.attendance.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Get attendance report for a company/department
   */
  async getReport(companyId: string, date: Date, departmentId?: string) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid or missing date');
    }
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);

    const where: Prisma.AttendanceWhereInput = {
      date: startOfDay,
      employee: {
        companyId,
        ...(departmentId && { departmentId }),
      },
    };

    const attendances = await this.prisma.attendance.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        shift: { select: { name: true } },
      },
    });

    // Get total employees
    const totalEmployees = await this.prisma.employee.count({
      where: {
        companyId,
        isActive: true,
        ...(departmentId && { departmentId }),
      },
    });

    const present = attendances.filter(a => a.status === 'PRESENT').length;
    const absent = totalEmployees - attendances.length;
    const late = attendances.filter(a => a.isLateArrival).length;
    const wfh = attendances.filter(a => a.status === 'WFH').length;
    const onLeave = attendances.filter(a => a.status === 'ON_LEAVE').length;

    return {
      date: startOfDay,
      summary: {
        totalEmployees,
        present,
        absent,
        late,
        wfh,
        onLeave,
        presentPercentage: totalEmployees > 0 ? Math.round((present / totalEmployees) * 100) : 0,
      },
      attendances,
    };
  }

  /**
   * Get monthly summary for an employee
   */
  async getMonthlySummary(employeeId: string, year: number, month: number) {
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const attendances = await this.prisma.attendance.findMany({
      where: {
        employeeId,
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
    });

    const presentDays = attendances.filter(
      a => a.status === 'PRESENT' || a.status === 'WFH'
    ).length;
    const absentDays = attendances.filter(a => a.status === 'ABSENT').length;
    const leaveDays = attendances.filter(a => a.status === 'ON_LEAVE').length;
    const lateDays = attendances.filter(a => a.isLateArrival).length;
    const earlyDepartures = attendances.filter(a => a.isEarlyDeparture).length;

    const totalWorkingMinutes = attendances.reduce(
      (sum, a) => sum + (a.totalWorkingMinutes || 0),
      0
    );
    const totalOvertimeMinutes = attendances.reduce((sum, a) => sum + (a.overtimeMinutes || 0), 0);
    const totalLateMinutes = attendances.reduce((sum, a) => sum + (a.lateMinutes || 0), 0);

    return {
      year,
      month,
      summary: {
        presentDays,
        absentDays,
        leaveDays,
        lateDays,
        earlyDepartures,
        totalWorkingHours: Math.floor(totalWorkingMinutes / 60),
        totalOvertimeHours: Math.floor(totalOvertimeMinutes / 60),
        totalLateMinutes,
        averageWorkingHours:
          presentDays > 0 ? Math.round((totalWorkingMinutes / presentDays / 60) * 10) / 10 : 0,
      },
      attendances,
    };
  }

  /**
   * Resolve the `employeeId_date` bucket for break operations in the employee
   * timezone. An optional date string targets that calendar day; otherwise the
   * current day (in the employee timezone) is used.
   */
  private async resolveBreakDayBucket(employeeId: string, date?: string): Promise<Date> {
    const timeZone = await this.resolveEmployeeTimeZone(employeeId);
    const reference = date ? new Date(date) : new Date();
    if (Number.isNaN(reference.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return this.getZonedDayStart(reference, timeZone);
  }

  async startBreak(employeeId: string, date?: string) {
    const targetDate = await this.resolveBreakDayBucket(employeeId, date);

    const attendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: targetDate,
        },
      },
    });

    if (!attendance?.checkInTime) {
      throw new BadRequestException('Cannot start break without check-in');
    }
    if (attendance.checkOutTime) {
      throw new BadRequestException('Cannot start break after check-out');
    }
    if (attendance.activeBreakStart) {
      throw new BadRequestException('Break already in progress');
    }

    return this.prisma.attendance.update({
      where: { id: attendance.id },
      data: {
        activeBreakStart: new Date(),
      },
    });
  }

  async endBreak(employeeId: string, date?: string) {
    const targetDate = await this.resolveBreakDayBucket(employeeId, date);

    const attendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: targetDate,
        },
      },
    });

    if (!attendance?.activeBreakStart) {
      throw new BadRequestException('No active break found');
    }

    const now = new Date();
    const elapsedMinutes = Math.max(
      0,
      Math.round((now.getTime() - attendance.activeBreakStart.getTime()) / 60000)
    );

    return this.prisma.attendance.update({
      where: { id: attendance.id },
      data: {
        activeBreakStart: null,
        breakMinutes: (attendance.breakMinutes || 0) + elapsedMinutes,
      },
    });
  }

  private toCsv(rows: unknown[]): string {
    if (!Array.isArray(rows) || rows.length === 0) return '';
    const normalized = rows.map(row =>
      typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : { value: row }
    );
    const headers = Array.from(new Set(normalized.flatMap(row => Object.keys(row))));
    const escape = (value: unknown) => {
      if (value === null || value === undefined) return '';
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
      return text;
    };
    const lines = normalized.map(row => headers.map(header => escape(row[header])).join(','));
    return [headers.join(','), ...lines].join('\n');
  }

  private flattenReportRows(
    rows: Array<{
      date: Date;
      status: string;
      totalWorkingMinutes: number | null;
      overtimeMinutes: number | null;
      lateMinutes: number | null;
      employee: {
        employeeCode: string;
        firstName: string;
        lastName: string;
        department?: { name: string } | null;
        location?: { name: string } | null;
      };
      shift?: { name: string } | null;
    }>
  ) {
    return rows.map(row => ({
      employeeCode: row.employee.employeeCode,
      employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
      department: row.employee.department?.name || '',
      location: row.employee.location?.name || '',
      date: row.date.toISOString().slice(0, 10),
      status: row.status,
      shift: row.shift?.name || '',
      workingHours: Math.round(((row.totalWorkingMinutes || 0) / 60) * 100) / 100,
      overtimeHours: Math.round(((row.overtimeMinutes || 0) / 60) * 100) / 100,
      lateMinutes: row.lateMinutes || 0,
    }));
  }

  private async toExcelBuffer(rows: Record<string, unknown>[]): Promise<Buffer> {
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('Attendance');
    const headers = Array.from(new Set(rows.flatMap(row => Object.keys(row))));

    if (headers.length > 0) {
      worksheet.columns = headers.map(header => ({
        header,
        key: header,
        width: Math.max(16, header.length + 2),
      }));

      for (const row of rows) {
        worksheet.addRow(
          headers.reduce<Record<string, string | number | boolean | Date | null>>((acc, header) => {
            acc[header] = this.toExcelCellValue(row[header]);
            return acc;
          }, {})
        );
      }

      worksheet.getRow(1).font = { bold: true };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  }

  private toExcelCellValue(value: unknown): string | number | boolean | Date | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value instanceof Date
    ) {
      return value;
    }

    return JSON.stringify(value);
  }

  private toPdfBuffer(options: {
    title: string;
    summary: Record<string, unknown>;
    rows: Record<string, unknown>[];
  }): Promise<Buffer> {
    return new Promise(resolve => {
      const doc = new PDFDocument({ margin: 36, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      doc.fontSize(16).text(options.title, { align: 'left' });
      doc.moveDown(0.5);
      doc.fontSize(10).text(`Generated At: ${new Date().toISOString()}`);
      doc.moveDown(0.5);
      doc.fontSize(11).text('Summary', { underline: true });
      for (const [key, value] of Object.entries(options.summary)) {
        doc.fontSize(10).text(`${key}: ${String(value)}`);
      }
      doc.moveDown(0.5);
      doc.fontSize(11).text('Rows', { underline: true });

      const maxRows = Math.min(options.rows.length, 150);
      for (let index = 0; index < maxRows; index += 1) {
        const row = options.rows[index];
        const line = [
          row.employeeCode,
          row.employeeName,
          row.date,
          row.status,
          `WH:${row.workingHours}`,
          `OT:${row.overtimeHours}`,
        ]
          .map(value => String(value ?? ''))
          .join(' | ');
        doc.fontSize(9).text(line);
      }

      if (options.rows.length > maxRows) {
        doc.moveDown(0.5);
        doc.fontSize(9).text(`... ${options.rows.length - maxRows} more rows`);
      }

      doc.end();
    });
  }

  async getStandardReport(
    companyId: string,
    reportType:
      | 'DAILY_ATTENDANCE'
      | 'MONTHLY_SUMMARY'
      | 'LATE_ARRIVAL'
      | 'EARLY_DEPARTURE'
      | 'ABSENTEEISM'
      | 'OVERTIME'
      | 'WFH'
      | 'CLIENT_VISIT',
    startDate: string,
    endDate: string,
    departmentId?: string,
    locationId?: string
  ) {
    const from = this.parseReportDate(startDate, 'startDate');
    const to = this.parseReportDate(endDate, 'endDate');
    const where: Prisma.AttendanceWhereInput = {
      date: { gte: from, lte: to },
      employee: {
        companyId,
        ...(departmentId ? { departmentId } : {}),
        ...(locationId ? { locationId } : {}),
      },
    };

    const records = await this.prisma.attendance.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
          },
        },
        shift: {
          select: { id: true, name: true, code: true },
        },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });

    const filtered = (() => {
      switch (reportType) {
        case 'LATE_ARRIVAL':
          return records.filter(record => record.isLateArrival);
        case 'EARLY_DEPARTURE':
          return records.filter(record => record.isEarlyDeparture);
        case 'OVERTIME':
          return records.filter(record => (record.overtimeMinutes || 0) > 0);
        case 'WFH':
          return records.filter(record => record.status === 'WFH');
        case 'CLIENT_VISIT':
          return records.filter(record => record.status === 'CLIENT_VISIT');
        case 'ABSENTEEISM':
          return records.filter(record => record.status === 'ABSENT');
        default:
          return records;
      }
    })();

    const summary = {
      totalRecords: filtered.length,
      present: filtered.filter(record => record.status === 'PRESENT').length,
      absent: filtered.filter(record => record.status === 'ABSENT').length,
      late: filtered.filter(record => record.isLateArrival).length,
      earlyDeparture: filtered.filter(record => record.isEarlyDeparture).length,
      overtimeHours:
        Math.round(
          (filtered.reduce((sum, record) => sum + (record.overtimeMinutes || 0), 0) / 60) * 10
        ) / 10,
      wfh: filtered.filter(record => record.status === 'WFH').length,
      clientVisit: filtered.filter(record => record.status === 'CLIENT_VISIT').length,
    };

    return {
      reportType,
      startDate: from,
      endDate: to,
      summary,
      records: filtered,
    };
  }

  async getAttendanceAnalyticsDetailed(
    companyId: string,
    startDate: string,
    endDate: string,
    departmentId?: string,
    locationId?: string
  ) {
    const from = this.parseReportDate(startDate, 'startDate');
    const to = this.parseReportDate(endDate, 'endDate');
    const where: Prisma.AttendanceWhereInput = {
      date: { gte: from, lte: to },
      employee: {
        companyId,
        ...(departmentId ? { departmentId } : {}),
        ...(locationId ? { locationId } : {}),
      },
    };

    const records = await this.prisma.attendance.findMany({
      where,
      include: {
        employee: {
          select: {
            departmentId: true,
            locationId: true,
          },
        },
      },
      orderBy: { date: 'asc' },
    });

    const trends = Object.values(
      records.reduce<
        Record<string, { date: string; present: number; absent: number; late: number }>
      >((acc, record) => {
        const key = record.date.toISOString().slice(0, 10);
        if (!acc[key]) {
          acc[key] = { date: key, present: 0, absent: 0, late: 0 };
        }
        if (
          record.status === 'PRESENT' ||
          record.status === 'WFH' ||
          record.status === 'CLIENT_VISIT'
        ) {
          acc[key].present += 1;
        }
        if (record.status === 'ABSENT') {
          acc[key].absent += 1;
        }
        if (record.isLateArrival) {
          acc[key].late += 1;
        }
        return acc;
      }, {})
    );

    const departmentMap = records.reduce<Record<string, number>>((acc, record) => {
      const key = record.employee.departmentId || 'UNASSIGNED';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    const locationMap = records.reduce<Record<string, number>>((acc, record) => {
      const key = record.employee.locationId || 'UNASSIGNED';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    const absentByDay = trends
      .map(entry => ({ date: entry.date, absent: entry.absent }))
      .sort((a, b) => b.absent - a.absent)
      .slice(0, 10);

    const lateEntries = records.filter(record => record.isLateArrival).length;
    const overtimeEntries = records.filter(record => (record.overtimeMinutes || 0) > 0).length;
    const correlation =
      records.length > 0 ? Math.round(((lateEntries + overtimeEntries) / records.length) * 100) : 0;

    return {
      startDate: from,
      endDate: to,
      trends,
      departmentWiseAnalysis: Object.entries(departmentMap).map(([departmentId, count]) => ({
        departmentId,
        count,
      })),
      locationWiseAnalysis: Object.entries(locationMap).map(([locationId, count]) => ({
        locationId,
        count,
      })),
      absenteeismPatterns: absentByDay,
      peakAbsenceDays: absentByDay.slice(0, 5),
      correlationAnalysis: {
        lateEntries,
        overtimeEntries,
        correlationIndex: correlation,
      },
    };
  }

  async exportAttendanceReport(
    companyId: string,
    reportType:
      | 'DAILY_ATTENDANCE'
      | 'MONTHLY_SUMMARY'
      | 'LATE_ARRIVAL'
      | 'EARLY_DEPARTURE'
      | 'ABSENTEEISM'
      | 'OVERTIME'
      | 'WFH'
      | 'CLIENT_VISIT',
    startDate: string,
    endDate: string,
    exportFormat: 'JSON' | 'CSV' | 'EXCEL' | 'PDF' | 'PAYROLL',
    options?: {
      departmentId?: string;
      locationId?: string;
      templateCode?: string;
    }
  ) {
    const report = await this.getStandardReport(
      companyId,
      reportType,
      startDate,
      endDate,
      options?.departmentId,
      options?.locationId
    );

    if (exportFormat === 'JSON') {
      return {
        ...report,
        exportFormat,
        exportData: JSON.stringify(report.records),
      };
    }

    if (exportFormat === 'CSV') {
      return {
        ...report,
        exportFormat,
        exportData: this.toCsv(report.records),
      };
    }

    if (exportFormat === 'PAYROLL') {
      const payrollRows = report.records.map(record => ({
        employeeCode: record.employee.employeeCode,
        date: record.date.toISOString().slice(0, 10),
        status: record.status,
        workingMinutes: record.totalWorkingMinutes || 0,
        overtimeMinutes: record.overtimeMinutes || 0,
        lateMinutes: record.lateMinutes || 0,
      }));
      return {
        ...report,
        exportFormat,
        exportData: payrollRows,
      };
    }

    const flatRows = this.flattenReportRows(report.records);

    if (exportFormat === 'EXCEL') {
      const buffer = await this.toExcelBuffer(flatRows);
      return {
        ...report,
        exportFormat,
        fileName: `attendance-${reportType.toLowerCase()}-${startDate}-${endDate}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        encoding: 'base64',
        exportData: buffer.toString('base64'),
      };
    }

    if (exportFormat === 'PDF') {
      const buffer = await this.toPdfBuffer({
        title: `Attendance ${reportType} Report`,
        summary: report.summary as Record<string, unknown>,
        rows: flatRows,
      });
      return {
        ...report,
        exportFormat,
        fileName: `attendance-${reportType.toLowerCase()}-${startDate}-${endDate}.pdf`,
        contentType: 'application/pdf',
        encoding: 'base64',
        exportData: buffer.toString('base64'),
      };
    }

    const template = options?.templateCode
      ? await this.prisma.attendanceExportTemplate.findFirst({
          where: {
            companyId,
            code: options.templateCode,
            isActive: true,
          },
        })
      : null;

    return {
      ...report,
      exportFormat,
      exportData: {
        template: template?.templateConfig || null,
        rows: report.records,
      },
    };
  }

  async generateAutoCheckoutReminders(companyId: string, date?: string) {
    const targetDate = date ? new Date(date) : new Date();
    targetDate.setHours(0, 0, 0, 0);

    const openSessions = await this.prisma.attendance.findMany({
      where: {
        date: targetDate,
        checkInTime: { not: null },
        checkOutTime: null,
        employee: { companyId },
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    if (openSessions.length === 0) {
      return { remindersCreated: 0 };
    }

    const existingAlerts = await this.prisma.attendanceAlert.findMany({
      where: {
        companyId,
        alertType: 'AUTO_CHECKOUT_REMINDER',
        alertDate: targetDate,
        employeeId: { in: openSessions.map(session => session.employeeId) },
        isResolved: false,
      },
      select: { employeeId: true },
    });
    const alreadyRemindedEmployeeIds = new Set(
      existingAlerts.map(alert => alert.employeeId).filter(Boolean)
    );
    const sessionsToRemind = openSessions.filter(
      session => !alreadyRemindedEmployeeIds.has(session.employeeId)
    );

    await Promise.all(
      sessionsToRemind.map(session =>
        this.prisma.attendanceAlert.create({
          data: {
            companyId,
            employeeId: session.employeeId,
            alertType: 'AUTO_CHECKOUT_REMINDER',
            severity: 'LOW',
            alertDate: targetDate,
            message: `Auto check-out reminder for ${session.employee.firstName} ${session.employee.lastName}`,
            metadata: {
              attendanceId: session.id,
              checkInTime: session.checkInTime?.toISOString(),
            },
          },
        })
      )
    );

    return {
      remindersCreated: sessionsToRemind.length,
    };
  }
}
