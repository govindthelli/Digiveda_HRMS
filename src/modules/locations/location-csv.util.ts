import { assessLocationCoordinates, describeGeoIssues } from '../attendance/attendance-geo.util';

export type LocationCsvRow = {
  line: number;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  timezone: string;
  city?: string;
  state?: string;
  geoFenceEnabled: boolean;
};

export type LocationCsvIssue = {
  line: number;
  message: string;
};

const HEADER = [
  'name',
  'code',
  'latitude',
  'longitude',
  'radius_m',
  'timezone',
  'city',
  'state',
  'geo_fence_enabled',
] as const;

export function parseLocationCsv(text: string): {
  rows: LocationCsvRow[];
  issues: LocationCsvIssue[];
} {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'));

  const rows: LocationCsvRow[] = [];
  const issues: LocationCsvIssue[] = [];
  if (lines.length === 0) {
    issues.push({ line: 0, message: 'CSV is empty' });
    return { rows, issues };
  }

  const header = splitCsvLine(lines[0]).map(cell => cell.trim().toLowerCase());
  const required = ['name', 'code', 'latitude', 'longitude', 'radius_m', 'timezone'];
  for (const column of required) {
    if (!header.includes(column)) {
      issues.push({ line: 1, message: `Missing column: ${column}` });
    }
  }
  if (issues.length > 0) {
    return { rows, issues };
  }

  const index = (name: string) => header.indexOf(name);

  for (let i = 1; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const cells = splitCsvLine(lines[i]);
    const name = String(cells[index('name')] || '').trim();
    const code = String(cells[index('code')] || '').trim();
    const timezone = String(cells[index('timezone')] || '').trim();
    const city = String(cells[index('city')] || '').trim() || undefined;
    const state = String(cells[index('state')] || '').trim() || undefined;
    const geoFenceRaw = String(cells[index('geo_fence_enabled')] || 'true')
      .trim()
      .toLowerCase();
    const geoFenceEnabled = geoFenceRaw !== 'false' && geoFenceRaw !== '0' && geoFenceRaw !== 'off';

    if (!name || !code || !timezone) {
      issues.push({
        line: lineNumber,
        message: 'name, code and timezone are required',
      });
      continue;
    }

    const assessed = assessLocationCoordinates({
      latitude: cells[index('latitude')],
      longitude: cells[index('longitude')],
      radiusMeters: cells[index('radius_m')],
    });
    if (!geoFenceEnabled) {
      rows.push({
        line: lineNumber,
        name,
        code,
        latitude: assessed.latitude ?? 0,
        longitude: assessed.longitude ?? 0,
        radiusMeters: assessed.radiusMeters ?? 100,
        timezone,
        city,
        state,
        geoFenceEnabled: false,
      });
      continue;
    }
    if (
      !assessed.ok ||
      assessed.latitude === undefined ||
      assessed.longitude === undefined ||
      assessed.radiusMeters === undefined
    ) {
      issues.push({
        line: lineNumber,
        message: describeGeoIssues(assessed.issues),
      });
      continue;
    }

    rows.push({
      line: lineNumber,
      name,
      code,
      latitude: assessed.latitude,
      longitude: assessed.longitude,
      radiusMeters: Math.round(assessed.radiusMeters),
      timezone,
      city,
      state,
      geoFenceEnabled: true,
    });
  }

  return { rows, issues };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  result.push(current);
  return result;
}

export const LOCATION_CSV_HEADER = HEADER.join(',');
