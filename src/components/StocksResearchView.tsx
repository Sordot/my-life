import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  ChevronRight,
  Edit3,
  Eye,
  FileSearch,
  FileText,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  EnrichedSupplyChainEdge,
  ResearchPayload,
  StockWithQuote,
  SupplyChainDependency,
} from '../../shared/types';
import { api } from '../api';
import {
  formatCompactCurrency,
  formatCurrency,
  formatSignedCurrency,
  formatSignedPercent,
} from '../utils/format';

interface StocksResearchViewProps {
  stocks: StockWithQuote[];
  initialSymbol?: string;
  onFollowTicker: (symbol: string, name?: string) => Promise<void>;
}

interface EdgeDraft {
  side: 'upstream' | 'downstream';
  editingId?: string;
  name: string;
  symbol: string;
  role: string;
  dependency: SupplyChainDependency;
  exposure: string;
  citation: string;
  filingDate?: string;
}

const DEPENDENCY_LABELS: Record<SupplyChainDependency, { label: string; badge: string }> = {
  high: { label: 'High / Sole-Source', badge: 'badge-urgent' },
  medium: { label: 'Medium Dependency', badge: 'badge-attention' },
  low: { label: 'Low Dependency', badge: 'badge-neutral' },
};

function FiftyTwoWeekBar({
  low,
  high,
  current,
}: {
  low?: number;
  high?: number;
  current?: number;
}) {
  if (
    typeof low !== 'number' ||
    typeof high !== 'number' ||
    typeof current !== 'number' ||
    high <= low
  ) {
    return null;
  }
  const pct = Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100));
  return (
    <div className="range-bar-wrap">
      <div className="range-bar-labels tabular">
        <span>52W Low {formatCurrency(low)}</span>
        <span>52W High {formatCurrency(high)}</span>
      </div>
      <div className="range-bar-track">
        <div className="range-bar-fill" style={{ width: `${pct}%` }} />
        <div className="range-bar-dot" style={{ left: `${pct}%` }} />
      </div>
    </div>
  );
}

