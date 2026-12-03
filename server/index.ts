import express from 'express';
import cors from 'cors';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyDatabase,
  createId,
  isCloudBlobMode,
  normalizeBackupPayload,
  popUndoSnapshot,
  pushUndoSnapshot,
  readDatabase,
  writeDatabase,
} from './store.js';
import { enrichStocksWithQuotes, getQuoteForSymbol } from './quotes.js';
import {
  detectApproximateLocation,
  enrichWeatherLocations,
  searchWeatherLocations,
} from './weather.js';
import {
  getCached10KScan,
  getCompanyResearchProfile,
  scanLatest10K,
} from './sec.js';
import {
  clearCalendarFeedCache,
  getNowInTimeZone,
  getUpcomingAgendaEvents,
  isValidTimeZone,
} from './calendar.js';
import { generateActivityFeed } from './feed.js';
import type {
  BillHistoryEntry,
  CalendarFeedSource,
  DashboardSnapshot,
  EnrichedSupplyChainEdge,
  GroceryItem,
  GroceryStore,
  ManualCalendarEvent,
  RecipeCategory,
  RecipeItem,
  ResearchPayload,
  ShelfItem,
  ShelfKind,
  ShelfStatus,
  StockItem,
  SubscriptionItem,
  SupplyChainDependency,
  SupplyChainEdge,
  TodoItem,
  TodoPriority,
  TodoRecurrence,
  UpkeepCategory,
  UpkeepItem,
  UpkeepLogEntry,
  WeatherLocation,
} from '../shared/types.js';

export const app = express();
const PORT = Number(process.env.PORT) || 3001;
const requestTimeZoneStorage = new AsyncLocalStorage<string>();

app.use(cors());
app.use(express.json());

// Capture the browser's IANA timezone header and prevent stale CDN/browser caching on dynamic /api/* routes
function getActiveRequestTimeZone(): string {
  return (
    requestTimeZoneStorage.getStore() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'UTC'
  );
}

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const headerTz = (req.header('x-my-life-timezone') ?? '').trim();
  const validTz = isValidTimeZone(headerTz) ? headerTz : '';
  requestTimeZoneStorage.run(validTz, next);
});

function getRequiredPasscode(): string {
  return (process.env.MY_LIFE_PASSCODE ?? '').trim();
}

function isPasscodeMatch(provided: string | undefined, expected: string): boolean {
  if (!expected) return true;
  if (!provided) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

app.get('/api/auth/status', (req, res) => {
  const expected = getRequiredPasscode();
  const provided =
    (req.header('x-my-life-passcode') ?? '').trim() ||
    (typeof req.query.passcode === 'string' ? req.query.passcode.trim() : '');
  res.json({
    protected: Boolean(expected),
    authenticated: !expected || isPasscodeMatch(provided, expected),
  });
});

app.post('/api/auth/verify', (req, res) => {
  const expected = getRequiredPasscode();
  const provided = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!expected || isPasscodeMatch(provided, expected)) {
    res.json({ ok: true, protected: Boolean(expected) });
    return;
  }
  res.status(401).json({ error: 'Incorrect passcode.' });
});

app.use('/api', (req, res, next) => {
  const expected = getRequiredPasscode();
  if (!expected) {
    next();
    return;
  }
  if (req.path === '/auth/status' || req.path === '/auth/verify') {
    next();
    return;
  }
  const provided =
    (req.header('x-my-life-passcode') ?? '').trim() ||
    (typeof req.query.passcode === 'string' ? req.query.passcode.trim() : '');
  if (isPasscodeMatch(provided, expected)) {
    next();
    return;
  }
  res.status(401).json({ error: 'Passcode required.', authRequired: true });
});

let autoDetectAttempted = false;

async function buildSnapshot(forceRefresh = false): Promise<DashboardSnapshot> {
  const db = readDatabase();

  // Auto-detect local weather location once if none are saved yet
  if (db.weatherLocations.length === 0 && !autoDetectAttempted) {
    autoDetectAttempted = true;
    const detected = await detectApproximateLocation();
    if (detected) {
      const localLoc: WeatherLocation = {
        id: createId('wloc'),
        name: detected.name,
        region: detected.region,
        country: detected.country,
        latitude: detected.latitude,
        longitude: detected.longitude,
        isLocal: true,
        createdAt: new Date().toISOString(),
      };
      db.weatherLocations.push(localLoc);
      db.settings.activeWeatherLocationId = localLoc.id;
      writeDatabase(db);
    }
  }

  const activeTimeZone =
    requestTimeZoneStorage.getStore() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'UTC';

  const [{ stocks, quotesUpdatedAt }, weatherLocations, agenda] = await Promise.all([
    enrichStocksWithQuotes(db.stocks, forceRefresh),
    enrichWeatherLocations(db.weatherLocations, db.settings.temperatureUnit, forceRefresh),
    getUpcomingAgendaEvents(
      db.calendarFeeds,
      db.manualEvents,
      forceRefresh,
      db.hiddenCalendarEvents ?? [],
      activeTimeZone
    ),
  ]);
  const feed = generateActivityFeed(
    db,
    stocks,
    weatherLocations,
    agenda.events,
    getNowInTimeZone(activeTimeZone)
  );

  return {
    stocks,
    subscriptions: db.subscriptions,
    todos: db.todos,
    groceryStores: db.groceryStores,
    weatherLocations,
    supplyChainEdges: db.supplyChainEdges,
    calendarFeeds: db.calendarFeeds,
    manualEvents: db.manualEvents,
    hiddenCalendarEvents: db.hiddenCalendarEvents ?? [],
    agendaEvents: agenda.events,
    calendarFeedErrors: agenda.errors,
    upkeepItems: db.upkeepItems,
    recipes: db.recipes,
    shelfItems: db.shelfItems,
    feed,
    settings: db.settings,
    quotesUpdatedAt,
  };
}

