import { Fragment, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  Edit3,
  History,
  PauseCircle,
  PlayCircle,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  BillHistoryEntry,
  BillKind,
  BillingCycle,
  SubscriptionItem,
  UtilityCostMode,
} from '../../shared/types';
import {
  calculateMonthlyBudget,
  formatCurrency,
  formatOrdinalDay,
  normalizeToMonthly,
} from '../utils/format';

interface SubscriptionsModuleProps {
  subscriptions: SubscriptionItem[];
  compact?: boolean;
  onOpenFull?: () => void;
  onAdd: (payload: {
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
  }) => Promise<void>;
  onUpdate: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onLogBill: (id: string, payload: { amount: number; month?: string; note?: string }) => Promise<void>;
  onDeleteBillHistory: (id: string, entryId: string) => Promise<void>;
  onMarkPaid: (id: string, paid: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const CATEGORIES = [
  'Streaming',
  'Software',
  'Utilities',
  'Housing',
  'Fitness',
  'Shopping',
  'Insurance',
  'Other',
];

function getCurrentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthlyEstimate(item: SubscriptionItem): number {
  if (item.kind === 'utility' && item.costMode === 'range') {
    const min = item.minAmount ?? 0;
    const max = item.maxAmount ?? min;
    return normalizeToMonthly((min + max) / 2, item.cycle);
  }
  return normalizeToMonthly(item.amount ?? 0, item.cycle);
}

function BillHistorySparkline({ entries }: { entries: BillHistoryEntry[] }) {
  const ordered = [...entries].sort((a, b) => a.month.localeCompare(b.month));
  if (ordered.length < 2) return null;

  const width = 180;
  const height = 42;
  const vals = ordered.map((e) => e.amount);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;

  const pts = ordered.map((e, idx) => {
    const x = 6 + (idx / (ordered.length - 1)) * (width - 12);
    const y = height - 8 - ((e.amount - min) / range) * (height - 16);
    return { x, y, entry: e };
  });

  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-label="Bill trend">
      <polyline
        fill="none"
        stroke="var(--accent-aqua)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      {pts.map((p) => (
        <circle
          key={p.entry.id}
          cx={p.x}
          cy={p.y}
          r="3"
          fill="var(--accent)"
          stroke="#ffffff"
          strokeWidth="1.2"
        >
          <title>
            {p.entry.month}: {formatCurrency(p.entry.amount)}
          </title>
        </circle>
      ))}
    </svg>
  );
}

