import type {
  AgendaEvent,
  AppDatabase,
  FeedItem,
  StockWithQuote,
  SubscriptionItem,
  WeatherLocationWithReading,
} from '../shared/types.js';

export interface FeedProviderContext {
  db: AppDatabase;
  stocksWithQuotes: StockWithQuote[];
  weatherLocations: WeatherLocationWithReading[];
  agendaEvents: AgendaEvent[];
  now: Date;
}

/**
 * Extensible feed provider signature.
 * Future integrations (Google Calendar, Gmail, etc.) can be added by
 * implementing a FeedProvider and registering it in FEED_PROVIDERS.
 */
export type FeedProvider = (ctx: FeedProviderContext) => FeedItem[];

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toMonthKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function parseLocalDate(yyyyMmDd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function daysBetweenCalendarDates(from: Date, to: Date): number {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const b = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
}

function daysUntilBillingDay(billingDay: number, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysInThisMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const clampedThisMonth = Math.min(Math.max(1, billingDay), daysInThisMonth);
  let target = new Date(today.getFullYear(), today.getMonth(), clampedThisMonth);

  if (target < today) {
    const nextMonthYear = today.getMonth() === 11 ? today.getFullYear() + 1 : today.getFullYear();
    const nextMonthIdx = (today.getMonth() + 1) % 12;
    const daysInNextMonth = new Date(nextMonthYear, nextMonthIdx + 1, 0).getDate();
    const clampedNextMonth = Math.min(Math.max(1, billingDay), daysInNextMonth);
    target = new Date(nextMonthYear, nextMonthIdx, clampedNextMonth);
  }

  return daysBetweenCalendarDates(today, target);
}

function formatBillCostLabel(sub: SubscriptionItem): string {
  if (sub.kind === 'utility' && sub.costMode === 'range') {
    const min = sub.minAmount ?? 0;
    const max = sub.maxAmount ?? min;
    return `est. $${min.toFixed(0)}–$${max.toFixed(0)}`;
  }
  const amt = sub.amount ?? 0;
  if (sub.kind === 'utility') {
    return `avg. $${amt.toFixed(0)}`;
  }
  return `$${amt.toFixed(2)}`;
}

const stockMoversProvider: FeedProvider = ({ db, stocksWithQuotes, now }) => {
  const dateKey = toDateKey(now);
  const threshold = db.settings.stockAlertThresholdPercent ?? 2.0;
  const items: FeedItem[] = [];

  const sortedByMove = [...stocksWithQuotes]
    .filter((s) => typeof s.dailyChangePercent === 'number')
    .sort((a, b) => Math.abs(b.dailyChangePercent ?? 0) - Math.abs(a.dailyChangePercent ?? 0));

  for (const stock of sortedByMove) {
    const pct = stock.dailyChangePercent ?? 0;
    const absPct = Math.abs(pct);
    if (absPct < threshold) continue;

    const up = pct >= 0;
    const verb = up ? 'up' : 'down';
    const role = stock.type === 'holding' ? 'you hold' : 'you follow';
    const priceStr = typeof stock.currentPrice === 'number' ? `$${stock.currentPrice.toFixed(2)}` : '';

    items.push({
      id: `stock_${stock.symbol}_${dateKey}`,
      source: 'stocks',
      severity: up ? 'positive' : 'attention',
      title: `${stock.symbol} is ${verb} ${Math.abs(pct).toFixed(2)}% today`,
      detail: `${stock.name} (${role})${priceStr ? ` is trading at ${priceStr}` : ''}.${
        typeof stock.totalReturnPercent === 'number'
          ? ` Total return: ${stock.totalReturnPercent >= 0 ? '+' : ''}${stock.totalReturnPercent.toFixed(1)}%.`
          : ''
      }`,
      meta: stock.quote?.source === 'fallback' ? 'Cached / manual price' : 'Live market quote',
      actionLabel: 'View on E*TRADE',
      actionUrl: `https://us.etrade.com/etx/mkt/quotes?symbol=${encodeURIComponent(stock.symbol)}`,
      moduleTarget: 'stocks',
      timestamp: stock.quote?.updatedAt ?? now.toISOString(),
      priority: 75 + Math.min(20, absPct * 2),
    });
  }

  // If no stock passed the threshold, still highlight the biggest mover if >= 0.75%
  if (items.length === 0 && sortedByMove.length > 0) {
    const top = sortedByMove[0];
    const pct = top.dailyChangePercent ?? 0;
    if (Math.abs(pct) >= 0.75) {
      const up = pct >= 0;
      items.push({
        id: `stock_top_${top.symbol}_${dateKey}`,
        source: 'stocks',
        severity: 'info',
        title: `Biggest mover: ${top.symbol} ${up ? '+' : ''}${pct.toFixed(2)}%`,
        detail: `${top.name} leads your tracked stocks today${
          typeof top.currentPrice === 'number' ? ` at $${top.currentPrice.toFixed(2)}` : ''
        }.`,
        meta: 'Stocks highlight',
        actionLabel: 'Open Stocks',
        moduleTarget: 'stocks',
        timestamp: top.quote?.updatedAt ?? now.toISOString(),
        priority: 45,
      });
    }
  }

  return items;
};

const upcomingBillsProvider: FeedProvider = ({ db, now }) => {
  const dateKey = toDateKey(now);
  const currentMonth = toMonthKey(now);
  const windowDays = db.settings.billUpcomingDays ?? 3;
  const items: FeedItem[] = [];

  for (const sub of db.subscriptions) {
    if (!sub.active || !sub.billingDay) continue;
    // Skip if already paid/logged for this billing month
    if (sub.lastPaidMonth === currentMonth) continue;

    const diff = daysUntilBillingDay(sub.billingDay, now);
    if (diff > windowDays) continue;

    const costLabel = formatBillCostLabel(sub);
    const descriptor =
      sub.kind === 'utility' && sub.category.toLowerCase() === 'utilities'
        ? 'utility bill'
        : `${sub.category.toLowerCase()} ${sub.kind === 'utility' ? 'service' : 'subscription'}`;

    const suggestedAmount =
      sub.kind === 'utility' && sub.costMode === 'range'
        ? Math.round(((sub.minAmount ?? 0) + (sub.maxAmount ?? sub.minAmount ?? 0)) / 2)
        : sub.amount;

    let title: string;
    let severity: FeedItem['severity'];
    let priority: number;

    if (diff === 0) {
      title = `${sub.name} usually bills today`;
      severity = 'attention';
      priority = 90;
    } else if (diff === 1) {
      title = `${sub.name} bills tomorrow`;
      severity = 'info';
      priority = 78;
    } else {
      title = `${sub.name} bills in ${diff} days`;
      severity = 'info';
      priority = 62;
    }

    items.push({
      id: `bill_${sub.id}_${dateKey}`,
      source: 'subscriptions',
      severity,
      title,
      detail: `Your ${descriptor} (${costLabel}${
        sub.cycle !== 'monthly' ? ` / ${sub.cycle}` : '/mo'
      }) typically posts on day ${sub.billingDay}.`,
      meta: sub.kind === 'utility' ? 'Variable utility' : 'Fixed subscription',
      actionLabel: 'Review Bills',
      moduleTarget: 'subscriptions',
      entityId: sub.id,
      entityKind: sub.kind,
      suggestedAmount: typeof suggestedAmount === 'number' ? suggestedAmount : undefined,
      timestamp: now.toISOString(),
      priority,
    });
  }

  return items;
};

const todoDueProvider: FeedProvider = ({ db, now }) => {
  const dateKey = toDateKey(now);
  const items: FeedItem[] = [];

  for (const todo of db.todos) {
    if (todo.completed) continue;

    const isHigh = todo.priority === 'high';
    const due = todo.dueDate ? parseLocalDate(todo.dueDate) : null;

    if (!due) {
      if (isHigh) {
        items.push({
          id: `todo_hi_${todo.id}_${dateKey}`,
          source: 'todos',
          severity: 'attention',
          title: `Priority task: "${todo.title}"`,
          detail: todo.recurrence && todo.recurrence !== 'none'
            ? `Starred recurring (${todo.recurrence}) task on your to-do list.`
            : 'Marked high priority on your to-do list.',
          meta: 'High priority',
          actionLabel: 'Open To-Do',
          moduleTarget: 'todos',
          entityId: todo.id,
          entityKind: 'todo',
          timestamp: now.toISOString(),
          priority: 72,
        });
      }
      continue;
    }

    const diff = daysBetweenCalendarDates(now, due);
    if (diff > 2 && !isHigh) continue;

    let title: string;
    let detail: string;
    let severity: FeedItem['severity'];
    let priority: number;

    if (diff < 0) {
      const overdueDays = Math.abs(diff);
      title = `"${todo.title}" is overdue`;
      detail = `Due ${overdueDays === 1 ? 'yesterday' : `${overdueDays} days ago`} (${todo.dueDate}).`;
      severity = 'urgent';
      priority = isHigh ? 100 : 96;
    } else if (diff === 0) {
      title = `"${todo.title}" is due today`;
      detail = todo.recurrence && todo.recurrence !== 'none'
        ? `Recurring (${todo.recurrence}) task scheduled for today.`
        : 'Scheduled on your to-do list for today.';
      severity = 'attention';
      priority = isHigh ? 93 : 88;
    } else if (diff === 1) {
      title = `"${todo.title}" is due tomorrow`;
      detail = `Upcoming task due ${todo.dueDate}.`;
      severity = isHigh ? 'attention' : 'info';
      priority = isHigh ? 76 : 70;
    } else if (diff === 2) {
      title = `"${todo.title}" is due in 2 days`;
      detail = `Upcoming task due ${todo.dueDate}.`;
      severity = 'info';
      priority = isHigh ? 64 : 55;
    } else {
      title = `Priority task: "${todo.title}"`;
      detail = `Marked high priority · due ${todo.dueDate}.`;
      severity = 'attention';
      priority = 68;
    }

    items.push({
      id: `todo_${todo.id}_${dateKey}`,
      source: 'todos',
      severity,
      title,
      detail,
      meta: isHigh ? 'High priority' : 'To-Do reminder',
      actionLabel: 'Open To-Do',
      moduleTarget: 'todos',
      entityId: todo.id,
      entityKind: 'todo',
      timestamp: now.toISOString(),
      priority,
    });
  }

  return items;
};

const weatherAlertProvider: FeedProvider = ({ db, weatherLocations, now }) => {
  const dateKey = toDateKey(now);
  const target =
    weatherLocations.find((l) => l.isLocal) ??
    weatherLocations.find((l) => l.id === db.settings.activeWeatherLocationId) ??
    weatherLocations[0];

  const reading = target?.reading;
  if (!target || !reading) return [];

  const unitLabel = reading.unit === 'celsius' ? '°C' : '°F';
  const freezeThreshold = reading.unit === 'celsius' ? 0 : 32;
  const heatThreshold = reading.unit === 'celsius' ? 35 : 95;
  const todayCode = reading.forecast?.[0]?.weatherCode ?? reading.weatherCode;
  const precip = reading.precipProbability ?? reading.forecast?.[0]?.precipProbability ?? 0;

  const isStorm = todayCode >= 95;
  const isSnow = (todayCode >= 71 && todayCode <= 77) || todayCode === 85 || todayCode === 86;

  if (isStorm) {
    return [
      {
        id: `weather_storm_${target.id}_${dateKey}`,
        source: 'weather',
        severity: 'urgent',
        title: `Thunderstorms expected in ${target.name} today`,
        detail: `${reading.condition} · High ${reading.high}${unitLabel} / Low ${reading.low}${unitLabel} (${precip}% precip chance).`,
        meta: 'Local weather alert',
        timestamp: reading.updatedAt,
        priority: 92,
      },
    ];
  }

  if (isSnow) {
    return [
      {
        id: `weather_snow_${target.id}_${dateKey}`,
        source: 'weather',
        severity: 'attention',
        title: `Snow in the forecast for ${target.name}`,
        detail: `High ${reading.high}${unitLabel} / Low ${reading.low}${unitLabel} (${precip}% precip chance).`,
        meta: 'Local weather alert',
        timestamp: reading.updatedAt,
        priority: 85,
      },
    ];
  }

  if (precip >= 60) {
    return [
      {
        id: `weather_rain_${target.id}_${dateKey}`,
        source: 'weather',
        severity: 'attention',
        title: `Rain likely in ${target.name} today (${precip}% chance)`,
        detail: `Plan ahead — currently ${reading.temperature}${unitLabel} (${reading.condition}), H: ${reading.high}° / L: ${reading.low}°.`,
        meta: 'Local weather alert',
        timestamp: reading.updatedAt,
        priority: 80,
      },
    ];
  }

  if (reading.low <= freezeThreshold) {
    return [
      {
        id: `weather_freeze_${target.id}_${dateKey}`,
        source: 'weather',
        severity: 'attention',
        title: `Freeze watch in ${target.name} (low of ${reading.low}${unitLabel})`,
        detail: `Temperatures drop near or below freezing — currently ${reading.temperature}${unitLabel}, high of ${reading.high}${unitLabel}.`,
        meta: 'Local weather alert',
        timestamp: reading.updatedAt,
        priority: 82,
      },
    ];
  }

  if (reading.high >= heatThreshold) {
    return [
      {
        id: `weather_heat_${target.id}_${dateKey}`,
        source: 'weather',
        severity: 'attention',
        title: `High heat in ${target.name} today (high of ${reading.high}${unitLabel})`,
        detail: `Stay hydrated — currently ${reading.temperature}${unitLabel}, feels like ${reading.apparentTemperature}${unitLabel}.`,
        meta: 'Local weather alert',
        timestamp: reading.updatedAt,
        priority: 79,
      },
    ];
  }

  return [];
};

const grocerySummaryProvider: FeedProvider = ({ db, now }) => {
  const dateKey = toDateKey(now);
  const activeStores = db.groceryStores
    .map((store) => ({
      name: store.name,
      remaining: store.items.filter((i) => !i.checked).length,
    }))
    .filter((s) => s.remaining > 0);

  if (activeStores.length === 0) return [];

  const totalRemaining = activeStores.reduce((sum, s) => sum + s.remaining, 0);
  const breakdown = activeStores.map((s) => `${s.name} (${s.remaining})`).join(' · ');

  return [
    {
      id: `groceries_summary_${dateKey}`,
      source: 'groceries',
      severity: 'info',
      title: `${totalRemaining} grocery ${totalRemaining === 1 ? 'item' : 'items'} waiting across ${activeStores.length} ${activeStores.length === 1 ? 'store' : 'stores'}`,
      detail: breakdown,
      meta: 'Grocery lists',
      actionLabel: 'Open Lists',
      moduleTarget: 'groceries',
      timestamp: now.toISOString(),
      priority: 30,
    },
  ];
};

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

const calendarEventsProvider: FeedProvider = ({ agendaEvents, now }) => {
  const dateKey = toDateKey(now);
  const items: FeedItem[] = [];

  for (const ev of agendaEvents) {
    const parsed = parseLocalDate(ev.date);
    if (!parsed) continue;
    const diff = daysBetweenCalendarDates(now, parsed);
    if (diff < 0 || diff > 1) continue;

    const timeLabel = ev.allDay
      ? 'All day'
      : ev.endTime
        ? `${formatTime12h(ev.startTime)} – ${formatTime12h(ev.endTime)}`
        : formatTime12h(ev.startTime);

    const locSuffix = ev.location ? ` · ${ev.location}` : '';

    if (diff === 0) {
      items.push({
        id: `cal_${ev.id}_${dateKey}`,
        source: 'calendar',
        severity: 'attention',
        title: ev.allDay
          ? `Today: ${ev.title}`
          : `${ev.title} at ${formatTime12h(ev.startTime)}`,
        detail: `${timeLabel}${locSuffix}${ev.notes ? ` — ${ev.notes}` : ''}`,
        meta: `${ev.sourceName} calendar`,
        actionLabel: 'Open Agenda',
        moduleTarget: 'agenda',
        timestamp: now.toISOString(),
        priority: 94,
      });
    } else if (diff === 1) {
      items.push({
        id: `cal_${ev.id}_${dateKey}`,
        source: 'calendar',
        severity: 'info',
        title: `Tomorrow: ${ev.title}`,
        detail: `${timeLabel}${locSuffix}`,
        meta: `${ev.sourceName} calendar`,
        actionLabel: 'Open Agenda',
        moduleTarget: 'agenda',
        timestamp: now.toISOString(),
        priority: 66,
      });
    }
  }

  return items;
};

const upkeepDueProvider: FeedProvider = ({ db, now }) => {
  const dateKey = toDateKey(now);
  const windowDays = db.settings.upkeepUpcomingDays ?? 14;
  const items: FeedItem[] = [];

  for (const item of db.upkeepItems) {
    if (!item.nextDueDate) continue;
    const due = parseLocalDate(item.nextDueDate);
    if (!due) continue;

    const diff = daysBetweenCalendarDates(now, due);
    if (diff > windowDays) continue;

    let title: string;
    let detail: string;
    let severity: FeedItem['severity'];
    let priority: number;

    if (diff < 0) {
      const days = Math.abs(diff);
      title = `${item.name} is overdue (${days}d)`;
      detail = `${item.category} maintenance was due ${item.nextDueDate}.${
        item.provider ? ` Provider: ${item.provider}.` : ''
      }`;
      severity = 'urgent';
      priority = 95;
    } else if (diff === 0) {
      title = `${item.name} is due today`;
      detail = `Scheduled ${item.category.toLowerCase()} upkeep.${
        item.provider ? ` Provider: ${item.provider}.` : ''
      }`;
      severity = 'attention';
      priority = 86;
    } else if (diff <= 3) {
      title = `${item.name} due in ${diff} ${diff === 1 ? 'day' : 'days'}`;
      detail = `${item.category} maintenance coming up on ${item.nextDueDate}.`;
      severity = 'attention';
      priority = 74;
    } else {
      title = `${item.name} due in ${diff} days`;
      detail = `${item.category} upkeep scheduled for ${item.nextDueDate}.`;
      severity = 'info';
      priority = 52;
    }

    items.push({
      id: `upkeep_${item.id}_${dateKey}`,
      source: 'upkeep',
      severity,
      title,
      detail,
      meta: `${item.category} upkeep`,
      actionLabel: 'Open Upkeep',
      moduleTarget: 'upkeep',
      entityId: item.id,
      entityKind: 'upkeep',
      timestamp: now.toISOString(),
      priority,
    });
  }

  return items;
};

const FEED_PROVIDERS: FeedProvider[] = [
  calendarEventsProvider,
  todoDueProvider,
  upkeepDueProvider,
  weatherAlertProvider,
  upcomingBillsProvider,
  stockMoversProvider,
  grocerySummaryProvider,
];

export function generateActivityFeed(
  db: AppDatabase,
  stocksWithQuotes: StockWithQuote[],
  weatherLocations: WeatherLocationWithReading[],
  agendaEvents: AgendaEvent[],
  now = new Date()
): FeedItem[] {
  const dismissed = new Set(db.settings.dismissedFeedIds ?? []);
  const enabledMap = db.settings.enabledFeedSources ?? {};
  const ctx: FeedProviderContext = {
    db,
    stocksWithQuotes,
    weatherLocations,
    agendaEvents,
    now,
  };

  const allItems = FEED_PROVIDERS.flatMap((provider) => provider(ctx));

  return allItems
    .filter((item) => enabledMap[item.source] !== false)
    .filter((item) => !dismissed.has(item.id))
    .sort((a, b) => b.priority - a.priority);
}
