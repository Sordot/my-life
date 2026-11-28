import { useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  CalendarDays,
  Check,
  CheckSquare,
  Clock,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  CreditCard,
  Droplets,
  MapPin,
  Plus,
  Star,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgendaEvent,
  ModuleTarget,
  SubscriptionItem,
  TodoItem,
  UpkeepItem,
  WeatherForecastDay,
  WeatherLocationWithReading,
} from '../../shared/types';
import { formatCurrency } from '../utils/format';

interface WeekGlanceStripProps {
  agendaEvents: AgendaEvent[];
  todos: TodoItem[];
  subscriptions: SubscriptionItem[];
  upkeepItems: UpkeepItem[];
  weatherLocations: WeatherLocationWithReading[];
  activeWeatherLocationId?: string;
  onNavigateModule: (target: ModuleTarget) => void;
  onCompleteTodo: (id: string) => Promise<void>;
  onQuickAddTodo: (payload: { title: string; dueDate: string }) => Promise<void>;
  onQuickAddEvent: (payload: {
    title: string;
    date: string;
    startTime?: string;
  }) => Promise<void>;
}

interface DayEntry {
  id: string;
  kind: 'event' | 'todo' | 'bill' | 'upkeep';
  title: string;
  shortLabel: string;
  detail?: string;
  color: string;
  todoId?: string;
  isHighPriority?: boolean;
  isPaid?: boolean;
  moduleTarget: ModuleTarget;
}

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatTimeShort(hhmm?: string): string {
  if (!hhmm) return 'All day';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'p' : 'a';
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, '0')}${suffix}`;
}

function formatBillCostShort(sub: SubscriptionItem): string {
  if (sub.kind === 'utility' && sub.costMode === 'range') {
    return `${formatCurrency(sub.minAmount ?? 0, 0)}–${formatCurrency(
      sub.maxAmount ?? sub.minAmount ?? 0,
      0
    )}`;
  }
  if (sub.kind === 'utility') return `~${formatCurrency(sub.amount ?? 0, 0)}`;
  return formatCurrency(sub.amount ?? 0);
}

function getBillDatesInRange(billingDay: number, start: Date, end: Date): string[] {
  const results: string[] = [];
  for (let offset = 0; offset <= 1; offset++) {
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

function ForecastIcon({ code, size = 16 }: { code: number; size?: number }) {
  if (code === 0 || code === 1) return <Sun size={size} />;
  if (code === 2) return <CloudSun size={size} />;
  if (code === 3) return <Cloud size={size} />;
  if (code === 45 || code === 48) return <CloudFog size={size} />;
  if (code >= 51 && code <= 57) return <CloudDrizzle size={size} />;
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return <CloudRain size={size} />;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return <CloudSnow size={size} />;
  if (code >= 95) return <CloudLightning size={size} />;
  return <CloudSun size={size} />;
}

export function WeekGlanceStrip({
  agendaEvents,
  todos,
  subscriptions,
  upkeepItems,
  weatherLocations,
  activeWeatherLocationId,
  onNavigateModule,
  onCompleteTodo,
  onQuickAddTodo,
  onQuickAddEvent,
}: WeekGlanceStripProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [quickKind, setQuickKind] = useState<'event' | 'todo'>('event');
  const [quickTitle, setQuickTitle] = useState('');
  const [quickTime, setQuickTime] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 6);

  const days = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(today);
    d.setDate(today.getDate() + idx);
    return {
      date: d,
      key: formatDateKey(d),
      isToday: idx === 0,
      weekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
      dayNum: d.getDate(),
      fullLabel: d.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      }),
    };
  });

  // Match active/local weather location's 7-day forecast by YYYY-MM-DD
  const weatherLoc =
    weatherLocations.find((l) => l.id === activeWeatherLocationId) ??
    weatherLocations.find((l) => l.isLocal) ??
    weatherLocations[0];
  const forecastByDate = new Map<string, WeatherForecastDay>();
  for (const f of weatherLoc?.reading?.forecast ?? []) {
    forecastByDate.set(f.date, f);
  }

  // Group all items into the 7 day buckets
  const entriesByDate = new Map<string, DayEntry[]>();
  for (const day of days) entriesByDate.set(day.key, []);

  let totalEvents = 0;
  let totalTasks = 0;
  let totalBills = 0;
  let totalUpkeep = 0;

  for (const ev of agendaEvents) {
    const bucket = entriesByDate.get(ev.date);
    if (!bucket) continue;
    totalEvents += 1;
    bucket.push({
      id: `wg_ev_${ev.id}`,
      kind: 'event',
      title: ev.title,
      shortLabel: ev.allDay ? ev.title : `${formatTimeShort(ev.startTime)} ${ev.title}`,
      detail: [ev.allDay ? 'All day' : ev.startTime, ev.location, ev.sourceName]
        .filter(Boolean)
        .join(' · '),
      color: ev.sourceColor || '#0284c7',
      moduleTarget: 'agenda',
    });
  }

  for (const todo of todos) {
    if (todo.completed || !todo.dueDate) continue;
    const bucket = entriesByDate.get(todo.dueDate);
    if (!bucket) continue;
    totalTasks += 1;
    bucket.push({
      id: `wg_todo_${todo.id}`,
      kind: 'todo',
      title: todo.title,
      shortLabel: todo.title,
      detail: todo.recurrence && todo.recurrence !== 'none' ? `Repeats ${todo.recurrence}` : 'To-Do task',
      color: '#f59e0b',
      todoId: todo.id,
      isHighPriority: todo.priority === 'high',
      moduleTarget: 'todos',
    });
  }

  for (const sub of subscriptions) {
    if (!sub.active || !sub.billingDay) continue;
    const dates = getBillDatesInRange(sub.billingDay, today, weekEnd);
    for (const dateKey of dates) {
      const bucket = entriesByDate.get(dateKey);
      if (!bucket) continue;
      totalBills += 1;
      const isPaid = sub.lastPaidMonth === dateKey.slice(0, 7);
      bucket.push({
        id: `wg_bill_${sub.id}_${dateKey}`,
        kind: 'bill',
        title: sub.name,
        shortLabel: `${sub.name} · ${formatBillCostShort(sub)}`,
        detail: `${sub.category} · ${formatBillCostShort(sub)}${isPaid ? ' · Paid' : ''}`,
        color: '#0ea5e9',
        isPaid,
        moduleTarget: 'subscriptions',
      });
    }
  }

  for (const upk of upkeepItems) {
    if (!upk.nextDueDate) continue;
    const bucket = entriesByDate.get(upk.nextDueDate);
    if (!bucket) continue;
    totalUpkeep += 1;
    bucket.push({
      id: `wg_upk_${upk.id}`,
      kind: 'upkeep',
      title: upk.name,
      shortLabel: upk.name,
      detail: `${upk.category} upkeep${upk.provider ? ` · ${upk.provider}` : ''}`,
      color: '#22b14c',
      moduleTarget: 'upkeep',
    });
  }

  const rangeSubtitle = `${today.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })} – ${weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

  const summaryParts = [
    totalEvents > 0 ? `${totalEvents} ${totalEvents === 1 ? 'event' : 'events'}` : null,
    totalTasks > 0 ? `${totalTasks} ${totalTasks === 1 ? 'task' : 'tasks'}` : null,
    totalBills > 0 ? `${totalBills} ${totalBills === 1 ? 'bill' : 'bills'}` : null,
    totalUpkeep > 0 ? `${totalUpkeep} upkeep` : null,
  ].filter(Boolean);

  const inspectedDay = selectedDate ? days.find((d) => d.key === selectedDate) ?? null : null;
  const inspectedEntries = inspectedDay ? entriesByDate.get(inspectedDay.key) ?? [] : [];
  const inspectedForecast = inspectedDay ? forecastByDate.get(inspectedDay.key) : undefined;

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedDay || !quickTitle.trim()) return;
    setSubmitting(true);
    try {
      if (quickKind === 'event') {
        await onQuickAddEvent({
          title: quickTitle.trim(),
          date: inspectedDay.key,
          startTime: quickTime || undefined,
        });
      } else {
        await onQuickAddTodo({
          title: quickTitle.trim(),
          dueDate: inspectedDay.key,
        });
      }
      setQuickTitle('');
      setQuickTime('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="glass-card module-card" aria-label="Week at a Glance">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <CalendarDays size={18} />
          </div>
          <div>
            <h2 className="section-title">Week at a Glance</h2>
            <div className="section-subtitle">
              {rangeSubtitle}
              {summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ' · Calm week ahead'}
              {weatherLoc ? ` · ${weatherLoc.name} forecast` : ''}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onNavigateModule('agenda')}
        >
          Full Agenda <ArrowUpRight size={13} />
        </button>
      </div>

      {/* 7-Column Rolling Ribbon */}
      <div className="week-ribbon">
        {days.map((day) => {
          const items = entriesByDate.get(day.key) ?? [];
          const forecast = forecastByDate.get(day.key);
          const isSelected = selectedDate === day.key;

          return (
            <button
              key={day.key}
              type="button"
              className={`week-day-col ${day.isToday ? 'today' : ''} ${
                isSelected ? 'selected' : ''
              }`}
              onClick={() => setSelectedDate(isSelected ? null : day.key)}
              aria-pressed={isSelected}
            >
              <div className="week-day-top">
                <span className="week-weekday week-weekday-desktop">
                  {day.isToday ? 'Today' : day.weekday}
                </span>
                <span className="week-weekday week-weekday-mobile">{day.weekday}</span>
                <span className="week-day-num tabular">{day.dayNum}</span>
              </div>

              {forecast ? (
                <div className="week-weather-mini" title={forecast.condition}>
                  <span className="week-weather-icon">
                    <ForecastIcon code={forecast.weatherCode} size={14} />
                  </span>
                  <span className="tabular week-weather-temps">
                    <strong>{forecast.high}°</strong>
                    <span className="week-temp-sep">/</span>
                    <span className="week-temp-low">{forecast.low}°</span>
                  </span>
                  {forecast.precipProbability >= 20 && (
                    <span className="week-weather-rain tabular">
                      <Droplets size={10} />
                      {forecast.precipProbability}%
                    </span>
                  )}
                </div>
              ) : (
                <div className="week-weather-mini" style={{ opacity: 0.45 }}>
                  <span>—</span>
                </div>
              )}

              {/* Desktop / Tablet: text pills */}
              <div className="week-pill-stack">
                {items.length === 0 ? (
                  <span className="week-open-label">Open day</span>
                ) : (
                  <>
                    {items.slice(0, 3).map((entry) => (
                      <span
                        key={entry.id}
                        className={`week-pill kind-${entry.kind}`}
                        style={
                          entry.kind === 'event'
                            ? { borderLeftColor: entry.color }
                            : undefined
                        }
                        title={entry.shortLabel}
                      >
                        {entry.shortLabel}
                      </span>
                    ))}
                    {items.length > 3 && (
                      <span className="week-more-label">+{items.length - 3} more</span>
                    )}
                  </>
                )}
              </div>

              {/* Compact Mobile: color-coded dots (zero horizontal scrolling) */}
              <div className="week-dots-mobile" aria-hidden="true">
                {items.length === 0 ? (
                  <span className="week-dot-empty" />
                ) : (
                  items.slice(0, 4).map((entry) => (
                    <span
                      key={entry.id}
                      className="week-dot"
                      style={{ background: entry.color }}
                    />
                  ))
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Inline Day Inspector */}
      {inspectedDay && (
        <div className="week-inspector">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 8,
              flexWrap: 'nowrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
              <strong style={{ fontSize: '0.96rem' }}>
                {inspectedDay.isToday ? `Today · ${inspectedDay.fullLabel}` : inspectedDay.fullLabel}
              </strong>
              {inspectedForecast && (
                <span className="badge badge-aqua tabular">
                  <ForecastIcon code={inspectedForecast.weatherCode} size={12} />
                  {inspectedForecast.condition} · {inspectedForecast.high}° /{' '}
                  {inspectedForecast.low}°
                  {inspectedForecast.precipProbability >= 20
                    ? ` · ${inspectedForecast.precipProbability}% precip`
                    : ''}
                </span>
              )}
            </div>

            <button
              type="button"
              className="btn-danger-ghost"
              style={{ flexShrink: 0 }}
              onClick={() => setSelectedDate(null)}
              aria-label="Close day details"
            >
              <X size={15} />
            </button>
          </div>

          {inspectedEntries.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '4px 0' }}>
              Nothing scheduled for this day yet — add a quick event or task below.
            </div>
          ) : (
            <div className="item-list">
              {inspectedEntries.map((entry) => {
                const EntryIcon =
                  entry.kind === 'todo'
                    ? CheckSquare
                    : entry.kind === 'bill'
                      ? CreditCard
                      : entry.kind === 'upkeep'
                        ? Wrench
                        : Calendar;
                const badgeTone =
                  entry.kind === 'todo'
                    ? 'badge-attention'
                    : entry.kind === 'bill'
                      ? 'badge-aqua'
                      : entry.kind === 'upkeep'
                        ? 'badge-eco'
                        : 'badge-neutral';

                return (
                  <div key={entry.id} className="item-row">
                    {entry.todoId ? (
                      <button
                        type="button"
                        className="check-btn"
                        onClick={() => void onCompleteTodo(entry.todoId!)}
                        title="Mark task complete"
                        aria-label={`Complete ${entry.title}`}
                      >
                        <Check size={12} strokeWidth={3} />
                      </button>
                    ) : (
                      <span
                        className="store-dot"
                        style={{ background: entry.color, width: 9, height: 9 }}
                      />
                    )}

                    <div className="item-main">
                      <span
                        className="item-title"
                        style={{
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        {entry.isHighPriority && <Star size={12} fill="#f59e0b" color="#f59e0b" />}
                        {entry.title}
                      </span>
                      {entry.detail && (
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          {entry.kind === 'event' ? (
                            <Clock
                              size={11}
                              style={{ verticalAlign: 'middle', marginRight: 4 }}
                            />
                          ) : null}
                          {entry.detail}
                        </span>
                      )}
                    </div>

                    <span className={`badge ${badgeTone}`} style={{ fontSize: '0.68rem' }}>
                      <EntryIcon size={11} />
                      {entry.kind === 'event'
                        ? 'Event'
                        : entry.kind === 'todo'
                          ? 'Task'
                          : entry.kind === 'bill'
                            ? entry.isPaid
                              ? 'Paid'
                              : 'Bill'
                            : 'Upkeep'}
                    </span>

                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: 5, borderRadius: 8 }}
                      onClick={() => onNavigateModule(entry.moduleTarget)}
                      title="Open module"
                    >
                      <ArrowUpRight size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick-Add Event or Task directly for this clicked day */}
          <form className="quick-add-row" style={{ alignItems: 'center', paddingTop: 4 }} onSubmit={handleQuickAdd}>
            <div className="segmented">
              <button
                type="button"
                className={quickKind === 'event' ? 'active' : ''}
                onClick={() => setQuickKind('event')}
              >
                <MapPin size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                Event
              </button>
              <button
                type="button"
                className={quickKind === 'todo' ? 'active' : ''}
                onClick={() => setQuickKind('todo')}
              >
                Task
              </button>
            </div>
            <input
              className="input grow"
              placeholder={
                quickKind === 'event'
                  ? `Add event on ${inspectedDay.weekday} ${inspectedDay.dayNum}…`
                  : `Add task due ${inspectedDay.weekday} ${inspectedDay.dayNum}…`
              }
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
            />
            {quickKind === 'event' && (
              <input
                className="input"
                type="time"
                style={{ width: 126 }}
                value={quickTime}
                onChange={(e) => setQuickTime(e.target.value)}
                title="Optional start time"
                aria-label="Optional start time"
              />
            )}
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={submitting || !quickTitle.trim()}
            >
              <Plus size={13} /> Add
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
