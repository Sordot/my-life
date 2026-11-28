import { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
  ChefHat,
  CreditCard,
  ShoppingBasket,
  Sparkles,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import type { DashboardSnapshot, ModuleTarget } from '../shared/types';
import { api } from './api';
import { TopBar, type ActiveTab } from './components/TopBar';
import { ActivityFeed } from './components/ActivityFeed';
import { StocksModule, type StocksSubView } from './components/StocksModule';
import { SubscriptionsModule } from './components/SubscriptionsModule';
import { TodoModule } from './components/TodoModule';
import { GroceryModule } from './components/GroceryModule';
import { AgendaModule } from './components/AgendaModule';
import { UpkeepModule } from './components/UpkeepModule';
import { RecipesModule } from './components/RecipesModule';
import { ShelfModule } from './components/ShelfModule';
import { WeekGlanceStrip } from './components/WeekGlanceStrip';

function getInitialTheme(): 'light' | 'dark' {
  const saved = localStorage.getItem('my-life-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return 'light';
}

function getTodayDateKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function App() {
  const [data, setData] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Grouped 6-pill navigation state
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [financeSub, setFinanceSub] = useState<'stocks' | 'subscriptions'>('stocks');
  const [lifeSub, setLifeSub] = useState<'todos' | 'upkeep'>('todos');
  const [kitchenSub, setKitchenSub] = useState<'groceries' | 'recipes'>('groceries');

  const [stocksSubView, setStocksSubView] = useState<StocksSubView>('portfolio');
  const [researchSymbol, setResearchSymbol] = useState<string | undefined>(undefined);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);

  const navigateToModule = (target: ModuleTarget) => {
    switch (target) {
      case 'agenda':
        setActiveTab('agenda');
        break;
      case 'stocks':
        setActiveTab('finance');
        setFinanceSub('stocks');
        break;
      case 'subscriptions':
        setActiveTab('finance');
        setFinanceSub('subscriptions');
        break;
      case 'todos':
        setActiveTab('life');
        setLifeSub('todos');
        break;
      case 'upkeep':
        setActiveTab('life');
        setLifeSub('upkeep');
        break;
      case 'groceries':
        setActiveTab('kitchen');
        setKitchenSub('groceries');
        break;
      case 'recipes':
        setActiveTab('kitchen');
        setKitchenSub('recipes');
        break;
      case 'shelf':
        setActiveTab('shelf');
        break;
    }
  };

  const openStockResearch = (sym: string) => {
    setResearchSymbol(sym.toUpperCase());
    setStocksSubView('research');
    setFinanceSub('stocks');
    setActiveTab('finance');
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('my-life-theme', theme);
  }, [theme]);

  const loadDashboard = useCallback(async (forceRefresh = false) => {
    try {
      setError(null);
      const snapshot = await api.getDashboard(forceRefresh);
      setData(snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach local dashboard API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  const runMutation = async (fn: () => Promise<DashboardSnapshot>) => {
    try {
      setError(null);
      const updated = await fn();
      setData(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await runMutation(() => api.refreshQuotes());
    } finally {
      setRefreshing(false);
    }
  };

  const todayKey = getTodayDateKey();
  const todayEventsCount = data
    ? data.agendaEvents.filter((e) => e.date === todayKey).length
    : 0;
  const openTodoCount = data ? data.todos.filter((t) => !t.completed).length : 0;
  const openGroceryCount = data
    ? data.groceryStores.reduce(
        (sum, s) => sum + s.items.filter((i) => !i.checked).length,
        0
      )
    : 0;

  return (
    <>
      <div className="eco-backdrop" aria-hidden="true" />

      <div className="app-shell">
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          onRefreshQuotes={() => void handleRefreshAll()}
          refreshing={refreshing}
          quotesUpdatedAt={data?.quotesUpdatedAt ?? null}
          counts={{
            feed: data?.feed.length ?? 0,
            todayEvents: todayEventsCount,
            life: openTodoCount,
            kitchen: openGroceryCount,
          }}
          weatherLocations={data?.weatherLocations ?? []}
          activeWeatherLocationId={data?.settings.activeWeatherLocationId}
          temperatureUnit={data?.settings.temperatureUnit ?? 'fahrenheit'}
          onSelectWeatherLocation={(id) =>
            runMutation(() => api.updateSettings({ activeWeatherLocationId: id }))
          }
          onAddWeatherLocation={(loc) => runMutation(() => api.addWeatherLocation(loc))}
          onDeleteWeatherLocation={(id) => runMutation(() => api.deleteWeatherLocation(id))}
          onDetectLocalWeather={() => runMutation(() => api.detectWeatherLocation())}
          onToggleTemperatureUnit={(unit) =>
            runMutation(() => api.updateSettings({ temperatureUnit: unit }))
          }
        />

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="btn-danger-ghost"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {data?.settings.isSampleData && (
          <div className="sample-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <span>
                Loaded with starter examples so you can see the Activity Feed in action. Edit
                anything directly or clear it to start fresh.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void runMutation(() => api.resetSampleData())}
            >
              Clear sample data
            </button>
          </div>
        )}

        {loading || !data ? (
          <div className="glass-card module-card" style={{ padding: 48, textAlign: 'center' }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
              Syncing your dashboard…
            </div>
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <>
                <ActivityFeed
                  items={data.feed}
                  dismissedCount={data.settings.dismissedFeedIds.length}
                  onDismiss={(id) => void runMutation(() => api.dismissFeedItem(id))}
                  onRestoreAll={() => void runMutation(() => api.restoreFeedItems())}
                  onNavigateModule={navigateToModule}
                  onCompleteTodo={(id) => runMutation(() => api.updateTodo(id, { completed: true }))}
                  onSnoozeTodo={(id, days) => runMutation(() => api.snoozeTodo(id, days))}
                  onMarkBillPaid={(id) => runMutation(() => api.markBillPaid(id, true))}
                  onLogUtilityBill={(id, amount) => runMutation(() => api.logBill(id, { amount }))}
                  onLogUpkeepDone={(id) => runMutation(() => api.logUpkeepService(id, {}))}
                />

                <WeekGlanceStrip
                  agendaEvents={data.agendaEvents}
                  todos={data.todos}
                  subscriptions={data.subscriptions}
                  upkeepItems={data.upkeepItems}
                  weatherLocations={data.weatherLocations}
                  activeWeatherLocationId={data.settings.activeWeatherLocationId}
                  onNavigateModule={navigateToModule}
                  onCompleteTodo={(id) => runMutation(() => api.updateTodo(id, { completed: true }))}
                  onQuickAddTodo={(payload) => runMutation(() => api.addTodo(payload))}
                  onQuickAddEvent={(payload) => runMutation(() => api.addCalendarEvent(payload))}
                />
              </>
            )}

            {activeTab === 'agenda' && (
              <AgendaModule
                events={data.agendaEvents}
                feeds={data.calendarFeeds}
                feedErrors={data.calendarFeedErrors}
                todos={data.todos}
                subscriptions={data.subscriptions}
                upkeepItems={data.upkeepItems}
                onNavigateModule={navigateToModule}
                onAddFeed={(payload) => runMutation(() => api.addCalendarFeed(payload))}
                onToggleFeed={(id, enabled) =>
                  runMutation(() => api.updateCalendarFeed(id, { enabled }))
                }
                onDeleteFeed={(id) => runMutation(() => api.deleteCalendarFeed(id))}
                onRefreshFeeds={() => runMutation(() => api.refreshCalendarFeeds())}
                onAddEvent={(payload) => runMutation(() => api.addCalendarEvent(payload))}
                onDeleteEvent={(id) => runMutation(() => api.deleteCalendarEvent(id))}
              />
            )}

            {activeTab === 'finance' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="group-subnav glass-card">
                  <button
                    type="button"
                    className={`nav-pill ${financeSub === 'stocks' ? 'active' : ''}`}
                    onClick={() => setFinanceSub('stocks')}
                  >
                    <TrendingUp size={15} />
                    <span>Stocks</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-pill ${financeSub === 'subscriptions' ? 'active' : ''}`}
                    onClick={() => setFinanceSub('subscriptions')}
                  >
                    <CreditCard size={15} />
                    <span>Bills &amp; Subs</span>
                  </button>
                </div>

                {financeSub === 'stocks' ? (
                  <StocksModule
                    stocks={data.stocks}
                    quotesUpdatedAt={data.quotesUpdatedAt}
                    alertThreshold={data.settings.stockAlertThresholdPercent}
                    refreshing={refreshing}
                    subView={stocksSubView}
                    researchSymbol={researchSymbol}
                    onChangeSubView={setStocksSubView}
                    onOpenResearch={openStockResearch}
                    onRefreshQuotes={() => void handleRefreshAll()}
                    onAddStock={(payload) => runMutation(() => api.addStock(payload))}
                    onUpdateStock={(id, payload) =>
                      runMutation(() => api.updateStock(id, payload))
                    }
                    onDeleteStock={(id) => runMutation(() => api.deleteStock(id))}
                    onUpdateThreshold={(threshold) =>
                      runMutation(() =>
                        api.updateSettings({ stockAlertThresholdPercent: threshold })
                      )
                    }
                  />
                ) : (
                  <SubscriptionsModule
                    subscriptions={data.subscriptions}
                    onAdd={(payload) => runMutation(() => api.addSubscription(payload))}
                    onUpdate={(id, payload) =>
                      runMutation(() => api.updateSubscription(id, payload))
                    }
                    onLogBill={(id, payload) => runMutation(() => api.logBill(id, payload))}
                    onDeleteBillHistory={(id, entryId) =>
                      runMutation(() => api.deleteBillHistory(id, entryId))
                    }
                    onMarkPaid={(id, paid) => runMutation(() => api.markBillPaid(id, paid))}
                    onDelete={(id) => runMutation(() => api.deleteSubscription(id))}
                  />
                )}
              </div>
            )}

            {activeTab === 'life' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="group-subnav glass-card">
                  <button
                    type="button"
                    className={`nav-pill ${lifeSub === 'todos' ? 'active' : ''}`}
                    onClick={() => setLifeSub('todos')}
                  >
                    <CheckSquare size={15} />
                    <span>To-Do</span>
                    {openTodoCount > 0 && (
                      <span className="badge badge-eco" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                        {openTodoCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className={`nav-pill ${lifeSub === 'upkeep' ? 'active' : ''}`}
                    onClick={() => setLifeSub('upkeep')}
                  >
                    <Wrench size={15} />
                    <span>Upkeep</span>
                    {data.upkeepItems.length > 0 && (
                      <span className="badge badge-neutral" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                        {data.upkeepItems.length}
                      </span>
                    )}
                  </button>
                </div>

                {lifeSub === 'todos' ? (
                  <TodoModule
                    todos={data.todos}
                    onAdd={(payload) => runMutation(() => api.addTodo(payload))}
                    onUpdate={(id, payload) => runMutation(() => api.updateTodo(id, payload))}
                    onSnooze={(id, days) => runMutation(() => api.snoozeTodo(id, days))}
                    onDelete={(id) => runMutation(() => api.deleteTodo(id))}
                    onClearCompleted={() => runMutation(() => api.clearCompletedTodos())}
                  />
                ) : (
                  <UpkeepModule
                    items={data.upkeepItems}
                    onAdd={(payload) => runMutation(() => api.addUpkeep(payload))}
                    onUpdate={(id, payload) => runMutation(() => api.updateUpkeep(id, payload))}
                    onLogService={(id, payload) =>
                      runMutation(() => api.logUpkeepService(id, payload))
                    }
                    onDelete={(id) => runMutation(() => api.deleteUpkeep(id))}
                  />
                )}
              </div>
            )}

            {activeTab === 'kitchen' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="group-subnav glass-card">
                  <button
                    type="button"
                    className={`nav-pill ${kitchenSub === 'groceries' ? 'active' : ''}`}
                    onClick={() => setKitchenSub('groceries')}
                  >
                    <ShoppingBasket size={15} />
                    <span>Grocery Lists</span>
                    {openGroceryCount > 0 && (
                      <span className="badge badge-eco" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                        {openGroceryCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className={`nav-pill ${kitchenSub === 'recipes' ? 'active' : ''}`}
                    onClick={() => setKitchenSub('recipes')}
                  >
                    <ChefHat size={15} />
                    <span>Recipe Box</span>
                    {data.recipes.length > 0 && (
                      <span className="badge badge-neutral" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                        {data.recipes.length}
                      </span>
                    )}
                  </button>
                </div>

                {kitchenSub === 'groceries' ? (
                  <GroceryModule
                    stores={data.groceryStores}
                    onAddStore={(payload) => runMutation(() => api.addStore(payload))}
                    onDeleteStore={(id) => runMutation(() => api.deleteStore(id))}
                    onAddItem={(storeId, payload) =>
                      runMutation(() => api.addGroceryItem(storeId, payload))
                    }
                    onToggleItem={(storeId, itemId, checked) =>
                      runMutation(() => api.updateGroceryItem(storeId, itemId, { checked }))
                    }
                    onMoveItem={(storeId, itemId, targetStoreId) =>
                      runMutation(() => api.moveGroceryItem(storeId, itemId, targetStoreId))
                    }
                    onDeleteItem={(storeId, itemId) =>
                      runMutation(() => api.deleteGroceryItem(storeId, itemId))
                    }
                    onClearChecked={(storeId) =>
                      runMutation(() => api.clearCheckedGroceries(storeId))
                    }
                  />
                ) : (
                  <RecipesModule
                    recipes={data.recipes}
                    groceryStores={data.groceryStores}
                    onAdd={(payload) => runMutation(() => api.addRecipe(payload))}
                    onUpdate={(id, payload) => runMutation(() => api.updateRecipe(id, payload))}
                    onSendToGroceries={(id, payload) =>
                      runMutation(() => api.sendRecipeToGroceries(id, payload))
                    }
                    onDelete={(id) => runMutation(() => api.deleteRecipe(id))}
                  />
                )}
              </div>
            )}

            {activeTab === 'shelf' && (
              <ShelfModule
                items={data.shelfItems}
                onAdd={(payload) => runMutation(() => api.addShelfItem(payload))}
                onUpdate={(id, payload) => runMutation(() => api.updateShelfItem(id, payload))}
                onDelete={(id) => runMutation(() => api.deleteShelfItem(id))}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}
