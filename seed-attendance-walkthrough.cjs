require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const MARK = 'Demo attendance walkthrough';
const COMPANY = '63a7ffd3-9d30-49dc-bd8a-2e6914efcf6a';

function day(iso) {
  return new Date(`${iso}T00:00:00.000Z`);
}
function at(iso, hh, mm) {
  return new Date(`${iso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
}

const STORIES = {
  'employee@local.hrms': [
    ['2026-11-02', 'PRESENT', '09:05', '18:10', 'GPS', false, 0],
    ['2026-11-03', 'PRESENT', '10:20', '18:30', 'GPS', true, 50],
    ['2026-11-04', 'MISSING_PUNCH', '09:12', null, 'MANUAL', false, 0],
    ['2026-11-05', 'HALF_DAY', '09:00', '13:05', 'GPS', false, 0],
    ['2026-11-06', 'WFH', '09:30', '18:00', 'MANUAL', false, 0],
    ['2026-11-07', 'WEEKEND', null, null, null, false, 0],
    ['2026-11-08', 'WEEKEND', null, null, null, false, 0],
    ['2026-11-09', 'ABSENT', null, null, null, false, 0],
    ['2026-11-10', 'ON_LEAVE', null, null, null, false, 0],
    ['2026-11-11', 'PRESENT', '09:02', '16:10', 'GPS', false, 0, true, 50],
    ['2026-11-12', 'CLIENT_VISIT', '10:00', '17:40', 'GEOMARK', false, 0],
  ],
  'employee2@local.hrms': [
    ['2026-11-02', 'PRESENT', '09:00', '18:05', 'BIOMETRIC', false, 0],
    ['2026-11-03', 'PRESENT', '09:08', '18:00', 'BIOMETRIC', false, 0],
    ['2026-11-04', 'PRESENT', '09:55', '18:20', 'GPS', true, 25],
    ['2026-11-05', 'ON_DUTY', '08:40', '17:30', 'MANUAL', false, 0],
    ['2026-11-06', 'PRESENT', '09:04', '18:02', 'GPS', false, 0],
    ['2026-11-09', 'PRESENT', '09:01', '18:11', 'GPS', false, 0],
    ['2026-11-10', 'HALF_DAY', '09:10', '13:20', 'GPS', false, 0],
    ['2026-11-11', 'PRESENT', '09:06', '18:00', 'GPS', false, 0],
    ['2026-11-12', 'PRESENT', '09:03', '18:15', 'GPS', false, 0],
  ],
  'qa.engineer@local.hrms': [
    ['2026-11-02', 'ABSENT', null, null, null, false, 0],
    ['2026-11-03', 'PRESENT', '09:15', '18:05', 'GPS', false, 0],
    ['2026-11-04', 'PRESENT', '09:10', '15:40', 'GPS', false, 0, true, 80],
    ['2026-11-05', 'PRESENT', '09:00', '18:00', 'GPS', false, 0],
    ['2026-11-06', 'MISSING_PUNCH', '09:20', null, 'GPS', false, 0],
    ['2026-11-09', 'PRESENT', '09:12', '18:08', 'GPS', false, 0],
    ['2026-11-10', 'PRESENT', '09:07', '18:01', 'GPS', false, 0],
    ['2026-11-11', 'WFH', '09:40', '18:10', 'MANUAL', false, 0],
    ['2026-11-12', 'PRESENT', '09:05', '18:00', 'GPS', false, 0],
  ],
};

function punch(iso, clock) {
  if (!clock) return null;
  const [h, m] = clock.split(':').map(Number);
  return at(iso, h, m);
}

async function main() {
  const emails = Object.keys(STORIES);
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { email: true, employee: { select: { id: true, companyId: true, firstName: true, lastName: true } } },
  });
  const byEmail = new Map(users.filter(u => u.employee).map(u => [u.email, u.employee]));
  const shift = await prisma.shift.findFirst({
    where: { companyId: COMPANY, isActive: true },
    select: { id: true, name: true },
  });

  const created = [];
  const skipped = [];
  for (const [email, days] of Object.entries(STORIES)) {
    const employee = byEmail.get(email);
    if (!employee) {
      skipped.push(`${email}: no employee`);
      continue;
    }
    for (const row of days) {
      const [iso, status, inClock, outClock, method, late, lateMinutes, early, earlyMinutes] = row;
      const existing = await prisma.attendance.findFirst({
        where: { employeeId: employee.id, date: day(iso), deletedAt: null },
        select: { id: true, remarks: true },
      });
      if (existing && !(existing.remarks || '').includes(MARK)) {
        skipped.push(`${email} ${iso}: kept existing row`);
        continue;
      }
      const data = {
        employeeId: employee.id,
        date: day(iso),
        shiftId: shift?.id || null,
        status,
        checkInTime: punch(iso, inClock),
        checkOutTime: punch(iso, outClock),
        checkInMethod: method,
        checkOutMethod: outClock ? method : null,
        checkInLatitude: method ? 12.9716 : null,
        checkInLongitude: method ? 77.5946 : null,
        isLateArrival: Boolean(late),
        lateMinutes: late ? lateMinutes : null,
        isEarlyDeparture: Boolean(early),
        earlyMinutes: early ? earlyMinutes : null,
        totalWorkingMinutes: inClock && outClock ? 8 * 60 : inClock ? 0 : null,
        remarks: `${MARK}. ${employee.firstName} ${iso} is ${status}.`,
      };
      const saved = existing
        ? await prisma.attendance.update({ where: { id: existing.id }, data })
        : await prisma.attendance.create({ data });
      created.push({ attendanceId: saved.id, email, date: iso, status, action: existing ? 'updated' : 'inserted' });
    }
  }

  const rahul = byEmail.get('employee@local.hrms');
  let regularization = null;
  if (rahul) {
    const reason = `${MARK}. Forgot to punch out after the client call on 4 November.`;
    const prior = await prisma.attendanceRegularization.findFirst({
      where: { employeeId: rahul.id, date: day('2026-11-04'), reason },
    });
    regularization = prior
      ? prior
      : await prisma.attendanceRegularization.create({
          data: {
            employeeId: rahul.id,
            date: day('2026-11-04'),
            type: 'MISSED_CHECK_OUT',
            requestedCheckOut: punch('2026-11-04', '18:05'),
            reason,
            status: 'PENDING',
          },
        });
  }

  console.log(JSON.stringify({
    shift: shift || null,
    attendanceRows: created.length,
    created,
    regularizationId: regularization?.id || null,
    skipped,
  }, null, 2));
}

main()
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
