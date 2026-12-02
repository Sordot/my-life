import type {
  AgendaEvent,
  CalendarFeedSource,
  HiddenCalendarEvent,
  ManualCalendarEvent,
} from '../shared/types.js';

interface CachedFeed {
  events: AgendaEvent[];
  fetchedAt: number;
  error?: string;
}

const ICS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const icsCache = new Map<string, CachedFeed>();

// Map common Windows / Outlook TZID names to IANA timezones
const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'eastern standard time': 'America/New_York',
  'us eastern standard time': 'America/Indiana/Indianapolis',
  'central standard time': 'America/Chicago',
  'central standard time (mexico)': 'America/Mexico_City',
  'mountain standard time': 'America/Denver',
  'us mountain standard time': 'America/Phoenix',
  'pacific standard time': 'America/Los_Angeles',
  'alaskan standard time': 'America/Anchorage',
  'hawaiian standard time': 'Pacific/Honolulu',
  'atlantic standard time': 'America/Halifax',
  'newfoundland standard time': 'America/St_Johns',
  'gmt standard time': 'Europe/London',
  'greenwich standard time': 'Atlantic/Reykjavik',
  'w. europe standard time': 'Europe/Berlin',
  'romance standard time': 'Europe/Paris',
  'central european standard time': 'Europe/Warsaw',
  'central europe standard time': 'Europe/Budapest',
  'e. europe standard time': 'Europe/Bucharest',
  'fle standard time': 'Europe/Kiev',
  'gtb standard time': 'Europe/Athens',
  'india standard time': 'Asia/Kolkata',
  'china standard time': 'Asia/Shanghai',
  'tokyo standard time': 'Asia/Tokyo',
  'korea standard time': 'Asia/Seoul',
  'singapore standard time': 'Asia/Singapore',
  'aus eastern standard time': 'Australia/Sydney',
  'new zealand standard time': 'Pacific/Auckland',
  'e. south america standard time': 'America/Sao_Paulo',
  utc: 'UTC',
  gmt: 'UTC',
  est: 'America/New_York',
  edt: 'America/New_York',
  cst: 'America/Chicago',
  cdt: 'America/Chicago',
  mst: 'America/Denver',
  mdt: 'America/Denver',
  pst: 'America/Los_Angeles',
  pdt: 'America/Los_Angeles',
};

