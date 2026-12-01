import { useRef, useState } from 'react';
import {
  Check,
  Download,
  Keyboard,
  Lock,
  RefreshCw,
  Settings,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, FeedSource } from '../../shared/types';
import { api } from '../api';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  authProtected?: boolean;
  onLockDashboard?: () => void;
  onClose: () => void;
  onUpdateSettings: (payload: {
    stockAlertThresholdPercent?: number;
    billUpcomingDays?: number;
    upkeepUpcomingDays?: number;
    enabledFeedSources?: Partial<Record<FeedSource, boolean>>;
    autoRefreshMinutes?: number;
  }) => Promise<void>;
  onImportBackup: (json: unknown) => Promise<void>;
}

const FEED_TOGGLES: Array<{ id: FeedSource; label: string }> = [
  { id: 'calendar', label: 'Agenda Events' },
  { id: 'todos', label: 'Tasks' },
  { id: 'upkeep', label: 'Upkeep' },
  { id: 'weather', label: 'Weather Alerts' },
  { id: 'subscriptions', label: 'Bills & Subs' },
  { id: 'stocks', label: 'Stock Movers' },
  { id: 'groceries', label: 'Groceries Summary' },
];

export function SettingsModal({
  open,
  settings,
  authProtected = false,
  onLockDashboard,
  onClose,
  onUpdateSettings,
  onImportBackup,
}: SettingsModalProps) {
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const enabledMap = settings.enabledFeedSources ?? {};

  const handleToggleSource = async (source: FeedSource) => {
    const currentlyEnabled = enabledMap[source] !== false;
    await onUpdateSettings({
      enabledFeedSources: {
        ...enabledMap,
        [source]: !currentlyEnabled,
      },
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportStatus(null);
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      await onImportBackup(parsed);
      setImportStatus(`Restored backup from "${file.name}"! (Click Undo if needed.)`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import JSON backup.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="glass-card settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Dashboard Settings"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="section-header"
          style={{
            paddingBottom: 10,
            borderBottom: '1px solid var(--border-inner)',
            flexWrap: 'nowrap',
            alignItems: 'flex-start',
          }}
        >
          <div className="section-title-group" style={{ flex: 1, minWidth: 0 }}>
            <div className="section-icon">
              <Settings size={17} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 className="section-title">Settings &amp; Backup</h2>
              <div className="section-subtitle">
                Tune Activity Feed rules, background sync, and local data backups
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn-danger-ghost"
            style={{ flexShrink: 0 }}
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={16} />
          </button>
        </div>

        {/* 1. Activity Feed Thresholds & Toggles */}
        <div className="settings-section">
          <div className="settings-section-head">
            <Sliders size={14} style={{ color: 'var(--accent-aqua)' }} />
            <strong>Activity Feed Rules</strong>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Stock Mover Trigger (±%)</label>
              <select
                className="select"
                value={settings.stockAlertThresholdPercent}
                onChange={(e) =>
                  void onUpdateSettings({ stockAlertThresholdPercent: Number(e.target.value) })
                }
              >
                <option value={1}>±1% daily move</option>
                <option value={2}>±2% daily move</option>
                <option value={3}>±3% daily move</option>
                <option value={5}>±5% daily move</option>
              </select>
            </div>

            <div className="field">
              <label>Bills Lookahead Window</label>
              <select
                className="select"
                value={settings.billUpcomingDays}
                onChange={(e) =>
                  void onUpdateSettings({ billUpcomingDays: Number(e.target.value) })
                }
              >
                <option value={1}>1 day ahead</option>
                <option value={3}>3 days ahead</option>
                <option value={5}>5 days ahead</option>
                <option value={7}>7 days ahead</option>
                <option value={14}>14 days ahead</option>
              </select>
            </div>

            <div className="field">
              <label>Upkeep Reminder Window</label>
              <select
                className="select"
                value={settings.upkeepUpcomingDays ?? 14}
                onChange={(e) =>
                  void onUpdateSettings({ upkeepUpcomingDays: Number(e.target.value) })
                }
              >
                <option value={3}>3 days ahead</option>
                <option value={7}>7 days ahead</option>
                <option value={14}>14 days ahead</option>
                <option value={30}>30 days ahead</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="weather-section-label">Enabled Feed Sources</span>
            <div className="filter-row">
              {FEED_TOGGLES.map((src) => {
                const enabled = enabledMap[src.id] !== false;
                return (
                  <button
                    key={src.id}
                    type="button"
                    className={`filter-chip ${enabled ? 'active' : ''}`}
                    onClick={() => void handleToggleSource(src.id)}
                  >
                    {enabled ? '✓ ' : ''}
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 2. Background Auto-Refresh */}
        <div className="settings-section">
          <div className="settings-section-head">
            <RefreshCw size={14} style={{ color: 'var(--accent-aqua)' }} />
            <strong>Silent Background Auto-Refresh</strong>
          </div>
          <div className="segmented">
            {[
              { value: 0, label: 'Off' },
              { value: 5, label: '5 min' },
              { value: 15, label: '15 min' },
              { value: 30, label: '30 min' },
            ].map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={(settings.autoRefreshMinutes ?? 15) === opt.value ? 'active' : ''}
                onClick={() => void onUpdateSettings({ autoRefreshMinutes: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 3. Data Backup & Restore */}
        <div className="settings-section">
          <div className="settings-section-head">
            <Download size={14} style={{ color: 'var(--accent)' }} />
            <strong>Local Data Backup &amp; Restore</strong>
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            Export a full JSON snapshot of <code>data/db.json</code> (stocks, bills, utility
            history, tasks, upkeep, groceries, recipes, shelf, and calendar settings).
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                setImportError(null);
                try {
                  await api.downloadBackup();
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : 'Failed to export backup.');
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download size={13} /> {exporting ? 'Exporting…' : 'Export JSON Backup'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={13} /> {busy ? 'Importing…' : 'Import Backup File'}
            </button>
            {authProtected && onLockDashboard && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  onClose();
                  onLockDashboard();
                }}
              >
                <Lock size={13} /> Lock Dashboard
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={(e) => void handleFileChange(e)}
            />
          </div>
          {importStatus && (
            <div className="recur-toast" role="status">
              <Check size={14} style={{ color: 'var(--accent)' }} />
              <span>{importStatus}</span>
            </div>
          )}
          {importError && (
            <div className="error-banner" role="alert">
              <span>{importError}</span>
            </div>
          )}
        </div>

        {/* 4. Keyboard Shortcuts */}
        <div className="settings-section">
          <div className="settings-section-head">
            <Keyboard size={14} style={{ color: 'var(--accent-aqua)' }} />
            <strong>Keyboard Shortcuts</strong>
          </div>
          <div className="shortcuts-strip">
            <span>
              <kbd>Ctrl+K</kbd> Search &amp; Capture
            </span>
            <span>
              <kbd>1</kbd>–<kbd>6</kbd> Switch Tabs
            </span>
            <span>
              <kbd>,</kbd> Settings
            </span>
            <span>
              <kbd>Esc</kbd> Close Modal
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
