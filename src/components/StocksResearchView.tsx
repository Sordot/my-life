import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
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
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  EnrichedSupplyChainEdge,
  ResearchPayload,
  SecDiscoveredSupplier,
  StockWithQuote,
  SupplyChainDependency,
  SupplyChainEdge,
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
  supplyChainEdges?: SupplyChainEdge[];
  initialSymbol?: string;
  onFollowTicker: (symbol: string, name?: string) => Promise<void>;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightedExcerpt({ text, keywords }: { text: string; keywords: string[] }) {
  const cleanKws = keywords.filter((k) => k.trim().length >= 3);
  if (cleanKws.length === 0) return <p className="splc-excerpt-text">{text}</p>;

  const pattern = new RegExp(`(${cleanKws.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);

  return (
    <p className="splc-excerpt-text">
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="splc-mark">
            {part}
          </mark>
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        )
      )}
    </p>
  );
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
  supplyChainEdges = [],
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
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [followingSymbol, setFollowingSymbol] = useState<string | null>(null);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});

  const trackedSymbols = useMemo(
    () => new Set(stocks.map((s) => s.symbol.toUpperCase())),
    [stocks]
  );

  const mappedUpstreamKeys = useMemo(() => {
    const symbols = new Set<string>();
    const names = new Set<string>();
    for (const e of data?.upstream ?? []) {
      if (e.supplierSymbol) symbols.add(e.supplierSymbol.toUpperCase());
      names.add(e.supplierName.trim().toLowerCase());
    }
    return { symbols, names };
  }, [data?.upstream]);

  // Compute cross-portfolio supply-chain overlap for every counterpart entity
  const portfolioOverlapByEntity = useMemo(() => {
    const map = new Map<string, string[]>();
    const focalUpper = symbol.toUpperCase();

    for (const edge of supplyChainEdges) {
      const supSym = edge.supplierSymbol?.toUpperCase();
      const custSym = edge.customerSymbol?.toUpperCase();

      if (supSym && custSym && trackedSymbols.has(custSym) && custSym !== focalUpper) {
        const list = map.get(supSym) ?? [];
        if (!list.includes(custSym)) list.push(custSym);
        map.set(supSym, list);
      }
      if (custSym && supSym && trackedSymbols.has(supSym) && supSym !== focalUpper) {
        const list = map.get(custSym) ?? [];
        if (!list.includes(supSym)) list.push(supSym);
        map.set(custSym, list);
      }
    }
    return map;
  }, [supplyChainEdges, trackedSymbols, symbol]);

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
    entity: { name: string; symbol?: string; roleHint?: string },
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
        role:
          entity.roleHint ||
          (isUp ? 'Disclosed Supplier / Partner' : 'Disclosed Customer / Partner'),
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

  const handlePromoteDiscoveredSupplier = async (sup: SecDiscoveredSupplier) => {
    if (!data) return;
    setPromotingId(sup.id);
    setError(null);
    try {
      const focalName = data.profile.name || symbol;
      const res = await api.addSupplyChainEdge({
        focalSymbol: symbol,
        supplierName: sup.name,
        supplierSymbol: sup.symbol,
        customerName: focalName,
        customerSymbol: symbol,
        role: sup.role,
        dependency: sup.dependencyHint,
        exposure: sup.exposureHint,
        citation: sup.quote,
        filingDate: sup.filingDate,
      });
      if (res.research) setData(res.research);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add discovered supplier.');
    } finally {
      setPromotingId(null);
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
          {entitySymbol && (portfolioOverlapByEntity.get(entitySymbol.toUpperCase())?.length ?? 0) > 0 && (
            <span
              className="badge badge-attention"
              style={{ fontSize: '0.68rem' }}
              title="Shared supply-chain exposure with other stocks in your portfolio"
            >
              <Layers size={10} />
              Also linked: {portfolioOverlapByEntity.get(entitySymbol.toUpperCase())!.join(', ')}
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
        <div className="splc-grid" aria-busy="true" aria-label="Loading company research">
          {[0, 1, 2].map((col) => (
            <div key={col} className="glass-card splc-col">
              <div className="skeleton-line" style={{ width: '42%', height: 12 }} />
              <div className="skeleton-line" style={{ width: '68%', height: 22 }} />
              <div className="skeleton-block" style={{ height: col === 1 ? 120 : 88 }} />
              <div className="skeleton-block" style={{ height: 74 }} />
            </div>
          ))}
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
                    Add a supplier manually or run SEC Supplier Discovery to pull verified upstream
                    vendors from official 10-K / 20-F filings.
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginTop: 6 }}
                    disabled={scanning}
                    onClick={() => void handleScan10K(Boolean(data?.scan))}
                  >
                    {scanning ? (
                      <>
                        <Loader2 size={13} className="spin" /> Discovering…
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} /> {data?.scan ? 'Refresh Discovery' : 'Discover via SEC'}
                      </>
                    )}
                  </button>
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
                  <h3 className="section-title">SEC 10-K &amp; Reverse-Filing Supplier Discovery</h3>
                  <div className="section-subtitle">
                    {data?.scan
                      ? `Scanned ${data.scan.companyName} (${data.scan.filingDate}) · ${
                          data.scan.discoveredSuppliers?.length ?? 0
                        } upstream suppliers discovered · ${data.scan.excerpts.length} excerpts`
                      : `Combines ${symbol}'s latest 10-K with reverse SEC EDGAR search across suppliers' own filings`}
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
                    {scanning ? 'Discovering Suppliers…' : 'Re-scan SEC'}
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
                        <Loader2 size={14} className="spin" /> Discovering Suppliers…
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} /> Discover Suppliers &amp; Scan 10-K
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
                  Ready to discover {profile?.name ?? symbol}&apos;s upstream suppliers from SEC EDGAR
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', maxWidth: 580 }}>
                  Runs two zero-key SEC engines: (1) reverse-searches other public companies&apos;
                  10-K / 20-F filings that disclose {symbol} as a major revenue customer, and (2)
                  scans {symbol}&apos;s own latest 10-K for named US &amp; international suppliers.
                </div>
              </div>
            ) : (
              <>
                {/* Discovered Upstream Suppliers (Reverse 10-K + Focal 10-K) */}
                {(data.scan.discoveredSuppliers?.length ?? 0) > 0 && (
                  <div className="splc-discovered-section">
                    <div className="splc-discovered-head">
                      <div>
                        <span className="weather-section-label">
                          Discovered Upstream Suppliers ({data.scan.discoveredSuppliers!.length})
                        </span>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          {
                            data.scan.discoveredSuppliers!.filter(
                              (s) => s.evidenceSource === 'reverse_10k'
                            ).length
                          }{' '}
                          verified in supplier&apos;s own 10-K/20-F ·{' '}
                          {
                            data.scan.discoveredSuppliers!.filter(
                              (s) => s.evidenceSource === 'focal_10k'
                            ).length
                          }{' '}
                          named in {symbol}&apos;s 10-K
                        </div>
                      </div>
                    </div>

                    <div className="splc-discovered-grid">
                      {data.scan.discoveredSuppliers!.map((sup) => {
                        const isReverse = sup.evidenceSource === 'reverse_10k';
                        const isMapped =
                          (sup.symbol
                            ? mappedUpstreamKeys.symbols.has(sup.symbol.toUpperCase())
                            : false) ||
                          mappedUpstreamKeys.names.has(sup.name.trim().toLowerCase());

                        return (
                          <article
                            key={sup.id}
                            className={`splc-supplier-card ${isReverse ? 'reverse-verified' : ''}`}
                          >
                            <div className="splc-edge-head">
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  {sup.symbol ? (
                                    <button
                                      type="button"
                                      className="splc-ticker-btn"
                                      onClick={() => pivotToTicker(sup.symbol!)}
                                      title={`Pivot research to ${sup.symbol}`}
                                    >
                                      {sup.symbol}
                                    </button>
                                  ) : (
                                    <span
                                      className="badge badge-neutral"
                                      style={{ fontSize: '0.66rem' }}
                                    >
                                      <Building2 size={10} /> Intl / Private
                                    </span>
                                  )}
                                  <strong style={{ fontSize: '0.88rem', lineHeight: 1.25 }}>
                                    {sup.name}
                                  </strong>
                                </div>
                                <div
                                  style={{
                                    fontSize: '0.74rem',
                                    color: 'var(--text-muted)',
                                    marginTop: 2,
                                  }}
                                >
                                  {sup.role}
                                </div>
                              </div>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                              }}
                            >
                              {isReverse ? (
                                <span className="badge badge-positive" style={{ fontSize: '0.67rem' }}>
                                  <ShieldCheck size={11} /> Verified in Supplier&apos;s 10-K
                                </span>
                              ) : (
                                <span className="badge badge-aqua" style={{ fontSize: '0.67rem' }}>
                                  <FileText size={10} /> Named in {symbol} 10-K
                                </span>
                              )}

                              {sup.exposureHint && (
                                <span className="badge badge-attention" style={{ fontSize: '0.67rem' }}>
                                  {sup.exposureHint}
                                </span>
                              )}

                              {sup.dependencyHint === 'high' && (
                                <span className="badge badge-urgent" style={{ fontSize: '0.67rem' }}>
                                  High Dependency
                                </span>
                              )}
                            </div>

                            <p className="splc-supplier-quote">&ldquo;{sup.quote}&rdquo;</p>

                            <div className="splc-supplier-footer">
                              <a
                                href={sup.filingUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="feed-link"
                                style={{ fontSize: '0.72rem' }}
                              >
                                SEC Filing ({sup.filingDate}) <ArrowUpRight size={11} />
                              </a>

                              {isMapped ? (
                                <span className="badge badge-eco" style={{ fontSize: '0.7rem' }}>
                                  <Check size={11} /> Mapped
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  style={{ padding: '4px 10px', fontSize: '0.72rem' }}
                                  disabled={promotingId === sup.id || savingEdge}
                                  onClick={() => void handlePromoteDiscoveredSupplier(sup)}
                                >
                                  {promotingId === sup.id ? (
                                    'Adding…'
                                  ) : (
                                    <>
                                      <Plus size={11} /> Add to Upstream
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Detected Companies Quick-Promote Strip */}
                {data.scan.detectedEntities.length > 0 && (
                  <div className="splc-detected-bar">
                    <span className="weather-section-label">
                      Companies mentioned in {symbol}&apos;s 10-K disclosures:
                    </span>
                    <div className="splc-detected-chips">
                      {data.scan.detectedEntities.map((ent) => (
                        <div key={ent.symbol ?? ent.name} className="splc-detected-chip">
                          {ent.symbol ? (
                            <button
                              type="button"
                              className="splc-ticker-btn"
                              onClick={() => pivotToTicker(ent.symbol!)}
                              title={`Pivot to ${ent.name}`}
                            >
                              {ent.symbol}
                            </button>
                          ) : (
                            <span
                              className="badge badge-neutral"
                              style={{ fontSize: '0.65rem', padding: '1px 6px' }}
                            >
                              <Building2 size={9} /> Intl
                            </span>
                          )}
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

                        <HighlightedExcerpt text={ex.text} keywords={ex.matchedKeywords} />

                        <div className="splc-excerpt-actions">
                          {ex.detectedEntities.map((ent) => (
                            <span
                              key={ent.symbol ?? ent.name}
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
                                {ent.symbol ?? ent.name} as{' '}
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
