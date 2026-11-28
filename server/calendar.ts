import type {
  AgendaEvent,
  CalendarFeedSource,
  ManualCalendarEvent,
} from '../shared/types.js';

interface CachedFeed {
  events: AgendaEvent[];
  fetchedAt: number;
  error?: string;
}

const ICS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const icsCache = new Map<string, CachedFeed>();

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatTimeHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
  date: Date;
  allDay: boolean;
}

function parseIcsDate(rawVal: string, params: string): ParsedIcsDate | null {
  const val = rawVal.trim();
  const isDateOnly = /VALUE=DATE\b/i.test(params) || /^\d{8}$/.test(val);

  if (isDateOnly) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(val);
    if (!m) return null;
    return {
      date: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0),
      allDay: true,
    };
  }

  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  const isUtc = Boolean(m[7]);

  const dt = isUtc
    ? new Date(Date.UTC(year, month, day, hour, min, sec))
    : new Date(year, month, day, hour, min, sec);

  return { date: dt, allDay: false };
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

function expandOccurrences(
  start: Date,
  allDay: boolean,
  rruleStr: string | undefined,
  exdates: Set<string>,
  windowStart: Date,
  windowEnd: Date
): Date[] {
  if (!rruleStr) {
    const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    if (startDay >= windowStart && startDay <= windowEnd && !exdates.has(formatDateKey(start))) {
      return [start];
    }
    return [];
  }

  const rule = parseRRule(rruleStr);
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const countLimit = rule.COUNT ? Number(rule.COUNT) : Infinity;

  let untilDate: Date | null = null;
  if (rule.UNTIL) {
    const parsedUntil = parseIcsDate(rule.UNTIL, '');
    if (parsedUntil) untilDate = parsedUntil.date;
  }

  const effectiveEnd = untilDate && untilDate < windowEnd ? untilDate : windowEnd;
  if (start > effectiveEnd) return [];

  const byDays = rule.BYDAY
    ? rule.BYDAY.split(',')
        .map((d) => ICS_DAY_TO_JS[d.slice(-2)])
        .filter((n): n is number => typeof n === 'number')
    : null;

  const occurrences: Date[] = [];
  let cursor = new Date(start);
  let generated = 0;
  let guard = 0;

  while (cursor <= effectiveEnd && generated < countLimit && guard < 2500) {
    guard += 1;

    if (freq === 'WEEKLY' && byDays && byDays.length > 0) {
      // Check each matching weekday within the cursor's week
      const weekStart = new Date(cursor);
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      for (const dayIdx of [...byDays].sort((a, b) => a - b)) {
        const cand = new Date(weekStart);
        cand.setDate(weekStart.getDate() + dayIdx);
        cand.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), 0);
        if (cand < start || cand > effectiveEnd) continue;
        generated += 1;
        if (generated > countLimit) break;
        const candDay = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate());
        if (candDay >= windowStart && candDay <= windowEnd && !exdates.has(formatDateKey(cand))) {
          occurrences.push(cand);
        }
      }
      cursor = new Date(cursor);
      cursor.setDate(cursor.getDate() + 7 * interval);
      continue;
    }

    generated += 1;
    const cursorDay = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
    if (
      cursorDay >= windowStart &&
      cursorDay <= windowEnd &&
      !exdates.has(formatDateKey(cursor))
    ) {
      occurrences.push(new Date(cursor));
    }

    const next = new Date(cursor);
    if (freq === 'DAILY') {
      next.setDate(next.getDate() + interval);
    } else if (freq === 'WEEKLY') {
      next.setDate(next.getDate() + 7 * interval);
    } else if (freq === 'MONTHLY') {
      const targetYear = next.getFullYear() + Math.floor((next.getMonth() + interval) / 12);
      const targetMonth = (next.getMonth() + interval) % 12;
      const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
      next.setFullYear(targetYear, targetMonth, Math.min(start.getDate(), maxDay));
      if (!allDay) next.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), 0);
    } else if (freq === 'YEARLY') {
      next.setFullYear(next.getFullYear() + interval);
    } else {
      break;
    }
    cursor = next;
  }

  return occurrences;
}

