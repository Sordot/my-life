import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  LocateFixed,
  MapPin,
  Moon,
  Plus,
  Search,
  Sun,
  Trash2,
  Wind,
} from 'lucide-react';
import type {
  TemperatureUnit,
  WeatherLocationWithReading,
  WeatherSearchResult,
} from '../../shared/types';
import { api } from '../api';

interface WeatherBadgeProps {
  locations: WeatherLocationWithReading[];
  activeLocationId?: string;
  unit: TemperatureUnit;
  onSelectLocation: (id: string) => Promise<void>;
  onAddLocation: (loc: WeatherSearchResult & { isLocal?: boolean }) => Promise<void>;
  onDeleteLocation: (id: string) => Promise<void>;
  onDetectLocal: () => Promise<void>;
  onToggleUnit: (unit: TemperatureUnit) => Promise<void>;
}

function WeatherIcon({
  code,
  isDay,
  size = 16,
}: {
  code?: number;
  isDay?: boolean;
  size?: number;
}) {
  if (code === undefined) return <CloudSun size={size} />;
  if (code === 0 || code === 1) {
    return isDay === false ? <Moon size={size} /> : <Sun size={size} />;
  }
  if (code === 2) return <CloudSun size={size} />;
  if (code === 3) return <Cloud size={size} />;
  if (code === 45 || code === 48) return <CloudFog size={size} />;
  if (code >= 51 && code <= 57) return <CloudDrizzle size={size} />;
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return <CloudRain size={size} />;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return <CloudSnow size={size} />;
  if (code >= 95) return <CloudLightning size={size} />;
  return <CloudSun size={size} />;
}

