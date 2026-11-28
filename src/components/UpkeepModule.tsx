import { useState } from 'react';
import {
  Calendar,
  Check,
  Edit3,
  History,
  Plus,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { UpkeepCategory, UpkeepItem } from '../../shared/types';
import { formatCurrency } from '../utils/format';

interface UpkeepModuleProps {
  items: UpkeepItem[];
  onAdd: (payload: {
    name: string;
    category: UpkeepCategory;
    intervalMonths?: number;
    intervalMiles?: number;
    lastCompletedDate?: string;
    nextDueDate?: string;
    lastMileage?: number;
    provider?: string;
    notes?: string;
  }) => Promise<void>;
  onUpdate: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onLogService: (
    id: string,
    payload: { date?: string; cost?: number; mileage?: number; note?: string }
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const CATEGORIES: UpkeepCategory[] = [
  'Vehicle',
  'Home',
  'Health',
  'Documents',
  'Appliances',
  'Other',
];

const UPKEEP_PRESETS: Array<{
  name: string;
  category: UpkeepCategory;
  intervalMonths: number;
  intervalMiles?: number;
  notes?: string;
}> = [
  { name: 'Car Oil Change', category: 'Vehicle', intervalMonths: 6, intervalMiles: 5000 },
  { name: 'Tire Rotation', category: 'Vehicle', intervalMonths: 6, intervalMiles: 6000 },
  { name: 'Car Registration', category: 'Documents', intervalMonths: 12 },
  { name: 'HVAC Air Filter', category: 'Home', intervalMonths: 3, notes: 'Check filter size' },
  { name: 'Smoke Detector Batteries', category: 'Home', intervalMonths: 12 },
  { name: 'Water Filter Replacement', category: 'Appliances', intervalMonths: 6 },
  { name: 'Dentist Checkup', category: 'Health', intervalMonths: 6 },
  { name: 'Annual Physical', category: 'Health', intervalMonths: 12 },
];

function getTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getUpkeepStatus(nextDueDate?: string): {
  label: string;
  tone: 'urgent' | 'attention' | 'positive' | 'neutral';
  daysDiff: number | null;
} {
  if (!nextDueDate) return { label: 'No due date', tone: 'neutral', daysDiff: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nextDueDate);
  if (!m) return { label: nextDueDate, tone: 'neutral', daysDiff: null };
  const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((due.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  if (diff < 0) return { label: `Overdue ${Math.abs(diff)}d`, tone: 'urgent', daysDiff: diff };
  if (diff === 0) return { label: 'Due today', tone: 'attention', daysDiff: 0 };
  if (diff <= 14) return { label: `Due in ${diff}d`, tone: 'attention', daysDiff: diff };
  const formatted = due.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  return { label: `Due ${formatted}`, tone: 'positive', daysDiff: diff };
}

export function UpkeepModule({
  items,
  onAdd,
  onUpdate,
  onLogService,
  onDelete,
}: UpkeepModuleProps) {
  const [showForm, setShowForm] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<'all' | UpkeepCategory>('all');
  const [loggingId, setLoggingId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add/Edit item form
  const [name, setName] = useState('');
  const [category, setCategory] = useState<UpkeepCategory>('Vehicle');
  const [intervalMonths, setIntervalMonths] = useState('6');
  const [intervalMiles, setIntervalMiles] = useState('');
  const [nextDueDate, setNextDueDate] = useState('');
  const [lastMileage, setLastMileage] = useState('');
  const [provider, setProvider] = useState('');
  const [notes, setNotes] = useState('');

  // Log service form
  const [logDate, setLogDate] = useState(getTodayStr());
  const [logCost, setLogCost] = useState('');
  const [logMileage, setLogMileage] = useState('');
  const [logNote, setLogNote] = useState('');

  const existingNames = new Set(items.map((i) => i.name.trim().toLowerCase()));

  const enriched = items
    .map((item) => ({ item, status: getUpkeepStatus(item.nextDueDate) }))
    .sort((a, b) => {
      const ad = a.status.daysDiff ?? 99999;
      const bd = b.status.daysDiff ?? 99999;
      return ad - bd;
    });

  const overdueCount = enriched.filter((e) => (e.status.daysDiff ?? 1) < 0).length;
  const soonCount = enriched.filter(
    (e) => e.status.daysDiff !== null && e.status.daysDiff >= 0 && e.status.daysDiff <= 14
  ).length;

  const visible =
    filterCat === 'all' ? enriched : enriched.filter((e) => e.item.category === filterCat);

  const resetForm = () => {
    setName('');
    setCategory('Vehicle');
    setIntervalMonths('6');
    setIntervalMiles('');
    setNextDueDate('');
    setLastMileage('');
    setProvider('');
    setNotes('');
    setEditingId(null);
    setShowForm(false);
  };

  const startEdit = (item: UpkeepItem) => {
    setEditingId(item.id);
    setName(item.name);
    setCategory(item.category);
    setIntervalMonths(item.intervalMonths !== undefined ? String(item.intervalMonths) : '');
    setIntervalMiles(item.intervalMiles !== undefined ? String(item.intervalMiles) : '');
    setNextDueDate(item.nextDueDate ?? '');
    setLastMileage(item.lastMileage !== undefined ? String(item.lastMileage) : '');
    setProvider(item.provider ?? '');
    setNotes(item.notes ?? '');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      if (editingId) {
        await onUpdate(editingId, {
          name: name.trim(),
          category,
          intervalMonths: intervalMonths.trim() ? Number(intervalMonths) : null,
          intervalMiles: intervalMiles.trim() ? Number(intervalMiles) : null,
          nextDueDate: nextDueDate || null,
          provider: provider.trim(),
          notes: notes.trim(),
        });
      } else {
        await onAdd({
          name: name.trim(),
          category,
          intervalMonths: intervalMonths.trim() ? Number(intervalMonths) : undefined,
          intervalMiles: intervalMiles.trim() ? Number(intervalMiles) : undefined,
          nextDueDate: nextDueDate || undefined,
          lastMileage: lastMileage.trim() ? Number(lastMileage) : undefined,
          provider: provider.trim() || undefined,
          notes: notes.trim() || undefined,
        });
      }
      resetForm();
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddPreset = async (preset: (typeof UPKEEP_PRESETS)[number]) => {
    setSubmitting(true);
    try {
      await onAdd({
        name: preset.name,
        category: preset.category,
        intervalMonths: preset.intervalMonths,
        intervalMiles: preset.intervalMiles,
        notes: preset.notes,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLog = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onLogService(id, {
        date: logDate || getTodayStr(),
        cost: logCost.trim() ? Number(logCost) : undefined,
        mileage: logMileage.trim() ? Number(logMileage) : undefined,
        note: logNote.trim() || undefined,
      });
      setLoggingId(null);
      setLogCost('');
      setLogMileage('');
      setLogNote('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <Wrench size={18} />
          </div>
          <div>
            <h2 className="section-title">Home &amp; Vehicle Upkeep</h2>
            <div className="section-subtitle">
              Track recurring maintenance intervals, service logs &amp; renewal countdowns
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowPresets((v) => !v)}
          >
            <Sparkles size={13} />
            {showPresets ? 'Hide Presets' : 'Quick Presets'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (showForm) resetForm();
              else setShowForm(true);
            }}
          >
            <Plus size={14} />
            {showForm ? 'Close' : 'Add Upkeep'}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <span className="kpi-label">Overdue</span>
          <span
            className="kpi-value tabular"
            style={{ color: overdueCount > 0 ? 'var(--urgent)' : 'var(--text-primary)' }}
          >
            {overdueCount}
          </span>
          <span className="kpi-sub">Needs attention</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Due Within 14d</span>
          <span
            className="kpi-value tabular"
            style={{ color: soonCount > 0 ? 'var(--attention)' : 'var(--text-primary)' }}
          >
            {soonCount}
          </span>
          <span className="kpi-sub">Surfaced on Overview</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Tracked Routines</span>
          <span className="kpi-value tabular">{items.length}</span>
          <span className="kpi-sub">Home, car &amp; life</span>
        </div>
      </div>

      {/* Quick Routine Presets Bar */}
      {showPresets && (
        <div className="form-panel" style={{ gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <strong style={{ fontSize: '0.86rem' }}>1-Click Common Routines</strong>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              Click any routine to add it immediately — edit due dates anytime
            </span>
          </div>
          <div className="preset-chips">
            {UPKEEP_PRESETS.map((preset) => {
              const alreadyAdded = existingNames.has(preset.name.toLowerCase());
              return (
                <button
                  key={preset.name}
                  type="button"
                  className={`preset-chip ${alreadyAdded ? 'added' : ''}`}
                  disabled={alreadyAdded || submitting}
                  onClick={() => void handleAddPreset(preset)}
                >
                  {alreadyAdded ? <Check size={12} /> : <Plus size={12} />}
                  <strong>{preset.name}</strong>
                  <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                    {preset.intervalMonths}mo
                    {preset.intervalMiles ? ` · ${(preset.intervalMiles / 1000).toFixed(0)}k mi` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <form className="form-panel" onSubmit={handleSubmit}>
          <strong style={{ fontSize: '0.88rem' }}>
            {editingId ? `Edit "${name}"` : 'Add Maintenance or Renewal Item'}
          </strong>
          <div className="form-grid">
            <div className="field">
              <label>Item Name *</label>
              <input
                className="input"
                placeholder="e.g. Car Oil Change, HVAC Filter, Dentist"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Category</label>
              <select
                className="select"
                value={category}
                onChange={(e) => setCategory(e.target.value as UpkeepCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Interval (months)</label>
              <input
                className="input"
                type="number"
                min="1"
                max="120"
                placeholder="e.g. 3, 6, 12"
                value={intervalMonths}
                onChange={(e) => setIntervalMonths(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Next Due Date {editingId ? '' : '(auto if blank)'}</label>
              <input
                className="input"
                type="date"
                value={nextDueDate}
                onChange={(e) => setNextDueDate(e.target.value)}
              />
            </div>
            {category === 'Vehicle' && (
              <>
                <div className="field">
                  <label>Interval (miles, optional)</label>
                  <input
                    className="input"
                    type="number"
                    min="500"
                    placeholder="e.g. 5000"
                    value={intervalMiles}
                    onChange={(e) => setIntervalMiles(e.target.value)}
                  />
                </div>
                {!editingId && (
                  <div className="field">
                    <label>Last Mileage (optional)</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      placeholder="e.g. 42500"
                      value={lastMileage}
                      onChange={(e) => setLastMileage(e.target.value)}
                    />
                  </div>
                )}
              </>
            )}
            <div className="field">
              <label>Provider / Shop</label>
              <input
                className="input"
                placeholder="Optional"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Notes</label>
              <input
                className="input"
                placeholder="e.g. 16x25x1 MERV 11 filter"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : editingId ? 'Save Changes' : 'Add Upkeep'}
            </button>
          </div>
        </form>
      )}

      {/* Category Filter */}
      <div className="filter-row">
        <button
          type="button"
          className={`filter-chip ${filterCat === 'all' ? 'active' : ''}`}
          onClick={() => setFilterCat('all')}
        >
          All ({items.length})
        </button>
        {CATEGORIES.map((c) => {
          const count = items.filter((i) => i.category === c).length;
          if (count === 0) return null;
          return (
            <button
              key={c}
              type="button"
              className={`filter-chip ${filterCat === c ? 'active' : ''}`}
              onClick={() => setFilterCat(c)}
            >
              {c} ({count})
            </button>
          );
        })}
      </div>

      {/* Cards Grid */}
      {visible.length === 0 ? (
        <div className="empty-calm">
          <Wrench size={24} style={{ color: 'var(--accent)' }} />
          <div style={{ fontWeight: 600 }}>No upkeep items tracked yet</div>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', maxWidth: 460 }}>
            Click <strong>Quick Presets</strong> above to add common car &amp; home maintenance in
            seconds, or add your own custom routine.
          </div>
        </div>
      ) : (
        <div className="upkeep-grid">
          {visible.map(({ item, status }) => {
            const badgeClass =
              status.tone === 'urgent'
                ? 'badge-urgent'
                : status.tone === 'attention'
                  ? 'badge-attention'
                  : status.tone === 'positive'
                    ? 'badge-eco'
                    : 'badge-neutral';
            const isLogging = loggingId === item.id;
            const isHistory = historyId === item.id;

            return (
              <article key={item.id} className="splc-edge-card">
                <div className="splc-edge-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.94rem' }}>{item.name}</strong>
                      <span className="badge badge-neutral" style={{ fontSize: '0.67rem' }}>
                        {item.category}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                      {item.intervalMonths ? `Every ${item.intervalMonths} mo` : 'One-off'}
                      {item.intervalMiles ? ` · ${item.intervalMiles.toLocaleString()} mi` : ''}
                      {item.provider ? ` · ${item.provider}` : ''}
                    </div>
                  </div>
                  <span className={`badge ${badgeClass}`}>
                    <Calendar size={11} />
                    {status.label}
                  </span>
                </div>

                {item.notes && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    {item.notes}
                  </div>
                )}

                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  {item.lastCompletedDate
                    ? `Last completed: ${item.lastCompletedDate}`
                    : 'Not logged yet'}
                  {typeof item.lastMileage === 'number'
                    ? ` · ${item.lastMileage.toLocaleString()} mi`
                    : ''}
                </div>

                {isLogging && (
                  <form
                    className="form-panel"
                    style={{ padding: 12 }}
                    onSubmit={(e) => void handleLog(e, item.id)}
                  >
                    <div className="form-grid">
                      <div className="field">
                        <label>Date Done</label>
                        <input
                          className="input"
                          type="date"
                          value={logDate}
                          onChange={(e) => setLogDate(e.target.value)}
                          required
                        />
                      </div>
                      <div className="field">
                        <label>Cost ($)</label>
                        <input
                          className="input"
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Optional"
                          value={logCost}
                          onChange={(e) => setLogCost(e.target.value)}
                        />
                      </div>
                      {item.category === 'Vehicle' && (
                        <div className="field">
                          <label>Mileage</label>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            placeholder="Odometer"
                            value={logMileage}
                            onChange={(e) => setLogMileage(e.target.value)}
                          />
                        </div>
                      )}
                      <div className="field">
                        <label>Note</label>
                        <input
                          className="input"
                          placeholder="Optional"
                          value={logNote}
                          onChange={(e) => setLogNote(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="form-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setLoggingId(null)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                        <Check size={12} /> Save &amp; Schedule Next
                      </button>
                    </div>
                  </form>
                )}

                {isHistory && (
                  <div className="bill-history-chips">
                    {item.history.length === 0 ? (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        No service entries logged yet.
                      </span>
                    ) : (
                      item.history.map((h) => (
                        <div key={h.id} className="bill-history-chip tabular">
                          <strong>{h.date}</strong>
                          {typeof h.cost === 'number' && <span>{formatCurrency(h.cost)}</span>}
                          {typeof h.mileage === 'number' && (
                            <span>{h.mileage.toLocaleString()} mi</span>
                          )}
                          {h.note && <span style={{ color: 'var(--text-muted)' }}>· {h.note}</span>}
                        </div>
                      ))
                    )}
                  </div>
                )}

                <div className="splc-edge-footer">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                      onClick={() => {
                        setLoggingId(isLogging ? null : item.id);
                        setLogDate(getTodayStr());
                      }}
                    >
                      <Check size={12} /> Log Service
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '3px 9px', fontSize: '0.73rem' }}
                      onClick={() => setHistoryId(isHistory ? null : item.id)}
                    >
                      <History size={12} /> History ({item.history.length})
                    </button>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: 5, borderRadius: 8 }}
                      onClick={() => startEdit(item)}
                      title="Edit upkeep item"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn-danger-ghost"
                      onClick={() => void onDelete(item.id)}
                      title="Delete upkeep item"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
