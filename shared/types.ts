export type StockPositionType = 'holding' | 'watching';

export interface StockItem {
  id: string;
  symbol: string;
  name: string;
  type: StockPositionType;
  shares?: number;
  avgCost?: number;
  manualPrice?: number;
  manualChangePercent?: number;
  notes?: string;
  createdAt: string;
}

export interface StockQuote {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  currency: string;
  marketState?: string;
  sparkline: number[];
  updatedAt: string;
  source: 'yahoo' | 'manual' | 'fallback';
}

export interface StockWithQuote extends StockItem {
  quote?: StockQuote;
  currentPrice?: number;
  dailyChange?: number;
  dailyChangePercent?: number;
  totalValue?: number;
  totalCost?: number;
  totalReturn?: number;
  totalReturnPercent?: number;
}

export type BillKind = 'subscription' | 'utility';
export type BillingCycle = 'monthly' | 'quarterly' | 'yearly';
export type UtilityCostMode = 'average' | 'range';

export interface BillHistoryEntry {
  id: string;
  month: string; // YYYY-MM
  amount: number;
  paidAt: string;
  note?: string;
}

export interface SubscriptionItem {
  id: string;
  name: string;
  kind: BillKind;
  category: string;
  cycle: BillingCycle;
  /** Used for subscriptions (fixed amount) or utility average mode */
  amount?: number;
  /** Used for utilities with range mode */
  costMode?: UtilityCostMode;
  minAmount?: number;
  maxAmount?: number;
  /** Typical day of month (1-31), optional for irregular services */
  billingDay?: number;
  active: boolean;
  notes?: string;
  billHistory?: BillHistoryEntry[];
  autoRangeFromHistory?: boolean;
  lastPaidMonth?: string; // YYYY-MM
  createdAt: string;
}

export type TodoRecurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'quarterly';
export type TodoPriority = 'normal' | 'high';

export interface TodoItem {
  id: string;
  title: string;
  completed: boolean;
  dueDate?: string; // YYYY-MM-DD
  priority?: TodoPriority;
  recurrence?: TodoRecurrence;
  notes?: string;
  createdAt: string;
  completedAt?: string;
  lastCompletedAt?: string;
}

export interface GroceryItem {
  id: string;
  name: string;
  quantity?: string;
  checked: boolean;
  createdAt: string;
}

export interface GroceryStore {
  id: string;
  name: string;
  color?: string;
  items: GroceryItem[];
  createdAt: string;
}

export type FeedSource =
  | 'stocks'
  | 'subscriptions'
  | 'todos'
  | 'groceries'
  | 'weather'
  | 'calendar'
  | 'upkeep'
  | 'email';
export type FeedSeverity = 'info' | 'positive' | 'attention' | 'urgent';

export type ModuleTarget =
  | 'stocks'
  | 'subscriptions'
  | 'todos'
  | 'groceries'
  | 'agenda'
  | 'upkeep'
  | 'recipes'
  | 'shelf';

export interface FeedItem {
  id: string;
  source: FeedSource;
  severity: FeedSeverity;
  title: string;
  detail: string;
  meta?: string;
  actionLabel?: string;
  actionUrl?: string;
  moduleTarget?: ModuleTarget;
  entityId?: string;
  entityKind?: 'todo' | 'subscription' | 'utility' | 'upkeep';
  suggestedAmount?: number;
  timestamp: string;
  priority: number; // Higher surfaces first
}

export type TemperatureUnit = 'fahrenheit' | 'celsius';

export interface WeatherLocation {
  id: string;
  name: string;
  region?: string;
  country?: string;
  latitude: number;
  longitude: number;
  isLocal?: boolean;
  createdAt: string;
}

export interface WeatherForecastDay {
  date: string; // YYYY-MM-DD
  high: number;
  low: number;
  weatherCode: number;
  condition: string;
  precipProbability: number;
}

export interface WeatherReading {
  temperature: number;
  apparentTemperature: number;
  high: number;
  low: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  condition: string;
  isDay: boolean;
  precipProbability?: number;
  forecast: WeatherForecastDay[];
  unit: TemperatureUnit;
  updatedAt: string;
}

export interface WeatherLocationWithReading extends WeatherLocation {
  reading?: WeatherReading;
}

