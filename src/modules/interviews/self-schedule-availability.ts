export type SelfScheduleBusyInterval = {
  start: Date;
  durationMinutes: number;
};

export type SelfScheduleParticipantHours = {
  workingHours?: unknown;
  timeZone?: string | null;
};

export type SelfScheduleSlot = {
  start: string;
  end: string;
};

export type SelfScheduleAvailabilityInput = {
  now: Date;
  durationMinutes: number;
  timeZone: string;
  workingDays?: unknown;
  bufferMinutes: number;
  participants: SelfScheduleParticipantHours[];
  busy: SelfScheduleBusyInterval[];
  horizonDays?: number;
  maxSlots?: number;
};

const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const DEFAULT_START_MINUTES = 9 * 60;
const DEFAULT_END_MINUTES = 18 * 60;
const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

export function resolveTimeZone(timeZone: string | null | undefined) {
  const candidate = (timeZone || '').trim() || DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function readInterviewBufferMinutes(settings: unknown) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return 0;
  }
  const record = settings as Record<string, unknown>;
  const recruitment =
    record.recruitment && typeof record.recruitment === 'object' && !Array.isArray(record.recruitment)
      ? (record.recruitment as Record<string, unknown>)
      : undefined;
  const raw = recruitment?.interviewBufferMinutes ?? record.interviewBufferMinutes;
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : 0;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.min(Math.floor(parsed), 180);
}

function parseClockMinutes(value: unknown, fallback: number) {
  if (typeof value !== 'string') {
    return fallback;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) {
    return fallback;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return fallback;
  }
  return hours * 60 + minutes;
}

function parseWorkingWindow(workingHours: unknown) {
  if (!workingHours || typeof workingHours !== 'object' || Array.isArray(workingHours)) {
    return { startMinutes: DEFAULT_START_MINUTES, endMinutes: DEFAULT_END_MINUTES };
  }
  const record = workingHours as Record<string, unknown>;
  const startMinutes = parseClockMinutes(record.startTime, DEFAULT_START_MINUTES);
  const endMinutes = parseClockMinutes(record.endTime, DEFAULT_END_MINUTES);
  if (endMinutes <= startMinutes) {
    return { startMinutes: DEFAULT_START_MINUTES, endMinutes: DEFAULT_END_MINUTES };
  }
  return { startMinutes, endMinutes };
}

function weekendNames(workingDays: unknown) {
  if (workingDays && typeof workingDays === 'object' && !Array.isArray(workingDays)) {
    const weekends = (workingDays as { weekends?: unknown }).weekends;
    if (Array.isArray(weekends)) {
      const names = weekends
        .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
        .map(entry => entry.trim().toUpperCase());
      if (names.length > 0) {
        return new Set(names);
      }
    }
  }
  return new Set(['SATURDAY', 'SUNDAY']);
}

function zonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'long',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter(part => part.type !== 'literal')
      .map(part => [part.type, part.value])
  );
  let hour = Number(parts.hour);
  if (hour === 24) {
    hour = 0;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: String(parts.weekday || '').toUpperCase(),
  };
}

function timeZoneOffsetMs(date: Date, timeZone: string) {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - date.getTime();
}

function zonedLocalToUtcStable(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let instant = utcGuess;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const offset = timeZoneOffsetMs(new Date(instant), timeZone);
    const next = utcGuess - offset;
    if (next === instant) {
      break;
    }
    instant = next;
  }
  return new Date(instant);
}

function addCivilDays(year: number, month: number, day: number, days: number) {
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function civilWeekday(year: number, month: number, day: number) {
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function expandedBusy(busy: SelfScheduleBusyInterval[], bufferMinutes: number) {
  const bufferMs = Math.max(0, bufferMinutes) * 60 * 1000;
  return busy
    .filter(interval => interval.durationMinutes > 0 && !Number.isNaN(interval.start.getTime()))
    .map(interval => ({
      startMs: interval.start.getTime() - bufferMs,
      endMs: interval.start.getTime() + interval.durationMinutes * 60 * 1000 + bufferMs,
    }));
}

function overlaps(startMs: number, endMs: number, busy: Array<{ startMs: number; endMs: number }>) {
  return busy.some(interval => startMs < interval.endMs && endMs > interval.startMs);
}

function participantWindow(
  participant: SelfScheduleParticipantHours,
  year: number,
  month: number,
  day: number,
  fallbackTimeZone: string
) {
  const timeZone = resolveTimeZone(participant.timeZone || fallbackTimeZone);
  const window = parseWorkingWindow(participant.workingHours);
  return {
    start: zonedLocalToUtcStable(year, month, day, Math.floor(window.startMinutes / 60), window.startMinutes % 60, timeZone),
    end: zonedLocalToUtcStable(year, month, day, Math.floor(window.endMinutes / 60), window.endMinutes % 60, timeZone),
  };
}

function sharedWindow(
  participants: SelfScheduleParticipantHours[],
  year: number,
  month: number,
  day: number,
  timeZone: string
) {
  const windows = (participants.length > 0 ? participants : [{}]).map(participant =>
    participantWindow(participant, year, month, day, timeZone)
  );
  const start = new Date(Math.max(...windows.map(window => window.start.getTime())));
  const end = new Date(Math.min(...windows.map(window => window.end.getTime())));
  if (end.getTime() <= start.getTime()) {
    return null;
  }
  return { start, end };
}

export function buildSelfScheduleSlots(input: SelfScheduleAvailabilityInput): SelfScheduleSlot[] {
  const timeZone = resolveTimeZone(input.timeZone);
  const durationMinutes = Math.max(15, Math.min(input.durationMinutes || 60, 480));
  const durationMs = durationMinutes * 60 * 1000;
  const horizonDays = input.horizonDays ?? 14;
  const maxSlots = input.maxSlots ?? 40;
  const weekends = weekendNames(input.workingDays);
  const busy = expandedBusy(input.busy, input.bufferMinutes);
  const today = zonedParts(input.now, timeZone);
  const slots: SelfScheduleSlot[] = [];

  for (let offset = 0; offset < horizonDays && slots.length < maxSlots; offset += 1) {
    const civil = addCivilDays(today.year, today.month, today.day, offset);
    if (weekends.has(civilWeekday(civil.year, civil.month, civil.day))) {
      continue;
    }
    const window = sharedWindow(input.participants, civil.year, civil.month, civil.day, timeZone);
    if (!window) {
      continue;
    }
    for (
      let startMs = window.start.getTime();
      startMs + durationMs <= window.end.getTime() && slots.length < maxSlots;
      startMs += durationMs
    ) {
      if (startMs < input.now.getTime()) {
        continue;
      }
      const endMs = startMs + durationMs;
      if (overlaps(startMs, endMs, busy)) {
        continue;
      }
      slots.push({
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
      });
    }
  }

  return slots;
}

export function isListedSelfScheduleSlot(slots: SelfScheduleSlot[], scheduledAt: string) {
  const requested = new Date(scheduledAt);
  if (Number.isNaN(requested.getTime())) {
    return false;
  }
  return slots.some(slot => new Date(slot.start).getTime() === requested.getTime());
}