async function buildResearchPayload(symbol: string): Promise<ResearchPayload> {
  const clean = symbol.trim().toUpperCase();
  const db = readDatabase();
  const profile = await getCompanyResearchProfile(clean);

  const upstreamRaw = db.supplyChainEdges.filter(
    (e) => e.customerSymbol?.toUpperCase() === clean
  );
  const downstreamRaw = db.supplyChainEdges.filter(
    (e) => e.supplierSymbol?.toUpperCase() === clean
  );

  // Collect all unique counterpart tickers to fetch live quotes in parallel
  const counterpartSymbols = Array.from(
    new Set(
      [
        ...upstreamRaw.map((e) => e.supplierSymbol?.toUpperCase()),
        ...downstreamRaw.map((e) => e.customerSymbol?.toUpperCase()),
      ].filter((s): s is string => Boolean(s))
    )
  );

  const quoteEntries = await Promise.all(
    counterpartSymbols.map(async (sym) => [sym, await getQuoteForSymbol(sym, false)] as const)
  );
  const quoteMap = new Map(quoteEntries);

  const upstream: EnrichedSupplyChainEdge[] = upstreamRaw.map((edge) => ({
    ...edge,
    counterpartQuote: edge.supplierSymbol
      ? (quoteMap.get(edge.supplierSymbol.toUpperCase()) ?? undefined)
      : undefined,
  }));

  const downstream: EnrichedSupplyChainEdge[] = downstreamRaw.map((edge) => ({
    ...edge,
    counterpartQuote: edge.customerSymbol
      ? (quoteMap.get(edge.customerSymbol.toUpperCase()) ?? undefined)
      : undefined,
  }));

  return {
    profile,
    upstream,
    downstream,
    scan: getCached10KScan(clean),
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Full dashboard snapshot
app.get('/api/dashboard', async (req, res) => {
  try {
    const refresh = req.query.refresh === 'true';
    const snapshot = await buildSnapshot(refresh);
    res.json(snapshot);
  } catch (err) {
    console.error('Failed to build dashboard snapshot:', err);
    res.status(500).json({ error: 'Failed to load dashboard data' });
  }
});

// ---------- STOCKS ----------
app.post('/api/stocks', async (req, res) => {
  try {
    const { symbol, name, type, shares, avgCost, manualPrice, manualChangePercent, notes } =
      req.body ?? {};
    const rawSymbols = String(symbol ?? '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    const uniqueSymbols = Array.from(new Set(rawSymbols));
    if (
      uniqueSymbols.length === 0 ||
      uniqueSymbols.some((sym) => !/^[A-Z0-9.-]{1,12}$/.test(sym))
    ) {
      res.status(400).json({
        error: 'Please enter one or more valid stock ticker symbols (e.g. AAPL or AAPL, NVDA, VTI).',
      });
      return;
    }

    const isBatch = uniqueSymbols.length > 1;
    const stockType = type === 'watching' ? 'watching' : 'holding';

    // Fetch live quotes BEFORE reading/writing the database so concurrent requests never overwrite each other
    const quotes = await Promise.all(
      uniqueSymbols.map(async (sym) => [sym, await getQuoteForSymbol(sym, true)] as const)
    );
    const quoteBySymbol = new Map(quotes);

    const db = readDatabase();
    const nowIso = new Date().toISOString();

    // Insert in reverse order with unshift so the first typed ticker appears at the top
    for (const cleanSymbol of [...uniqueSymbols].reverse()) {
      const liveQuote = quoteBySymbol.get(cleanSymbol) ?? null;
      const newStock: StockItem = {
        id: createId('stk'),
        symbol: cleanSymbol,
        name: (!isBatch ? String(name ?? '').trim() : '') || liveQuote?.name || cleanSymbol,
        type: stockType,
        shares:
          !isBatch && stockType === 'holding' && typeof shares === 'number' && Number.isFinite(shares)
            ? shares
            : undefined,
        avgCost:
          !isBatch &&
          stockType === 'holding' &&
          typeof avgCost === 'number' &&
          Number.isFinite(avgCost)
            ? avgCost
            : undefined,
        manualPrice:
          !isBatch && typeof manualPrice === 'number' && Number.isFinite(manualPrice)
            ? manualPrice
            : undefined,
        manualChangePercent:
          !isBatch &&
          typeof manualChangePercent === 'number' &&
          Number.isFinite(manualChangePercent)
            ? manualChangePercent
            : undefined,
        notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
        createdAt: nowIso,
      };
      db.stocks.unshift(newStock);
    }

    db.settings.isSampleData = false;
    writeDatabase(db);

    res.status(201).json(await buildSnapshot(false));
  } catch (err) {
    console.error('Failed to add stock:', err);
    res.status(500).json({ error: 'Failed to add stock' });
  }
});

app.patch('/api/stocks/:id', async (req, res) => {
  try {
    const { symbol, name, type, shares, avgCost, manualPrice, manualChangePercent, notes } =
      req.body ?? {};

    const cleanedNewSymbol =
      typeof symbol === 'string' && symbol.trim() ? symbol.trim().toUpperCase() : undefined;
    if (cleanedNewSymbol && !/^[A-Z0-9.-]{1,12}$/.test(cleanedNewSymbol)) {
      res.status(400).json({ error: 'Please enter a valid stock ticker symbol (e.g. AAPL, VTI).' });
      return;
    }

    const initialDb = readDatabase();
    const initialStock = initialDb.stocks.find((s) => s.id === req.params.id);
    if (!initialStock) {
      res.status(404).json({ error: 'Stock not found' });
      return;
    }

    const symbolChanged = Boolean(cleanedNewSymbol && cleanedNewSymbol !== initialStock.symbol);
    const refreshedQuote = symbolChanged
      ? await getQuoteForSymbol(cleanedNewSymbol!, true)
      : null;

    // Re-read fresh DB after any async quote lookup so concurrent mutations aren't clobbered
    const db = readDatabase();
    const stock = db.stocks.find((s) => s.id === req.params.id);
    if (!stock) {
      res.status(404).json({ error: 'Stock not found' });
      return;
    }

    const prevSymbol = stock.symbol;
    const prevName = stock.name;

    if (cleanedNewSymbol) {
      stock.symbol = cleanedNewSymbol;
    }
    if (typeof name === 'string') {
      const trimmedName = name.trim();
      if (symbolChanged && (!trimmedName || trimmedName === prevName || trimmedName === prevSymbol)) {
        stock.name = refreshedQuote?.name || stock.symbol;
      } else {
        stock.name = trimmedName || refreshedQuote?.name || stock.symbol;
      }
    } else if (symbolChanged) {
      stock.name = refreshedQuote?.name || stock.symbol;
    }

    if (type === 'holding' || type === 'watching') {
      stock.type = type;
      if (type === 'watching') {
        stock.shares = undefined;
        stock.avgCost = undefined;
      }
    }

    if (stock.type === 'holding') {
      if (shares === null || shares === '') stock.shares = undefined;
      else if (typeof shares === 'number' && Number.isFinite(shares)) stock.shares = shares;
      if (avgCost === null || avgCost === '') stock.avgCost = undefined;
      else if (typeof avgCost === 'number' && Number.isFinite(avgCost)) stock.avgCost = avgCost;
    }

    if (manualPrice === null || manualPrice === '') stock.manualPrice = undefined;
    else if (typeof manualPrice === 'number' && Number.isFinite(manualPrice))
      stock.manualPrice = manualPrice;
    if (manualChangePercent === null || manualChangePercent === '')
      stock.manualChangePercent = undefined;
    else if (typeof manualChangePercent === 'number' && Number.isFinite(manualChangePercent))
      stock.manualChangePercent = manualChangePercent;
    if (notes === null) stock.notes = undefined;
    else if (typeof notes === 'string') stock.notes = notes.trim() || undefined;

    writeDatabase(db);
    res.json(await buildSnapshot(false));
  } catch (err) {
    console.error('Failed to update stock:', err);
    res.status(500).json({ error: 'Failed to update stock' });
  }
});

app.delete('/api/stocks/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.stocks.find((s) => s.id === req.params.id);
  const undoLabel = target ? `Deleted ${target.symbol}` : 'Deleted stock';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.stocks = db.stocks.filter((s) => s.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/stocks/refresh', async (_req, res) => {
  res.json(await buildSnapshot(true));
});

// ---------- SUBSCRIPTIONS & UTILITIES ----------
function getCurrentMonthKey(): string {
  const d = getNowInTimeZone(getActiveRequestTimeZone());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function recalculateUtilityFromHistory(sub: SubscriptionItem): void {
  if (sub.kind !== 'utility' || !sub.autoRangeFromHistory) return;
  const recent = [...(sub.billHistory ?? [])]
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 12);
  if (recent.length === 0) return;

  const amounts = recent.map((e) => e.amount);
  const avg = amounts.reduce((sum, v) => sum + v, 0) / amounts.length;
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);

  sub.amount = Number(avg.toFixed(2));
  sub.minAmount = Number(min.toFixed(2));
  sub.maxAmount = Number(max.toFixed(2));
}

app.post('/api/subscriptions', async (req, res) => {
  const {
    name,
    kind,
    category,
    cycle,
    amount,
    costMode,
    minAmount,
    maxAmount,
    billingDay,
    notes,
    autoRangeFromHistory,
  } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Name is required.' });
    return;
  }

  const db = readDatabase();
  const billKind = kind === 'utility' ? 'utility' : 'subscription';
  const billCycle = cycle === 'yearly' || cycle === 'quarterly' ? cycle : 'monthly';
  const utilityMode = billKind === 'utility' && costMode === 'range' ? 'range' : 'average';

  const item: SubscriptionItem = {
    id: createId('sub'),
    name: cleanName,
    kind: billKind,
    category: String(category ?? '').trim() || (billKind === 'utility' ? 'Utilities' : 'General'),
    cycle: billCycle,
    costMode: billKind === 'utility' ? utilityMode : undefined,
    amount: typeof amount === 'number' && Number.isFinite(amount) ? amount : undefined,
    minAmount: typeof minAmount === 'number' && Number.isFinite(minAmount) ? minAmount : undefined,
    maxAmount: typeof maxAmount === 'number' && Number.isFinite(maxAmount) ? maxAmount : undefined,
    billingDay:
      typeof billingDay === 'number' && billingDay >= 1 && billingDay <= 31
        ? Math.round(billingDay)
        : undefined,
    active: true,
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    billHistory: [],
    autoRangeFromHistory: billKind === 'utility' ? Boolean(autoRangeFromHistory) : false,
    createdAt: new Date().toISOString(),
  };

  db.subscriptions.unshift(item);
  db.settings.isSampleData = false;
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/subscriptions/:id', async (req, res) => {
  const db = readDatabase();
  const sub = db.subscriptions.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }

  const body = req.body ?? {};
  if (typeof body.name === 'string' && body.name.trim()) sub.name = body.name.trim();
  if (body.kind === 'subscription' || body.kind === 'utility') sub.kind = body.kind;
  if (typeof body.category === 'string' && body.category.trim()) sub.category = body.category.trim();
  if (body.cycle === 'monthly' || body.cycle === 'quarterly' || body.cycle === 'yearly')
    sub.cycle = body.cycle;
  if (body.costMode === 'average' || body.costMode === 'range') sub.costMode = body.costMode;
  if (body.amount === null || body.amount === '') sub.amount = undefined;
  else if (typeof body.amount === 'number' && Number.isFinite(body.amount)) sub.amount = body.amount;
  if (body.minAmount === null || body.minAmount === '') sub.minAmount = undefined;
  else if (typeof body.minAmount === 'number' && Number.isFinite(body.minAmount))
    sub.minAmount = body.minAmount;
  if (body.maxAmount === null || body.maxAmount === '') sub.maxAmount = undefined;
  else if (typeof body.maxAmount === 'number' && Number.isFinite(body.maxAmount))
    sub.maxAmount = body.maxAmount;
  if (body.billingDay === null || body.billingDay === '') sub.billingDay = undefined;
  else if (typeof body.billingDay === 'number' && body.billingDay >= 1 && body.billingDay <= 31)
    sub.billingDay = Math.round(body.billingDay);
  if (typeof body.active === 'boolean') sub.active = body.active;
  if (typeof body.notes === 'string') sub.notes = body.notes.trim() || undefined;
  if (typeof body.autoRangeFromHistory === 'boolean') {
    sub.autoRangeFromHistory = body.autoRangeFromHistory;
    recalculateUtilityFromHistory(sub);
  }
  if (body.lastPaidMonth === null || body.lastPaidMonth === '') {
    sub.lastPaidMonth = undefined;
  } else if (typeof body.lastPaidMonth === 'string' && /^\d{4}-\d{2}$/.test(body.lastPaidMonth)) {
    sub.lastPaidMonth = body.lastPaidMonth;
  }

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/subscriptions/:id/log-bill', async (req, res) => {
  const db = readDatabase();
  const sub = db.subscriptions.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }

  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 0) {
    res.status(400).json({ error: 'Please enter a valid bill amount.' });
    return;
  }

  const rawMonth = typeof req.body?.month === 'string' ? req.body.month.trim() : '';
  const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : getCurrentMonthKey();
  const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim() : undefined;

  if (!Array.isArray(sub.billHistory)) sub.billHistory = [];

  const existing = sub.billHistory.find((e) => e.month === month);
  if (existing) {
    existing.amount = Number(amount.toFixed(2));
    existing.paidAt = new Date().toISOString();
    existing.note = note;
  } else {
    const entry: BillHistoryEntry = {
      id: createId('bill'),
      month,
      amount: Number(amount.toFixed(2)),
      paidAt: new Date().toISOString(),
      note,
    };
    sub.billHistory.push(entry);
    sub.billHistory.sort((a, b) => b.month.localeCompare(a.month));
  }

  if (month === getCurrentMonthKey()) {
    sub.lastPaidMonth = month;
  }

  recalculateUtilityFromHistory(sub);
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.delete('/api/subscriptions/:id/history/:entryId', async (req, res) => {
  const db = readDatabase();
  const sub = db.subscriptions.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }
  const removed = (sub.billHistory ?? []).find((e) => e.id === req.params.entryId);
  const undoLabel = removed ? `Removed ${sub.name} (${removed.month}) bill` : 'Removed bill history';
  const undoToken = removed ? pushUndoSnapshot(undoLabel, db) : undefined;
  sub.billHistory = (sub.billHistory ?? []).filter((e) => e.id !== req.params.entryId);
  if (removed && sub.lastPaidMonth === removed.month) {
    sub.lastPaidMonth = undefined;
  }
  recalculateUtilityFromHistory(sub);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/subscriptions/:id/mark-paid', async (req, res) => {
  const db = readDatabase();
  const sub = db.subscriptions.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }
  const month = getCurrentMonthKey();
  const toggleOff = req.body?.paid === false;

  if (toggleOff) {
    if (sub.lastPaidMonth === month) sub.lastPaidMonth = undefined;
  } else {
    sub.lastPaidMonth = month;
    if (typeof sub.amount === 'number' && Number.isFinite(sub.amount)) {
      if (!Array.isArray(sub.billHistory)) sub.billHistory = [];
      if (!sub.billHistory.some((e) => e.month === month)) {
        sub.billHistory.unshift({
          id: createId('bill'),
          month,
          amount: sub.amount,
          paidAt: new Date().toISOString(),
        });
      }
    }
  }

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/subscriptions/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.subscriptions.find((s) => s.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.name}"` : 'Deleted bill';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.subscriptions = db.subscriptions.filter((s) => s.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

