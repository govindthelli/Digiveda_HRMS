import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { AttendanceSetupService } from '../src/modules/attendance/attendance-setup.service';

const REPORT_PATH = path.resolve(process.cwd(), '../docs/attendance-config-report.md');

async function main() {
  const companyId = String(process.env.COMPANY_ID || process.argv[2] || '').trim();
  const liveSection = await loadLiveSection(companyId);
  const report = buildReport(liveSection);
  const dest = fs.existsSync(path.dirname(REPORT_PATH))
    ? REPORT_PATH
    : path.resolve(process.cwd(), 'docs/attendance-config-report.md');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, report, 'utf8');
  console.log(`Wrote ${dest}`);
}

async function loadLiveSection(companyId: string): Promise<string> {
  if (!process.env.DATABASE_URL) {
    return [
      '## Live database',
      '',
      'Status: **MISSING** — `DATABASE_URL` is not set in this process, so live rows were not queried.',
      'Fix: run `pnpm --filter @hrms/api attendance:health` from a shell that has backend env loaded, with `COMPANY_ID=<uuid>`.',
      '',
    ].join('\n');
  }
  if (!companyId) {
    return [
      '## Live database',
      '',
      'Status: **MISSING** — company id was not supplied.',
      'Fix: `COMPANY_ID=<uuid> pnpm --filter @hrms/api attendance:health`',
      '',
    ].join('\n');
  }

  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
  });
  try {
    const service = new AttendanceSetupService(prisma as never);
    const health = await service.getSetupHealth(companyId);
    const lines = [
      `## Live database (${companyId})`,
      '',
      `Generated at ${health.generatedAt}. Strict setup: ${health.strictSetup}. Background jobs: ${health.backgroundJobsEnabled}.`,
      '',
      '| Check | Status | Count | Fix |',
      '| --- | --- | --- | --- |',
      ...health.findings.map(
        finding =>
          `| ${finding.title} | ${finding.status} | ${finding.count ?? ''} | ${finding.fix} |`
      ),
      '',
      '### Locations',
      '',
      ...health.locations.map(
        location =>
          `- ${location.status} \`${location.code}\` ${location.name}: ${location.detail}`
      ),
      '',
    ];
    return lines.join('\n');
  } finally {
    await prisma.$disconnect();
  }
}