export interface WeatherSearchResult {
  name: string;
  region?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

export interface AppSettings {
  stockAlertThresholdPercent: number;
  billUpcomingDays: number;
  upkeepUpcomingDays?: number;
  enabledFeedSources?: Partial<Record<FeedSource, boolean>>;
  autoRefreshMinutes?: number;
  dismissedFeedIds: string[];
  isSampleData?: boolean;
  temperatureUnit: TemperatureUnit;
  activeWeatherLocationId?: string;
}

export type SupplyChainDependency = 'high' | 'medium' | 'low';

export interface SupplyChainEdge {
  id: string;
  supplierName: string;
  supplierSymbol?: string;
  customerName: string;
  customerSymbol?: string;
  role: string;
  dependency: SupplyChainDependency;
  exposure?: string;
  citation?: string;
  filingDate?: string;
  createdAt: string;
}

export interface EnrichedSupplyChainEdge extends SupplyChainEdge {
  /** Quote for the counterpart entity (supplier if viewing upstream, customer if viewing downstream) */
  counterpartQuote?: StockQuote;
  /** True when the edge was entered on the opposite company and auto-surfaced via reverse-linking */
  isReverseLinked?: boolean;
}

export interface SecDetectedEntity {
  name: string;
  symbol?: string;
  roleHint?: string;
  directionHint: 'upstream' | 'downstream';
  mentionCount: number;
}

export interface SecDiscoveredSupplier {
  id: string;
  name: string;
  symbol?: string;
  cik?: string;
  industry?: string;
  role: string;
  dependencyHint: SupplyChainDependency;
  exposureHint?: string;
  evidenceSource: 'reverse_10k' | 'focal_10k';
  filingDate: string;
  filingUrl: string;
  quote: string;
}

export interface SecScanExcerpt {
  id: string;
  direction: 'upstream' | 'downstream';
  matchedKeywords: string[];
  text: string;
  detectedEntities: Array<{ name: string; symbol?: string; roleHint?: string }>;
}

export interface SecScanResult {
  symbol: string;
  companyName: string;
  filingDate: string;
  filingUrl: string;
  scannedAt: string;
  scannerVersion?: number;
  discoveredSuppliers?: SecDiscoveredSupplier[];
  excerpts: SecScanExcerpt[];
  detectedEntities: SecDetectedEntity[];
}

export interface CompanyResearchProfile {
  symbol: string;
  name: string;
  cik?: string;
  industry?: string;
  quote?: StockQuote;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  marketCap?: number;
  annualRevenue?: number;
  revenueYoYPercent?: number;
  revenueFiscalPeriod?: string;
  annualNetIncome?: number;
  netIncomeYoYPercent?: number;
  latest10KDate?: string;
  latest10KUrl?: string;
  secProfileUrl?: string;
}

export interface ResearchPayload {
  profile: CompanyResearchProfile;
  upstream: EnrichedSupplyChainEdge[];
  downstream: EnrichedSupplyChainEdge[];
  scan: SecScanResult | null;
}

// Calendar / Agenda
export interface CalendarFeedSource {
  id: string;
  name: string;
  url: string;
  color: string;
  enabled: boolean;
  createdAt: string;
}

export interface ManualCalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  location?: string;
  notes?: string;
  createdAt: string;
}

export interface HiddenCalendarEvent {
  id: string; // occurrence ID (ics_<feedId>_<uid>_<YYYY-MM-DD>) or series key (ics_<feedId>_<uid>)
  scope: 'occurrence' | 'series';
  title: string;
  date?: string; // YYYY-MM-DD for single occurrence
  sourceName?: string;
  hiddenAt: string;
}

export interface AgendaEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  allDay: boolean;
  location?: string;
  notes?: string;
  sourceName: string;
  sourceColor: string;
  isManual: boolean;
  /** Stable identifier shared across all occurrences of a synced calendar event */
  seriesKey?: string;
  /** True when this synced event comes from a recurring RRULE */
  isRecurring?: boolean;
}

// Home & Vehicle Upkeep
export type UpkeepCategory =
  | 'Vehicle'
  | 'Home'
  | 'Health'
  | 'Documents'
  | 'Appliances'
  | 'Other';

export interface UpkeepLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  cost?: number;
  mileage?: number;
  note?: string;
}

export interface UpkeepItem {
  id: string;
  name: string;
  category: UpkeepCategory;
  intervalMonths?: number;
  intervalMiles?: number;
  lastCompletedDate?: string; // YYYY-MM-DD
  nextDueDate?: string; // YYYY-MM-DD
  lastMileage?: number;
  provider?: string;
  notes?: string;
  history: UpkeepLogEntry[];
  createdAt: string;
}

// Recipe Box
export type RecipeCategory = 'Dinner' | 'Lunch' | 'Breakfast' | 'Snack' | 'Dessert' | 'Drink';

export interface RecipeIngredient {
  id: string;
  name: string;
  quantity?: string;
}

export interface RecipeItem {
  id: string;
  title: string;
  category: RecipeCategory;
  prepMinutes?: number;
  servings?: string;
  sourceUrl?: string;
  favorite?: boolean;
  tags: string[];
  ingredients: RecipeIngredient[];
  instructions: string;
  createdAt: string;
}

// Shelf — Reading, Watchlist & Quick Links
export type ShelfKind = 'link' | 'article' | 'book' | 'movie' | 'show' | 'video';
export type ShelfStatus = 'saved' | 'in_progress' | 'done';

export interface ShelfItem {
  id: string;
  title: string;
  url?: string;
  kind: ShelfKind;
  status: ShelfStatus;
  pinned?: boolean;
  tags: string[];
  notes?: string;
  createdAt: string;
}

export interface AppDatabase {
  stocks: StockItem[];
  subscriptions: SubscriptionItem[];
  todos: TodoItem[];
  groceryStores: GroceryStore[];
  weatherLocations: WeatherLocation[];
  supplyChainEdges: SupplyChainEdge[];
  calendarFeeds: CalendarFeedSource[];
  manualEvents: ManualCalendarEvent[];
  hiddenCalendarEvents?: HiddenCalendarEvent[];
  upkeepItems: UpkeepItem[];
  recipes: RecipeItem[];
  shelfItems: ShelfItem[];
  settings: AppSettings;
}

export interface DashboardSnapshot {
  stocks: StockWithQuote[];
  subscriptions: SubscriptionItem[];
  todos: TodoItem[];
  groceryStores: GroceryStore[];
  weatherLocations: WeatherLocationWithReading[];
  supplyChainEdges: SupplyChainEdge[];
  calendarFeeds: CalendarFeedSource[];
  manualEvents: ManualCalendarEvent[];
  hiddenCalendarEvents: HiddenCalendarEvent[];
  agendaEvents: AgendaEvent[];
  calendarFeedErrors: Record<string, string>;
  upkeepItems: UpkeepItem[];
  recipes: RecipeItem[];
  shelfItems: ShelfItem[];
  feed: FeedItem[];
  settings: AppSettings;
  quotesUpdatedAt: string | null;
  undoToken?: string;
  undoLabel?: string;
}