function parseIcsDocument(
  icsText: string,
  feed: CalendarFeedSource,
  windowStart: Date,
  windowEnd: Date
): AgendaEvent[] {
  // RFC 5545 line unfolding: CRLF/LF followed by a single space or horizontal tab
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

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
      const parsedStart = parseIcsDate(dtStartProp.value, dtStartProp.params);
      if (!parsedStart) continue;

      const dtEndProp = getProp('DTEND');
      const parsedEnd = dtEndProp ? parseIcsDate(dtEndProp.value, dtEndProp.params) : null;
      const durationMs =
        parsedEnd && parsedEnd.date > parsedStart.date
          ? parsedEnd.date.getTime() - parsedStart.date.getTime()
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
          const parsedEx = parseIcsDate(piece, p.params);
          if (parsedEx) exdates.add(formatDateKey(parsedEx.date));
        }
      }

      const occs = expandOccurrences(
        parsedStart.date,
        parsedStart.allDay,
        rrule,
        exdates,
        windowStart,
        windowEnd
      );

      for (const occStart of occs) {
        const occEnd = durationMs > 0 ? new Date(occStart.getTime() + durationMs) : null;
        const dateKey = formatDateKey(occStart);
        events.push({
          id: `ics_${feed.id}_${uid}_${dateKey}`,
          title: summary,
          date: dateKey,
          startTime: parsedStart.allDay ? undefined : formatTimeHHMM(occStart),
          endTime:
            parsedStart.allDay || !occEnd ? undefined : formatTimeHHMM(occEnd),
          allDay: parsedStart.allDay,
          location,
          notes,
          sourceName: feed.name,
          sourceColor: feed.color || '#0284c7',
          isManual: false,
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
  windowStart: Date,
  windowEnd: Date,
  forceRefresh = false
): Promise<{ events: AgendaEvent[]; error?: string }> {
  const cached = icsCache.get(feed.id);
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
      icsCache.set(feed.id, { events: cached?.events ?? [], fetchedAt: Date.now(), error });
      return { events: cached?.events ?? [], error };
    }

    const text = await res.text();
    if (!text.includes('BEGIN:VCALENDAR')) {
      const error = 'URL did not return a valid .ics calendar file';
      icsCache.set(feed.id, { events: [], fetchedAt: Date.now(), error });
      return { events: [], error };
    }

    const events = parseIcsDocument(text, feed, windowStart, windowEnd);
    icsCache.set(feed.id, { events, fetchedAt: Date.now() });
    return { events };
  } catch {
    const error = 'Could not reach calendar URL';
    icsCache.set(feed.id, { events: cached?.events ?? [], fetchedAt: Date.now(), error });
    return { events: cached?.events ?? [], error };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getUpcomingAgendaEvents(
  feeds: CalendarFeedSource[],
  manualEvents: ManualCalendarEvent[],
  forceRefresh = false
): Promise<{ events: AgendaEvent[]; errors: Record<string, string> }> {
  const now = new Date();
  const windowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const windowEnd = new Date(windowStart);
  windowEnd.setDate(windowEnd.getDate() + 30);
  windowEnd.setHours(23, 59, 59, 999);

  const startKey = formatDateKey(windowStart);
  const endKey = formatDateKey(windowEnd);

  const enabledFeeds = feeds.filter((f) => f.enabled && f.url.trim());
  const feedResults = await Promise.all(
    enabledFeeds.map(async (f) => ({
      feed: f,
      result: await fetchIcsFeed(f, windowStart, windowEnd, forceRefresh),
    }))
  );

  const errors: Record<string, string> = {};
  const combined: AgendaEvent[] = [];

  for (const { feed, result } of feedResults) {
    if (result.error) errors[feed.id] = result.error;
    combined.push(...result.events);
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
  if (feedId) icsCache.delete(feedId);
  else icsCache.clear();
}