export function SubscriptionsModule({
  subscriptions,
  compact = false,
  onOpenFull,
  onAdd,
  onUpdate,
  onLogBill,
  onDeleteBillHistory,
  onMarkPaid,
  onDelete,
}: SubscriptionsModuleProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<BillKind>('subscription');
  const [category, setCategory] = useState('Streaming');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [costMode, setCostMode] = useState<UtilityCostMode>('average');
  const [amount, setAmount] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [billingDay, setBillingDay] = useState('');
  const [autoRangeFromHistory, setAutoRangeFromHistory] = useState(false);
  const [notes, setNotes] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | BillKind>('all');
  const [submitting, setSubmitting] = useState(false);

  // Utility bill history drawer state
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [logMonth, setLogMonth] = useState(getCurrentMonthKey());
  const [logAmount, setLogAmount] = useState('');
  const [logNote, setLogNote] = useState('');

  const now = new Date();
  const todayDay = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const currentMonth = getCurrentMonthKey();

  const budget = calculateMonthlyBudget(subscriptions);
  const fixedSharePct =
    budget.totalAvgMonthly > 0
      ? Math.round((budget.fixedMonthly / budget.totalAvgMonthly) * 100)
      : 0;
  const utilSharePct = budget.totalAvgMonthly > 0 ? 100 - fixedSharePct : 0;

  // Month-progress cash-flow calculation
  const activeBills = subscriptions.filter((s) => s.active);
  let billedSoFar = 0;
  let remainingThisMonth = 0;

  for (const item of activeBills) {
    const est = getMonthlyEstimate(item);
    const isPaid = item.lastPaidMonth === currentMonth;
    const isPastDay = typeof item.billingDay === 'number' && item.billingDay <= todayDay;
    if (isPaid || isPastDay) billedSoFar += est;
    else remainingThisMonth += est;
  }

  // Group dated active bills by day-of-month for the 1–31 cash-flow timeline
  const billsByDay = new Map<number, SubscriptionItem[]>();
  for (const item of activeBills) {
    if (!item.billingDay) continue;
    const clamped = Math.min(item.billingDay, daysInMonth);
    const list = billsByDay.get(clamped) ?? [];
    list.push(item);
    billsByDay.set(clamped, list);
  }

  const filtered =
    filterKind === 'all'
      ? subscriptions
      : subscriptions.filter((s) => s.kind === filterKind);

  const displayed = compact ? filtered.slice(0, 5) : filtered;

  const resetForm = () => {
    setName('');
    setKind('subscription');
    setCategory('Streaming');
    setCycle('monthly');
    setCostMode('average');
    setAmount('');
    setMinAmount('');
    setMaxAmount('');
    setBillingDay('');
    setAutoRangeFromHistory(false);
    setNotes('');
    setEditingId(null);
    setShowForm(false);
  };

  const startEdit = (item: SubscriptionItem) => {
    setEditingId(item.id);
    setName(item.name);
    setKind(item.kind);
    setCategory(item.category);
    setCycle(item.cycle);
    setCostMode(item.costMode ?? 'average');
    setAmount(item.amount !== undefined ? String(item.amount) : '');
    setMinAmount(item.minAmount !== undefined ? String(item.minAmount) : '');
    setMaxAmount(item.maxAmount !== undefined ? String(item.maxAmount) : '');
    setBillingDay(item.billingDay !== undefined ? String(item.billingDay) : '');
    setAutoRangeFromHistory(Boolean(item.autoRangeFromHistory));
    setNotes(item.notes ?? '');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        kind,
        category,
        cycle,
        costMode: kind === 'utility' ? costMode : undefined,
        amount:
          kind === 'subscription' || costMode === 'average'
            ? amount.trim()
              ? Number(amount)
              : 0
            : undefined,
        minAmount:
          kind === 'utility' && costMode === 'range'
            ? minAmount.trim()
              ? Number(minAmount)
              : 0
            : undefined,
        maxAmount:
          kind === 'utility' && costMode === 'range'
            ? maxAmount.trim()
              ? Number(maxAmount)
              : Number(minAmount || 0)
            : undefined,
        billingDay: billingDay.trim() ? Number(billingDay) : undefined,
        autoRangeFromHistory: kind === 'utility' ? autoRangeFromHistory : false,
        notes: notes.trim() || undefined,
      };
      if (editingId) {
        await onUpdate(editingId, {
          ...payload,
          billingDay: billingDay.trim() ? Number(billingDay) : null,
        });
      } else {
        await onAdd(payload);
      }
      resetForm();
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogStatement = async (e: React.FormEvent, itemId: string) => {
    e.preventDefault();
    const amt = Number(logAmount);
    if (!Number.isFinite(amt) || amt < 0) return;
    setSubmitting(true);
    try {
      await onLogBill(itemId, {
        amount: amt,
        month: logMonth || currentMonth,
        note: logNote.trim() || undefined,
      });
      setLogAmount('');
      setLogNote('');
    } finally {
      setSubmitting(false);
    }
  };

  const renderCostCell = (item: SubscriptionItem) => {
    if (item.kind === 'utility' && item.costMode === 'range') {
      const min = item.minAmount ?? 0;
      const max = item.maxAmount ?? min;
      return (
        <div>
          <span style={{ fontWeight: 650 }}>
            {formatCurrency(min, 0)}–{formatCurrency(max, 0)}
          </span>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            {item.autoRangeFromHistory ? 'auto from history' : `est. range / ${item.cycle}`}
          </div>
        </div>
      );
    }
    const amt = item.amount ?? 0;
    const monthlyEquiv = normalizeToMonthly(amt, item.cycle);
    return (
      <div>
        <span style={{ fontWeight: 650 }}>
          {item.kind === 'utility' ? `~${formatCurrency(amt, 0)}` : formatCurrency(amt)}
        </span>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
          {item.cycle === 'monthly'
            ? item.kind === 'utility'
              ? item.autoRangeFromHistory
                ? 'auto avg'
                : 'monthly avg'
              : '/ month'
            : `${formatCurrency(monthlyEquiv)}/mo (${item.cycle})`}
        </div>
      </div>
    );
  };

  const todayPercent = ((todayDay - 1) / Math.max(1, daysInMonth - 1)) * 100;

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <CreditCard size={18} />
          </div>
          <div>
            <h2 className="section-title">Subscriptions &amp; Utilities</h2>
            <div className="section-subtitle">
              Fixed subscriptions, variable utility history &amp; monthly cash-flow timeline
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (showForm) resetForm();
              else setShowForm(true);
            }}
          >
            <Plus size={14} />
            {showForm ? 'Close' : 'Add Bill'}
          </button>
          {compact && onOpenFull && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenFull}>
              Expand <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Monthly Budget Summary */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <span className="kpi-label">Monthly Total</span>
          <span className="kpi-value tabular">
            {budget.hasRange
              ? `${formatCurrency(budget.totalMinMonthly, 0)}–${formatCurrency(
                  budget.totalMaxMonthly,
                  0
                )}`
              : formatCurrency(budget.totalAvgMonthly)}
          </span>
          <span className="kpi-sub tabular">
            ~{formatCurrency(budget.totalAvgMonthly)}/mo avg ·{' '}
            {formatCurrency(budget.totalAvgMonthly * 12, 0)}/yr
          </span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Fixed Subscriptions</span>
          <span className="kpi-value tabular">{formatCurrency(budget.fixedMonthly)}</span>
          <span className="kpi-sub">Concrete recurring / mo</span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Utilities &amp; Services</span>
          <span className="kpi-value tabular">
            {budget.utilityMaxMonthly > budget.utilityMinMonthly
              ? `${formatCurrency(budget.utilityMinMonthly, 0)}–${formatCurrency(
                  budget.utilityMaxMonthly,
                  0
                )}`
              : formatCurrency(budget.utilityAvgMonthly, 0)}
          </span>
          <span className="kpi-sub">Variable est. / mo</span>
        </div>
      </div>

      {/* Month-Progress & 1–31 Cash-Flow Timeline Strip */}
      {!compact && activeBills.length > 0 && (
        <div className="cashflow-panel">
          <div className="cashflow-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="weather-section-label">
                {now.toLocaleDateString('en-US', { month: 'long' })} Cash-Flow Timeline
              </span>
              <span className="badge badge-eco tabular">
                Billed / Paid: ~{formatCurrency(billedSoFar, 0)}
              </span>
              <span className="badge badge-aqua tabular">
                Remaining: ~{formatCurrency(remainingThisMonth, 0)}
              </span>
            </div>
            <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
              Day {todayDay} of {daysInMonth}
            </span>
          </div>

          <div className="cashflow-track">
            <div className="cashflow-progress" style={{ width: `${todayPercent}%` }} />
            <div
              className="cashflow-today-pin"
              style={{ left: `${todayPercent}%` }}
              title={`Today (Day ${todayDay})`}
            />
            {Array.from(billsByDay.entries()).map(([day, itemsOnDay]) => {
              const leftPct = ((day - 1) / Math.max(1, daysInMonth - 1)) * 100;
              const allPaid = itemsOnDay.every((i) => i.lastPaidMonth === currentMonth);
              const hasUtility = itemsOnDay.some((i) => i.kind === 'utility');
              const tooltip = `Day ${day}: ${itemsOnDay
                .map((i) => `${i.name} (${formatCurrency(getMonthlyEstimate(i), 0)})`)
                .join(', ')}`;
              return (
                <div
                  key={day}
                  className={`cashflow-dot ${
                    allPaid ? 'paid' : hasUtility ? 'utility' : 'sub'
                  }`}
                  style={{ left: `${leftPct}%` }}
                  title={tooltip}
                >
                  {itemsOnDay.length > 1 ? itemsOnDay.length : ''}
                </div>
              );
            })}
          </div>

          <div className="cashflow-axis tabular">
            <span>1st</span>
            <span>8th</span>
            <span>15th</span>
            <span>22nd</span>
            <span>{daysInMonth}th</span>
          </div>
        </div>
      )}

      {/* Visual Split Bar */}
      {budget.totalAvgMonthly > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="budget-bar-track">
            <div className="budget-bar-fixed" style={{ width: `${fixedSharePct}%` }} />
            <div className="budget-bar-util" style={{ width: `${utilSharePct}%` }} />
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '0.74rem',
              color: 'var(--text-muted)',
            }}
          >
            <span>Fixed Subscriptions ({fixedSharePct}%)</span>
            <span>Utilities &amp; Services ({utilSharePct}%)</span>
          </div>
        </div>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <form className="form-panel" onSubmit={handleSubmit}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <strong style={{ fontSize: '0.88rem' }}>
              {editingId ? 'Edit Recurring Bill' : 'Add Subscription or Utility'}
            </strong>
            <div className="segmented">
              <button
                type="button"
                className={kind === 'subscription' ? 'active' : ''}
                onClick={() => {
                  setKind('subscription');
                  if (category === 'Utilities') setCategory('Streaming');
                }}
              >
                Subscription
              </button>
              <button
                type="button"
                className={kind === 'utility' ? 'active' : ''}
                onClick={() => {
                  setKind('utility');
                  setCategory('Utilities');
                }}
              >
                Utility / Service
              </button>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Service Name *</label>
              <input
                className="input"
                placeholder={kind === 'utility' ? 'e.g. Electric & Gas' : 'e.g. Spotify'}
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
                onChange={(e) => setCategory(e.target.value)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>Billing Cycle</label>
              <select
                className="select"
                value={cycle}
                onChange={(e) => setCycle(e.target.value as BillingCycle)}
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>

            {kind === 'utility' && (
              <div className="field">
                <label>Cost Model</label>
                <select
                  className="select"
                  value={costMode}
                  onChange={(e) => setCostMode(e.target.value as UtilityCostMode)}
                >
                  <option value="average">Typical Average</option>
                  <option value="range">Min – Max Range</option>
                </select>
              </div>
            )}

            {kind === 'subscription' || costMode === 'average' ? (
              <div className="field">
                <label>{kind === 'utility' ? 'Average Cost ($)' : 'Exact Price ($)'}</label>
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="e.g. 14.99"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </div>
            ) : (
              <>
                <div className="field">
                  <label>Min Est. ($)</label>
                  <input
                    className="input"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="e.g. 110"
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Max Est. ($)</label>
                  <input
                    className="input"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="e.g. 170"
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(e.target.value)}
                    required
                  />
                </div>
              </>
            )}

            <div className="field">
              <label>Typical Billing Day (1–31)</label>
              <input
                className="input"
                type="number"
                min="1"
                max="31"
                placeholder="Optional"
                value={billingDay}
                onChange={(e) => setBillingDay(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Notes</label>
              <input
                className="input"
                placeholder="Optional note"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {kind === 'utility' && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: '0.82rem',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={autoRangeFromHistory}
                onChange={(e) => setAutoRangeFromHistory(e.target.checked)}
              />
              Auto-calculate monthly average / range from logged bill history
            </label>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : editingId ? 'Save Changes' : 'Add Entry'}
            </button>
          </div>
        </form>
      )}

      {/* Filter pills */}
      {!compact && (
        <div className="filter-row">
          {(
            [
              { id: 'all', label: `All (${subscriptions.length})` },
              {
                id: 'subscription',
                label: `Subscriptions (${
                  subscriptions.filter((s) => s.kind === 'subscription').length
                })`,
              },
              {
                id: 'utility',
                label: `Utilities & Services (${
                  subscriptions.filter((s) => s.kind === 'utility').length
                })`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`filter-chip ${filterKind === f.id ? 'active' : ''}`}
              onClick={() => setFilterKind(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Table */}
      {displayed.length === 0 ? (
        <div className="empty-calm">
          <CreditCard size={22} style={{ color: 'var(--accent)' }} />
          <div>No subscriptions or utilities added yet.</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Day</th>
                <th className="num-col">Cost</th>
                {!compact && <th className="num-col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {displayed.map((item) => {
                const isPaid = item.lastPaidMonth === currentMonth;
                const history = item.billHistory ?? [];
                const isHistoryOpen = expandedHistoryId === item.id;

                return (
                  <Fragment key={item.id}>
                    <tr style={{ opacity: item.active ? 1 : 0.52 }}>
                      <td>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 7,
                            flexWrap: 'wrap',
                          }}
                        >
                          <strong style={{ fontSize: '0.9rem' }}>{item.name}</strong>
                          <span
                            className={`badge ${
                              item.kind === 'utility' ? 'badge-aqua' : 'badge-eco'
                            }`}
                            style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                          >
                            {item.kind === 'utility' ? (
                              <>
                                <Zap size={10} /> Utility
                              </>
                            ) : (
                              'Sub'
                            )}
                          </span>
                          {isPaid && (
                            <span
                              className="badge badge-positive"
                              style={{ padding: '2px 7px', fontSize: '0.67rem' }}
                            >
                              <Check size={10} /> Paid
                            </span>
                          )}
                          {!item.active && (
                            <span className="badge badge-neutral" style={{ fontSize: '0.68rem' }}>
                              Paused
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {item.category}
                          {history.length > 0 ? ` · ${history.length} logged` : ''}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </div>
                      </td>

                      <td>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: '0.82rem',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Calendar size={13} style={{ color: 'var(--text-muted)' }} />
                          {formatOrdinalDay(item.billingDay)}
                        </span>
                      </td>

                      <td className="num-col tabular">{renderCostCell(item)}</td>

                      {!compact && (
                        <td className="num-col">
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            {item.kind === 'utility' ? (
                              <button
                                type="button"
                                className={`btn btn-sm ${isHistoryOpen ? 'btn-primary' : ''}`}
                                style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                                onClick={() =>
                                  setExpandedHistoryId(isHistoryOpen ? null : item.id)
                                }
                                title="Log bills & view utility trend history"
                              >
                                <History size={12} />
                                {history.length > 0 ? `History (${history.length})` : 'Log Bill'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn-ghost"
                                style={{
                                  padding: 5,
                                  borderRadius: 8,
                                  color: isPaid ? 'var(--positive)' : undefined,
                                }}
                                onClick={() => void onMarkPaid(item.id, !isPaid)}
                                title={isPaid ? 'Unmark paid this month' : 'Mark paid this month'}
                              >
                                <CheckCircle2 size={15} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 5, borderRadius: 8 }}
                              onClick={() => void onUpdate(item.id, { active: !item.active })}
                              title={item.active ? 'Pause from budget' : 'Resume in budget'}
                            >
                              {item.active ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 5, borderRadius: 8 }}
                              onClick={() => startEdit(item)}
                              title="Edit"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn-danger-ghost"
                              onClick={() => void onDelete(item.id)}
                              title="Delete"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>

                    {/* Utility Bill History & Auto-Range Drawer */}
                    {!compact && isHistoryOpen && (
                      <tr>
                        <td colSpan={4} style={{ padding: '6px 0 14px', borderBottom: '1px solid var(--border-inner)' }}>
                          <div className="bill-history-drawer">
                            <div className="bill-history-top">
                              <div>
                                <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>
                                  {item.name} — Bill Statement History
                                </div>
                                <label
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    fontSize: '0.76rem',
                                    color: 'var(--text-secondary)',
                                    marginTop: 4,
                                    cursor: 'pointer',
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={Boolean(item.autoRangeFromHistory)}
                                    onChange={(e) =>
                                      void onUpdate(item.id, {
                                        autoRangeFromHistory: e.target.checked,
                                      })
                                    }
                                  />
                                  Auto-update estimate ({item.costMode === 'range' ? 'min–max range' : 'monthly average'}) from logged history
                                </label>
                              </div>

                              <BillHistorySparkline entries={history} />
                            </div>

                            <form
                              className="quick-add-row"
                              onSubmit={(e) => void handleLogStatement(e, item.id)}
                            >
                              <input
                                className="input"
                                type="month"
                                style={{ width: 150 }}
                                value={logMonth}
                                onChange={(e) => setLogMonth(e.target.value)}
                                required
                              />
                              <input
                                className="input"
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder="Actual amount ($)"
                                style={{ width: 148 }}
                                value={logAmount}
                                onChange={(e) => setLogAmount(e.target.value)}
                                required
                              />
                              <input
                                className="input grow"
                                placeholder="Optional note (e.g. cold snap)"
                                value={logNote}
                                onChange={(e) => setLogNote(e.target.value)}
                              />
                              <button
                                type="submit"
                                className="btn btn-primary btn-sm"
                                disabled={submitting}
                              >
                                <Plus size={13} /> Log Statement
                              </button>
                            </form>

                            {history.length > 0 ? (
                              <div className="bill-history-chips">
                                {[...history]
                                  .sort((a, b) => b.month.localeCompare(a.month))
                                  .map((entry) => (
                                    <div key={entry.id} className="bill-history-chip tabular">
                                      <span style={{ fontWeight: 700 }}>{entry.month}</span>
                                      <span>{formatCurrency(entry.amount)}</span>
                                      {entry.note && (
                                        <span style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>
                                          · {entry.note}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        className="btn-danger-ghost"
                                        style={{ padding: 2 }}
                                        onClick={() => void onDeleteBillHistory(item.id, entry.id)}
                                        title="Remove entry"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  ))}
                              </div>
                            ) : (
                              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                Log your first monthly statement above to start building a real
                                cost trend.
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {compact && filtered.length > displayed.length && onOpenFull && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={onOpenFull}
        >
          View all {filtered.length} bills <ArrowUpRight size={13} />
        </button>
      )}
    </section>
  );
}
