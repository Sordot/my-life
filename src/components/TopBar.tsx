import {
  Bookmark,
  Calendar,
  CheckSquare,
  LayoutGrid,
  Leaf,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import type {
  TemperatureUnit,
  WeatherLocationWithReading,
  WeatherSearchResult,
} from '../../shared/types';
import { formatRelativeTime } from '../utils/format';
import { WeatherBadge } from './WeatherBadge';

export type ActiveTab = 'overview' | 'agenda' | 'finance' | 'life' | 'kitchen' | 'shelf';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onRefreshQuotes: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  refreshing: boolean;
  quotesUpdatedAt: string | null;
  counts: {
    feed: number;
    todayEvents: number;
    life: number;
    kitchen: number;
  };
  weatherLocations: WeatherLocationWithReading[];
  activeWeatherLocationId?: string;
  temperatureUnit: TemperatureUnit;
  onSelectWeatherLocation: (id: string) => Promise<void>;
  onAddWeatherLocation: (loc: WeatherSearchResult & { isLocal?: boolean }) => Promise<void>;
  onDeleteWeatherLocation: (id: string) => Promise<void>;
  onDetectLocalWeather: () => Promise<void>;
  onToggleTemperatureUnit: (unit: TemperatureUnit) => Promise<void>;
}

export function TopBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onRefreshQuotes,
  onOpenSearch,
  onOpenSettings,
  refreshing,
  quotesUpdatedAt,
  counts,
  weatherLocations,
  activeWeatherLocationId,
  temperatureUnit,
  onSelectWeatherLocation,
  onAddWeatherLocation,
  onDeleteWeatherLocation,
  onDetectLocalWeather,
  onToggleTemperatureUnit,
}: TopBarProps) {
  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const todayShort = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof LayoutGrid; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid, badge: counts.feed || undefined },
    { id: 'agenda', label: 'Agenda', icon: Calendar, badge: counts.todayEvents || undefined },
    { id: 'finance', label: 'Finance', icon: Wallet },
    { id: 'life', label: 'Life', icon: CheckSquare, badge: counts.life || undefined },
    { id: 'kitchen', label: 'Kitchen', icon: UtensilsCrossed, badge: counts.kitchen || undefined },
    { id: 'shelf', label: 'Shelf', icon: Bookmark },
  ];

  return (
    <>
      <header className="glass-card topbar">
        <div className="brand-cluster">
          <div className="brand">
            <div className="brand-orb" aria-hidden="true">
              <Leaf size={20} strokeWidth={2.2} />
            </div>
            <div className="brand-text">
              <div className="brand-title">My Life</div>
              <div className="brand-date brand-date-full">{todayFormatted}</div>
              <div className="brand-date brand-date-short">{todayShort}</div>
            </div>
          </div>

          <WeatherBadge
            locations={weatherLocations}
            activeLocationId={activeWeatherLocationId}
            unit={temperatureUnit}
            onSelectLocation={onSelectWeatherLocation}
            onAddLocation={onAddWeatherLocation}
            onDeleteLocation={onDeleteWeatherLocation}
            onDetectLocal={onDetectLocalWeather}
            onToggleUnit={onToggleTemperatureUnit}
          />
        </div>

        <nav className="nav-pills desktop-nav" aria-label="Dashboard sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-pill ${active ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
              >
                <Icon size={15} />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className="badge badge-eco"
                    style={{ padding: '1px 7px', fontSize: '0.7rem' }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-icon topbar-search-btn"
            onClick={onOpenSearch}
            title="Search & Quick Capture (Ctrl+K)"
            aria-label="Open search and quick capture"
          >
            <Search size={15} />
          </button>

          <button
            type="button"
            className="btn btn-sm topbar-sync-btn"
            onClick={onRefreshQuotes}
            disabled={refreshing}
            title={`Last refreshed: ${formatRelativeTime(quotesUpdatedAt)}`}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span className="sync-label">{refreshing ? 'Syncing…' : 'Sync'}</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={onOpenSettings}
            title="Settings & Backup (,)"
            aria-label="Open settings and backup"
          >
            <Settings size={15} />
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={onToggleTheme}
            title={theme === 'light' ? 'Switch to Eco Night mode' : 'Switch to Sunlit Eco mode'}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar (<= 768px) */}
      <nav className="mobile-tabbar" aria-label="Mobile navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-tab-btn ${active ? 'active' : ''}`}
              onClick={() => onSelectTab(item.id)}
            >
              <span className="mobile-tab-icon-wrap">
                <Icon size={19} />
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="mobile-tab-badge">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
              </span>
              <span className="mobile-tab-label">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
