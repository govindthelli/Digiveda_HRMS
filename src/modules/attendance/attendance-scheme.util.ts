import { CheckInMethodDto } from './dto/check-in.dto';

export const SWIPE_METHODS = [
  'WEB_SIGN_IN',
  'MANUAL_MOBILE',
  'GEOFENCE',
  'GEOMARK',
  'SELFIE',
  'GPS_TRACKING',
] as const;

export type SwipeMethod = (typeof SWIPE_METHODS)[number];

export type SchemeFilter = {
  departmentIds?: string[];
  locationIds?: string[];
  gradeIds?: string[];
  employeeIds?: string[];
};

export type SchemeRecord = {
  id: string;
  name: string;
  isActive: boolean;
  webSignIn: boolean;
  manualMobile: boolean;
  geofence: boolean;
  geoMark: boolean;
  selfie: boolean;
  gpsTracking: boolean;
  employeeFilter?: SchemeFilter | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
};

export type SchemeEmployee = {
  id: string;
  departmentId?: string | null;
  locationId?: string | null;
  gradeId?: string | null;
};

function ids(value?: string[]) {
  return (value || []).map(item => item.trim()).filter(Boolean);
}

function covers(day: Date, scheme: SchemeRecord) {
  const stamp = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  if (scheme.effectiveFrom) {
    const from = scheme.effectiveFrom;
    const fromStamp = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    if (stamp < fromStamp) return false;
  }
  if (scheme.effectiveTo) {
    const to = scheme.effectiveTo;
    const toStamp = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
    if (stamp > toStamp) return false;
  }
  return true;
}

/** How specifically this scheme names the employee. Zero means it does not apply. */
export function schemeSpecificity(scheme: SchemeRecord, employee: SchemeEmployee, day = new Date()): number {
  if (!scheme.isActive || !covers(day, scheme)) return 0;
  const filter = scheme.employeeFilter || {};
  const departments = ids(filter.departmentIds);
  const locations = ids(filter.locationIds);
  const grades = ids(filter.gradeIds);
  const people = ids(filter.employeeIds);
  const constrained = departments.length + locations.length + grades.length + people.length;
  if (constrained === 0) return 1;
  if (departments.length && !departments.includes(String(employee.departmentId || ''))) return 0;
  if (locations.length && !locations.includes(String(employee.locationId || ''))) return 0;
  if (grades.length && !grades.includes(String(employee.gradeId || ''))) return 0;
  if (people.length && !people.includes(employee.id)) return 0;
  return 10 + constrained * 10 + (people.length ? 50 : 0);
}

export function pickScheme(schemes: SchemeRecord[], employee: SchemeEmployee, day = new Date()) {
  const ranked = schemes
    .map(scheme => ({ scheme, score: schemeSpecificity(scheme, employee, day) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.scheme || null;
}

export function swipeFromCheckInMethod(method?: string | null, swipeMethod?: string | null): SwipeMethod {
  const explicit = String(swipeMethod || '').toUpperCase();
  if ((SWIPE_METHODS as readonly string[]).includes(explicit) && explicit !== 'GPS_TRACKING') {
    return explicit as SwipeMethod;
  }
  const stored = String(method || 'GPS').toUpperCase();
  if (stored === 'GEOMARK') return 'GEOMARK';
  if (stored === 'MANUAL') return 'WEB_SIGN_IN';
  return 'GEOFENCE';
}

export function storedMethodForSwipe(swipe: SwipeMethod): CheckInMethodDto {
  if (swipe === 'GEOMARK') return CheckInMethodDto.GEOMARK;
  if (swipe === 'WEB_SIGN_IN' || swipe === 'MANUAL_MOBILE' || swipe === 'SELFIE') return CheckInMethodDto.MANUAL;
  return CheckInMethodDto.GPS;
}

export function schemeAllows(scheme: SchemeRecord | null, swipe: SwipeMethod) {
  if (!scheme) {
    return swipe === 'WEB_SIGN_IN' || swipe === 'GEOFENCE' || swipe === 'MANUAL_MOBILE';
  }
  if (swipe === 'WEB_SIGN_IN') return scheme.webSignIn;
  if (swipe === 'MANUAL_MOBILE') return scheme.manualMobile;
  if (swipe === 'GEOFENCE') return scheme.geofence;
  if (swipe === 'GEOMARK') return scheme.geoMark;
  if (swipe === 'SELFIE') return scheme.selfie;
  if (swipe === 'GPS_TRACKING') return scheme.gpsTracking && scheme.geoMark;
  return false;
}
