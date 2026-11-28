import { useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  CloudRain,
  CreditCard,
  DollarSign,
  RotateCcw,
  ShoppingBasket,
  Sparkles,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import type { FeedItem, FeedSource, ModuleTarget } from '../../shared/types';

interface ActivityFeedProps {
  items: FeedItem[];
  dismissedCount: number;
  onDismiss: (id: string) => void;
  onRestoreAll: () => void;
  onNavigateModule: (target: ModuleTarget) => void;
  onCompleteTodo: (id: string) => Promise<void>;
  onSnoozeTodo: (id: string, days: number) => Promise<void>;
  onMarkBillPaid: (id: string) => Promise<void>;
  onLogUtilityBill: (id: string, amount: number) => Promise<void>;
  onLogUpkeepDone: (id: string) => Promise<void>;
}

const SOURCE_LABELS: Record<FeedSource, { label: string; icon: typeof Sparkles }> = {
  stocks: { label: 'Stocks', icon: TrendingUp },
  subscriptions: { label: 'Bills', icon: CreditCard },
  todos: { label: 'Tasks', icon: CheckSquare },
  groceries: { label: 'Groceries', icon: ShoppingBasket },
  weather: { label: 'Weather', icon: CloudRain },
  calendar: { label: 'Agenda', icon: Calendar },
  upkeep: { label: 'Upkeep', icon: Wrench },
  email: { label: 'Mail', icon: Sparkles },
};

export function ActivityFeed({
  items,
  dismissedCount,
  onDismiss,
  onRestoreAll,
  onNavigateModule,
  onCompleteTodo,
  onSnoozeTodo,
  onMarkBillPaid,
  onLogUtilityBill,
  onLogUpkeepDone,
}: ActivityFeedProps) {
  const [filter, setFilter] = useState<
    'all' | 'calendar' | 'upkeep' | 'stocks' | 'subscriptions' | 'todos' | 'groceries' | 'weather'
  >('all');
  const [loggingCardId, setLoggingCardId] = useState<string | null>(null);
  const [billAmount, setBillAmount] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleItems = filter === 'all' ? items : items.filter((item) => item.source === filter);
  const countBySource = (source: FeedSource) => items.filter((i) => i.source === source).length;
  const weatherCount = countBySource('weather');
  const calCount = countBySource('calendar');
  const upkeepCount = countBySource('upkeep');

  const runAction = async (cardId: string, fn: () => Promise<void>) => {
    setBusyId(cardId);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="glass-card feed-section" aria-label="Activity Feed">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <Sparkles size={18} />
          </div>
          <div>
            <h2 className="section-title">Activity Feed</h2>
            <div className="section-subtitle">
              Actionable highlights surfaced across your life — act inline or jump straight into a
              module
            </div>
          </div>
        </div>

        <div className="filter-row">
          {(
            [
              { id: 'all', label: `All (${items.length})` },
              ...(calCount > 0 ? [{ id: 'calendar' as const, label: `Agenda (${calCount})` }] : []),
              ...(upkeepCount > 0 ? [{ id: 'upkeep' as const, label: `Upkeep (${upkeepCount})` }] : []),
              ...(weatherCount > 0 ? [{ id: 'weather' as const, label: `Weather (${weatherCount})` }] : []),
              { id: 'stocks', label: `Stocks (${countBySource('stocks')})` },
              { id: 'subscriptions', label: `Bills (${countBySource('subscriptions')})` },
              { id: 'todos', label: `Tasks (${countBySource('todos')})` },
              { id: 'groceries', label: `Groceries (${countBySource('groceries')})` },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`filter-chip ${filter === chip.id ? 'active' : ''}`}
              onClick={() => setFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}

          {dismissedCount > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onRestoreAll}
              title="Restore dismissed cards"
            >
              <RotateCcw size={13} />
              <span>Restore ({dismissedCount})</span>
            </button>
          )}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="empty-calm">
          <CheckCircle2 size={24} style={{ color: 'var(--accent)' }} />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            All clear — nothing demanding your attention right now
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            Significant stock moves, upcoming bills, due tasks, and notable local weather will
            automatically surface here.
          </div>
        </div>
      ) : (
        <div className="feed-grid">
          {visibleItems.map((item) => {
            const sourceInfo = SOURCE_LABELS[item.source];
            const SourceIcon = sourceInfo.icon;
            const badgeClass =
              item.severity === 'positive'
                ? 'badge-positive'
                : item.severity === 'urgent'
                  ? 'badge-urgent'
                  : item.severity === 'attention'
                    ? 'badge-attention'
                    : 'badge-aqua';

            const isBusy = busyId === item.id;
            const isLogging = loggingCardId === item.id;

            return (
              <article key={item.id} className={`feed-card severity-${item.severity}`}>
                <div className="feed-card-top">
                  <span className={`badge ${badgeClass}`}>
                    <SourceIcon size={12} />
                    {sourceInfo.label}
                  </span>
                  <button
                    type="button"
                    className="btn-danger-ghost"
                    onClick={() => onDismiss(item.id)}
                    title="Dismiss for today"
                    aria-label="Dismiss highlight"
                  >
                    <X size={14} />
                  </button>
                </div>

                <div className="feed-card-title">{item.title}</div>
                <div className="feed-card-detail">{item.detail}</div>

                {/* Inline Quick Actions */}
                {item.entityId && item.entityKind === 'todo' && (
                  <div className="feed-inline-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                      disabled={isBusy}
                      onClick={() => void runAction(item.id, () => onCompleteTodo(item.entityId!))}
                    >
                      <Check size={12} /> Done
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '3px 9px', fontSize: '0.73rem' }}
                      disabled={isBusy}
                      onClick={() => void runAction(item.id, () => onSnoozeTodo(item.entityId!, 1))}
                    >
                      <Clock size={11} /> Tomorrow
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '3px 9px', fontSize: '0.73rem' }}
                      disabled={isBusy}
                      onClick={() => void runAction(item.id, () => onSnoozeTodo(item.entityId!, 7))}
                    >
                      +1w
                    </button>
                  </div>
                )}

                {item.entityId && item.entityKind === 'subscription' && (
                  <div className="feed-inline-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                      disabled={isBusy}
                      onClick={() => void runAction(item.id, () => onMarkBillPaid(item.entityId!))}
                    >
                      <Check size={12} /> Mark Paid
                    </button>
                  </div>
                )}

                {item.entityId && item.entityKind === 'upkeep' && (
                  <div className="feed-inline-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                      disabled={isBusy}
                      onClick={() => void runAction(item.id, () => onLogUpkeepDone(item.entityId!))}
                    >
                      <Check size={12} /> Log Done
                    </button>
                  </div>
                )}

                {item.entityId && item.entityKind === 'utility' && (
                  <div className="feed-inline-actions">
                    {isLogging ? (
                      <form
                        style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const amt = Number(billAmount);
                          if (!Number.isFinite(amt) || amt < 0) return;
                          void runAction(item.id, async () => {
                            await onLogUtilityBill(item.entityId!, amt);
                            setLoggingCardId(null);
                            setBillAmount('');
                          });
                        }}
                      >
                        <input
                          className="input"
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Actual $"
                          style={{ padding: '4px 9px', fontSize: '0.78rem', width: 96 }}
                          value={billAmount}
                          onChange={(e) => setBillAmount(e.target.value)}
                          autoFocus
                          required
                        />
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          style={{ padding: '4px 10px', fontSize: '0.73rem' }}
                          disabled={isBusy}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '4px 6px', fontSize: '0.73rem' }}
                          onClick={() => {
                            setLoggingCardId(null);
                            setBillAmount('');
                          }}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                        onClick={() => {
                          setLoggingCardId(item.id);
                          setBillAmount(
                            typeof item.suggestedAmount === 'number'
                              ? String(item.suggestedAmount)
                              : ''
                          );
                        }}
                      >
                        <DollarSign size={12} /> Log Bill
                      </button>
                    )}
                  </div>
                )}

                <div className="feed-card-footer">
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    {item.meta ?? ''}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {item.actionUrl ? (
                      <a
                        className="feed-link"
                        href={item.actionUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {item.actionLabel ?? 'Open'}
                        <ArrowUpRight size={13} />
                      </a>
                    ) : item.moduleTarget ? (
                      <button
                        type="button"
                        className="feed-link"
                        onClick={() => onNavigateModule(item.moduleTarget!)}
                      >
                        {item.actionLabel ?? 'View'}
                        <ArrowUpRight size={13} />
                      </button>
                    ) : null}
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