// ---------- TODOS ----------
function formatLocalYyyyMmDd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function parseYyyyMmDd(str?: string): Date | null {
  if (!str) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addMonthsClamped(base: Date, months: number): Date {
  const targetYear = base.getFullYear() + Math.floor((base.getMonth() + months) / 12);
  const targetMonth = (base.getMonth() + months) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(base.getDate(), maxDay));
}

function advanceRecurringDate(dueDate: string | undefined, recurrence: TodoRecurrence): string {
  const now = getNowInTimeZone(getActiveRequestTimeZone());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const existing = parseYyyyMmDd(dueDate);
  // Anchor from existing due date if >= today, otherwise from today so overdue recurring tasks jump forward cleanly
  const anchor = existing && existing >= today ? existing : today;

  if (recurrence === 'daily') {
    const next = new Date(anchor);
    next.setDate(next.getDate() + 1);
    return formatLocalYyyyMmDd(next);
  }
  if (recurrence === 'weekly') {
    const next = new Date(anchor);
    next.setDate(next.getDate() + 7);
    return formatLocalYyyyMmDd(next);
  }
  if (recurrence === 'monthly') {
    return formatLocalYyyyMmDd(addMonthsClamped(anchor, 1));
  }
  if (recurrence === 'quarterly') {
    return formatLocalYyyyMmDd(addMonthsClamped(anchor, 3));
  }
  return formatLocalYyyyMmDd(today);
}