export function isValidTimeZone(tz?: string): boolean {
  if (!tz || typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeIcsTimeZone(rawTzid?: string): string | undefined {
  if (!rawTzid) return undefined;
  let cleaned = rawTzid.trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return undefined;

  if (isValidTimeZone(cleaned)) return cleaned;

  const lower = cleaned.toLowerCase();
  if (WINDOWS_TO_IANA_TZ[lower]) return WINDOWS_TO_IANA_TZ[lower];

  // Handle prefixed TZIDs like /mozilla.org/20050126_1/America/New_York or /freeassociation.sourceforge.net/...
  const slashParts = cleaned.split('/').filter(Boolean);
  if (slashParts.length >= 2) {
    const lastTwo = `${slashParts[slashParts.length - 2]}/${slashParts[slashParts.length - 1]}`;
    if (isValidTimeZone(lastTwo)) return lastTwo;
  }
  if (slashParts.length >= 3) {
    const lastThree = `${slashParts[slashParts.length - 3]}/${slashParts[slashParts.length - 2]}/${slashParts[slashParts.length - 1]}`;
    if (isValidTimeZone(lastThree)) return lastThree;
  }

  return undefined;
}

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  dateKey: string; // YYYY-MM-DD
  timeHHMM: string; // HH:mm
}

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');

  const year = getNum('year');
  const month = getNum('month');
  const day = getNum('day');
  // Guard rare ICU edge where hour24 could format as 24
  const rawHour = getNum('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = getNum('minute');
  const second = getNum('second');

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeHHMM: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Returns a Date object whose local getters (getFullYear, getMonth, getDate, getHours, getMinutes)
 * reflect the current wall-clock date/time in the given IANA timezone.
 */
export function getNowInTimeZone(timeZone: string): Date {
  const p = getZonedParts(new Date(), timeZone);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/**
 * Converts a wall-clock date/time in `timeZone` to the exact UTC Date instant.
 * Runs a 2-pass offset refinement to handle Daylight Saving Time transitions cleanly.
 */
function zonedWallTimeToUtc(
  year: number,
  month1: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): Date {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const wallAsUtc = Date.UTC(year, month1 - 1, day, hour, minute, second);
  let guess = wallAsUtc;

  for (let i = 0; i < 2; i++) {
    const rendered = getZonedParts(new Date(guess), safeTz);
    const renderedAsUtc = Date.UTC(
      rendered.year,
      rendered.month - 1,
      rendered.day,
      rendered.hour,
      rendered.minute,
      rendered.second
    );
    const diff = wallAsUtc - renderedAsUtc;
    if (diff === 0) break;
    guess += diff;
  }

  return new Date(guess);
}

function formatUtcDateKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return formatUtcDateKey(new Date(Date.UTC(y, m - 1, d + days)));
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

interface ParsedIcsDate {
  allDay: boolean;
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number;
  minute: number;
  second: number;
  isUtc: boolean;
  sourceTimeZone?: string;
}

function extractTzidParam(params: string): string | undefined {
  const m = /(?:^|;)TZID=([^;]+)/i.exec(params);
  return m ? normalizeIcsTimeZone(m[1]) : undefined;
}

function parseIcsDate(
  rawVal: string,
  params: string,
  calendarDefaultTz?: string
): ParsedIcsDate | null {
  const val = rawVal.trim();
  const isDateOnly = /VALUE=DATE\b/i.test(params) || /^\d{8}$/.test(val);

  if (isDateOnly) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(val);
    if (!m) return null;
    return {
      allDay: true,
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: 0,
      minute: 0,
      second: 0,
      isUtc: false,
    };
  }

  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (!m) return null;

  const isUtc = Boolean(m[7]);
  const explicitTz = isUtc ? 'UTC' : extractTzidParam(params);

  return {
    allDay: false,
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: Number(m[6]),
    isUtc,
    sourceTimeZone: explicitTz ?? calendarDefaultTz,
  };
}

function parsedIcsToUtcDate(p: ParsedIcsDate, targetTimeZone: string): Date {
  if (p.allDay) {
    return new Date(Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0));
  }
  if (p.isUtc) {
    return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
  }
  const tz = p.sourceTimeZone || targetTimeZone;
  return zonedWallTimeToUtc(p.year, p.month, p.day, p.hour, p.minute, p.second, tz);
}

function parseRRule(rule: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of rule.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) map[k.trim().toUpperCase()] = v.trim().toUpperCase();
  }
  return map;
}

const ICS_DAY_TO_JS: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

interface ExpandedOccurrence {
  dateKey: string; // YYYY-MM-DD in targetTimeZone (or literal date for all-day)
  utcStart: Date;
}

