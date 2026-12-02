import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Edit3,
  Eye,
  GitBranch,
  Plus,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  StockPositionType,
  StockWithQuote,
  SupplyChainEdge,
} from '../../shared/types';
import {
  formatCurrency,
  formatRelativeTime,
  formatSignedCurrency,
  formatSignedPercent,
} from '../utils/format';
import { StocksResearchView } from './StocksResearchView';

export type StocksSubView = 'portfolio' | 'research';
type StockSortKey = 'symbol' | 'price' | 'today' | 'return' | 'position';

interface StocksModuleProps {
  stocks: StockWithQuote[];
  supplyChainEdges?: SupplyChainEdge[];
  quotesUpdatedAt: string | null;
  alertThreshold: number;
  compact?: boolean;
  refreshing?: boolean;
  subView?: StocksSubView;
  researchSymbol?: string;
  onChangeSubView?: (view: StocksSubView) => void;
  onOpenResearch?: (symbol: string) => void;
  onOpenFull?: () => void;
  onRefreshQuotes: () => void;
  onAddStock: (payload: {
    symbol: string;
    name?: string;
    type: StockPositionType;
    shares?: number;
    avgCost?: number;
    manualPrice?: number;
    notes?: string;
  }) => Promise<boolean | void>;
  onUpdateStock: (id: string, payload: Record<string, unknown>) => Promise<boolean | void>;
  onDeleteStock: (id: string) => Promise<boolean | void>;
  onUpdateThreshold?: (threshold: number) => Promise<void>;
}

