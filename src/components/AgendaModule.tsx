import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckSquare,
  Clock,
  CreditCard,
  Edit3,
  EyeOff,
  Info,
  Link2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  AgendaEvent,
  CalendarFeedSource,
  HiddenCalendarEvent,
  ModuleTarget,
  SubscriptionItem,
  TodoItem,
  UpkeepItem,
} from '../../shared/types';
import { formatCurrency } from '../utils/format';

interface AgendaModuleProps {
  events: AgendaEvent[];
  feeds: CalendarFeedSource[];
  feedErrors: Record<string, string>;
  hiddenEvents: HiddenCalendarEvent[];
  todos: TodoItem[];
  subscriptions: SubscriptionItem[];
  upkeepItems: UpkeepItem[];
  onNavigateModule: (target: ModuleTarget) => void;
  onAddFeed: (payload: { name: string; url: string; color?: string }) => Promise<boolean | void>;
  onToggleFeed: (id: string, enabled: boolean) => Promise<void>;
  onDeleteFeed: (id: string) => Promise<void>;
  onRefreshFeeds: () => Promise<void>;
  onAddEvent: (payload: {
    title: string;
    date: string;
    startTime?: string;
    endTime?: string;
    location?: string;
    notes?: string;
  }) => Promise<boolean | void>;
  onUpdateEvent: (id: string, payload: Record<string, unknown>) => Promise<boolean | void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onHideSyncedEvent: (payload: {
    id: string;
    scope?: 'occurrence' | 'series';
    title: string;
    date?: string;
    sourceName?: string;
  }) => Promise<void>;
  onRestoreHiddenEvent: (payload: { id?: string; all?: boolean }) => Promise<void>;
}

const FEED_COLORS = ['#0284c7', '#22b14c', '#7c3aed', '#d97706', '#e11d48', '#0d9488'];

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getTodayYyyyMmDd(): string {
  return formatDateKey(new Date());
}

function formatTime12h(hhmm?: string): string {
  if (!hhmm) return 'All day';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function formatDayHeading(yyyyMmDd: string): { label: string; isToday: boolean } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!m) return { label: yyyyMmDd, isToday: false };
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  const formatted = target.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
  if (diff === 0) return { label: `Today · ${formatted}`, isToday: true };
  if (diff === 1) return { label: `Tomorrow · ${formatted}`, isToday: false };
  return { label: formatted, isToday: false };
}

function getBillDatesInRange(billingDay: number, start: Date, end: Date): string[] {
  const results: string[] = [];
  // Check current month and next two months to cover any 30-day window
  for (let offset = 0; offset <= 2; offset++) {
    const year = start.getFullYear() + Math.floor((start.getMonth() + offset) / 12);
    const monthIdx = (start.getMonth() + offset) % 12;
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const clamped = Math.min(Math.max(1, billingDay), daysInMonth);
    const candidate = new Date(year, monthIdx, clamped);
    if (candidate >= start && candidate <= end) {
      results.push(formatDateKey(candidate));
    }
  }
  return results;
}

function formatCompactUrlLabel(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./i, '');
    const path = u.pathname === '/' ? '' : u.pathname;
    const compact = `${host}${path}`;
    return compact.length > 34 ? `${compact.slice(0, 31)}…` : compact;
  } catch {
    return rawUrl.length > 34 ? `${rawUrl.slice(0, 31)}…` : rawUrl;
  }
}

function renderTextWithCompactUrls(text: string) {
  const urlRegex = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gi;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="agenda-inline-url"
          title={part}
        >
          {formatCompactUrlLabel(part)}
        </a>
      );
    }
    return part;
  });
}

function formatBillCostShort(sub: SubscriptionItem): string {
  if (sub.kind === 'utility' && sub.costMode === 'range') {
    return `est. ${formatCurrency(sub.minAmount ?? 0, 0)}–${formatCurrency(
      sub.maxAmount ?? sub.minAmount ?? 0,
      0
    )}`;
  }
  if (sub.kind === 'utility') return `~${formatCurrency(sub.amount ?? 0, 0)}`;
  return formatCurrency(sub.amount ?? 0);
}

