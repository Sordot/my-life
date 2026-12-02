import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getStore } from '@netlify/blobs';
import type { AppDatabase } from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const BLOB_STORE_NAME = 'my-life-data';
const BLOB_DB_KEY = 'db';
const BLOB_UNDO_KEY = 'undo-latest';

export function isCloudBlobMode(): boolean {
  return Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

interface CloudRequestState {
  db: AppDatabase | null;
  dirty: boolean;
  undoDirty: boolean;
}

const cloudRequestStorage = new AsyncLocalStorage<CloudRequestState>();

// Fallback state when cloud mode runs outside runWithCloudDatabaseContext
const fallbackCloudState: CloudRequestState = {
  db: null,
  dirty: false,
  undoDirty: false,
};

function getCloudState(): CloudRequestState {
  return cloudRequestStorage.getStore() ?? fallbackCloudState;
}

function getBlobStore(strong = true) {
  return strong
    ? getStore({ name: BLOB_STORE_NAME, consistency: 'strong' })
    : getStore(BLOB_STORE_NAME);
}

async function readBlobJson<T>(key: string): Promise<T | null> {
  try {
    const store = getBlobStore(true);
    return (await store.get(key, { type: 'json', consistency: 'strong' })) as T | null;
  } catch (err) {
    if (err instanceof Error && err.name === 'BlobsConsistencyError') {
      const fallbackStore = getBlobStore(false);
      return (await fallbackStore.get(key, { type: 'json' })) as T | null;
    }
    throw err;
  }
}

export async function runWithCloudDatabaseContext<T>(fn: () => Promise<T>): Promise<T> {
  const state: CloudRequestState = { db: null, dirty: false, undoDirty: false };
  return await cloudRequestStorage.run(state, async () => {
    await hydrateCloudDatabase();
    const result = await fn();
    await flushCloudDatabase();
    return result;
  });
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function formatDateOffset(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getBillingDayOffset(daysOffset: number): number {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.getDate();
}

export function createDefaultSeedData(): AppDatabase {
  const now = new Date().toISOString();

  return {
    stocks: [
      {
        id: createId('stk'),
        symbol: 'AAPL',
        name: 'Apple Inc.',
        type: 'holding',
        shares: 18,
        avgCost: 192.5,
        manualPrice: 229.8,
        manualChangePercent: 1.42,
        notes: 'Core long-term position',
        createdAt: now,
      },
      {
        id: createId('stk'),
        symbol: 'NVDA',
        name: 'NVIDIA Corporation',
        type: 'holding',
        shares: 25,
        avgCost: 112.0,
        manualPrice: 141.6,
        manualChangePercent: 3.45,
        notes: 'Watch earnings volatility',
        createdAt: now,
      },
      {
        id: createId('stk'),
        symbol: 'VTI',
        name: 'Vanguard Total Stock Market ETF',
        type: 'holding',
        shares: 40,
        avgCost: 262.0,
        manualPrice: 294.2,
        manualChangePercent: 0.64,
        notes: 'Index core',
        createdAt: now,
      },
      {
        id: createId('stk'),
        symbol: 'MSFT',
        name: 'Microsoft Corporation',
        type: 'watching',
        manualPrice: 421.3,
        manualChangePercent: -2.35,
        notes: 'Watching for pullback entry',
        createdAt: now,
      },
    ],
    subscriptions: [
      {
        id: createId('sub'),
        name: 'Spotify Duo',
        kind: 'subscription',
        category: 'Streaming',
        cycle: 'monthly',
        amount: 16.99,
        billingDay: getBillingDayOffset(0),
        active: true,
        notes: 'Music & audiobooks',
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'iCloud+ (2TB)',
        kind: 'subscription',
        category: 'Software',
        cycle: 'monthly',
        amount: 9.99,
        billingDay: getBillingDayOffset(2),
        active: true,
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'Gym Membership',
        kind: 'subscription',
        category: 'Fitness',
        cycle: 'monthly',
        amount: 48.0,
        billingDay: 1,
        active: true,
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'Amazon Prime',
        kind: 'subscription',
        category: 'Shopping',
        cycle: 'yearly',
        amount: 139.0,
        billingDay: 14,
        active: true,
        notes: 'Billed annually',
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'Electric & Gas',
        kind: 'utility',
        category: 'Utilities',
        cycle: 'monthly',
        costMode: 'range',
        minAmount: 115,
        maxAmount: 175,
        billingDay: getBillingDayOffset(3),
        active: true,
        notes: 'Higher in peak summer/winter',
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'Fiber Internet',
        kind: 'utility',
        category: 'Utilities',
        cycle: 'monthly',
        costMode: 'average',
        amount: 75,
        billingDay: 18,
        active: true,
        createdAt: now,
      },
      {
        id: createId('sub'),
        name: 'Water & Trash',
        kind: 'utility',
        category: 'Utilities',
        cycle: 'monthly',
        costMode: 'range',
        minAmount: 45,
        maxAmount: 65,
        billingDay: 22,
        active: true,
        createdAt: now,
      },
    ],
    todos: [
      {
        id: createId('todo'),
        title: 'Confirm haircut appointment for 4:00 PM',
        completed: false,
        dueDate: formatDateOffset(0),
        createdAt: now,
      },
      {
        id: createId('todo'),
        title: 'Review monthly credit card statement',
        completed: false,
        dueDate: formatDateOffset(1),
        createdAt: now,
      },
      {
        id: createId('todo'),
        title: 'Schedule car tire rotation',
        completed: false,
        dueDate: formatDateOffset(5),
        createdAt: now,
      },
      {
        id: createId('todo'),
        title: 'Organize garage shelf & donate old gear',
        completed: false,
        createdAt: now,
      },
    ],
    groceryStores: [
      {
        id: createId('store'),
        name: "Trader Joe's",
        color: '#0f9f76',
        createdAt: now,
        items: [
          { id: createId('groc'), name: 'Honeycrisp apples', quantity: '4', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Oat milk', quantity: '2 cartons', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Sourdough loaf', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Chili onion crunch', checked: true, createdAt: now },
        ],
      },
      {
        id: createId('store'),
        name: 'Costco',
        color: '#0284c7',
        createdAt: now,
        items: [
          { id: createId('groc'), name: 'Sparkling water case', quantity: '1', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Olive oil', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Paper towels', checked: false, createdAt: now },
        ],
      },
      {
        id: createId('store'),
        name: 'Local Market',
        color: '#65a30d',
        createdAt: now,
        items: [
          { id: createId('groc'), name: 'Fresh basil', checked: false, createdAt: now },
          { id: createId('groc'), name: 'Heirloom tomatoes', quantity: '1 lb', checked: false, createdAt: now },
        ],
      },
    ],
    weatherLocations: [],
    supplyChainEdges: [],
    calendarFeeds: [],
    manualEvents: [],
    hiddenCalendarEvents: [],
    upkeepItems: [],
    recipes: [],
    shelfItems: [],
    settings: {
      stockAlertThresholdPercent: 2.0,
      billUpcomingDays: 3,
      dismissedFeedIds: [],
      isSampleData: true,
      temperatureUnit: 'fahrenheit',
    },
  };
}

export function createEmptyDatabase(): AppDatabase {
  return {
    stocks: [],
    subscriptions: [],
    todos: [],
    groceryStores: [
      {
        id: createId('store'),
        name: 'Main Grocery',
        color: '#0f9f76',
        createdAt: new Date().toISOString(),
        items: [],
      },
    ],
    weatherLocations: [],
    supplyChainEdges: [],
    calendarFeeds: [],
    manualEvents: [],
    hiddenCalendarEvents: [],
    upkeepItems: [],
    recipes: [],
    shelfItems: [],
    settings: {
      stockAlertThresholdPercent: 2.0,
      billUpcomingDays: 3,
      dismissedFeedIds: [],
      isSampleData: false,
      temperatureUnit: 'fahrenheit',
    },
  };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function normalizeDatabaseShape(parsed: Partial<AppDatabase>): AppDatabase {
  return {
    stocks: Array.isArray(parsed.stocks) ? parsed.stocks : [],
    subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
    todos: Array.isArray(parsed.todos) ? parsed.todos : [],
    groceryStores: Array.isArray(parsed.groceryStores) ? parsed.groceryStores : [],
    weatherLocations: Array.isArray(parsed.weatherLocations) ? parsed.weatherLocations : [],
    supplyChainEdges: Array.isArray(parsed.supplyChainEdges) ? parsed.supplyChainEdges : [],
    calendarFeeds: Array.isArray(parsed.calendarFeeds) ? parsed.calendarFeeds : [],
    manualEvents: Array.isArray(parsed.manualEvents) ? parsed.manualEvents : [],
    hiddenCalendarEvents: Array.isArray(parsed.hiddenCalendarEvents)
      ? parsed.hiddenCalendarEvents
      : [],
    upkeepItems: Array.isArray(parsed.upkeepItems) ? parsed.upkeepItems : [],
    recipes: Array.isArray(parsed.recipes) ? parsed.recipes : [],
    shelfItems: Array.isArray(parsed.shelfItems) ? parsed.shelfItems : [],
    settings: {
      stockAlertThresholdPercent: parsed.settings?.stockAlertThresholdPercent ?? 2.0,
      billUpcomingDays: parsed.settings?.billUpcomingDays ?? 3,
      upkeepUpcomingDays: parsed.settings?.upkeepUpcomingDays ?? 14,
      enabledFeedSources:
        parsed.settings?.enabledFeedSources && typeof parsed.settings.enabledFeedSources === 'object'
          ? parsed.settings.enabledFeedSources
          : {},
      autoRefreshMinutes:
        typeof parsed.settings?.autoRefreshMinutes === 'number'
          ? parsed.settings.autoRefreshMinutes
          : 15,
      dismissedFeedIds: Array.isArray(parsed.settings?.dismissedFeedIds)
        ? parsed.settings.dismissedFeedIds
        : [],
      isSampleData: parsed.settings?.isSampleData ?? false,
      temperatureUnit:
        parsed.settings?.temperatureUnit === 'celsius' ? 'celsius' : 'fahrenheit',
      activeWeatherLocationId: parsed.settings?.activeWeatherLocationId,
    },
  };
}

export async function hydrateCloudDatabase(): Promise<void> {
  if (!isCloudBlobMode()) return;
  const state = getCloudState();
  const existing = await readBlobJson<Partial<AppDatabase>>(BLOB_DB_KEY);
  if (existing && typeof existing === 'object') {
    state.db = normalizeDatabaseShape(existing);
    state.dirty = false;
  } else {
    state.db = createDefaultSeedData();
    state.dirty = true;
  }

  if (undoStack.length === 0) {
    try {
      const savedUndo = await readBlobJson<UndoEntry>(BLOB_UNDO_KEY);
      if (savedUndo && savedUndo.token && savedUndo.snapshot) {
        undoStack.push(savedUndo);
      }
    } catch {
      // ignore undo hydration failures
    }
  }
  state.undoDirty = false;
}

export async function flushCloudDatabase(): Promise<void> {
  if (!isCloudBlobMode()) return;
  const state = getCloudState();
  if (!state.dirty && !state.undoDirty) return;

  const store = getBlobStore(false);
  if (state.dirty && state.db) {
    await store.setJSON(BLOB_DB_KEY, state.db);
    state.dirty = false;
  }
  if (state.undoDirty) {
    const latest = undoStack[undoStack.length - 1] ?? null;
    if (latest) {
      await store.setJSON(BLOB_UNDO_KEY, latest);
    } else {
      await store.delete(BLOB_UNDO_KEY);
    }
    state.undoDirty = false;
  }
}

export function readDatabase(): AppDatabase {
  if (isCloudBlobMode()) {
    const state = getCloudState();
    if (!state.db) {
      state.db = createDefaultSeedData();
      state.dirty = true;
    }
    return structuredClone(state.db);
  }

  ensureDataDir();
  if (!fs.existsSync(DB_PATH)) {
    const seed = createDefaultSeedData();
    writeDatabase(seed);
    return seed;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<AppDatabase>;
  return normalizeDatabaseShape(parsed);
}

export function normalizeBackupPayload(raw: unknown): AppDatabase {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Backup file must be a valid JSON object.');
  }
  const parsed = raw as Partial<AppDatabase>;
  const hasAnyKnownCollection =
    Array.isArray(parsed.stocks) ||
    Array.isArray(parsed.subscriptions) ||
    Array.isArray(parsed.todos) ||
    Array.isArray(parsed.groceryStores) ||
    Array.isArray(parsed.recipes) ||
    Array.isArray(parsed.upkeepItems) ||
    Array.isArray(parsed.shelfItems);

  if (!hasAnyKnownCollection) {
    throw new Error('This file does not look like a My Life backup.');
  }

  return {
    stocks: Array.isArray(parsed.stocks) ? parsed.stocks : [],
    subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
    todos: Array.isArray(parsed.todos) ? parsed.todos : [],
    groceryStores: Array.isArray(parsed.groceryStores) ? parsed.groceryStores : [],
    weatherLocations: Array.isArray(parsed.weatherLocations) ? parsed.weatherLocations : [],
    supplyChainEdges: Array.isArray(parsed.supplyChainEdges) ? parsed.supplyChainEdges : [],
    calendarFeeds: Array.isArray(parsed.calendarFeeds) ? parsed.calendarFeeds : [],
    manualEvents: Array.isArray(parsed.manualEvents) ? parsed.manualEvents : [],
    hiddenCalendarEvents: Array.isArray(parsed.hiddenCalendarEvents)
      ? parsed.hiddenCalendarEvents
      : [],
    upkeepItems: Array.isArray(parsed.upkeepItems) ? parsed.upkeepItems : [],
    recipes: Array.isArray(parsed.recipes) ? parsed.recipes : [],
    shelfItems: Array.isArray(parsed.shelfItems) ? parsed.shelfItems : [],
    settings: {
      stockAlertThresholdPercent: parsed.settings?.stockAlertThresholdPercent ?? 2.0,
      billUpcomingDays: parsed.settings?.billUpcomingDays ?? 3,
      upkeepUpcomingDays: parsed.settings?.upkeepUpcomingDays ?? 14,
      enabledFeedSources:
        parsed.settings?.enabledFeedSources && typeof parsed.settings.enabledFeedSources === 'object'
          ? parsed.settings.enabledFeedSources
          : {},
      autoRefreshMinutes:
        typeof parsed.settings?.autoRefreshMinutes === 'number'
          ? parsed.settings.autoRefreshMinutes
          : 15,
      dismissedFeedIds: Array.isArray(parsed.settings?.dismissedFeedIds)
        ? parsed.settings.dismissedFeedIds
        : [],
      isSampleData: false,
      temperatureUnit:
        parsed.settings?.temperatureUnit === 'celsius' ? 'celsius' : 'fahrenheit',
      activeWeatherLocationId: parsed.settings?.activeWeatherLocationId,
    },
  };
}

export function writeDatabase(db: AppDatabase): void {
  if (isCloudBlobMode()) {
    const state = getCloudState();
    state.db = structuredClone(db);
    state.dirty = true;
    return;
  }
  ensureDataDir();
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpPath, DB_PATH);
}

// In-memory pre-delete undo ring buffer (last 10 destructive operations; latest mirrored to Blobs in cloud mode)
interface UndoEntry {
  token: string;
  label: string;
  snapshot: AppDatabase;
  createdAt: number;
}

const MAX_UNDO_ENTRIES = 10;
const undoStack: UndoEntry[] = [];

export function pushUndoSnapshot(label: string, db: AppDatabase): string {
  const token = createId('undo');
  const snapshot = structuredClone(db);
  undoStack.push({ token, label, snapshot, createdAt: Date.now() });
  if (undoStack.length > MAX_UNDO_ENTRIES) {
    undoStack.shift();
  }
  getCloudState().undoDirty = true;
  return token;
}

export function popUndoSnapshot(token?: string): { label: string; db: AppDatabase } | null {
  if (undoStack.length === 0) return null;
  if (token) {
    const idx = undoStack.findIndex((e) => e.token === token);
    if (idx < 0) return null;
    const [entry] = undoStack.splice(idx, 1);
    getCloudState().undoDirty = true;
    return { label: entry.label, db: entry.snapshot };
  }
  const entry = undoStack.pop()!;
  getCloudState().undoDirty = true;
  return { label: entry.label, db: entry.snapshot };
}