function MiniSparkline({ data, positive }: { data?: number[]; positive: boolean }) {
  if (!data || data.length < 2) {
    return <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>—</span>;
  }
  const width = 68;
  const height = 24;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const points = data
    .map((val, idx) => {
      const x = (idx / (data.length - 1)) * width;
      const y = height - 3 - ((val - min) / range) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const stroke = positive ? 'var(--positive)' : 'var(--negative)';
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export function StocksModule({
  stocks,
  supplyChainEdges = [],
  quotesUpdatedAt,
  alertThreshold,
  compact = false,
  refreshing = false,
  subView = 'portfolio',
  researchSymbol,
  onChangeSubView,
  onOpenResearch,
  onOpenFull,
  onRefreshQuotes,
  onAddStock,
  onUpdateStock,
  onDeleteStock,
  onUpdateThreshold,
}: StocksModuleProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<StockPositionType>('holding');
  const [shares, setShares] = useState('');
  const [avgCost, setAvgCost] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | 'holding' | 'watching'>('all');
  const [sortKey, setSortKey] = useState<StockSortKey | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // If the stock currently open in the edit form disappears (e.g. deleted or undone), clear edit state
  useEffect(() => {
    if (editingId && !stocks.some((s) => s.id === editingId)) {
      setEditingId(null);
      setShowForm(false);
    }
  }, [editingId, stocks]);

  const parsedAddSymbols = !editingId
    ? Array.from(
        new Set(
          symbol
            .split(/[\s,;]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        )
      )
    : [];
  const isMultiTickerAdd = !editingId && parsedAddSymbols.length > 1;

  const toggleSort = (key: StockSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const holdings = stocks.filter((s) => s.type === 'holding');
  const totalValue = holdings.reduce((sum, s) => sum + (s.totalValue ?? 0), 0);
  const totalCost = holdings.reduce((sum, s) => sum + (s.totalCost ?? 0), 0);
  const totalReturn = totalCost > 0 ? totalValue - totalCost : undefined;
  const totalReturnPct = totalCost > 0 ? ((totalValue - totalCost) / totalCost) * 100 : undefined;

  const dailyDollarMove = holdings.reduce((sum, s) => {
    if (typeof s.shares === 'number' && typeof s.dailyChange === 'number') {
      return sum + s.shares * s.dailyChange;
    }
    return sum;
  }, 0);

  const filteredStocks =
    filterType === 'all' ? stocks : stocks.filter((s) => s.type === filterType);

  const visibleStocks = sortKey
    ? [...filteredStocks].sort((a, b) => {
        const mult = sortDir === 'asc' ? 1 : -1;
        if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * mult;
        const getVal = (s: StockWithQuote): number => {
          if (sortKey === 'price') return s.currentPrice ?? -Infinity;
          if (sortKey === 'today') return s.dailyChangePercent ?? -Infinity;
          if (sortKey === 'return') return s.totalReturnPercent ?? -Infinity;
          return s.totalValue ?? -Infinity;
        };
        return (getVal(a) - getVal(b)) * mult;
      })
    : filteredStocks;

  const clearFormFields = (keepType = false) => {
    setSymbol('');
    setName('');
    if (!keepType) setType('holding');
    setShares('');
    setAvgCost('');
    setManualPrice('');
    setNotes('');
    setEditingId(null);
  };

  const resetForm = () => {
    clearFormFields(false);
    setShowForm(false);
  };

  const startEdit = (stock: StockWithQuote) => {
    setEditingId(stock.id);
    setSymbol(stock.symbol);
    setName(stock.name);
    setType(stock.type);
    setShares(stock.shares !== undefined ? String(stock.shares) : '');
    setAvgCost(stock.avgCost !== undefined ? String(stock.avgCost) : '');
    setManualPrice(stock.manualPrice !== undefined ? String(stock.manualPrice) : '');
    setNotes(stock.notes ?? '');
    setShowForm(true);
  };

  const parseOptionalNumber = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  };

  const submitStock = async (keepOpenAfterAdd: boolean) => {
    if (!symbol.trim() || submitting) return;
    setSubmitting(true);
    try {
      const parsedShares = type === 'holding' ? parseOptionalNumber(shares) : undefined;
      const parsedAvgCost = type === 'holding' ? parseOptionalNumber(avgCost) : undefined;
      const parsedManualPrice = parseOptionalNumber(manualPrice);

      let ok: boolean | void;
      if (editingId) {
        ok = await onUpdateStock(editingId, {
          symbol: symbol.trim().toUpperCase(),
          name: name.trim(),
          type,
          shares: type === 'holding' ? (parsedShares ?? null) : null,
          avgCost: type === 'holding' ? (parsedAvgCost ?? null) : null,
          manualPrice: parsedManualPrice ?? null,
          notes: notes.trim(),
        });
      } else {
        ok = await onAddStock({
          symbol: symbol.trim().toUpperCase(),
          name: isMultiTickerAdd ? undefined : name.trim() || undefined,
          type,
          shares: isMultiTickerAdd ? undefined : parsedShares,
          avgCost: isMultiTickerAdd ? undefined : parsedAvgCost,
          manualPrice: isMultiTickerAdd ? undefined : parsedManualPrice,
          notes: notes.trim() || undefined,
        });
      }

      if (ok !== false) {
        if (!editingId && keepOpenAfterAdd) {
          clearFormFields(true);
        } else {
          resetForm();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitStock(false);
  };

  const handleDelete = async (stockId: string) => {
    if (deletingId === stockId) return;
    setDeletingId(stockId);
    try {
      if (editingId === stockId) {
        resetForm();
      }
      await onDeleteStock(stockId);
    } finally {
      setDeletingId((prev) => (prev === stockId ? null : prev));
    }
  };

  if (!compact && subView === 'research') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <section className="glass-card module-card" style={{ padding: '16px 22px' }}>
          <div className="section-header">
            <div className="section-title-group">
              <div className="section-icon">
                <GitBranch size={18} />
              </div>
              <div>
                <h2 className="section-title">Stocks — Research &amp; Supply Chain</h2>
                <div className="section-subtitle">
                  Bloomberg SPLC-style upstream suppliers, downstream customers &amp; SEC 10-K
                  disclosures
                </div>
              </div>
            </div>

            {onChangeSubView && (
              <div className="segmented" aria-label="Stocks view">
                <button
                  type="button"
                  onClick={() => onChangeSubView('portfolio')}
                >
                  Portfolio
                </button>
                <button
                  type="button"
                  className="active"
                  onClick={() => onChangeSubView('research')}
                >
                  Research &amp; Supply Chain
                </button>
              </div>
            )}
          </div>
        </section>

        <StocksResearchView
          stocks={stocks}
          supplyChainEdges={supplyChainEdges}
          initialSymbol={researchSymbol}
          onFollowTicker={async (sym, companyName) => {
            await onAddStock({
              symbol: sym,
              name: companyName,
              type: 'watching',
            });
          }}
        />
      </div>
    );
  }

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <TrendingUp size={18} />
          </div>
          <div>
            <h2 className="section-title">Stocks &amp; Watchlist</h2>
            <div className="section-subtitle">
              Simplified change visibility · Quotes: {formatRelativeTime(quotesUpdatedAt)}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {!compact && onChangeSubView && (
            <div className="segmented" aria-label="Stocks view">
              <button
                type="button"
                className="active"
                onClick={() => onChangeSubView('portfolio')}
              >
                Portfolio
              </button>
              <button
                type="button"
                onClick={() => onChangeSubView('research')}
              >
                Research &amp; Supply Chain
              </button>
            </div>
          )}
          {!compact && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={onRefreshQuotes}
              disabled={refreshing}
            >
              <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
              Refresh
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (showForm) resetForm();
              else setShowForm(true);
            }}
          >
            <Plus size={14} />
            {showForm ? 'Close' : 'Add Ticker'}
          </button>
          {compact && onOpenFull && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenFull}>
              Expand <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <span className="kpi-label">Tracked Value</span>
          <span className="kpi-value tabular">
            {totalValue > 0 ? formatCurrency(totalValue) : `${stocks.length} tickers`}
          </span>
          <span className="kpi-sub">
            {holdings.length} held · {stocks.length - holdings.length} watched
          </span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Today&apos;s Move</span>
          <span
            className="kpi-value tabular"
            style={{
              color:
                dailyDollarMove > 0
                  ? 'var(--positive)'
                  : dailyDollarMove < 0
                    ? 'var(--negative)'
                    : 'var(--text-primary)',
            }}
          >
            {holdings.some((h) => h.shares) ? formatSignedCurrency(dailyDollarMove) : '—'}
          </span>
          <span className="kpi-sub">Across held shares</span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Total Return</span>
          <span
            className="kpi-value tabular"
            style={{
              color:
                (totalReturn ?? 0) > 0
                  ? 'var(--positive)'
                  : (totalReturn ?? 0) < 0
                    ? 'var(--negative)'
                    : 'var(--text-primary)',
            }}
          >
            {typeof totalReturnPct === 'number' ? formatSignedPercent(totalReturnPct) : '—'}
          </span>
          <span className="kpi-sub tabular">
            {typeof totalReturn === 'number' ? formatSignedCurrency(totalReturn) : 'Add avg cost'}
          </span>
        </div>
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <form className="form-panel" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: '0.88rem' }}>
              {editingId ? `Edit ${symbol}` : 'Track a Stock or ETF'}
            </strong>
            <div className="segmented">
              <button
                type="button"
                className={type === 'holding' ? 'active' : ''}
                onClick={() => setType('holding')}
              >
                Holding
              </button>
              <button
                type="button"
                className={type === 'watching' ? 'active' : ''}
                onClick={() => setType('watching')}
              >
                Watching
              </button>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>{editingId ? 'Ticker Symbol *' : 'Ticker Symbol(s) *'}</label>
              <input
                className="input"
                placeholder={editingId ? 'e.g. AAPL' : 'e.g. AAPL or AAPL, NVDA, VTI'}
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                required
              />
            </div>
            {!isMultiTickerAdd && (
              <div className="field">
                <label>Company Name (auto-filled)</label>
                <input
                  className="input"
                  placeholder="Optional"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}
            {type === 'holding' && !isMultiTickerAdd && (
              <>
                <div className="field">
                  <label>Shares (optional)</label>
                  <input
                    className="input"
                    type="number"
                    step="any"
                    min="0"
                    placeholder="e.g. 15"
                    value={shares}
                    onChange={(e) => setShares(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Avg Cost / Share ($)</label>
                  <input
                    className="input"
                    type="number"
                    step="any"
                    min="0"
                    placeholder="e.g. 185.00"
                    value={avgCost}
                    onChange={(e) => setAvgCost(e.target.value)}
                  />
                </div>
              </>
            )}
            {!isMultiTickerAdd && (
              <div className="field">
                <label>Fallback Price ($) (optional)</label>
                <input
                  className="input"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Used if offline"
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label>Notes</label>
              <input
                className="input"
                placeholder="e.g. Core ETF"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {isMultiTickerAdd && (
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              Adding <strong>{parsedAddSymbols.length}</strong> tickers at once ({parsedAddSymbols.join(', ')}).
              You can edit shares &amp; avg cost per position right after adding.
            </div>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              Cancel
            </button>
            {!editingId && !isMultiTickerAdd && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={submitting || !symbol.trim()}
                onClick={() => void submitStock(true)}
              >
                {submitting ? 'Saving…' : 'Add & Add Another'}
              </button>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting
                ? 'Saving…'
                : editingId
                  ? 'Save Changes'
                  : isMultiTickerAdd
                    ? `Add ${parsedAddSymbols.length} Tickers`
                    : 'Add Ticker'}
            </button>
          </div>
        </form>
      )}

      {/* Filter & Feed Alert Threshold (Full view) */}
      {!compact && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="filter-row">
            {(['all', 'holding', 'watching'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`filter-chip ${filterType === t ? 'active' : ''}`}
                onClick={() => setFilterType(t)}
              >
                {t === 'all' ? 'All' : t === 'holding' ? 'Holdings' : 'Watchlist'}
              </button>
            ))}
          </div>

          {onUpdateThreshold && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              <span>Feed alert trigger: ±</span>
              <select
                className="select"
                style={{ width: 'auto', padding: '4px 10px', fontSize: '0.8rem' }}
                value={alertThreshold}
                onChange={(e) => void onUpdateThreshold(Number(e.target.value))}
              >
                <option value={1}>1%</option>
                <option value={2}>2%</option>
                <option value={3}>3%</option>
                <option value={5}>5%</option>
              </select>
              <span>daily move</span>
            </div>
          )}
        </div>
      )}

      {/* Stocks Table */}
      {visibleStocks.length === 0 ? (
        <div className="empty-calm">
          <TrendingUp size={22} style={{ color: 'var(--accent)' }} />
          <div>No stocks tracked yet. Add a ticker to monitor daily moves and returns.</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>
                  <button
                    type="button"
                    className="sort-th-btn"
                    onClick={() => toggleSort('symbol')}
                  >
                    Symbol
                    {sortKey === 'symbol' &&
                      (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                </th>
                <th className="num-col">
                  <button
                    type="button"
                    className="sort-th-btn right"
                    onClick={() => toggleSort('price')}
                  >
                    Price
                    {sortKey === 'price' &&
                      (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                </th>
                <th className="num-col">
                  <button
                    type="button"
                    className="sort-th-btn right"
                    onClick={() => toggleSort('today')}
                  >
                    Today
                    {sortKey === 'today' &&
                      (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                </th>
                <th className="num-col">
                  <button
                    type="button"
                    className="sort-th-btn right"
                    onClick={() => toggleSort('return')}
                  >
                    % Return
                    {sortKey === 'return' &&
                      (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                </th>
                {!compact && <th>Trend</th>}
                {!compact && (
                  <th className="num-col">
                    <button
                      type="button"
                      className="sort-th-btn right"
                      onClick={() => toggleSort('position')}
                    >
                      Position
                      {sortKey === 'position' &&
                        (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                )}
                <th className="num-col">{compact ? '' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {visibleStocks.map((stock) => {
                const dailyPct = stock.dailyChangePercent ?? 0;
                const dailyUp = dailyPct >= 0;
                const returnPct = stock.totalReturnPercent;
                const returnUp = (returnPct ?? 0) >= 0;

                return (
                  <tr key={stock.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {onOpenResearch ? (
                          <button
                            type="button"
                            className="splc-ticker-btn"
                            onClick={() => onOpenResearch(stock.symbol)}
                            title={`Open Research & Supply Chain for ${stock.symbol}`}
                          >
                            {stock.symbol}
                          </button>
                        ) : (
                          <strong style={{ fontSize: '0.92rem' }}>{stock.symbol}</strong>
                        )}
                        <span
                          className={`badge ${
                            stock.type === 'holding' ? 'badge-eco' : 'badge-neutral'
                          }`}
                          style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                        >
                          {stock.type === 'holding' ? 'Held' : (
                            <>
                              <Eye size={10} /> Watch
                            </>
                          )}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: '0.76rem',
                          color: 'var(--text-muted)',
                          maxWidth: compact ? 150 : 240,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {stock.name}
                      </div>
                    </td>

                    <td className="num-col tabular" style={{ fontWeight: 600 }}>
                      {formatCurrency(stock.currentPrice)}
                      {stock.quote?.source === 'fallback' && (
                        <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)' }}>cached</div>
                      )}
                    </td>

                    <td className="num-col tabular">
                      <span className={`badge ${dailyUp ? 'badge-positive' : 'badge-negative'}`}>
                        {dailyUp ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                        {formatSignedPercent(stock.dailyChangePercent)}
                      </span>
                      {typeof stock.dailyChange === 'number' && !compact && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          {formatSignedCurrency(stock.dailyChange)}
                        </div>
                      )}
                    </td>

                    <td className="num-col tabular">
                      {typeof returnPct === 'number' ? (
                        <div>
                          <span
                            style={{
                              fontWeight: 650,
                              color: returnUp ? 'var(--positive)' : 'var(--negative)',
                            }}
                          >
                            {formatSignedPercent(returnPct)}
                          </span>
                          {typeof stock.totalReturn === 'number' && !compact && (
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {formatSignedCurrency(stock.totalReturn)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>

                    {!compact && (
                      <td>
                        <MiniSparkline data={stock.quote?.sparkline} positive={dailyUp} />
                      </td>
                    )}

                    {!compact && (
                      <td className="num-col tabular">
                        {typeof stock.totalValue === 'number' ? (
                          <div>
                            <div style={{ fontWeight: 600 }}>{formatCurrency(stock.totalValue)}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {stock.shares} sh @ {formatCurrency(stock.avgCost)}
                            </div>
                          </div>
                        ) : stock.shares ? (
                          <span style={{ color: 'var(--text-secondary)' }}>{stock.shares} sh</span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>
                    )}

                    <td className="num-col">
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                        {onOpenResearch && (
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ padding: 5, borderRadius: 8 }}
                            onClick={() => onOpenResearch(stock.symbol)}
                            title="Research & Supply Chain"
                          >
                            <GitBranch size={14} />
                          </button>
                        )}
                        <a
                          href={`https://us.etrade.com/etx/mkt/quotes?symbol=${encodeURIComponent(
                            stock.symbol
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-ghost"
                          style={{ padding: 5, borderRadius: 8, display: 'inline-flex' }}
                          title="Open quote on E*TRADE"
                        >
                          <ArrowUpRight size={14} />
                        </a>
                        {!compact && (
                          <>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 5, borderRadius: 8 }}
                              onClick={() => startEdit(stock)}
                              title="Edit position"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn-danger-ghost"
                              disabled={deletingId === stock.id}
                              onClick={() => void handleDelete(stock.id)}
                              title="Remove ticker"
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