export function StocksResearchView({
  stocks,
  initialSymbol,
  onFollowTicker,
}: StocksResearchViewProps) {
  const defaultSymbol = initialSymbol || stocks[0]?.symbol || 'NVDA';
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [breadcrumbs, setBreadcrumbs] = useState<string[]>([defaultSymbol]);
  const [lookupInput, setLookupInput] = useState('');
  const [data, setData] = useState<ResearchPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanFilter, setScanFilter] = useState<'all' | 'upstream' | 'downstream'>('all');
  const [draft, setDraft] = useState<EdgeDraft | null>(null);
  const [savingEdge, setSavingEdge] = useState(false);
  const [followingSymbol, setFollowingSymbol] = useState<string | null>(null);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});

  const trackedSymbols = new Set(stocks.map((s) => s.symbol.toUpperCase()));

  useEffect(() => {
    if (initialSymbol && initialSymbol.toUpperCase() !== symbol.toUpperCase()) {
      const upper = initialSymbol.toUpperCase();
      setSymbol(upper);
      setBreadcrumbs([upper]);
      setDraft(null);
    }
  }, [initialSymbol]);

  const loadResearch = useCallback(async (targetSymbol: string) => {
    setLoading(true);
    setError(null);
    try {
      const payload = await api.getResearch(targetSymbol);
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load company research.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadResearch(symbol);
  }, [symbol, loadResearch]);

  const selectRootTicker = (next: string) => {
    const clean = next.trim().toUpperCase();
    if (!clean) return;
    setSymbol(clean);
    setBreadcrumbs([clean]);
    setDraft(null);
  };

  const pivotToTicker = (next: string) => {
    const clean = next.trim().toUpperCase();
    if (!clean || clean === symbol) return;
    setSymbol(clean);
    setBreadcrumbs((prev) => {
      const existingIdx = prev.indexOf(clean);
      if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
      return [...prev, clean].slice(-6);
    });
    setDraft(null);
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    selectRootTicker(lookupInput);
    setLookupInput('');
  };

  const handleScan10K = async (force = false) => {
    setScanning(true);
    setError(null);
    try {
      const updated = await api.scan10K(symbol, force);
      setData(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SEC 10-K scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const openNewDraft = (
    side: 'upstream' | 'downstream',
    prefill?: Partial<Omit<EdgeDraft, 'side'>>
  ) => {
    setDraft({
      side,
      name: prefill?.name ?? '',
      symbol: prefill?.symbol ?? '',
      role: prefill?.role ?? (side === 'upstream' ? 'Component / Service Supplier' : 'Key Customer / Channel'),
      dependency: prefill?.dependency ?? 'medium',
      exposure: prefill?.exposure ?? '',
      citation: prefill?.citation ?? '',
      filingDate: prefill?.filingDate ?? data?.profile.latest10KDate,
    });
  };

  const openEditDraft = (side: 'upstream' | 'downstream', edge: EnrichedSupplyChainEdge) => {
    const isUp = side === 'upstream';
    setDraft({
      side,
      editingId: edge.id,
      name: isUp ? edge.supplierName : edge.customerName,
      symbol: (isUp ? edge.supplierSymbol : edge.customerSymbol) ?? '',
      role: edge.role,
      dependency: edge.dependency,
      exposure: edge.exposure ?? '',
      citation: edge.citation ?? '',
      filingDate: edge.filingDate,
    });
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.name.trim() || !data) return;
    setSavingEdge(true);
    setError(null);
    try {
      const focalName = data.profile.name || symbol;
      const isUp = draft.side === 'upstream';
      const payload = {
        focalSymbol: symbol,
        supplierName: isUp ? draft.name.trim() : focalName,
        supplierSymbol: isUp ? draft.symbol.trim().toUpperCase() || undefined : symbol,
        customerName: isUp ? focalName : draft.name.trim(),
        customerSymbol: isUp ? symbol : draft.symbol.trim().toUpperCase() || undefined,
        role: draft.role.trim() || 'Supply Chain Partner',
        dependency: draft.dependency,
        exposure: draft.exposure.trim() || undefined,
        citation: draft.citation.trim() || undefined,
        filingDate: draft.filingDate,
      };

      const res = draft.editingId
        ? await api.updateSupplyChainEdge(draft.editingId, {
            ...payload,
            supplierSymbol: payload.supplierSymbol ?? null,
            customerSymbol: payload.customerSymbol ?? null,
          })
        : await api.addSupplyChainEdge(payload);

      if (res.research) setData(res.research);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save supply-chain link.');
    } finally {
      setSavingEdge(false);
    }
  };

  const handleQuickPromote = async (
    side: 'upstream' | 'downstream',
    entity: { name: string; symbol: string },
    citation?: string
  ) => {
    if (!data) return;
    setSavingEdge(true);
    setError(null);
    try {
      const focalName = data.profile.name || symbol;
      const isUp = side === 'upstream';
      const res = await api.addSupplyChainEdge({
        focalSymbol: symbol,
        supplierName: isUp ? entity.name : focalName,
        supplierSymbol: isUp ? entity.symbol : symbol,
        customerName: isUp ? focalName : entity.name,
        customerSymbol: isUp ? symbol : entity.symbol,
        role: isUp ? 'Disclosed Supplier / Partner' : 'Disclosed Customer / Partner',
        dependency: 'medium',
        citation,
        filingDate: data.scan?.filingDate ?? data.profile.latest10KDate,
      });
      if (res.research) setData(res.research);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add entity.');
    } finally {
      setSavingEdge(false);
    }
  };

  const handleDeleteEdge = async (edgeId: string) => {
    try {
      const res = await api.deleteSupplyChainEdge(edgeId, symbol);
      if (res.research) setData(res.research);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove link.');
    }
  };

  const handleFollow = async (targetSym: string, targetName?: string) => {
    setFollowingSymbol(targetSym);
    try {
      await onFollowTicker(targetSym, targetName);
    } finally {
      setFollowingSymbol(null);
    }
  };

  const renderEdgeCard = (side: 'upstream' | 'downstream', edge: EnrichedSupplyChainEdge) => {
    const isUp = side === 'upstream';
    const entityName = isUp ? edge.supplierName : edge.customerName;
    const entitySymbol = isUp ? edge.supplierSymbol : edge.customerSymbol;
    const quote = edge.counterpartQuote;
    const pct = quote?.changePercent;
    const up = (pct ?? 0) >= 0;
    const depMeta = DEPENDENCY_LABELS[edge.dependency];
    const isTracked = entitySymbol ? trackedSymbols.has(entitySymbol.toUpperCase()) : false;
    const isExpanded = Boolean(expandedCitations[edge.id]);

    return (
      <article key={edge.id} className="splc-edge-card">
        <div className="splc-edge-head">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {entitySymbol ? (
                <button
                  type="button"
                  className="splc-ticker-btn"
                  onClick={() => pivotToTicker(entitySymbol)}
                  title={`Pivot supply-chain view to ${entitySymbol}`}
                >
                  {entitySymbol}
                </button>
              ) : (
                <span className="badge badge-neutral" style={{ fontSize: '0.68rem' }}>
                  <Building2 size={10} /> Private
                </span>
              )}
              <strong style={{ fontSize: '0.88rem', lineHeight: 1.25 }}>{entityName}</strong>
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {edge.role}
            </div>
          </div>

          {quote && (
            <div className="tabular" style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                {formatCurrency(quote.price)}
              </div>
              <span
                className={`badge ${up ? 'badge-positive' : 'badge-negative'}`}
                style={{ fontSize: '0.68rem', padding: '1px 6px' }}
              >
                {formatSignedPercent(pct)}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className={`badge ${depMeta.badge}`} style={{ fontSize: '0.68rem' }}>
            {depMeta.label}
          </span>
          {edge.exposure && (
            <span className="badge badge-aqua" style={{ fontSize: '0.68rem' }}>
              {edge.exposure}
            </span>
          )}
        </div>

        {edge.citation && (
          <div className="splc-citation">
            <button
              type="button"
              className="feed-link"
              style={{ fontSize: '0.72rem' }}
              onClick={() =>
                setExpandedCitations((prev) => ({ ...prev, [edge.id]: !prev[edge.id] }))
              }
            >
              <FileText size={11} />
              {isExpanded ? 'Hide 10-K / source note' : 'View source note'}
              {edge.filingDate ? ` (${edge.filingDate})` : ''}
            </button>
            {isExpanded && <p className="splc-citation-text">&ldquo;{edge.citation}&rdquo;</p>}
          </div>
        )}

        <div className="splc-edge-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {entitySymbol && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                onClick={() => pivotToTicker(entitySymbol)}
              >
                Pivot <ArrowRight size={11} />
              </button>
            )}

            {entitySymbol &&
              (isTracked ? (
                <span className="badge badge-eco" style={{ fontSize: '0.68rem' }}>
                  <Check size={10} /> In Portfolio
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                  disabled={followingSymbol === entitySymbol}
                  onClick={() => void handleFollow(entitySymbol, entityName)}
                >
                  <Eye size={11} />
                  {followingSymbol === entitySymbol ? 'Adding…' : 'Follow'}
                </button>
              ))}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: 4, borderRadius: 7 }}
              onClick={() => openEditDraft(side, edge)}
              title="Edit link"
            >
              <Edit3 size={13} />
            </button>
            <button
              type="button"
              className="btn-danger-ghost"
              onClick={() => void handleDeleteEdge(edge.id)}
              title="Delete link"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </article>
    );
  };

  const renderEdgeForm = (side: 'upstream' | 'downstream') => {
    if (!draft || draft.side !== side) return null;
    const isUp = side === 'upstream';
    return (
      <form className="form-panel" onSubmit={handleSaveDraft}>
        <strong style={{ fontSize: '0.84rem' }}>
          {draft.editingId
            ? `Edit ${isUp ? 'Supplier' : 'Customer'}`
            : `Add ${isUp ? 'Upstream Supplier' : 'Downstream Customer'}`}
        </strong>

        <div className="form-grid">
          <div className="field">
            <label>Company / Vendor Name *</label>
            <input
              className="input"
              placeholder={isUp ? 'e.g. Taiwan Semiconductor' : 'e.g. Microsoft Cloud'}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label>Ticker (leave blank if private)</label>
            <input
              className="input"
              placeholder="e.g. TSM"
              value={draft.symbol}
              onChange={(e) => setDraft({ ...draft, symbol: e.target.value.toUpperCase() })}
            />
          </div>
          <div className="field">
            <label>Role / Category</label>
            <input
              className="input"
              placeholder={isUp ? 'e.g. Foundry, Memory' : 'e.g. Hyperscaler, Retail'}
              value={draft.role}
              onChange={(e) => setDraft({ ...draft, role: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Dependency Risk</label>
            <select
              className="select"
              value={draft.dependency}
              onChange={(e) =>
                setDraft({ ...draft, dependency: e.target.value as SupplyChainDependency })
              }
            >
              <option value="high">High / Sole-Source</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="field">
            <label>Exposure / Est. Share</label>
            <input
              className="input"
              placeholder="e.g. ~18% of rev"
              value={draft.exposure}
              onChange={(e) => setDraft({ ...draft, exposure: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label>10-K Excerpt / Source Citation</label>
          <input
            className="input"
            placeholder="Optional quote or note"
            value={draft.citation}
            onChange={(e) => setDraft({ ...draft, citation: e.target.value })}
          />
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdge}>
            {savingEdge ? 'Saving…' : draft.editingId ? 'Save' : 'Add Link'}
          </button>
        </div>
      </form>
    );
  };

  const profile = data?.profile;
  const quote = profile?.quote;
  const dailyUp = (quote?.changePercent ?? 0) >= 0;
  const focalTracked = trackedSymbols.has(symbol.toUpperCase());

  const filteredExcerpts = (data?.scan?.excerpts ?? []).filter(
    (ex) => scanFilter === 'all' || ex.direction === scanFilter
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Ticker Switcher + Ad-Hoc Research Lookup + Breadcrumbs */}
      <section className="glass-card module-card" style={{ gap: 12 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div className="filter-row">
            {stocks.length > 0 ? (
              stocks.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`filter-chip ${
                    symbol.toUpperCase() === s.symbol.toUpperCase() ? 'active' : ''
                  }`}
                  onClick={() => selectRootTicker(s.symbol)}
                >
                  {s.symbol}
                </button>
              ))
            ) : (
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Research any public US ticker below or add holdings in Portfolio:
              </span>
            )}
          </div>

          <form
            onSubmit={handleLookupSubmit}
            className="mobile-full-form"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <div className="weather-search-input-wrap search-box-responsive">
              <Search size={14} className="weather-search-icon" />
              <input
                className="input weather-search-input"
                placeholder="Lookup any ticker (e.g. NVDA)"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value.toUpperCase())}
              />
            </div>
            <button type="submit" className="btn btn-sm">
              Research
            </button>
          </form>
        </div>

        {/* Multi-Hop Pivot Breadcrumbs */}
        {breadcrumbs.length > 1 && (
          <div className="splc-breadcrumbs">
            <GitBranch size={13} style={{ color: 'var(--accent-aqua)' }} />
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Supply path:</span>
            {breadcrumbs.map((crumb, idx) => (
              <span key={`${crumb}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {idx > 0 && <ChevronRight size={13} style={{ color: 'var(--text-muted)' }} />}
                <button
                  type="button"
                  className={`splc-crumb ${idx === breadcrumbs.length - 1 ? 'current' : ''}`}
                  onClick={() => pivotToTicker(crumb)}
                >
                  {crumb}
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="glass-card module-card" style={{ padding: 48, textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: 'var(--text-secondary)' }}>
            <Loader2 size={18} className="spin" />
            Loading SEC EDGAR profile and live quotes for {symbol}…
          </div>
        </div>
      ) : (
        <>
          {/* 3-Column Bloomberg SPLC Flow */}
          <div className="splc-grid">
            {/* LEFT COLUMN: UPSTREAM SUPPLIERS */}
            <section className="glass-card splc-col">
              <div className="splc-col-head">
                <div>
                  <div className="splc-col-kicker">Upstream →</div>
                  <h3 className="splc-col-title">
                    Suppliers &amp; Vendors ({data?.upstream.length ?? 0})
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    draft?.side === 'upstream' ? setDraft(null) : openNewDraft('upstream')
                  }
                >
                  <Plus size={13} />
                  Supplier
                </button>
              </div>

              {renderEdgeForm('upstream')}

              {(data?.upstream.length ?? 0) === 0 ? (
                <div className="empty-calm" style={{ padding: '22px 14px' }}>
                  <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>No suppliers mapped yet</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    Add a supplier manually or run the SEC 10-K Scanner below to promote mentioned
                    vendors with one click.
                  </div>
                </div>
              ) : (
                <div className="splc-edge-list">
                  {data!.upstream.map((edge) => renderEdgeCard('upstream', edge))}
                </div>
              )}
            </section>

            {/* CENTER COLUMN: FOCAL COMPANY HUB & SEC FUNDAMENTALS */}
            <section className="glass-card splc-col splc-center-hub">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 style={{ fontSize: '1.45rem', fontWeight: 800 }}>{profile?.symbol ?? symbol}</h2>
                    {focalTracked ? (
                      <span className="badge badge-eco">Tracked</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '3px 10px', fontSize: '0.74rem' }}
                        disabled={followingSymbol === symbol}
                        onClick={() => void handleFollow(symbol, profile?.name)}
                      >
                        <Plus size={12} /> Follow
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {profile?.name ?? symbol}
                  </div>
                  {profile?.industry && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 3 }}>
                      {profile.industry}
                    </div>
                  )}
                </div>

                {loading && <Loader2 size={16} className="spin" style={{ color: 'var(--accent-aqua)' }} />}
              </div>

              {/* Live Price & Daily Move */}
              <div className="splc-price-box">
                <div className="tabular" style={{ fontSize: '1.85rem', fontWeight: 800, fontFamily: 'var(--font-display)' }}>
                  {formatCurrency(quote?.price)}
                </div>
                {quote && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`badge ${dailyUp ? 'badge-positive' : 'badge-negative'}`}>
                      {dailyUp ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                      {formatSignedPercent(quote.changePercent)}
                    </span>
                    <span className="tabular" style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                      {formatSignedCurrency(quote.change)} today
                    </span>
                  </div>
                )}

                <FiftyTwoWeekBar
                  low={profile?.fiftyTwoWeekLow}
                  high={profile?.fiftyTwoWeekHigh}
                  current={quote?.price}
                />
              </div>

              {/* Free SEC EDGAR XBRL Fundamentals */}
              <div className="splc-fundamentals-grid">
                <div className="kpi-tile">
                  <span className="kpi-label">Market Cap</span>
                  <span className="kpi-value tabular" style={{ fontSize: '1.08rem' }}>
                    {formatCompactCurrency(profile?.marketCap)}
                  </span>
                  <span className="kpi-sub">SEC shares × price</span>
                </div>

                <div className="kpi-tile">
                  <span className="kpi-label">
                    Annual Revenue {profile?.revenueFiscalPeriod ? `(${profile.revenueFiscalPeriod})` : ''}
                  </span>
                  <span className="kpi-value tabular" style={{ fontSize: '1.08rem' }}>
                    {formatCompactCurrency(profile?.annualRevenue)}
                  </span>
                  <span className="kpi-sub tabular">
                    {typeof profile?.revenueYoYPercent === 'number'
                      ? `${profile.revenueYoYPercent >= 0 ? '+' : ''}${profile.revenueYoYPercent}% YoY`
                      : 'SEC 10-K XBRL'}
                  </span>
                </div>

                <div className="kpi-tile">
                  <span className="kpi-label">Annual Net Income</span>
                  <span className="kpi-value tabular" style={{ fontSize: '1.08rem' }}>
                    {formatCompactCurrency(profile?.annualNetIncome)}
                  </span>
                  <span className="kpi-sub tabular">
                    {typeof profile?.netIncomeYoYPercent === 'number'
                      ? `${profile.netIncomeYoYPercent >= 0 ? '+' : ''}${profile.netIncomeYoYPercent}% YoY`
                      : 'SEC 10-K XBRL'}
                  </span>
                </div>

                <div className="kpi-tile">
                  <span className="kpi-label">Mapped Links</span>
                  <span className="kpi-value tabular" style={{ fontSize: '1.08rem' }}>
                    {(data?.upstream.length ?? 0) + (data?.downstream.length ?? 0)}
                  </span>
                  <span className="kpi-sub">
                    {data?.upstream.length ?? 0} up · {data?.downstream.length ?? 0} down
                  </span>
                </div>
              </div>

              {/* Quick External Links */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                <a
                  href={`https://us.etrade.com/etx/mkt/quotes?symbol=${encodeURIComponent(symbol)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  E*TRADE <ArrowUpRight size={13} />
                </a>
                {profile?.latest10KUrl && (
                  <a
                    href={profile.latest10KUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    Latest 10-K ({profile.latest10KDate}) <ArrowUpRight size={13} />
                  </a>
                )}
                {profile?.secProfileUrl && (
                  <a
                    href={profile.secProfileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-ghost btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    SEC EDGAR <ArrowUpRight size={13} />
                  </a>
                )}
              </div>
            </section>

            {/* RIGHT COLUMN: DOWNSTREAM CUSTOMERS */}
            <section className="glass-card splc-col">
              <div className="splc-col-head">
                <div>
                  <div className="splc-col-kicker">→ Downstream</div>
                  <h3 className="splc-col-title">
                    Customers &amp; Channels ({data?.downstream.length ?? 0})
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    draft?.side === 'downstream' ? setDraft(null) : openNewDraft('downstream')
                  }
                >
                  <Plus size={13} />
                  Customer
                </button>
              </div>

              {renderEdgeForm('downstream')}

              {(data?.downstream.length ?? 0) === 0 ? (
                <div className="empty-calm" style={{ padding: '22px 14px' }}>
                  <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>No customers mapped yet</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    Add major customers manually or promote revenue-concentration disclosures from
                    the 10-K Scanner below.
                  </div>
                </div>
              ) : (
                <div className="splc-edge-list">
                  {data!.downstream.map((edge) => renderEdgeCard('downstream', edge))}
                </div>
              )}
            </section>
          </div>

          {/* GUIDED SEC 10-K SCANNER PANEL */}
          <section className="glass-card module-card">
            <div className="section-header">
              <div className="section-title-group">
                <div className="section-icon">
                  <FileSearch size={18} />
                </div>
                <div>
                  <h3 className="section-title">Guided SEC 10-K Supply Chain Scanner</h3>
                  <div className="section-subtitle">
                    {data?.scan
                      ? `Scanned ${data.scan.companyName} filing (${data.scan.filingDate}) · ${data.scan.excerpts.length} supply-chain disclosures found`
                      : `Extracts real supplier dependency & customer concentration disclosures directly from ${symbol}'s latest SEC 10-K`}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {data?.scan ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={scanning}
                    onClick={() => void handleScan10K(true)}
                  >
                    <RefreshCw size={13} className={scanning ? 'spin' : ''} />
                    {scanning ? 'Scanning 10-K…' : 'Re-scan 10-K'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={scanning}
                    onClick={() => void handleScan10K(false)}
                  >
                    {scanning ? (
                      <>
                        <Loader2 size={14} className="spin" /> Scanning SEC 10-K…
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} /> Scan Latest 10-K
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {!data?.scan ? (
              <div className="empty-calm">
                <FileSearch size={24} style={{ color: 'var(--accent-aqua)' }} />
                <div style={{ fontWeight: 600 }}>
                  Ready to scan {profile?.name ?? symbol}&apos;s latest official SEC filing
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', maxWidth: 540 }}>
                  Fetches the 10-K / 20-F from SEC EDGAR (zero API keys), highlights sole-source
                  supplier &amp; &gt;10% customer disclosures, and detects public companies for
                  one-click promotion into your Upstream or Downstream map.
                </div>
              </div>
            ) : (
              <>
                {/* Detected Public Companies Quick-Promote Strip */}
                {data.scan.detectedEntities.length > 0 && (
                  <div className="splc-detected-bar">
                    <span className="weather-section-label">
                      Detected public companies in 10-K disclosures:
                    </span>
                    <div className="splc-detected-chips">
                      {data.scan.detectedEntities.map((ent) => (
                        <div key={ent.symbol} className="splc-detected-chip">
                          <button
                            type="button"
                            className="splc-ticker-btn"
                            onClick={() => pivotToTicker(ent.symbol)}
                            title={`Pivot to ${ent.name}`}
                          >
                            {ent.symbol}
                          </button>
                          <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            {ent.name}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                            disabled={savingEdge}
                            onClick={() => void handleQuickPromote('upstream', ent)}
                            title="Add as Upstream Supplier"
                          >
                            + Sup
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                            disabled={savingEdge}
                            onClick={() => void handleQuickPromote('downstream', ent)}
                            title="Add as Downstream Customer"
                          >
                            + Cust
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Filter Excerpts */}
                <div className="filter-row">
                  {(
                    [
                      { id: 'all', label: `All Excerpts (${data.scan.excerpts.length})` },
                      {
                        id: 'upstream',
                        label: `Suppliers (${
                          data.scan.excerpts.filter((e) => e.direction === 'upstream').length
                        })`,
                      },
                      {
                        id: 'downstream',
                        label: `Customers (${
                          data.scan.excerpts.filter((e) => e.direction === 'downstream').length
                        })`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`filter-chip ${scanFilter === f.id ? 'active' : ''}`}
                      onClick={() => setScanFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Excerpts List */}
                {filteredExcerpts.length === 0 ? (
                  <div className="empty-calm">
                    <div>No excerpts matched this filter in the scanned filing.</div>
                  </div>
                ) : (
                  <div className="splc-excerpt-grid">
                    {filteredExcerpts.map((ex) => (
                      <article key={ex.id} className="splc-excerpt-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span
                            className={`badge ${
                              ex.direction === 'upstream' ? 'badge-eco' : 'badge-aqua'
                            }`}
                          >
                            {ex.direction === 'upstream'
                              ? 'Upstream / Supplier Signal'
                              : 'Downstream / Customer Signal'}
                          </span>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {ex.matchedKeywords.map((kw) => (
                              <span
                                key={kw}
                                className="badge badge-neutral"
                                style={{ fontSize: '0.67rem', padding: '1px 7px' }}
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        </div>

                        <p className="splc-excerpt-text">{ex.text}</p>

                        <div className="splc-excerpt-actions">
                          {ex.detectedEntities.map((ent) => (
                            <span
                              key={ent.symbol}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            >
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                                disabled={savingEdge}
                                onClick={() =>
                                  void handleQuickPromote(ex.direction, ent, ex.text)
                                }
                              >
                                <Plus size={11} />
                                {ent.symbol} as{' '}
                                {ex.direction === 'upstream' ? 'Supplier' : 'Customer'}
                              </button>
                            </span>
                          ))}

                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                            onClick={() =>
                              openNewDraft(ex.direction, {
                                citation: ex.text,
                                filingDate: data.scan?.filingDate,
                              })
                            }
                          >
                            <Plus size={11} />
                            Add custom {ex.direction === 'upstream' ? 'supplier' : 'customer'} with
                            citation
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