function buildReport(liveSection: string): string {
  return `# Attendance configuration report

Generated from code in this repository. Live rows are included only when the health script can reach the database.

${liveSection}

## 1. Locations

| Status | Evidence | Fix |
| --- | --- | --- |
| INVALID unless each office has usable lat/lng | \`Location.latitude\` Decimal(10,8), \`longitude\` Decimal(11,8), \`radiusMeters\` Int default 100 (metres), \`timezone\` default Asia/Kolkata, optional \`polygonGeoJson\` / \`floorZones\` | Fill via Organization → Locations or CSV import. Do not invent pins. |
| BUG (fixed) | \`0,0\` used to look "present" in the web UI (\`hasGeoFence\`) | Web now rejects zero-island and out-of-range pins. |
| BUG (fixed) | Missing lat/lng used to allow GPS punches when coords were omitted | \`ATTENDANCE_STRICT_SETUP\` default ON blocks those punches with 4xx. |

Swapped latitude/longitude, string numbers, tiny radius (<25 m), and zero-island are detected by \`attendance-geo.util.ts\`.

## 2. Assignment

| Item | Status | Evidence | Fix |
| --- | --- | --- | --- |
| Office location | MISSING if \`Employee.locationId\` is null | \`schema.prisma\` Employee.locationId optional | Assign on the employee profile |
| Shift | MISSING if no current \`EmployeeShift\` | \`EmployeeShift.effectiveFrom/To\` | Attendance → Shifts |
| Attendance policy | MISSING if no \`AttendancePolicy\` row for the company | unique \`companyId\` | Attendance → Policies |
| Week-off | MISSING as a per-employee field | No \`Employee.weekOff\`; shift \`weekendRule\` JSON exists on compensation, not on the person | Confirm shift/holiday calendar. Human decision: see open items |
| Holiday calendar | MISSING if holiday count is 0 | \`Holiday.companyId\` | Add holidays |
| Approver | MISSING if reporting/secondary/HR partner all null | \`reportingManagerId\` / \`secondaryManagerId\` / \`hrPartnerId\` | Set a manager |

## 3. Geo-fence behaviour

| Question | Status | Evidence | Fix |
| --- | --- | --- | --- |
| No coordinates | BUG (fixed): previously 400 only if verifyGeoFence ran; GPS could skip it | \`enforceMandatoryGeofence\` used to no-op unless \`ATTENDANCE_REQUIRE_GEOFENCE_FOR_GPS=true\` (default false) | Strict setup default ON. Unconfigured offices return 4xx and raise \`GEO_FENCE_UNCONFIGURED\` for HR |
| Explicit skip | OK | \`Location.geoFenceEnabled\` default true; false is the only silent skip | Set false only for offices that must allow remote GPS |
| Distance maths | OK | Haversine metres, Earth radius 6,371,000 m | Covered by unit tests |
| Poor GPS accuracy | OK | \`ATTENDANCE_MAX_LOCATION_ACCURACY_METERS\` default 150; strict GPS also requires the accuracy field | Client must send \`locationAccuracyMeters\` |
| Error shape | OK | \`BadRequestException\` 400, not 500 | Messages name metres, selfie, mock location |

## 4. Security signals

| Item | Status | Evidence | Fix |
| --- | --- | --- | --- |
| Mock location | OK if the client sends the flag | \`validateSecuritySignals\` rejects \`isMockLocation\` | Mobile \`detectMockLocation\`; web cannot prove mock GPS in a browser |
| Liveness | OK when a photo **and** score are sent | \`ATTENDANCE_MIN_LIVENESS_SCORE\` default 0.6; ignored if no photo | Turn on require-selfie per policy |
| Selfie mandatory | OK (new) | \`AttendancePolicy.requireSelfieOnPunch\` default false | Checkbox on Attendance → Policies |
| Photo upload | OK if file storage env is set | \`POST /files/upload/image\`, image cap 5 MB, \`FILE_UPLOAD_PROVIDER\` | Configure Cloudinary/S3/local in env |

## 5. Methods

| Method | Status | Evidence |
| --- | --- | --- |
| Web GPS | OK | \`AttendanceDashboardPage\` → \`POST /attendance/check-in\` |
| Mobile GPS | OK | \`frontend/mobile/src/screens/AttendanceScreen.tsx\` |
| Biometric punch | BUG (stub) | \`BiometricPage\` is device registry/enrollments. Live capture is not implemented. UI subtitle now says so. |
| QR / NFC | OK only with tokens | Server requires \`qrToken\` / \`nfcToken\` |

## 6. Policies

Grace, late limits, overtime caps, regularization monthly limit, WFH caps live on \`AttendancePolicy\` JSON/int columns. Approver is the employee's manager (see assignment). Values are company data — not invented here.

## 7. Jobs

| Item | Status | Evidence | Fix |
| --- | --- | --- | --- |
| Shift rotation registered | OK | \`SchedulerService.handleShiftRotations\` cron \`15 0 * * 1\` | |
| Gated | OK | \`shouldRunBackgroundJob\` → \`BACKGROUND_JOBS_ENABLED\` default false | Set true + Redis in staging/prod |
| Idempotent | OK | Recomputing the week slot; no-op if already on the target shift | |

## 8. Payroll link

| Item | Status | Evidence |
| --- | --- | --- |
| LOP formula | OK | \`payroll-shared.service.ts\`: \`includeAttendance !== false\` then \`LOP = totalDays - presentDays - paidLeaveDays\` |
| Present counting | OK | PRESENT, WFH, CLIENT_VISIT only |
| Leave paid flag | INVALID until HR sets it | \`LeaveType.isPaid\` default **true** — unpaid types must be marked false by you |
| Payslip LOP | OK if payroll run includes attendance | Do not change the formula unless a confirmed bug appears |

## 9. Frontend

| Item | Status | Evidence | Fix |
| --- | --- | --- | --- |
| HTTPS | OK (fixed) | \`getCurrentCoordinates\` refuses \`isSecureContext === false\` | Serve the app on HTTPS |
| Permission denied / GPS off / timeout | OK (fixed) | Distinct 4xx-style client messages + retry | |
| Double punch | OK | \`busyAction\` disables both buttons | |
| Rejection reason | OK | Server 400 message shown in toast / mobile alert | |

## 10. Environment

| Name | Default | Notes |
| --- | --- | --- |
| \`ATTENDANCE_STRICT_SETUP\` | true | Turn off to restore skip-when-omitted GPS |
| \`ATTENDANCE_REQUIRE_GEOFENCE_FOR_GPS\` | false | Still honoured; implied by strict setup |
| \`ATTENDANCE_MAX_LOCATION_ACCURACY_METERS\` | 150 | |
| \`ATTENDANCE_MIN_LIVENESS_SCORE\` | 0.6 | |
| \`BACKGROUND_JOBS_ENABLED\` | false | Shift rotation no-op until true |
| File upload provider vars | see \`.env.example\` | Needed for selfie |

Tenant scoping: location list and attendance queries already filter \`companyId\`. CSV import requires an explicit \`--company-id\`. Setup-status uses the actor company. Authentication and applied migrations were not changed.

## How to supply office data

1. Copy \`docs/templates/locations-import.csv\`.
2. Fill real coordinates (from maps or a site survey). Do not guess.
3. Dry-run: \`pnpm --filter @hrms/api locations:import:dry-run -- --company-id=<uuid> --file=../docs/templates/locations-import.csv\`
4. Import: same command without \`dry-run\`.
5. Refresh Attendance → Policies to see setup status, or re-run \`attendance:health\`.
`;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
