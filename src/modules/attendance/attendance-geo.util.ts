export const MIN_PRACTICAL_RADIUS_METERS = 25;

export type GeoCoordinateIssue =
  | 'missing'
  | 'not_numeric'
  | 'out_of_range'
  | 'zero_island'
  | 'swapped'
  | 'radius_too_small'
  | 'radius_invalid';

export type GeoCoordinateAssessment = {
  ok: boolean;
  issues: GeoCoordinateIssue[];
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
};

export function toFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') {
    return undefined;
  }
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

export function assessLocationCoordinates(input: {
  latitude?: unknown;
  longitude?: unknown;
  radiusMeters?: unknown;
  minRadiusMeters?: number;
}): GeoCoordinateAssessment {
  const issues: GeoCoordinateIssue[] = [];
  const latitude = toFiniteNumber(input.latitude);
  const longitude = toFiniteNumber(input.longitude);
  const radiusMeters = toFiniteNumber(input.radiusMeters);
  const minRadius = input.minRadiusMeters ?? MIN_PRACTICAL_RADIUS_METERS;

  if (input.latitude === undefined || input.latitude === null || input.latitude === '') {
    issues.push('missing');
  } else if (latitude === undefined) {
    issues.push('not_numeric');
  }

  if (input.longitude === undefined || input.longitude === null || input.longitude === '') {
    if (!issues.includes('missing')) issues.push('missing');
  } else if (longitude === undefined) {
    if (!issues.includes('not_numeric')) issues.push('not_numeric');
  }

  if (latitude !== undefined && longitude !== undefined) {
    const latOut = latitude < -90 || latitude > 90;
    const lonOut = longitude < -180 || longitude > 180;
    const looksLikeIndiaLongitude = latitude >= 68 && latitude <= 97;
    const looksLikeIndiaLatitude = longitude >= 6 && longitude <= 37;
    if (latOut && !lonOut && Math.abs(longitude) <= 90 && Math.abs(latitude) <= 180) {
      issues.push('swapped');
    } else if (looksLikeIndiaLongitude && looksLikeIndiaLatitude) {
      // Classic India swap: 77.59, 12.97 both sit inside global ranges.
      issues.push('swapped');
    } else if (latOut || lonOut) {
      issues.push('out_of_range');
    }
    if (latitude === 0 && longitude === 0) {
      issues.push('zero_island');
    }
  }

  if (radiusMeters === undefined) {
    issues.push('radius_invalid');
  } else if (radiusMeters < minRadius) {
    issues.push('radius_too_small');
  }

  return {
    ok: issues.length === 0,
    issues,
    latitude,
    longitude,
    radiusMeters,
  };
}

export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusMeters = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

export function pointInPolygon(
  latitude: number,
  longitude: number,
  polygon: Array<{ latitude: number; longitude: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].longitude;
    const yi = polygon[i].latitude;
    const xj = polygon[j].longitude;
    const yj = polygon[j].latitude;
    const intersect =
      yi > latitude !== yj > latitude &&
      longitude < ((xj - xi) * (latitude - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isAccuracyTooPoor(
  accuracyMeters: number | undefined,
  maxAllowedMeters: number
): boolean {
  return accuracyMeters !== undefined && accuracyMeters > maxAllowedMeters;
}

export function describeGeoIssues(issues: GeoCoordinateIssue[]): string {
  if (issues.includes('swapped')) {
    return 'Office coordinates look swapped (latitude/longitude). Ask HR to correct the location.';
  }
  if (issues.includes('zero_island') || issues.includes('missing') || issues.includes('not_numeric')) {
    return 'This office is not geo-configured. Contact HR before punching.';
  }
  if (issues.includes('out_of_range')) {
    return 'This office has invalid GPS coordinates. Contact HR.';
  }
  if (issues.includes('radius_too_small') || issues.includes('radius_invalid')) {
    return 'This office geo-fence radius is not usable for GPS accuracy. Contact HR.';
  }
  return 'This office geo-fence is not configured. Contact HR.';
}
