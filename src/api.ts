import type {
  BillKind,
  BillingCycle,
  DashboardSnapshot,
  FeedSource,
  RecipeCategory,
  ResearchPayload,
  ShelfKind,
  ShelfStatus,
  StockPositionType,
  SupplyChainDependency,
  TemperatureUnit,
  TodoPriority,
  TodoRecurrence,
  UpkeepCategory,
  UtilityCostMode,
  WeatherSearchResult,
} from '../shared/types';

const PASSCODE_STORAGE_KEY = 'my-life-passcode';

export class AuthRequiredError extends Error {
  constructor(message = 'Passcode required.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export function getStoredPasscode(): string | null {
  try {
    return (
      window.localStorage.getItem(PASSCODE_STORAGE_KEY) ||
      window.sessionStorage.getItem(PASSCODE_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

export function setStoredPasscode(code: string, remember: boolean): void {
  try {
    window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
    window.sessionStorage.removeItem(PASSCODE_STORAGE_KEY);
    if (remember) {
      window.localStorage.setItem(PASSCODE_STORAGE_KEY, code);
    } else {
      window.sessionStorage.setItem(PASSCODE_STORAGE_KEY, code);
    }
  } catch {
    // ignore storage failures
  }
}

export function clearStoredPasscode(): void {
  try {
    window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
    window.sessionStorage.removeItem(PASSCODE_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

function getBrowserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function buildAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const passcode = getStoredPasscode();
  if (passcode) {
    headers.set('X-My-Life-Passcode', passcode);
  }
  const tz = getBrowserTimeZone();
  if (tz) {
    headers.set('X-My-Life-Timezone', tz);
  }
  return headers;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...options,
    headers: buildAuthHeaders(options?.headers),
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore json parse errors
    }
    if (res.status === 401) {
      throw new AuthRequiredError(message);
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const api = {
  getAuthStatus: () => request<{ protected: boolean; authenticated: boolean }>('/api/auth/status'),

  verifyPasscode: (passcode: string) =>
    request<{ ok: boolean; protected: boolean }>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  downloadBackup: async () => {
    const res = await fetch('/api/backup/export', {
      headers: buildAuthHeaders(),
    });
    if (res.status === 401) {
      throw new AuthRequiredError('Passcode required to export backup.');
    }
    if (!res.ok) {
      throw new Error(`Backup export failed (${res.status})`);
    }
    const blob = await res.blob();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-life-backup-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  getDashboard: (refresh = false) =>
    request<DashboardSnapshot>(`/api/dashboard${refresh ? '?refresh=true' : ''}`),

  // Stocks
  addStock: (payload: {
    symbol: string;
    name?: string;
    type: StockPositionType;
    shares?: number;
    avgCost?: number;
    manualPrice?: number;
    manualChangePercent?: number;
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/stocks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStock: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/stocks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteStock: (id: string) =>
    request<DashboardSnapshot>(`/api/stocks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  refreshQuotes: () =>
    request<DashboardSnapshot>('/api/stocks/refresh', {
      method: 'POST',
    }),

  // Subscriptions & Utilities
  addSubscription: (payload: {
    name: string;
    kind: BillKind;
    category: string;
    cycle: BillingCycle;
    amount?: number;
    costMode?: UtilityCostMode;
    minAmount?: number;
    maxAmount?: number;
    billingDay?: number;
    autoRangeFromHistory?: boolean;
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSubscription: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  logBill: (id: string, payload: { amount: number; month?: string; note?: string }) =>
    request<DashboardSnapshot>(`/api/subscriptions/${encodeURIComponent(id)}/log-bill`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteBillHistory: (id: string, entryId: string) =>
    request<DashboardSnapshot>(
      `/api/subscriptions/${encodeURIComponent(id)}/history/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' }
    ),

  markBillPaid: (id: string, paid = true) =>
    request<DashboardSnapshot>(`/api/subscriptions/${encodeURIComponent(id)}/mark-paid`, {
      method: 'POST',
      body: JSON.stringify({ paid }),
    }),

  deleteSubscription: (id: string) =>
    request<DashboardSnapshot>(`/api/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Todos
  addTodo: (payload: {
    title: string;
    dueDate?: string;
    priority?: TodoPriority;
    recurrence?: TodoRecurrence;
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/todos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTodo: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/todos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  snoozeTodo: (id: string, days: number) =>
    request<DashboardSnapshot>(`/api/todos/${encodeURIComponent(id)}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    }),

  deleteTodo: (id: string) =>
    request<DashboardSnapshot>(`/api/todos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  clearCompletedTodos: () =>
    request<DashboardSnapshot>('/api/todos/clear-completed', {
      method: 'POST',
    }),

  // Groceries
  addStore: (payload: { name: string; color?: string }) =>
    request<DashboardSnapshot>('/api/groceries/stores', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStore: (storeId: string, payload: { name?: string; color?: string }) =>
    request<DashboardSnapshot>(`/api/groceries/stores/${encodeURIComponent(storeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteStore: (storeId: string) =>
    request<DashboardSnapshot>(`/api/groceries/stores/${encodeURIComponent(storeId)}`, {
      method: 'DELETE',
    }),

  addGroceryItem: (storeId: string, payload: { name: string; quantity?: string }) =>
    request<DashboardSnapshot>(`/api/groceries/stores/${encodeURIComponent(storeId)}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateGroceryItem: (storeId: string, itemId: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(
      `/api/groceries/stores/${encodeURIComponent(storeId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  moveGroceryItem: (storeId: string, itemId: string, targetStoreId: string) =>
    request<DashboardSnapshot>(
      `/api/groceries/stores/${encodeURIComponent(storeId)}/items/${encodeURIComponent(itemId)}/move`,
      {
        method: 'POST',
        body: JSON.stringify({ targetStoreId }),
      }
    ),

  deleteGroceryItem: (storeId: string, itemId: string) =>
    request<DashboardSnapshot>(
      `/api/groceries/stores/${encodeURIComponent(storeId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
      }
    ),

  clearCheckedGroceries: (storeId: string) =>
    request<DashboardSnapshot>(
      `/api/groceries/stores/${encodeURIComponent(storeId)}/clear-checked`,
      {
        method: 'POST',
      }
    ),

  // Research & Supply Chain (SPLC)
  getResearch: (symbol: string) =>
    request<ResearchPayload>(`/api/research/${encodeURIComponent(symbol.trim().toUpperCase())}`),

  scan10K: (symbol: string, force = false) =>
    request<ResearchPayload>(
      `/api/research/${encodeURIComponent(symbol.trim().toUpperCase())}/scan-10k${
        force ? '?force=true' : ''
      }`,
      { method: 'POST' }
    ),

  addSupplyChainEdge: (payload: {
    focalSymbol: string;
    supplierName: string;
    supplierSymbol?: string;
    customerName: string;
    customerSymbol?: string;
    role: string;
    dependency: SupplyChainDependency;
    exposure?: string;
    citation?: string;
    filingDate?: string;
  }) =>
    request<{ research: ResearchPayload }>('/api/research/edges', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSupplyChainEdge: (id: string, payload: Record<string, unknown>) =>
    request<{ research: ResearchPayload }>(`/api/research/edges/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSupplyChainEdge: (id: string, focalSymbol: string) =>
    request<{ research: ResearchPayload }>(
      `/api/research/edges/${encodeURIComponent(id)}?focal=${encodeURIComponent(focalSymbol)}`,
      { method: 'DELETE' }
    ),

  // Calendar / Agenda
  addCalendarFeed: (payload: { name: string; url: string; color?: string }) =>
    request<DashboardSnapshot>('/api/calendar/feeds', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCalendarFeed: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/calendar/feeds/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteCalendarFeed: (id: string) =>
    request<DashboardSnapshot>(`/api/calendar/feeds/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  refreshCalendarFeeds: () =>
    request<DashboardSnapshot>('/api/calendar/refresh', {
      method: 'POST',
    }),

  addCalendarEvent: (payload: {
    title: string;
    date: string;
    startTime?: string;
    endTime?: string;
    location?: string;
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/calendar/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCalendarEvent: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/calendar/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteCalendarEvent: (id: string) =>
    request<DashboardSnapshot>(`/api/calendar/events/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  hideCalendarEvent: (payload: {
    id: string;
    scope?: 'occurrence' | 'series';
    title: string;
    date?: string;
    sourceName?: string;
  }) =>
    request<DashboardSnapshot>('/api/calendar/hidden', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  restoreHiddenCalendarEvent: (payload: { id?: string; all?: boolean }) =>
    request<DashboardSnapshot>('/api/calendar/hidden/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Home & Vehicle Upkeep
  addUpkeep: (payload: {
    name: string;
    category: UpkeepCategory;
    intervalMonths?: number;
    intervalMiles?: number;
    lastCompletedDate?: string;
    nextDueDate?: string;
    lastMileage?: number;
    provider?: string;
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/upkeep', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUpkeep: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/upkeep/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  logUpkeepService: (
    id: string,
    payload: { date?: string; cost?: number; mileage?: number; note?: string }
  ) =>
    request<DashboardSnapshot>(`/api/upkeep/${encodeURIComponent(id)}/log`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteUpkeep: (id: string) =>
    request<DashboardSnapshot>(`/api/upkeep/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Recipe Box
  addRecipe: (payload: {
    title: string;
    category: RecipeCategory;
    prepMinutes?: number;
    servings?: string;
    sourceUrl?: string;
    favorite?: boolean;
    tags?: string[];
    ingredients: Array<{ name: string; quantity?: string }>;
    instructions: string;
  }) =>
    request<DashboardSnapshot>('/api/recipes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRecipe: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/recipes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  sendRecipeToGroceries: (
    id: string,
    payload: {
      storeId: string;
      ingredientIds?: string[];
      items?: Array<{ name: string; quantity?: string }>;
    }
  ) =>
    request<DashboardSnapshot>(`/api/recipes/${encodeURIComponent(id)}/send-to-groceries`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteRecipe: (id: string) =>
    request<DashboardSnapshot>(`/api/recipes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Shelf (Reading, Watchlist & Quick Links)
  addShelfItem: (payload: {
    title: string;
    url?: string;
    kind: ShelfKind;
    status?: ShelfStatus;
    pinned?: boolean;
    tags?: string[];
    notes?: string;
  }) =>
    request<DashboardSnapshot>('/api/shelf', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateShelfItem: (id: string, payload: Record<string, unknown>) =>
    request<DashboardSnapshot>(`/api/shelf/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteShelfItem: (id: string) =>
    request<DashboardSnapshot>(`/api/shelf/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Weather
  searchWeather: (q: string) =>
    request<{ results: WeatherSearchResult[] }>(
      `/api/weather/search?q=${encodeURIComponent(q)}`
    ),

  detectWeatherLocation: () =>
    request<DashboardSnapshot>('/api/weather/detect', {
      method: 'POST',
    }),

  addWeatherLocation: (payload: {
    name: string;
    region?: string;
    country?: string;
    latitude: number;
    longitude: number;
    isLocal?: boolean;
    setActive?: boolean;
  }) =>
    request<DashboardSnapshot>('/api/weather/locations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteWeatherLocation: (id: string) =>
    request<DashboardSnapshot>(`/api/weather/locations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Feed & Settings
  dismissFeedItem: (id: string) =>
    request<DashboardSnapshot>(`/api/feed/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
    }),

  restoreFeedItems: () =>
    request<DashboardSnapshot>('/api/feed/restore', {
      method: 'POST',
    }),

  updateSettings: (payload: {
    stockAlertThresholdPercent?: number;
    billUpcomingDays?: number;
    upkeepUpcomingDays?: number;
    enabledFeedSources?: Partial<Record<FeedSource, boolean>>;
    autoRefreshMinutes?: number;
    temperatureUnit?: TemperatureUnit;
    activeWeatherLocationId?: string;
  }) =>
    request<DashboardSnapshot>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  undoLastDelete: (token?: string) =>
    request<DashboardSnapshot>('/api/undo', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  importBackup: (payload: unknown) =>
    request<DashboardSnapshot>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetSampleData: () =>
    request<DashboardSnapshot>('/api/reset-sample', {
      method: 'POST',
    }),
};