function expandOccurrences(
  start: ParsedIcsDate,
  rruleStr: string | undefined,
  exdates: Set<string>,
  windowStartKey: string,
  windowEndKey: string,
  targetTimeZone: string
): ExpandedOccurrence[] {
  // Helper to materialize a wall-clock occurrence on (y, m1, d) in the event's original TZ,
  // then map it to the user's targetTimeZone.
  const materialize = (y: number, m1: number, d: number): ExpandedOccurrence | null => {
    const rawDateKey = `${y}-${String(m1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (exdates.has(rawDateKey)) return null;

    if (start.allDay) {
      if (rawDateKey < windowStartKey || rawDateKey > windowEndKey) return null;
      return {
        dateKey: rawDateKey,
        utcStart: new Date(Date.UTC(y, m1 - 1, d, 0, 0, 0)),
      };
    }

    const utcStart = parsedIcsToUtcDate({ ...start, year: y, month: m1, day: d }, targetTimeZone);
    const zoned = getZonedParts(utcStart, targetTimeZone);
    if (exdates.has(zoned.dateKey)) return null;
    if (zoned.dateKey < windowStartKey || zoned.dateKey > windowEndKey) return null;
    return { dateKey: zoned.dateKey, utcStart };
  };

  if (!rruleStr) {
    const single = materialize(start.year, start.month, start.day);
    return single ? [single] : [];
  }

  const rule = parseRRule(rruleStr);
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const countLimit = rule.COUNT ? Number(rule.COUNT) : Infinity;

  // Pad window end by +1 day for UTC/TZ boundary crossings, then filter precisely via targetTimeZone
  const paddedEndKey = addDaysToDateKey(windowEndKey, 1);
  const [peY, peM, peD] = paddedEndKey.split('-').map(Number);
  let effectiveEndMs = Date.UTC(peY, peM - 1, peD, 23, 59, 59);

  if (rule.UNTIL) {
    const parsedUntil = parseIcsDate(rule.UNTIL, '');
    if (parsedUntil) {
      const untilDate = parsedIcsToUtcDate(parsedUntil, targetTimeZone);
      const untilMs = parsedUntil.allDay
        ? Date.UTC(parsedUntil.year, parsedUntil.month - 1, parsedUntil.day, 23, 59, 59)
        : untilDate.getTime();
      if (untilMs < effectiveEndMs) effectiveEndMs = untilMs;
    }
  }

  const startUtcMs = parsedIcsToUtcDate(start, targetTimeZone).getTime();
  if (startUtcMs > effectiveEndMs) return [];

  const byDays = rule.BYDAY
    ? rule.BYDAY.split(',')
        .map((d) => ICS_DAY_TO_JS[d.slice(-2)])
        .filter((n): n is number => typeof n === 'number')
    : null;

  const occurrences: ExpandedOccurrence[] = [];
  let curY = start.year;
  let curM = start.month;
  let curD = start.day;
  let generated = 0;
  let guard = 0;

  while (generated < countLimit && guard < 2500) {
    guard += 1;
    const cursorUtcDay = new Date(Date.UTC(curY, curM - 1, curD));
    if (cursorUtcDay.getTime() > effectiveEndMs + 24 * 60 * 60 * 1000) break;

    if (freq === 'WEEKLY' && byDays && byDays.length > 0) {
      const weekStartDay = new Date(cursorUtcDay);
      weekStartDay.setUTCDate(weekStartDay.getUTCDate() - weekStartDay.getUTCDay());
      for (const dayIdx of [...byDays].sort((a, b) => a - b)) {
        const candDay = new Date(weekStartDay);
        candDay.setUTCDate(weekStartDay.getUTCDate() + dayIdx);
        const candY = candDay.getUTCFullYear();
        const candM = candDay.getUTCMonth() + 1;
        const candD = candDay.getUTCDate();

        const candMs = parsedIcsToUtcDate(
          { ...start, year: candY, month: candM, day: candD },
          targetTimeZone
        ).getTime();
        if (candMs < startUtcMs || candMs > effectiveEndMs) continue;

        generated += 1;
        if (generated > countLimit) break;
        const mat = materialize(candY, candM, candD);
        if (mat) occurrences.push(mat);
      }

      const nextWeek = new Date(Date.UTC(curY, curM - 1, curD + 7 * interval));
      curY = nextWeek.getUTCFullYear();
      curM = nextWeek.getUTCMonth() + 1;
      curD = nextWeek.getUTCDate();
      continue;
    }

    const curMs = parsedIcsToUtcDate(
      { ...start, year: curY, month: curM, day: curD },
      targetTimeZone
    ).getTime();
    if (curMs > effectiveEndMs) break;

    generated += 1;
    const mat = materialize(curY, curM, curD);
    if (mat) occurrences.push(mat);

    if (freq === 'DAILY') {
      const next = new Date(Date.UTC(curY, curM - 1, curD + interval));
      curY = next.getUTCFullYear();
      curM = next.getUTCMonth() + 1;
      curD = next.getUTCDate();
    } else if (freq === 'WEEKLY') {
      const next = new Date(Date.UTC(curY, curM - 1, curD + 7 * interval));
      curY = next.getUTCFullYear();
      curM = next.getUTCMonth() + 1;
      curD = next.getUTCDate();
    } else if (freq === 'MONTHLY') {
      const totalMonths = curM - 1 + interval;
      const targetYear = curY + Math.floor(totalMonths / 12);
      const targetMonth = (totalMonths % 12) + 1;
      const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      curY = targetYear;
      curM = targetMonth;
      curD = Math.min(start.day, maxDay);
    } else if (freq === 'YEARLY') {
      const targetYear = curY + interval;
      const maxDay = new Date(Date.UTC(targetYear, start.month, 0)).getUTCDate();
      curY = targetYear;
      curM = start.month;
      curD = Math.min(start.day, maxDay);
    } else {
      break;
    }
  }

  return occurrences;
}

function parseIcsDocument(
  icsText: string,
  feed: CalendarFeedSource,
  windowStartKey: string,
  windowEndKey: string,
  targetTimeZone: string
): AgendaEvent[] {
  // RFC 5545 line unfolding: CRLF/LF followed by a single space or horizontal tab
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  // Detect optional calendar-level default timezone (e.g. Google/iCloud X-WR-TIMEZONE)
  let calendarDefaultTz: string | undefined;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') break;
    if (/^X-WR-TIMEZONE[;:]/i.test(line)) {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        calendarDefaultTz = normalizeIcsTimeZone(line.slice(colonIdx + 1));
      }
    }
  }

  const events: AgendaEvent[] = [];
  let inEvent = false;
  let props: Array<{ name: string; params: string; value: string }> = [];

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      props = [];
      continue;
    }
    if (line === 'END:VEVENT') {
      inEvent = false;
      const getProp = (key: string) => props.find((p) => p.name === key);
      const uid = getProp('UID')?.value || `${feed.id}_${events.length}`;
      const summary = unescapeIcsText(getProp('SUMMARY')?.value || 'Untitled Event');
      const status = getProp('STATUS')?.value?.toUpperCase();
      if (status === 'CANCELLED') continue;

      const dtStartProp = getProp('DTSTART');
      if (!dtStartProp) continue;
      const parsedStart = parseIcsDate(dtStartProp.value, dtStartProp.params, calendarDefaultTz);
      if (!parsedStart) continue;

      const dtEndProp = getProp('DTEND');
      const parsedEnd = dtEndProp
        ? parseIcsDate(dtEndProp.value, dtEndProp.params, calendarDefaultTz)
        : null;

      const startInstant = parsedIcsToUtcDate(parsedStart, targetTimeZone);
      const endInstant = parsedEnd ? parsedIcsToUtcDate(parsedEnd, targetTimeZone) : null;
      const durationMs =
        endInstant && endInstant.getTime() > startInstant.getTime()
          ? endInstant.getTime() - startInstant.getTime()
          : 0;

      const rrule = getProp('RRULE')?.value;
      const location = getProp('LOCATION')?.value
        ? unescapeIcsText(getProp('LOCATION')!.value)
        : undefined;
      const notes = getProp('DESCRIPTION')?.value
        ? unescapeIcsText(getProp('DESCRIPTION')!.value).slice(0, 240)
        : undefined;

      const exdates = new Set<string>();
      for (const p of props.filter((pr) => pr.name === 'EXDATE')) {
        for (const piece of p.value.split(',')) {
          const parsedEx = parseIcsDate(piece, p.params, calendarDefaultTz);
          if (parsedEx) {
            if (parsedEx.allDay) {
              exdates.add(
                `${parsedEx.year}-${String(parsedEx.month).padStart(2, '0')}-${String(
                  parsedEx.day
                ).padStart(2, '0')}`
              );
            } else {
              const exUtc = parsedIcsToUtcDate(parsedEx, targetTimeZone);
              exdates.add(getZonedParts(exUtc, targetTimeZone).dateKey);
              exdates.add(
                `${parsedEx.year}-${String(parsedEx.month).padStart(2, '0')}-${String(
                  parsedEx.day
                ).padStart(2, '0')}`
              );
            }
          }
        }
      }

      const occs = expandOccurrences(
        parsedStart,
        rrule,
        exdates,
        windowStartKey,
        windowEndKey,
        targetTimeZone
      );

      const seriesKey = `ics_${feed.id}_${uid}`;
      const isRecurring = Boolean(rrule);

      for (const occ of occs) {
        const occEnd = durationMs > 0 ? new Date(occ.utcStart.getTime() + durationMs) : null;
        const startZoned = parsedStart.allDay ? null : getZonedParts(occ.utcStart, targetTimeZone);
        const endZoned =
          parsedStart.allDay || !occEnd ? null : getZonedParts(occEnd, targetTimeZone);

        events.push({
          id: `${seriesKey}_${occ.dateKey}`,
          title: summary,
          date: occ.dateKey,
          startTime: startZoned?.timeHHMM,
          endTime: endZoned?.timeHHMM,
          allDay: parsedStart.allDay,
          location,
          notes,
          sourceName: feed.name,
          sourceColor: feed.color || '#0284c7',
          isManual: false,
          seriesKey,
          isRecurring,
        });
      }
      continue;
    }

    if (!inEvent) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const left = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = left.indexOf(';');
    const name = (semiIdx >= 0 ? left.slice(0, semiIdx) : left).trim().toUpperCase();
    const params = semiIdx >= 0 ? left.slice(semiIdx + 1) : '';
    props.push({ name, params, value });
  }

  return events;
}

async function fetchIcsFeed(
  feed: CalendarFeedSource,
  windowStartKey: string,
  windowEndKey: string,
  targetTimeZone: string,
  forceRefresh = false
): Promise<{ events: AgendaEvent[]; error?: string }> {
  const cacheKey = `${feed.id}::${targetTimeZone}::${windowStartKey}`;
  const cached = icsCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < ICS_CACHE_TTL_MS) {
    return { events: cached.events, error: cached.error };
  }

  // Convert webcal:// to https:// automatically
  const normalizedUrl = feed.url.trim().replace(/^webcal:\/\//i, 'https://');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(normalizedUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'MyLifeDashboard/1.0',
        Accept: 'text/calendar, text/plain, */*',
      },
    });
    if (!res.ok) {
      const error = `HTTP ${res.status} fetching calendar feed`;
      icsCache.set(cacheKey, { events: cached?.events ?? [], fetchedAt: Date.now(), error });
      return { events: cached?.events ?? [], error };
    }

    const text = await res.text();
    if (!text.includes('BEGIN:VCALENDAR')) {
      const error = 'URL did not return a valid .ics calendar file';
      icsCache.set(cacheKey, { events: [], fetchedAt: Date.now(), error });
      return { events: [], error };
    }

    const events = parseIcsDocument(text, feed, windowStartKey, windowEndKey, targetTimeZone);
    icsCache.set(cacheKey, { events, fetchedAt: Date.now() });
    return { events };
  } catch {
    const error = 'Could not reach calendar URL';
    icsCache.set(cacheKey, { events: cached?.events ?? [], fetchedAt: Date.now(), error });
    return { events: cached?.events ?? [], error };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getUpcomingAgendaEvents(
  feeds: CalendarFeedSource[],
  manualEvents: ManualCalendarEvent[],
  forceRefresh = false,
  hiddenEvents: HiddenCalendarEvent[] = [],
  timeZone?: string
): Promise<{ events: AgendaEvent[]; errors: Record<string, string> }> {
  const targetTimeZone =
    timeZone && isValidTimeZone(timeZone)
      ? timeZone
      : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const startKey = getZonedParts(new Date(), targetTimeZone).dateKey;
  const endKey = addDaysToDateKey(startKey, 30);

  const hiddenOccurrenceIds = new Set(
    hiddenEvents.filter((h) => h.scope === 'occurrence').map((h) => h.id)
  );
  const hiddenSeriesKeys = new Set(
    hiddenEvents.filter((h) => h.scope === 'series').map((h) => h.id)
  );

  const enabledFeeds = feeds.filter((f) => f.enabled && f.url.trim());
  const feedResults = await Promise.all(
    enabledFeeds.map(async (f) => ({
      feed: f,
      result: await fetchIcsFeed(f, startKey, endKey, targetTimeZone, forceRefresh),
    }))
  );

  const errors: Record<string, string> = {};
  const combined: AgendaEvent[] = [];

  for (const { feed, result } of feedResults) {
    if (result.error) errors[feed.id] = result.error;
    for (const ev of result.events) {
      if (hiddenOccurrenceIds.has(ev.id)) continue;
      if (ev.seriesKey && hiddenSeriesKeys.has(ev.seriesKey)) continue;
      combined.push(ev);
    }
  }

  for (const ev of manualEvents) {
    if (ev.date < startKey || ev.date > endKey) continue;
    combined.push({
      id: ev.id,
      title: ev.title,
      date: ev.date,
      startTime: ev.startTime,
      endTime: ev.endTime,
      allDay: !ev.startTime,
      location: ev.location,
      notes: ev.notes,
      sourceName: 'Personal',
      sourceColor: '#22b14c',
      isManual: true,
    });
  }

  combined.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return (a.startTime ?? '').localeCompare(b.startTime ?? '');
  });

  return { events: combined, errors };
}

export function clearCalendarFeedCache(feedId?: string): void {
  if (!feedId) {
    icsCache.clear();
    return;
  }
  const prefix = `${feedId}::`;
  for (const key of icsCache.keys()) {
    if (key.startsWith(prefix)) icsCache.delete(key);
  }
}