interface UnifiedAgendaRow {
  id: string;
  kind: 'event' | 'todo' | 'bill' | 'upkeep';
  date: string;
  sortTime: string;
  title: string;
  timeLabel: string;
  rawStartTime?: string;
  rawEndTime?: string;
  subText?: string;
  location?: string;
  sourceLabel: string;
  color: string;
  isManualEvent?: boolean;
  seriesKey?: string;
  isRecurring?: boolean;
  isHighPriority?: boolean;
  moduleTarget?: ModuleTarget;
}

interface OverlayPrefs {
  tasks: boolean;
  bills: boolean;
  upkeep: boolean;
}

function loadOverlayPrefs(): OverlayPrefs {
  try {
    const raw = localStorage.getItem('my-life-agenda-overlays');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OverlayPrefs>;
      return {
        tasks: Boolean(parsed.tasks),
        bills: Boolean(parsed.bills),
        upkeep: Boolean(parsed.upkeep),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { tasks: true, bills: true, upkeep: true };
}

export function AgendaModule({
  events,
  feeds,
  feedErrors,
  hiddenEvents,
  todos,
  subscriptions,
  upkeepItems,
  onNavigateModule,
  onAddFeed,
  onToggleFeed,
  onDeleteFeed,
  onRefreshFeeds,
  onAddEvent,
  onUpdateEvent,
  onDeleteEvent,
  onHideSyncedEvent,
  onRestoreHiddenEvent,
}: AgendaModuleProps) {
  const [rangeDays, setRangeDays] = useState<14 | 30>(14);
  const [overlays, setOverlays] = useState<OverlayPrefs>(loadOverlayPrefs);
  const [showEventForm, setShowEventForm] = useState(false);
  const [showFeedsPanel, setShowFeedsPanel] = useState(false);
  const [showHiddenPanel, setShowHiddenPanel] = useState(false);
  const [confirmSeriesRowId, setConfirmSeriesRowId] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [showIcsHelp, setShowIcsHelp] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Manual event form
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState(getTodayYyyyMmDd());
  const [evStart, setEvStart] = useState('');
  const [evEnd, setEvEnd] = useState('');
  const [evLocation, setEvLocation] = useState('');
  const [evNotes, setEvNotes] = useState('');

  // ICS feed form
  const [feedName, setFeedName] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [feedColor, setFeedColor] = useState(FEED_COLORS[0]);

  useEffect(() => {
    try {
      localStorage.setItem('my-life-agenda-overlays', JSON.stringify(overlays));
    } catch {
      // ignore storage errors
    }
  }, [overlays]);

  const browserTimeZone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return undefined;
    }
  })();

  const now = new Date();
  const windowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const windowEnd = new Date(windowStart);
  windowEnd.setDate(windowEnd.getDate() + rangeDays);
  const startKey = formatDateKey(windowStart);
  const endKey = formatDateKey(windowEnd);

  // Build unified timeline rows
  const rows: UnifiedAgendaRow[] = [];

  for (const ev of events) {
    if (ev.date < startKey || ev.date > endKey) continue;
    rows.push({
      id: ev.id,
      kind: 'event',
      date: ev.date,
      sortTime: ev.allDay ? '00:00' : ev.startTime ?? '00:00',
      title: ev.title,
      timeLabel: ev.allDay
        ? 'All day'
        : ev.endTime
          ? `${formatTime12h(ev.startTime)} – ${formatTime12h(ev.endTime)}`
          : formatTime12h(ev.startTime),
      rawStartTime: ev.startTime,
      rawEndTime: ev.endTime,
      location: ev.location,
      subText: ev.notes,
      sourceLabel: ev.sourceName,
      color: ev.sourceColor,
      isManualEvent: ev.isManual,
      seriesKey: ev.seriesKey,
      isRecurring: ev.isRecurring,
    });
  }

  if (overlays.tasks) {
    for (const todo of todos) {
      if (todo.completed || !todo.dueDate) continue;
      if (todo.dueDate < startKey || todo.dueDate > endKey) continue;
      rows.push({
        id: `ov_todo_${todo.id}`,
        kind: 'todo',
        date: todo.dueDate,
        sortTime: '23:50',
        title: todo.title,
        timeLabel: 'Task due',
        subText: todo.recurrence && todo.recurrence !== 'none' ? `Repeats ${todo.recurrence}` : undefined,
        sourceLabel: 'To-Do',
        color: '#f59e0b',
        isHighPriority: todo.priority === 'high',
        moduleTarget: 'todos',
      });
    }
  }

  if (overlays.bills) {
    for (const sub of subscriptions) {
      if (!sub.active || !sub.billingDay) continue;
      const dates = getBillDatesInRange(sub.billingDay, windowStart, windowEnd);
      for (const dateKey of dates) {
        const monthKey = dateKey.slice(0, 7);
        const alreadyPaid = sub.lastPaidMonth === monthKey;
        rows.push({
          id: `ov_bill_${sub.id}_${dateKey}`,
          kind: 'bill',
          date: dateKey,
          sortTime: '23:55',
          title: `${sub.name}${alreadyPaid ? ' (Paid)' : ''}`,
          timeLabel: formatBillCostShort(sub),
          subText: `${sub.category} · ${sub.kind === 'utility' ? 'Utility' : 'Subscription'}`,
          sourceLabel: 'Bills',
          color: '#0ea5e9',
          moduleTarget: 'subscriptions',
        });
      }
    }
  }

  if (overlays.upkeep) {
    for (const u of upkeepItems) {
      if (!u.nextDueDate) continue;
      if (u.nextDueDate < startKey || u.nextDueDate > endKey) continue;
      rows.push({
        id: `ov_upk_${u.id}`,
        kind: 'upkeep',
        date: u.nextDueDate,
        sortTime: '23:56',
        title: u.name,
        timeLabel: 'Upkeep due',
        subText: `${u.category}${u.provider ? ` · ${u.provider}` : ''}`,
        sourceLabel: 'Upkeep',
        color: '#22b14c',
        moduleTarget: 'upkeep',
      });
    }
  }

  rows.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    return a.sortTime.localeCompare(b.sortTime);
  });

  const todayCount = rows.filter((r) => r.date === startKey).length;

  const grouped = new Map<string, UnifiedAgendaRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.date) ?? [];
    list.push(row);
    grouped.set(row.date, list);
  }
  const dayEntries = Array.from(grouped.entries()).sort(([a], [b]) => a.localeCompare(b));

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim() || !evDate || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAddEvent({
        title: evTitle.trim(),
        date: evDate,
        startTime: evStart || undefined,
        endTime: evEnd || undefined,
        location: evLocation.trim() || undefined,
        notes: evNotes.trim() || undefined,
      });
      if (ok !== false) {
        setEvTitle('');
        setEvStart('');
        setEvEnd('');
        setEvLocation('');
        setEvNotes('');
        setShowEventForm(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const withBusyRow = async (id: string, fn: () => Promise<unknown>) => {
    if (busyRowId === id) return;
    setBusyRowId(id);
    try {
      await fn();
    } finally {
      setBusyRowId((prev) => (prev === id ? null : prev));
    }
  };

  const startEditEvent = (row: UnifiedAgendaRow) => {
    setEditingEventId(row.id);
    setEditTitle(row.title);
    setEditDate(row.date);
    setEditStart(row.rawStartTime ?? '');
    setEditEnd(row.rawEndTime ?? '');
    setEditLocation(row.location ?? '');
    setEditNotes(row.subText ?? '');
  };

  const handleSaveEditEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEventId || !editTitle.trim() || !editDate || savingEdit) return;
    setSavingEdit(true);
    try {
      const ok = await onUpdateEvent(editingEventId, {
        title: editTitle.trim(),
        date: editDate,
        startTime: editStart || null,
        endTime: editEnd || null,
        location: editLocation.trim(),
        notes: editNotes.trim(),
      });
      if (ok !== false) {
        setEditingEventId(null);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedName.trim() || !feedUrl.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAddFeed({
        name: feedName.trim(),
        url: feedUrl.trim(),
        color: feedColor,
      });
      if (ok !== false) {
        setFeedName('');
        setFeedUrl('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshFeeds();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <Calendar size={18} />
          </div>
          <div>
            <h2 className="section-title">Agenda &amp; Schedule</h2>
            <div className="section-subtitle">
              Next {rangeDays} days · {todayCount} {todayCount === 1 ? 'item' : 'items'} today ·{' '}
              {feeds.filter((f) => f.enabled).length} synced{' '}
              {feeds.filter((f) => f.enabled).length === 1 ? 'calendar' : 'calendars'}
              {browserTimeZone ? ` · ${browserTimeZone}` : ''}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {feeds.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
              Sync
            </button>
          )}
          {hiddenEvents.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowHiddenPanel((v) => !v)}
              title="View or restore synced events removed locally from your agenda"
            >
              <EyeOff size={13} />
              Hidden ({hiddenEvents.length})
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowFeedsPanel((v) => !v)}
          >
            <Link2 size={13} />
            {showFeedsPanel ? 'Hide Feeds' : `Calendar Feeds (${feeds.length})`}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowEventForm((v) => !v)}
          >
            <Plus size={14} />
            {showEventForm ? 'Close' : 'Add Event'}
          </button>
        </div>
      </div>

      {/* Unified Overlays & Lookahead Switcher */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div className="filter-row">
          <span className="weather-section-label" style={{ marginRight: 2 }}>
            Overlays:
          </span>
          <button
            type="button"
            className={`filter-chip ${overlays.tasks ? 'active' : ''}`}
            onClick={() => setOverlays((o) => ({ ...o, tasks: !o.tasks }))}
          >
            + Due Tasks
          </button>
          <button
            type="button"
            className={`filter-chip ${overlays.bills ? 'active' : ''}`}
            onClick={() => setOverlays((o) => ({ ...o, bills: !o.bills }))}
          >
            + Upcoming Bills
          </button>
          <button
            type="button"
            className={`filter-chip ${overlays.upkeep ? 'active' : ''}`}
            onClick={() => setOverlays((o) => ({ ...o, upkeep: !o.upkeep }))}
          >
            + Upkeep
          </button>
        </div>

        <div className="segmented" aria-label="Agenda lookahead range">
          <button
            type="button"
            className={rangeDays === 14 ? 'active' : ''}
            onClick={() => setRangeDays(14)}
          >
            14 Days
          </button>
          <button
            type="button"
            className={rangeDays === 30 ? 'active' : ''}
            onClick={() => setRangeDays(30)}
          >
            30 Days
          </button>
        </div>
      </div>

      {/* Add Manual Event Form */}
      {showEventForm && (
        <form className="form-panel" onSubmit={handleAddEvent}>
          <strong style={{ fontSize: '0.88rem' }}>Add Quick Event</strong>
          <div className="form-grid">
            <div className="field">
              <label>Event Title *</label>
              <input
                className="input"
                placeholder="e.g. Haircut, Dentist, Dinner with Alex"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Date *</label>
              <input
                className="input"
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Start Time (optional)</label>
              <input
                className="input"
                type="time"
                value={evStart}
                onChange={(e) => setEvStart(e.target.value)}
              />
            </div>
            <div className="field">
              <label>End Time (optional)</label>
              <input
                className="input"
                type="time"
                value={evEnd}
                onChange={(e) => setEvEnd(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Location</label>
              <input
                className="input"
                placeholder="Optional"
                value={evLocation}
                onChange={(e) => setEvLocation(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Notes</label>
              <input
                className="input"
                placeholder="Optional"
                value={evNotes}
                onChange={(e) => setEvNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowEventForm(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save Event'}
            </button>
          </div>
        </form>
      )}

      {/* ICS Calendar Feeds Manager */}
      {showFeedsPanel && (
        <div className="form-panel">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <strong style={{ fontSize: '0.88rem' }}>Synced Calendar Feeds (.ics / iCal)</strong>
            <button
              type="button"
              className="feed-link"
              onClick={() => setShowIcsHelp((v) => !v)}
            >
              <Info size={13} />
              {showIcsHelp
                ? 'Hide Google Calendar instructions'
                : 'How to find your Google Calendar .ics URL'}
            </button>
          </div>

          {showIcsHelp && (
            <div className="splc-citation-text" style={{ fontSize: '0.78rem' }}>
              In <strong>Google Calendar</strong> on desktop: click the gear icon →{' '}
              <strong>Settings</strong> → select your calendar on the left → scroll to{' '}
              <strong>Integrate calendar</strong> → copy the{' '}
              <strong>Secret address in iCal format</strong> (ends in <code>.ics</code>) and paste
              it below. Works with Apple iCloud &amp; Outlook <code>.ics</code> /{' '}
              <code>webcal://</code> URLs too.
            </div>
          )}

          <form className="quick-add-row" style={{ alignItems: 'center' }} onSubmit={handleAddFeed}>
            <input
              className="input"
              style={{ width: 165 }}
              placeholder="Label (e.g. Personal)"
              value={feedName}
              onChange={(e) => setFeedName(e.target.value)}
              required
            />
            <input
              className="input grow"
              placeholder="Paste https://... or webcal://... .ics URL"
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              required
            />
            <div style={{ display: 'flex', gap: 5 }}>
              {FEED_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFeedColor(c)}
                  aria-label={`Select color ${c}`}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 999,
                    background: c,
                    border:
                      feedColor === c ? '2px solid var(--text-primary)' : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              Connect Feed
            </button>
          </form>

          {feeds.length > 0 && (
            <div className="item-list">
              {feeds.map((feed) => (
                <div key={feed.id} className="item-row">
                  <input
                    type="checkbox"
                    checked={feed.enabled}
                    onChange={(e) => void onToggleFeed(feed.id, e.target.checked)}
                    aria-label={`Toggle ${feed.name}`}
                  />
                  <span className="store-dot" style={{ background: feed.color }} />
                  <div className="item-main">
                    <span className="item-title">{feed.name}</span>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        color: feedErrors[feed.id] ? 'var(--negative)' : 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {feedErrors[feed.id] ? (
                        <>
                          <AlertCircle size={11} style={{ verticalAlign: 'middle' }} />{' '}
                          {feedErrors[feed.id]}
                        </>
                      ) : (
                        feed.url
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-danger-ghost"
                    onClick={() => void onDeleteFeed(feed.id)}
                    title="Remove calendar feed"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Locally Hidden Synced Events Manager */}
      {showHiddenPanel && hiddenEvents.length > 0 && (
        <div className="form-panel">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <strong style={{ fontSize: '0.88rem' }}>
                Hidden Synced Events ({hiddenEvents.length})
              </strong>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
                Removed from My Life only — never writes back to your external calendar.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void onRestoreHiddenEvent({ all: true });
                setShowHiddenPanel(false);
              }}
            >
              <RotateCcw size={12} /> Restore All
            </button>
          </div>

          <div className="item-list">
            {hiddenEvents.map((h) => (
              <div key={`${h.scope}_${h.id}`} className="item-row">
                <div className="item-main">
                  <span className="item-title" style={{ fontWeight: 600 }}>
                    {h.title}
                  </span>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    {h.scope === 'series' ? 'All repeating dates' : h.date || 'Single occurrence'}
                    {h.sourceName ? ` · ${h.sourceName}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '4px 10px', fontSize: '0.73rem' }}
                  onClick={() => void onRestoreHiddenEvent({ id: h.id })}
                >
                  <RotateCcw size={12} /> Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unified Next 14 / 30 Days Timeline */}
      {dayEntries.length === 0 ? (
        <div className="empty-calm">
          <Calendar size={24} style={{ color: 'var(--accent-aqua)' }} />
          <div style={{ fontWeight: 600 }}>Nothing scheduled in the next {rangeDays} days</div>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', maxWidth: 480 }}>
            Add a quick event, connect your Google / Apple Calendar via{' '}
            <strong>Calendar Feeds</strong>, or toggle the Tasks / Bills / Upkeep overlays above.
          </div>
        </div>
      ) : (
        <div className="agenda-days">
          {dayEntries.map(([dateKey, dayRows]) => {
            const heading = formatDayHeading(dateKey);
            return (
              <div key={dateKey} className="agenda-day-group">
                <div className={`agenda-day-label ${heading.isToday ? 'today' : ''}`}>
                  {heading.label}
                </div>
                <div className="item-list">
                  {dayRows.map((row) => {
                    const RowIcon =
                      row.kind === 'todo'
                        ? CheckSquare
                        : row.kind === 'bill'
                          ? CreditCard
                          : row.kind === 'upkeep'
                            ? Wrench
                            : Clock;

                    const badgeTone =
                      row.kind === 'todo'
                        ? 'badge-attention'
                        : row.kind === 'bill'
                          ? 'badge-aqua'
                          : row.kind === 'upkeep'
                            ? 'badge-eco'
                            : 'badge-neutral';

                    const isBusy = busyRowId === row.id;
                    const isEditing = editingEventId === row.id && row.isManualEvent;

                    if (isEditing) {
                      return (
                        <form
                          key={row.id}
                          className="inline-edit-panel"
                          onSubmit={handleSaveEditEvent}
                        >
                          <div className="inline-edit-grid">
                            <div className="field" style={{ gridColumn: '1 / -1' }}>
                              <label>Event Title *</label>
                              <input
                                className="input"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                autoFocus
                                required
                              />
                            </div>
                            <div className="field">
                              <label>Date *</label>
                              <input
                                className="input"
                                type="date"
                                value={editDate}
                                onChange={(e) => setEditDate(e.target.value)}
                                required
                              />
                            </div>
                            <div className="field">
                              <label>Start Time</label>
                              <input
                                className="input"
                                type="time"
                                value={editStart}
                                onChange={(e) => setEditStart(e.target.value)}
                              />
                            </div>
                            <div className="field">
                              <label>End Time</label>
                              <input
                                className="input"
                                type="time"
                                value={editEnd}
                                onChange={(e) => setEditEnd(e.target.value)}
                              />
                            </div>
                            <div className="field">
                              <label>Location</label>
                              <input
                                className="input"
                                placeholder="Optional"
                                value={editLocation}
                                onChange={(e) => setEditLocation(e.target.value)}
                              />
                            </div>
                            <div className="field" style={{ gridColumn: '1 / -1' }}>
                              <label>Notes</label>
                              <input
                                className="input"
                                placeholder="Optional"
                                value={editNotes}
                                onChange={(e) => setEditNotes(e.target.value)}
                              />
                            </div>
                          </div>
                          <div className="form-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={savingEdit}
                              onClick={() => setEditingEventId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="btn btn-primary btn-sm"
                              disabled={savingEdit || !editTitle.trim() || !editDate}
                            >
                              {savingEdit ? (
                                <>
                                  <Loader2 size={13} className="spin" /> Saving…
                                </>
                              ) : (
                                'Save Event'
                              )}
                            </button>
                          </div>
                        </form>
                      );
                    }

                    return (
                      <div
                        key={row.id}
                        className={`item-row agenda-event-row ${isBusy ? 'is-busy' : ''}`}
                      >
                        <span
                          className="agenda-color-bar"
                          style={{ background: row.color }}
                          aria-hidden="true"
                        />
                        <div className="agenda-time tabular">
                          <RowIcon size={12} style={{ color: 'var(--text-muted)' }} />
                          <span>{row.timeLabel}</span>
                        </div>
                        <div className="item-main">
                          <span
                            className="item-title"
                            style={{ fontWeight: 650 }}
                          >
                            {row.isHighPriority && (
                              <Star
                                size={12}
                                fill="#f59e0b"
                                color="#f59e0b"
                                style={{ marginRight: 5, verticalAlign: '-1px' }}
                              />
                            )}
                            {row.title}
                          </span>
                          {(row.location || row.subText) && (
                            <span className="agenda-subtext">
                              {row.location && (
                                <span className="agenda-location-part">
                                  <MapPin size={11} style={{ flexShrink: 0, verticalAlign: '-1px' }} />{' '}
                                  {renderTextWithCompactUrls(row.location)}
                                </span>
                              )}
                              {row.subText && (
                                <span className="agenda-notes-part">
                                  {renderTextWithCompactUrls(row.subText)}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                        <span className={`badge ${badgeTone}`} style={{ fontSize: '0.68rem' }}>
                          {row.sourceLabel}
                        </span>
                        {row.moduleTarget && (
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ padding: 5, borderRadius: 8 }}
                            onClick={() => onNavigateModule(row.moduleTarget!)}
                            title={`Open ${row.sourceLabel}`}
                          >
                            <ArrowUpRight size={14} />
                          </button>
                        )}
                        {row.isManualEvent && (
                          <>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 5, borderRadius: 8 }}
                              disabled={isBusy}
                              onClick={() => startEditEvent(row)}
                              title="Edit event"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn-danger-ghost"
                              disabled={isBusy}
                              onClick={() => void withBusyRow(row.id, () => onDeleteEvent(row.id))}
                              title="Delete event"
                            >
                              {isBusy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                            </button>
                          </>
                        )}
                        {row.kind === 'event' && !row.isManualEvent && (
                          confirmSeriesRowId === row.id && row.isRecurring && row.seriesKey ? (
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                flexWrap: 'wrap',
                              }}
                            >
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '3px 8px', fontSize: '0.7rem' }}
                                disabled={isBusy}
                                onClick={() => {
                                  setConfirmSeriesRowId(null);
                                  void withBusyRow(row.id, () =>
                                    onHideSyncedEvent({
                                      id: row.id,
                                      scope: 'occurrence',
                                      title: row.title,
                                      date: row.date,
                                      sourceName: row.sourceLabel,
                                    })
                                  );
                                }}
                                title="Hide only this date locally"
                              >
                                This date
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '3px 8px', fontSize: '0.7rem' }}
                                disabled={isBusy}
                                onClick={() => {
                                  setConfirmSeriesRowId(null);
                                  void withBusyRow(row.id, () =>
                                    onHideSyncedEvent({
                                      id: row.seriesKey!,
                                      scope: 'series',
                                      title: row.title,
                                      sourceName: row.sourceLabel,
                                    })
                                  );
                                }}
                                title="Hide all future occurrences of this recurring event locally"
                              >
                                All repeats
                              </button>
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                style={{ padding: '3px 6px', fontSize: '0.7rem' }}
                                onClick={() => setConfirmSeriesRowId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 5, borderRadius: 8, color: 'var(--text-muted)' }}
                              disabled={isBusy}
                              onClick={() => {
                                if (row.isRecurring && row.seriesKey) {
                                  setConfirmSeriesRowId(row.id);
                                } else {
                                  void withBusyRow(row.id, () =>
                                    onHideSyncedEvent({
                                      id: row.id,
                                      scope: 'occurrence',
                                      title: row.title,
                                      date: row.date,
                                      sourceName: row.sourceLabel,
                                    })
                                  );
                                }
                              }}
                              title="Remove from My Life agenda (does not modify your synced calendar)"
                              aria-label={`Remove ${row.title} from My Life agenda`}
                            >
                              {isBusy ? <Loader2 size={14} className="spin" /> : <EyeOff size={14} />}
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