export function WeatherBadge({
  locations,
  activeLocationId,
  unit,
  onSelectLocation,
  onAddLocation,
  onDeleteLocation,
  onDetectLocal,
  onToggleUnit,
}: WeatherBadgeProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<WeatherSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const active =
    locations.find((l) => l.id === activeLocationId) ?? locations[0] ?? null;

  const unitSymbol = unit === 'celsius' ? '°C' : '°F';
  const windUnit = unit === 'celsius' ? 'km/h' : 'mph';

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchWeather(trimmed);
        if (!cancelled) setResults(res.results);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const handlePickResult = async (result: WeatherSearchResult) => {
    setBusy(true);
    try {
      await onAddLocation(result);
      setQuery('');
      setResults([]);
    } finally {
      setBusy(false);
    }
  };

  const handleDetectLocal = async () => {
    setDetecting(true);
    try {
      await onDetectLocal();
    } finally {
      setDetecting(false);
    }
  };

  return (
    <div className="weather-wrap" ref={containerRef}>
      <button
        type="button"
        className={`weather-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        title={
          active?.reading
            ? `${active.name}: ${active.reading.temperature}${unitSymbol} · ${active.reading.condition} (click to manage locations)`
            : 'Set local weather & add locations'
        }
        aria-expanded={open}
      >
        <span className="weather-icon-orb" aria-hidden="true">
          <WeatherIcon
            code={active?.reading?.weatherCode}
            isDay={active?.reading?.isDay}
            size={15}
          />
        </span>

        {active && active.reading ? (
          <span className="weather-trigger-text">
            <span className="weather-temp tabular">
              {active.reading.temperature}°
            </span>
            <span className="weather-city">{active.name}</span>
          </span>
        ) : active ? (
          <span className="weather-trigger-text">
            <span className="weather-city">{active.name}</span>
          </span>
        ) : (
          <span className="weather-trigger-text">
            <span className="weather-city">Add weather</span>
          </span>
        )}

        <ChevronDown size={13} className={`weather-chevron ${open ? 'rotated' : ''}`} />
      </button>

      {open && (
        <div className="weather-popover glass-card" role="dialog" aria-label="Weather locations">
          {/* Header with active city summary + unit toggle */}
          <div className="weather-popover-head">
            <div>
              <div style={{ fontSize: '0.88rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={14} style={{ color: 'var(--accent)' }} />
                {active ? active.name : 'Weather'}
                {active?.isLocal && (
                  <span className="badge badge-eco" style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                    Local
                  </span>
                )}
              </div>
              {active && (active.region || active.country) && (
                <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 1 }}>
                  {[active.region, active.country].filter(Boolean).join(', ')}
                </div>
              )}
            </div>

            <div className="segmented" aria-label="Temperature unit">
              <button
                type="button"
                className={unit === 'fahrenheit' ? 'active' : ''}
                onClick={() => void onToggleUnit('fahrenheit')}
              >
                °F
              </button>
              <button
                type="button"
                className={unit === 'celsius' ? 'active' : ''}
                onClick={() => void onToggleUnit('celsius')}
              >
                °C
              </button>
            </div>
          </div>

          {/* Active Location Detailed Card */}
          {active?.reading && (
            <div className="weather-hero">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div className="weather-hero-icon">
                  <WeatherIcon
                    code={active.reading.weatherCode}
                    isDay={active.reading.isDay}
                    size={26}
                  />
                </div>
                <div>
                  <div className="weather-hero-temp tabular">
                    {active.reading.temperature}
                    {unitSymbol}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                    {active.reading.condition} · Feels like {active.reading.apparentTemperature}°
                  </div>
                </div>
              </div>

              <div className="weather-meta-row tabular">
                <span>
                  H: <strong>{active.reading.high}°</strong> · L: <strong>{active.reading.low}°</strong>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Droplets size={12} /> {active.reading.humidity}%
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Wind size={12} /> {active.reading.windSpeed} {windUnit}
                </span>
              </div>

              {active.reading.forecast && active.reading.forecast.length > 0 && (
                <div className="weather-forecast-strip" aria-label="5-day forecast">
                  {active.reading.forecast.slice(0, 5).map((day, idx) => {
                    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.date);
                    const dObj = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
                    const dayLabel =
                      idx === 0
                        ? 'Today'
                        : dObj
                          ? dObj.toLocaleDateString('en-US', { weekday: 'short' })
                          : day.date;
                    return (
                      <div key={day.date} className="weather-forecast-day" title={day.condition}>
                        <span className="wf-day-label">{dayLabel}</span>
                        <span className="wf-icon">
                          <WeatherIcon code={day.weatherCode} isDay size={14} />
                        </span>
                        <span className="wf-precip tabular">
                          {day.precipProbability >= 20 ? `${day.precipProbability}%` : '\u00A0'}
                        </span>
                        <span className="wf-temps tabular">
                          <strong>{day.high}°</strong>
                          <span>{day.low}°</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Saved Locations List */}
          {locations.length > 0 && (
            <div className="weather-loc-list">
              <div className="weather-section-label">
                Saved locations ({locations.length})
              </div>
              {locations.map((loc) => {
                const isSelected = loc.id === active?.id;
                return (
                  <div
                    key={loc.id}
                    className={`weather-loc-row ${isSelected ? 'selected' : ''}`}
                  >
                    <button
                      type="button"
                      className="weather-loc-select"
                      onClick={() => void onSelectLocation(loc.id)}
                    >
                      <span className="weather-loc-icon">
                        <WeatherIcon
                          code={loc.reading?.weatherCode}
                          isDay={loc.reading?.isDay}
                          size={15}
                        />
                      </span>
                      <span className="weather-loc-info">
                        <span className="weather-loc-name">
                          {loc.name}
                          {loc.isLocal && (
                            <span
                              className="badge badge-neutral"
                              style={{ fontSize: '0.64rem', padding: '1px 5px', marginLeft: 6 }}
                            >
                              Local
                            </span>
                          )}
                        </span>
                        <span className="weather-loc-sub">
                          {loc.reading
                            ? `${loc.reading.condition} · ${loc.reading.high}°/${loc.reading.low}°`
                            : [loc.region, loc.country].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      <span className="weather-loc-temp tabular">
                        {loc.reading ? `${loc.reading.temperature}°` : '—'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn-danger-ghost"
                      onClick={() => void onDeleteLocation(loc.id)}
                      title={`Remove ${loc.name}`}
                      aria-label={`Remove ${loc.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add Another Location Search */}
          <div className="weather-search-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="weather-section-label">Add location</span>
              <button
                type="button"
                className="feed-link"
                style={{ fontSize: '0.73rem' }}
                onClick={() => void handleDetectLocal()}
                disabled={detecting}
              >
                <LocateFixed size={12} />
                {detecting ? 'Detecting…' : 'Detect local'}
              </button>
            </div>

            <div className="weather-search-input-wrap">
              <Search size={14} className="weather-search-icon" />
              <input
                className="input weather-search-input"
                placeholder="Search city (e.g. Tokyo, Seattle, London)…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {searching && (
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '4px 2px' }}>
                Searching cities…
              </div>
            )}

            {!searching && results.length > 0 && (
              <div className="weather-search-results">
                {results.map((r, idx) => (
                  <button
                    key={`${r.name}-${r.latitude}-${r.longitude}-${idx}`}
                    type="button"
                    className="weather-search-option"
                    disabled={busy}
                    onClick={() => void handlePickResult(r)}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.83rem' }}>{r.name}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {[r.region, r.country].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <Plus size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            )}

            {!searching && query.trim().length >= 2 && results.length === 0 && (
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '4px 2px' }}>
                No matching cities found.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