app.post('/api/todos', async (req, res) => {
  const { title, dueDate, notes, priority, recurrence } = req.body ?? {};
  const cleanTitle = String(title ?? '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }

  const validPriority: TodoPriority = priority === 'high' ? 'high' : 'normal';
  const validRecurrence: TodoRecurrence =
    recurrence === 'daily' ||
    recurrence === 'weekly' ||
    recurrence === 'monthly' ||
    recurrence === 'quarterly'
      ? recurrence
      : 'none';

  const db = readDatabase();
  const item: TodoItem = {
    id: createId('todo'),
    title: cleanTitle,
    completed: false,
    dueDate: typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : undefined,
    priority: validPriority,
    recurrence: validRecurrence,
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  db.todos.unshift(item);
  db.settings.isSampleData = false;
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/todos/:id', async (req, res) => {
  const db = readDatabase();
  const todo = db.todos.find((t) => t.id === req.params.id);
  if (!todo) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  const body = req.body ?? {};
  if (typeof body.title === 'string' && body.title.trim()) todo.title = body.title.trim();
  if (body.priority === 'high' || body.priority === 'normal') {
    todo.priority = body.priority;
  }
  if (
    body.recurrence === 'none' ||
    body.recurrence === 'daily' ||
    body.recurrence === 'weekly' ||
    body.recurrence === 'monthly' ||
    body.recurrence === 'quarterly'
  ) {
    todo.recurrence = body.recurrence;
  }
  if (body.dueDate === null || body.dueDate === '') {
    todo.dueDate = undefined;
  } else if (typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)) {
    todo.dueDate = body.dueDate;
  }
  if (typeof body.notes === 'string') todo.notes = body.notes.trim() || undefined;

  if (typeof body.completed === 'boolean') {
    const isRecurring = todo.recurrence && todo.recurrence !== 'none';
    if (body.completed && isRecurring && !body.forceComplete) {
      todo.lastCompletedAt = new Date().toISOString();
      todo.dueDate = advanceRecurringDate(todo.dueDate, todo.recurrence!);
      todo.completed = false;
      todo.completedAt = undefined;
    } else {
      todo.completed = body.completed;
      todo.completedAt = body.completed ? new Date().toISOString() : undefined;
      if (body.completed) todo.lastCompletedAt = todo.completedAt;
    }
  }

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/todos/:id/snooze', async (req, res) => {
  const db = readDatabase();
  const todo = db.todos.find((t) => t.id === req.params.id);
  if (!todo) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  const days = Number(req.body?.days);
  const shiftDays = Number.isFinite(days) && days >= 1 && days <= 90 ? Math.round(days) : 1;

  const now = getNowInTimeZone(getActiveRequestTimeZone());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const existing = parseYyyyMmDd(todo.dueDate);
  const base = existing && existing > today ? existing : today;
  const next = new Date(base);
  next.setDate(next.getDate() + shiftDays);

  todo.dueDate = formatLocalYyyyMmDd(next);
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/todos/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.todos.find((t) => t.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.title}"` : 'Deleted task';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.todos = db.todos.filter((t) => t.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/todos/clear-completed', async (_req, res) => {
  const db = readDatabase();
  db.todos = db.todos.filter((t) => !t.completed);
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

// ---------- GROCERIES ----------
app.post('/api/groceries/stores', async (req, res) => {
  const { name, color } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Store name is required.' });
    return;
  }

  const db = readDatabase();
  const store: GroceryStore = {
    id: createId('store'),
    name: cleanName,
    color: typeof color === 'string' && color.trim() ? color.trim() : '#0f9f76',
    items: [],
    createdAt: new Date().toISOString(),
  };

  db.groceryStores.push(store);
  db.settings.isSampleData = false;
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/groceries/stores/:storeId', async (req, res) => {
  const db = readDatabase();
  const store = db.groceryStores.find((s) => s.id === req.params.storeId);
  if (!store) {
    res.status(404).json({ error: 'Store not found' });
    return;
  }
  const { name, color } = req.body ?? {};
  if (typeof name === 'string' && name.trim()) store.name = name.trim();
  if (typeof color === 'string' && color.trim()) store.color = color.trim();

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/groceries/stores/:storeId', async (req, res) => {
  const db = readDatabase();
  const target = db.groceryStores.find((s) => s.id === req.params.storeId);
  const undoLabel = target ? `Deleted ${target.name} list` : 'Deleted store';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.groceryStores = db.groceryStores.filter((s) => s.id !== req.params.storeId);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/groceries/stores/:storeId/items', async (req, res) => {
  const db = readDatabase();
  const store = db.groceryStores.find((s) => s.id === req.params.storeId);
  if (!store) {
    res.status(404).json({ error: 'Store not found' });
    return;
  }
  const { name, quantity } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Item name is required.' });
    return;
  }

  const item: GroceryItem = {
    id: createId('groc'),
    name: cleanName,
    quantity: typeof quantity === 'string' && quantity.trim() ? quantity.trim() : undefined,
    checked: false,
    createdAt: new Date().toISOString(),
  };

  store.items.unshift(item);
  db.settings.isSampleData = false;
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/groceries/stores/:storeId/items/:itemId', async (req, res) => {
  const db = readDatabase();
  const store = db.groceryStores.find((s) => s.id === req.params.storeId);
  const item = store?.items.find((i) => i.id === req.params.itemId);
  if (!store || !item) {
    res.status(404).json({ error: 'Grocery item not found' });
    return;
  }

  const { name, quantity, checked } = req.body ?? {};
  if (typeof name === 'string' && name.trim()) item.name = name.trim();
  if (quantity === null || quantity === '') item.quantity = undefined;
  else if (typeof quantity === 'string') item.quantity = quantity.trim() || undefined;
  if (typeof checked === 'boolean') item.checked = checked;

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/groceries/stores/:storeId/items/:itemId', async (req, res) => {
  const db = readDatabase();
  const store = db.groceryStores.find((s) => s.id === req.params.storeId);
  if (!store) {
    res.status(404).json({ error: 'Store not found' });
    return;
  }
  const target = store.items.find((i) => i.id === req.params.itemId);
  const undoLabel = target ? `Removed "${target.name}"` : 'Removed grocery item';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  store.items = store.items.filter((i) => i.id !== req.params.itemId);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/groceries/stores/:storeId/clear-checked', async (req, res) => {
  const db = readDatabase();
  const store = db.groceryStores.find((s) => s.id === req.params.storeId);
  if (!store) {
    res.status(404).json({ error: 'Store not found' });
    return;
  }
  store.items = store.items.filter((i) => !i.checked);
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/groceries/stores/:storeId/items/:itemId/move', async (req, res) => {
  const db = readDatabase();
  const sourceStore = db.groceryStores.find((s) => s.id === req.params.storeId);
  const targetStore = db.groceryStores.find((s) => s.id === req.body?.targetStoreId);
  if (!sourceStore || !targetStore) {
    res.status(404).json({ error: 'Source or target store not found.' });
    return;
  }
  const idx = sourceStore.items.findIndex((i) => i.id === req.params.itemId);
  if (idx < 0) {
    res.status(404).json({ error: 'Grocery item not found.' });
    return;
  }
  const [moved] = sourceStore.items.splice(idx, 1);
  targetStore.items.unshift(moved);
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

// ---------- WEATHER ----------
app.get('/api/weather/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }
  const results = await searchWeatherLocations(q);
  res.json({ results });
});

app.post('/api/weather/detect', async (_req, res) => {
  const detected = await detectApproximateLocation();
  if (!detected) {
    res.status(502).json({ error: 'Could not detect your location automatically. Search for your city instead.' });
    return;
  }

  const db = readDatabase();
  const existingLocal = db.weatherLocations.find((l) => l.isLocal);
  if (existingLocal) {
    existingLocal.name = detected.name;
    existingLocal.region = detected.region;
    existingLocal.country = detected.country;
    existingLocal.latitude = detected.latitude;
    existingLocal.longitude = detected.longitude;
    db.settings.activeWeatherLocationId = existingLocal.id;
  } else {
    const newLoc: WeatherLocation = {
      id: createId('wloc'),
      name: detected.name,
      region: detected.region,
      country: detected.country,
      latitude: detected.latitude,
      longitude: detected.longitude,
      isLocal: true,
      createdAt: new Date().toISOString(),
    };
    db.weatherLocations.unshift(newLoc);
    db.settings.activeWeatherLocationId = newLoc.id;
  }

  writeDatabase(db);
  res.json(await buildSnapshot(true));
});

app.post('/api/weather/locations', async (req, res) => {
  const { name, region, country, latitude, longitude, isLocal, setActive } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  const lat = Number(latitude);
  const lon = Number(longitude);

  if (!cleanName || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.status(400).json({ error: 'Valid location name and coordinates are required.' });
    return;
  }

  const db = readDatabase();

  // If setting a new local GPS location, update existing local entry if present
  if (isLocal) {
    const existingLocal = db.weatherLocations.find((l) => l.isLocal);
    if (existingLocal) {
      existingLocal.name = cleanName;
      existingLocal.region = typeof region === 'string' && region.trim() ? region.trim() : undefined;
      existingLocal.country = typeof country === 'string' && country.trim() ? country.trim() : undefined;
      existingLocal.latitude = Number(lat.toFixed(4));
      existingLocal.longitude = Number(lon.toFixed(4));
      db.settings.activeWeatherLocationId = existingLocal.id;
      writeDatabase(db);
      res.json(await buildSnapshot(false));
      return;
    }
  }

  // Avoid adding exact duplicate coordinates
  const dup = db.weatherLocations.find(
    (l) => Math.abs(l.latitude - lat) < 0.05 && Math.abs(l.longitude - lon) < 0.05
  );
  if (dup) {
    db.settings.activeWeatherLocationId = dup.id;
    writeDatabase(db);
    res.json(await buildSnapshot(false));
    return;
  }

  const newLoc: WeatherLocation = {
    id: createId('wloc'),
    name: cleanName,
    region: typeof region === 'string' && region.trim() ? region.trim() : undefined,
    country: typeof country === 'string' && country.trim() ? country.trim() : undefined,
    latitude: Number(lat.toFixed(4)),
    longitude: Number(lon.toFixed(4)),
    isLocal: Boolean(isLocal),
    createdAt: new Date().toISOString(),
  };

  if (isLocal) {
    db.weatherLocations.unshift(newLoc);
  } else {
    db.weatherLocations.push(newLoc);
  }

  if (setActive !== false || !db.settings.activeWeatherLocationId) {
    db.settings.activeWeatherLocationId = newLoc.id;
  }

  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.delete('/api/weather/locations/:id', async (req, res) => {
  const db = readDatabase();
  db.weatherLocations = db.weatherLocations.filter((l) => l.id !== req.params.id);
  if (db.settings.activeWeatherLocationId === req.params.id) {
    db.settings.activeWeatherLocationId = db.weatherLocations[0]?.id;
  }
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

// ---------- RESEARCH & SUPPLY CHAIN (SPLC) ----------
app.get('/api/research/:symbol', async (req, res) => {
  try {
    const clean = String(req.params.symbol ?? '').trim().toUpperCase();
    if (!clean || !/^[A-Z0-9.-]{1,12}$/.test(clean)) {
      res.status(400).json({ error: 'Please provide a valid ticker symbol.' });
      return;
    }
    res.json(await buildResearchPayload(clean));
  } catch (err) {
    console.error('Failed to load research profile:', err);
    res.status(500).json({ error: 'Failed to load company research data.' });
  }
});

app.post('/api/research/:symbol/scan-10k', async (req, res) => {
  try {
    const clean = String(req.params.symbol ?? '').trim().toUpperCase();
    if (!clean || !/^[A-Z0-9.-]{1,12}$/.test(clean)) {
      res.status(400).json({ error: 'Please provide a valid ticker symbol.' });
      return;
    }
    const force = req.query.force === 'true' || req.body?.force === true;
    await scanLatest10K(clean, force);
    res.json(await buildResearchPayload(clean));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to scan SEC 10-K filing.';
    res.status(422).json({ error: message });
  }
});

app.post('/api/research/edges', async (req, res) => {
  const {
    focalSymbol,
    supplierName,
    supplierSymbol,
    customerName,
    customerSymbol,
    role,
    dependency,
    exposure,
    citation,
    filingDate,
  } = req.body ?? {};

  const cleanSupName = String(supplierName ?? '').trim();
  const cleanCustName = String(customerName ?? '').trim();
  if (!cleanSupName || !cleanCustName) {
    res.status(400).json({ error: 'Both supplier name and customer name are required.' });
    return;
  }

  const dep: SupplyChainDependency =
    dependency === 'high' || dependency === 'low' ? dependency : 'medium';

  const cleanSupSym =
    typeof supplierSymbol === 'string' && supplierSymbol.trim()
      ? supplierSymbol.trim().toUpperCase()
      : undefined;
  const cleanCustSym =
    typeof customerSymbol === 'string' && customerSymbol.trim()
      ? customerSymbol.trim().toUpperCase()
      : undefined;

  const db = readDatabase();
  const edge: SupplyChainEdge = {
    id: createId('edge'),
    supplierName: cleanSupName,
    supplierSymbol: cleanSupSym,
    customerName: cleanCustName,
    customerSymbol: cleanCustSym,
    role: String(role ?? '').trim() || 'Supply Chain Partner',
    dependency: dep,
    exposure: typeof exposure === 'string' && exposure.trim() ? exposure.trim() : undefined,
    citation: typeof citation === 'string' && citation.trim() ? citation.trim() : undefined,
    filingDate: typeof filingDate === 'string' && filingDate.trim() ? filingDate.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  db.supplyChainEdges.unshift(edge);
  writeDatabase(db);

  const target =
    typeof focalSymbol === 'string' && focalSymbol.trim()
      ? focalSymbol.trim().toUpperCase()
      : cleanCustSym || cleanSupSym || '';

  res.status(201).json({
    edge,
    research: target ? await buildResearchPayload(target) : null,
  });
});

app.patch('/api/research/edges/:id', async (req, res) => {
  const db = readDatabase();
  const edge = db.supplyChainEdges.find((e) => e.id === req.params.id);
  if (!edge) {
    res.status(404).json({ error: 'Supply-chain link not found.' });
    return;
  }

  const body = req.body ?? {};
  if (typeof body.supplierName === 'string' && body.supplierName.trim()) {
    edge.supplierName = body.supplierName.trim();
  }
  if (body.supplierSymbol === null || body.supplierSymbol === '') {
    edge.supplierSymbol = undefined;
  } else if (typeof body.supplierSymbol === 'string' && body.supplierSymbol.trim()) {
    edge.supplierSymbol = body.supplierSymbol.trim().toUpperCase();
  }
  if (typeof body.customerName === 'string' && body.customerName.trim()) {
    edge.customerName = body.customerName.trim();
  }
  if (body.customerSymbol === null || body.customerSymbol === '') {
    edge.customerSymbol = undefined;
  } else if (typeof body.customerSymbol === 'string' && body.customerSymbol.trim()) {
    edge.customerSymbol = body.customerSymbol.trim().toUpperCase();
  }
  if (typeof body.role === 'string' && body.role.trim()) edge.role = body.role.trim();
  if (body.dependency === 'high' || body.dependency === 'medium' || body.dependency === 'low') {
    edge.dependency = body.dependency;
  }
  if (typeof body.exposure === 'string') edge.exposure = body.exposure.trim() || undefined;
  if (typeof body.citation === 'string') edge.citation = body.citation.trim() || undefined;

  writeDatabase(db);

  const target =
    typeof body.focalSymbol === 'string' && body.focalSymbol.trim()
      ? body.focalSymbol.trim().toUpperCase()
      : edge.customerSymbol || edge.supplierSymbol || '';

  res.json({
    edge,
    research: target ? await buildResearchPayload(target) : null,
  });
});

app.delete('/api/research/edges/:id', async (req, res) => {
  const db = readDatabase();
  db.supplyChainEdges = db.supplyChainEdges.filter((e) => e.id !== req.params.id);
  writeDatabase(db);

  const focal = typeof req.query.focal === 'string' ? req.query.focal.trim().toUpperCase() : '';
  res.json({
    ok: true,
    research: focal ? await buildResearchPayload(focal) : null,
  });
});

// ---------- CALENDAR / AGENDA ----------
app.post('/api/calendar/feeds', async (req, res) => {
  const { name, url, color } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  const cleanUrl = String(url ?? '').trim();
  if (!cleanName || !cleanUrl || !/^(https?|webcal):\/\//i.test(cleanUrl)) {
    res.status(400).json({ error: 'Please provide a calendar name and a valid https:// or webcal:// .ics URL.' });
    return;
  }

  const db = readDatabase();
  const feed: CalendarFeedSource = {
    id: createId('calfeed'),
    name: cleanName,
    url: cleanUrl,
    color: typeof color === 'string' && color.trim() ? color.trim() : '#0284c7',
    enabled: true,
    createdAt: new Date().toISOString(),
  };

  db.calendarFeeds.push(feed);
  writeDatabase(db);
  clearCalendarFeedCache(feed.id);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/calendar/feeds/:id', async (req, res) => {
  const db = readDatabase();
  const feed = db.calendarFeeds.find((f) => f.id === req.params.id);
  if (!feed) {
    res.status(404).json({ error: 'Calendar feed not found.' });
    return;
  }
  const { name, url, color, enabled } = req.body ?? {};
  if (typeof name === 'string' && name.trim()) feed.name = name.trim();
  if (typeof url === 'string' && /^(https?|webcal):\/\//i.test(url.trim())) {
    feed.url = url.trim();
    clearCalendarFeedCache(feed.id);
  }
  if (typeof color === 'string' && color.trim()) feed.color = color.trim();
  if (typeof enabled === 'boolean') feed.enabled = enabled;

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/calendar/feeds/:id', async (req, res) => {
  const db = readDatabase();
  db.calendarFeeds = db.calendarFeeds.filter((f) => f.id !== req.params.id);
  const feedPrefix = `ics_${req.params.id}_`;
  db.hiddenCalendarEvents = (db.hiddenCalendarEvents ?? []).filter(
    (h) => !h.id.startsWith(feedPrefix)
  );
  clearCalendarFeedCache(req.params.id);
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/calendar/refresh', async (_req, res) => {
  clearCalendarFeedCache();
  res.json(await buildSnapshot(true));
});

app.post('/api/calendar/events', async (req, res) => {
  const { title, date, startTime, endTime, location, notes } = req.body ?? {};
  const cleanTitle = String(title ?? '').trim();
  const cleanDate = String(date ?? '').trim();
  if (!cleanTitle || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    res.status(400).json({ error: 'Event title and valid date (YYYY-MM-DD) are required.' });
    return;
  }

  const db = readDatabase();
  const ev: ManualCalendarEvent = {
    id: createId('ev'),
    title: cleanTitle,
    date: cleanDate,
    startTime:
      typeof startTime === 'string' && /^\d{2}:\d{2}$/.test(startTime) ? startTime : undefined,
    endTime: typeof endTime === 'string' && /^\d{2}:\d{2}$/.test(endTime) ? endTime : undefined,
    location: typeof location === 'string' && location.trim() ? location.trim() : undefined,
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  db.manualEvents.push(ev);
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/calendar/events/:id', async (req, res) => {
  const db = readDatabase();
  const ev = db.manualEvents.find((e) => e.id === req.params.id);
  if (!ev) {
    res.status(404).json({ error: 'Event not found.' });
    return;
  }
  const { title, date, startTime, endTime, location, notes } = req.body ?? {};
  if (typeof title === 'string' && title.trim()) ev.title = title.trim();
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    ev.date = date.trim();
  }
  if (startTime === null || startTime === '') {
    ev.startTime = undefined;
  } else if (typeof startTime === 'string' && /^\d{2}:\d{2}$/.test(startTime)) {
    ev.startTime = startTime;
  }
  if (endTime === null || endTime === '') {
    ev.endTime = undefined;
  } else if (typeof endTime === 'string' && /^\d{2}:\d{2}$/.test(endTime)) {
    ev.endTime = endTime;
  }
  if (location === null) ev.location = undefined;
  else if (typeof location === 'string') ev.location = location.trim() || undefined;
  if (notes === null) ev.notes = undefined;
  else if (typeof notes === 'string') ev.notes = notes.trim() || undefined;

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/calendar/events/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.manualEvents.find((e) => e.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.title}"` : 'Deleted event';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.manualEvents = db.manualEvents.filter((e) => e.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/calendar/hidden', async (req, res) => {
  const { id, scope, title, date, sourceName } = req.body ?? {};
  const cleanId = String(id ?? '').trim();
  const cleanTitle = String(title ?? '').trim() || 'Synced event';
  const cleanScope = scope === 'series' ? 'series' : 'occurrence';
  if (!cleanId) {
    res.status(400).json({ error: 'Event ID is required to hide a synced event.' });
    return;
  }

  const db = readDatabase();
  const undoLabel =
    cleanScope === 'series'
      ? `Removed all repeats of "${cleanTitle}" from agenda`
      : `Removed "${cleanTitle}" from agenda`;
  const undoToken = pushUndoSnapshot(undoLabel, db);

  const existing = db.hiddenCalendarEvents ?? [];
  if (!existing.some((h) => h.id === cleanId && h.scope === cleanScope)) {
    existing.unshift({
      id: cleanId,
      scope: cleanScope,
      title: cleanTitle,
      date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
      sourceName: typeof sourceName === 'string' && sourceName.trim() ? sourceName.trim() : undefined,
      hiddenAt: new Date().toISOString(),
    });
  }
  db.hiddenCalendarEvents = existing;
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

app.post('/api/calendar/hidden/restore', async (req, res) => {
  const { id, all } = req.body ?? {};
  const db = readDatabase();
  if (all === true) {
    db.hiddenCalendarEvents = [];
  } else if (typeof id === 'string' && id.trim()) {
    db.hiddenCalendarEvents = (db.hiddenCalendarEvents ?? []).filter((h) => h.id !== id.trim());
  }
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

// ---------- HOME & VEHICLE UPKEEP ----------
const VALID_UPKEEP_CATS: UpkeepCategory[] = [
  'Vehicle',
  'Home',
  'Health',
  'Documents',
  'Appliances',
  'Other',
];

function computeNextUpkeepDate(baseDateStr: string | undefined, intervalMonths?: number): string | undefined {
  if (!baseDateStr || !intervalMonths || intervalMonths <= 0) return undefined;
  const base = parseYyyyMmDd(baseDateStr);
  if (!base) return undefined;
  return formatLocalYyyyMmDd(addMonthsClamped(base, Math.round(intervalMonths)));
}

app.post('/api/upkeep', async (req, res) => {
  const {
    name,
    category,
    intervalMonths,
    intervalMiles,
    lastCompletedDate,
    nextDueDate,
    lastMileage,
    provider,
    notes,
  } = req.body ?? {};
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Upkeep item name is required.' });
    return;
  }

  const cat: UpkeepCategory = VALID_UPKEEP_CATS.includes(category) ? category : 'Home';
  const months =
    typeof intervalMonths === 'number' && intervalMonths > 0 ? Math.round(intervalMonths) : undefined;
  const lastDate =
    typeof lastCompletedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastCompletedDate)
      ? lastCompletedDate
      : undefined;
  const explicitNext =
    typeof nextDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)
      ? nextDueDate
      : undefined;
  const computedNext = explicitNext ?? computeNextUpkeepDate(lastDate ?? formatLocalYyyyMmDd(new Date()), months);

  const db = readDatabase();
  const item: UpkeepItem = {
    id: createId('upk'),
    name: cleanName,
    category: cat,
    intervalMonths: months,
    intervalMiles:
      typeof intervalMiles === 'number' && intervalMiles > 0 ? Math.round(intervalMiles) : undefined,
    lastCompletedDate: lastDate,
    nextDueDate: computedNext,
    lastMileage: typeof lastMileage === 'number' && lastMileage >= 0 ? Math.round(lastMileage) : undefined,
    provider: typeof provider === 'string' && provider.trim() ? provider.trim() : undefined,
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    history: [],
    createdAt: new Date().toISOString(),
  };

  db.upkeepItems.unshift(item);
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/upkeep/:id', async (req, res) => {
  const db = readDatabase();
  const item = db.upkeepItems.find((u) => u.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Upkeep item not found.' });
    return;
  }
  const b = req.body ?? {};
  if (typeof b.name === 'string' && b.name.trim()) item.name = b.name.trim();
  if (VALID_UPKEEP_CATS.includes(b.category)) item.category = b.category;
  if (b.intervalMonths === null || b.intervalMonths === '') item.intervalMonths = undefined;
  else if (typeof b.intervalMonths === 'number' && b.intervalMonths > 0)
    item.intervalMonths = Math.round(b.intervalMonths);
  if (b.intervalMiles === null || b.intervalMiles === '') item.intervalMiles = undefined;
  else if (typeof b.intervalMiles === 'number' && b.intervalMiles > 0)
    item.intervalMiles = Math.round(b.intervalMiles);
  if (b.nextDueDate === null || b.nextDueDate === '') item.nextDueDate = undefined;
  else if (typeof b.nextDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.nextDueDate))
    item.nextDueDate = b.nextDueDate;
  if (typeof b.provider === 'string') item.provider = b.provider.trim() || undefined;
  if (typeof b.notes === 'string') item.notes = b.notes.trim() || undefined;

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/upkeep/:id/log', async (req, res) => {
  const db = readDatabase();
  const item = db.upkeepItems.find((u) => u.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Upkeep item not found.' });
    return;
  }
  const rawDate = typeof req.body?.date === 'string' ? req.body.date.trim() : '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : formatLocalYyyyMmDd(new Date());
  const cost = typeof req.body?.cost === 'number' && Number.isFinite(req.body.cost) ? req.body.cost : undefined;
  const mileage =
    typeof req.body?.mileage === 'number' && Number.isFinite(req.body.mileage)
      ? Math.round(req.body.mileage)
      : undefined;
  const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim() : undefined;

  if (!Array.isArray(item.history)) item.history = [];
  const entry: UpkeepLogEntry = {
    id: createId('ulog'),
    date,
    cost,
    mileage,
    note,
  };
  item.history.unshift(entry);
  item.lastCompletedDate = date;
  if (typeof mileage === 'number') item.lastMileage = mileage;

  if (item.intervalMonths && item.intervalMonths > 0) {
    item.nextDueDate = computeNextUpkeepDate(date, item.intervalMonths);
  } else {
    item.nextDueDate = undefined;
  }

  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.delete('/api/upkeep/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.upkeepItems.find((u) => u.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.name}"` : 'Deleted upkeep item';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.upkeepItems = db.upkeepItems.filter((u) => u.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

// ---------- RECIPE BOX ----------
const VALID_RECIPE_CATS: RecipeCategory[] = [
  'Dinner',
  'Lunch',
  'Breakfast',
  'Snack',
  'Dessert',
  'Drink',
];

app.post('/api/recipes', async (req, res) => {
  const { title, category, prepMinutes, servings, sourceUrl, favorite, tags, ingredients, instructions } =
    req.body ?? {};
  const cleanTitle = String(title ?? '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Recipe title is required.' });
    return;
  }

  const db = readDatabase();
  const parsedIngredients = Array.isArray(ingredients)
    ? ingredients
        .map((ing: { name?: string; quantity?: string }) => ({
          id: createId('ing'),
          name: String(ing?.name ?? '').trim(),
          quantity: typeof ing?.quantity === 'string' && ing.quantity.trim() ? ing.quantity.trim() : undefined,
        }))
        .filter((ing) => ing.name.length > 0)
    : [];

  const parsedTags = Array.isArray(tags)
    ? tags.map((t: unknown) => String(t).trim()).filter(Boolean)
    : [];

  const recipe: RecipeItem = {
    id: createId('rec'),
    title: cleanTitle,
    category: VALID_RECIPE_CATS.includes(category) ? category : 'Dinner',
    prepMinutes:
      typeof prepMinutes === 'number' && prepMinutes > 0 ? Math.round(prepMinutes) : undefined,
    servings: typeof servings === 'string' && servings.trim() ? servings.trim() : undefined,
    sourceUrl: typeof sourceUrl === 'string' && sourceUrl.trim() ? sourceUrl.trim() : undefined,
    favorite: Boolean(favorite),
    tags: parsedTags,
    ingredients: parsedIngredients,
    instructions: typeof instructions === 'string' ? instructions.trim() : '',
    createdAt: new Date().toISOString(),
  };

  db.recipes.unshift(recipe);
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/recipes/:id', async (req, res) => {
  const db = readDatabase();
  const recipe = db.recipes.find((r) => r.id === req.params.id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe not found.' });
    return;
  }
  const b = req.body ?? {};
  if (typeof b.title === 'string' && b.title.trim()) recipe.title = b.title.trim();
  if (VALID_RECIPE_CATS.includes(b.category)) recipe.category = b.category;
  if (b.prepMinutes === null || b.prepMinutes === '') recipe.prepMinutes = undefined;
  else if (typeof b.prepMinutes === 'number' && b.prepMinutes > 0)
    recipe.prepMinutes = Math.round(b.prepMinutes);
  if (typeof b.servings === 'string') recipe.servings = b.servings.trim() || undefined;
  if (typeof b.sourceUrl === 'string') recipe.sourceUrl = b.sourceUrl.trim() || undefined;
  if (typeof b.favorite === 'boolean') recipe.favorite = b.favorite;
  if (Array.isArray(b.tags)) {
    recipe.tags = b.tags.map((t: unknown) => String(t).trim()).filter(Boolean);
  }
  if (Array.isArray(b.ingredients)) {
    recipe.ingredients = b.ingredients
      .map((ing: { id?: string; name?: string; quantity?: string }) => ({
        id: typeof ing?.id === 'string' && ing.id ? ing.id : createId('ing'),
        name: String(ing?.name ?? '').trim(),
        quantity: typeof ing?.quantity === 'string' && ing.quantity.trim() ? ing.quantity.trim() : undefined,
      }))
      .filter((ing: { name: string }) => ing.name.length > 0);
  }
  if (typeof b.instructions === 'string') recipe.instructions = b.instructions.trim();

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/recipes/:id/send-to-groceries', async (req, res) => {
  const db = readDatabase();
  const recipe = db.recipes.find((r) => r.id === req.params.id);
  const store = db.groceryStores.find((s) => s.id === req.body?.storeId);
  if (!recipe || !store) {
    res.status(404).json({ error: 'Recipe or target grocery store not found.' });
    return;
  }

  let toSend: Array<{ name: string; quantity?: string }>;

  if (Array.isArray(req.body?.items) && req.body.items.length > 0) {
    toSend = req.body.items
      .map((item: { name?: string; quantity?: string }) => ({
        name: String(item?.name ?? '').trim(),
        quantity:
          typeof item?.quantity === 'string' && item.quantity.trim()
            ? item.quantity.trim()
            : undefined,
      }))
      .filter((i: { name: string }) => i.name.length > 0);
  } else {
    const selectedIds: Set<string> | null = Array.isArray(req.body?.ingredientIds)
      ? new Set(req.body.ingredientIds.map(String))
      : null;

    toSend = selectedIds
      ? recipe.ingredients.filter((ing) => selectedIds.has(ing.id))
      : recipe.ingredients;
  }

  const existingUncheckedNames = new Set(
    store.items.filter((i) => !i.checked).map((i) => i.name.trim().toLowerCase())
  );

  const now = new Date().toISOString();
  for (const ing of toSend) {
    const key = ing.name.trim().toLowerCase();
    if (existingUncheckedNames.has(key)) continue;
    store.items.unshift({
      id: createId('groc'),
      name: ing.name,
      quantity: ing.quantity,
      checked: false,
      createdAt: now,
    });
    existingUncheckedNames.add(key);
  }

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/recipes/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.recipes.find((r) => r.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.title}"` : 'Deleted recipe';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.recipes = db.recipes.filter((r) => r.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

// ---------- SHELF (READING, WATCHLIST & QUICK LINKS) ----------
const VALID_SHELF_KINDS: ShelfKind[] = ['link', 'article', 'book', 'movie', 'show', 'video'];
const VALID_SHELF_STATUS: ShelfStatus[] = ['saved', 'in_progress', 'done'];

app.post('/api/shelf', async (req, res) => {
  const { title, url, kind, status, pinned, tags, notes } = req.body ?? {};
  const cleanTitle = String(title ?? '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Title is required.' });
    return;
  }

  const db = readDatabase();
  const item: ShelfItem = {
    id: createId('shf'),
    title: cleanTitle,
    url: typeof url === 'string' && url.trim() ? url.trim() : undefined,
    kind: VALID_SHELF_KINDS.includes(kind) ? kind : 'article',
    status: VALID_SHELF_STATUS.includes(status) ? status : 'saved',
    pinned: Boolean(pinned),
    tags: Array.isArray(tags) ? tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [],
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  db.shelfItems.unshift(item);
  writeDatabase(db);
  res.status(201).json(await buildSnapshot(false));
});

app.patch('/api/shelf/:id', async (req, res) => {
  const db = readDatabase();
  const item = db.shelfItems.find((s) => s.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Item not found.' });
    return;
  }
  const b = req.body ?? {};
  if (typeof b.title === 'string' && b.title.trim()) item.title = b.title.trim();
  if (typeof b.url === 'string') item.url = b.url.trim() || undefined;
  if (VALID_SHELF_KINDS.includes(b.kind)) item.kind = b.kind;
  if (VALID_SHELF_STATUS.includes(b.status)) item.status = b.status;
  if (typeof b.pinned === 'boolean') item.pinned = b.pinned;
  if (Array.isArray(b.tags)) {
    item.tags = b.tags.map((t: unknown) => String(t).trim()).filter(Boolean);
  }
  if (typeof b.notes === 'string') item.notes = b.notes.trim() || undefined;

  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.delete('/api/shelf/:id', async (req, res) => {
  const db = readDatabase();
  const target = db.shelfItems.find((s) => s.id === req.params.id);
  const undoLabel = target ? `Deleted "${target.title}"` : 'Deleted shelf item';
  const undoToken = target ? pushUndoSnapshot(undoLabel, db) : undefined;
  db.shelfItems = db.shelfItems.filter((s) => s.id !== req.params.id);
  writeDatabase(db);
  res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
});

// ---------- UNDO & BACKUP / RESTORE ----------
app.post('/api/undo', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : undefined;
  const restored = popUndoSnapshot(token);
  if (!restored) {
    res.status(404).json({ error: 'Nothing available to undo.' });
    return;
  }
  writeDatabase(restored.db);
  clearCalendarFeedCache();
  res.json(await buildSnapshot(false));
});

app.get('/api/backup/export', (_req, res) => {
  const db = readDatabase();
  const dateKey = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="my-life-backup-${dateKey}.json"`);
  res.send(JSON.stringify(db, null, 2));
});

app.post('/api/backup/import', async (req, res) => {
  try {
    const validated = normalizeBackupPayload(req.body);
    const current = readDatabase();
    const undoLabel = 'Imported backup file';
    const undoToken = pushUndoSnapshot(undoLabel, current);
    writeDatabase(validated);
    clearCalendarFeedCache();
    res.json({ ...(await buildSnapshot(false)), undoToken, undoLabel });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid backup file.' });
  }
});

// ---------- FEED & SETTINGS ----------
app.post('/api/feed/:id/dismiss', async (req, res) => {
  const db = readDatabase();
  const feedId = decodeURIComponent(req.params.id);
  if (!db.settings.dismissedFeedIds.includes(feedId)) {
    db.settings.dismissedFeedIds.push(feedId);
    // Keep list bounded
    if (db.settings.dismissedFeedIds.length > 200) {
      db.settings.dismissedFeedIds = db.settings.dismissedFeedIds.slice(-200);
    }
    writeDatabase(db);
  }
  res.json(await buildSnapshot(false));
});

app.post('/api/feed/restore', async (_req, res) => {
  const db = readDatabase();
  db.settings.dismissedFeedIds = [];
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.patch('/api/settings', async (req, res) => {
  const db = readDatabase();
  const {
    stockAlertThresholdPercent,
    billUpcomingDays,
    upkeepUpcomingDays,
    enabledFeedSources,
    autoRefreshMinutes,
    temperatureUnit,
    activeWeatherLocationId,
  } = req.body ?? {};
  if (
    typeof stockAlertThresholdPercent === 'number' &&
    stockAlertThresholdPercent >= 0.1 &&
    stockAlertThresholdPercent <= 50
  ) {
    db.settings.stockAlertThresholdPercent = stockAlertThresholdPercent;
  }
  if (typeof billUpcomingDays === 'number' && billUpcomingDays >= 0 && billUpcomingDays <= 14) {
    db.settings.billUpcomingDays = Math.round(billUpcomingDays);
  }
  if (
    typeof upkeepUpcomingDays === 'number' &&
    upkeepUpcomingDays >= 1 &&
    upkeepUpcomingDays <= 60
  ) {
    db.settings.upkeepUpcomingDays = Math.round(upkeepUpcomingDays);
  }
  if (enabledFeedSources && typeof enabledFeedSources === 'object' && !Array.isArray(enabledFeedSources)) {
    db.settings.enabledFeedSources = {
      ...(db.settings.enabledFeedSources ?? {}),
      ...enabledFeedSources,
    };
  }
  if (
    typeof autoRefreshMinutes === 'number' &&
    [0, 5, 15, 30].includes(Math.round(autoRefreshMinutes))
  ) {
    db.settings.autoRefreshMinutes = Math.round(autoRefreshMinutes);
  }
  if (temperatureUnit === 'fahrenheit' || temperatureUnit === 'celsius') {
    db.settings.temperatureUnit = temperatureUnit;
  }
  if (typeof activeWeatherLocationId === 'string') {
    if (db.weatherLocations.some((l) => l.id === activeWeatherLocationId)) {
      db.settings.activeWeatherLocationId = activeWeatherLocationId;
    }
  }
  writeDatabase(db);
  res.json(await buildSnapshot(false));
});

app.post('/api/reset-sample', async (_req, res) => {
  const current = readDatabase();
  const empty = createEmptyDatabase();
  // Preserve saved weather, supply-chain research, and personal modules when clearing sample data
  empty.weatherLocations = current.weatherLocations;
  empty.supplyChainEdges = current.supplyChainEdges;
  empty.calendarFeeds = current.calendarFeeds;
  empty.manualEvents = current.manualEvents;
  empty.hiddenCalendarEvents = current.hiddenCalendarEvents ?? [];
  empty.upkeepItems = current.upkeepItems;
  empty.recipes = current.recipes;
  empty.shelfItems = current.shelfItems;
  empty.settings.temperatureUnit = current.settings.temperatureUnit;
  empty.settings.activeWeatherLocationId = current.settings.activeWeatherLocationId;
  writeDatabase(empty);
  res.json(await buildSnapshot(false));
});

// Serve built frontend & listen only when running as a standalone Node server (not inside Netlify Functions)
if (!isCloudBlobMode()) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, () => {
    console.log(`My Life API running on http://localhost:${PORT}`);
  });
}
