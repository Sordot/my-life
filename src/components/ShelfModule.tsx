import { useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Bookmark,
  CheckCircle2,
  Clock,
  Edit3,
  Film,
  Link2,
  Loader2,
  Pin,
  PlaySquare,
  Plus,
  Search,
  Trash2,
  Tv,
} from 'lucide-react';
import type { ShelfItem, ShelfKind, ShelfStatus } from '../../shared/types';

interface ShelfModuleProps {
  items: ShelfItem[];
  onAdd: (payload: {
    title: string;
    url?: string;
    kind: ShelfKind;
    status?: ShelfStatus;
    pinned?: boolean;
    tags?: string[];
    notes?: string;
  }) => Promise<boolean | void>;
  onUpdate: (
    id: string,
    payload: Record<string, unknown>,
    toastMsg?: string
  ) => Promise<boolean | void>;
  onDelete: (id: string) => Promise<void>;
}

const KIND_META: Record<ShelfKind, { label: string; icon: typeof Bookmark }> = {
  link: { label: 'Quick Link', icon: Link2 },
  article: { label: 'Article', icon: Bookmark },
  book: { label: 'Book', icon: BookOpen },
  movie: { label: 'Movie', icon: Film },
  show: { label: 'Show', icon: Tv },
  video: { label: 'Video', icon: PlaySquare },
};

const NEXT_STATUS: Record<ShelfStatus, ShelfStatus> = {
  saved: 'in_progress',
  in_progress: 'done',
  done: 'saved',
};

const STATUS_LABEL: Record<ShelfStatus, string> = {
  saved: 'Saved',
  in_progress: 'In Progress',
  done: 'Done',
};

function extractDomain(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function ShelfModule({ items, onAdd, onUpdate, onDelete }: ShelfModuleProps) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<ShelfKind>('article');
  const [pinned, setPinned] = useState(false);
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | ShelfKind>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | ShelfStatus>('all');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editKind, setEditKind] = useState<ShelfKind>('article');
  const [editStatus, setEditStatus] = useState<ShelfStatus>('saved');
  const [editPinned, setEditPinned] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const pinnedLinks = items.filter((i) => i.pinned);
  const queueItems = items.filter((i) => {
    if (filterKind !== 'all' && i.kind !== filterKind) return false;
    if (filterStatus !== 'all' && i.status !== filterStatus) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      i.title.toLowerCase().includes(q) ||
      (i.url ?? '').toLowerCase().includes(q) ||
      (i.notes ?? '').toLowerCase().includes(q)
    );
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const normalizedUrl =
        url.trim() && !/^https?:\/\//i.test(url.trim()) ? `https://${url.trim()}` : url.trim();
      const ok = await onAdd({
        title: title.trim(),
        url: normalizedUrl || undefined,
        kind,
        pinned: pinned || kind === 'link',
        notes: notes.trim() || undefined,
      });
      if (ok !== false) {
        setTitle('');
        setUrl('');
        setPinned(false);
        setNotes('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const withBusy = async (id: string, fn: () => Promise<unknown>) => {
    if (busyId === id) return;
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId((prev) => (prev === id ? null : prev));
    }
  };

  const startEdit = (item: ShelfItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditUrl(item.url ?? '');
    setEditKind(item.kind);
    setEditStatus(item.status);
    setEditPinned(Boolean(item.pinned));
    setEditNotes(item.notes ?? '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || !editTitle.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const normalizedUrl =
        editUrl.trim() && !/^https?:\/\//i.test(editUrl.trim())
          ? `https://${editUrl.trim()}`
          : editUrl.trim();
      const ok = await onUpdate(
        editingId,
        {
          title: editTitle.trim(),
          url: normalizedUrl,
          kind: editKind,
          status: editStatus,
          pinned: editPinned,
          notes: editNotes.trim(),
        },
        'Shelf item updated'
      );
      if (ok !== false) {
        setEditingId(null);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Pinned Quick Links Launchpad */}
      {pinnedLinks.length > 0 && (
        <section className="glass-card module-card" style={{ gap: 12 }}>
          <div className="section-header">
            <div className="section-title-group">
              <div className="section-icon">
                <Pin size={17} />
              </div>
              <div>
                <h2 className="section-title">Quick Links Launchpad</h2>
                <div className="section-subtitle">
                  One-click shortcuts to your keystone apps &amp; portals
                </div>
              </div>
            </div>
          </div>

          <div className="launchpad-grid">
            {pinnedLinks.map((link) => {
              const Icon = KIND_META[link.kind].icon;
              return (
                <div key={link.id} className="launchpad-tile">
                  {link.url ? (
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="launchpad-link"
                    >
                      <span className="launchpad-icon">
                        <Icon size={16} />
                      </span>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ display: 'block', fontSize: '0.86rem' }}>
                          {link.title}
                        </strong>
                        <span
                          style={{
                            display: 'block',
                            fontSize: '0.72rem',
                            color: 'var(--text-muted)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {extractDomain(link.url)}
                        </span>
                      </span>
                      <ArrowUpRight size={14} style={{ color: 'var(--accent-aqua)', flexShrink: 0 }} />
                    </a>
                  ) : (
                    <div className="launchpad-link">
                      <span className="launchpad-icon">
                        <Icon size={16} />
                      </span>
                      <strong style={{ fontSize: '0.86rem' }}>{link.title}</strong>
                    </div>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ padding: 4 }}
                    onClick={() => void onUpdate(link.id, { pinned: false })}
                    title="Unpin from launchpad"
                  >
                    <Pin size={12} style={{ color: 'var(--accent)' }} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Shelf Queue */}
      <section className="glass-card module-card">
        <div className="section-header">
          <div className="section-title-group">
            <div className="section-icon">
              <Bookmark size={18} />
            </div>
            <div>
              <h2 className="section-title">Reading, Watchlist &amp; Links</h2>
              <div className="section-subtitle">
                Save articles, books, movies, shows, videos &amp; key links instead of keeping 40
                tabs open
              </div>
            </div>
          </div>
        </div>

        {/* Fast Quick-Add Bar */}
        <form className="form-panel" style={{ padding: 14 }} onSubmit={handleAdd}>
          <div className="quick-add-row">
            <input
              className="input grow"
              placeholder="Title (e.g. Dune Part Two, E*TRADE, Great Article…)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <input
              className="input grow"
              placeholder="URL (optional)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <select
              className="select"
              style={{ width: 132 }}
              value={kind}
              onChange={(e) => setKind(e.target.value as ShelfKind)}
            >
              {(Object.keys(KIND_META) as ShelfKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_META[k].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`btn btn-icon ${pinned ? 'star-btn-active' : ''}`}
              onClick={() => setPinned((p) => !p)}
              title={pinned ? 'Will pin to Quick Links' : 'Pin to Quick Links'}
              aria-label="Pin to quick links"
            >
              <Pin size={14} />
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting || !title.trim()}>
              {submitting ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
              {submitting ? 'Adding…' : 'Add'}
            </button>
          </div>
          <input
            className="input"
            style={{ fontSize: '0.82rem', padding: '7px 11px' }}
            placeholder="Optional note (e.g. Recommended by Sam, watch on Apple TV+)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </form>

        {/* Filters & Search */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div className="filter-row">
            <button
              type="button"
              className={`filter-chip ${filterKind === 'all' ? 'active' : ''}`}
              onClick={() => setFilterKind('all')}
            >
              All ({items.length})
            </button>
            {(Object.keys(KIND_META) as ShelfKind[]).map((k) => {
              const count = items.filter((i) => i.kind === k).length;
              if (count === 0) return null;
              return (
                <button
                  key={k}
                  type="button"
                  className={`filter-chip ${filterKind === k ? 'active' : ''}`}
                  onClick={() => setFilterKind(k)}
                >
                  {KIND_META[k].label} ({count})
                </button>
              );
            })}
          </div>

          <div className="shelf-search-controls">
            <select
              className="select shelf-status-select"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'all' | ShelfStatus)}
            >
              <option value="all">Any status</option>
              <option value="saved">Saved</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
            </select>
            <div className="weather-search-input-wrap search-box-responsive">
              <Search size={14} className="weather-search-icon" />
              <input
                className="input weather-search-input"
                placeholder="Search shelf…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Queue List */}
        {queueItems.length === 0 ? (
          <div className="empty-calm">
            <Bookmark size={24} style={{ color: 'var(--accent-aqua)' }} />
            <div style={{ fontWeight: 600 }}>
              {items.length === 0 ? 'Nothing saved on your Shelf yet' : 'No items match your filter'}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Pin your daily portals to the Quick Links Launchpad or stash articles, books, and
              movies to come back to later.
            </div>
          </div>
        ) : (
          <div className="item-list">
            {queueItems.map((item) => {
              const Icon = KIND_META[item.kind].icon;
              const isBusy = busyId === item.id;
              const isEditing = editingId === item.id;
              const statusTone =
                item.status === 'done'
                  ? 'badge-positive'
                  : item.status === 'in_progress'
                    ? 'badge-attention'
                    : 'badge-aqua';

              if (isEditing) {
                return (
                  <form key={item.id} className="inline-edit-panel" onSubmit={handleSaveEdit}>
                    <div className="inline-edit-grid">
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>Title *</label>
                        <input
                          className="input"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          autoFocus
                          required
                        />
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>URL (optional)</label>
                        <input
                          className="input"
                          placeholder="https://…"
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Type</label>
                        <select
                          className="select"
                          value={editKind}
                          onChange={(e) => setEditKind(e.target.value as ShelfKind)}
                        >
                          {(Object.keys(KIND_META) as ShelfKind[]).map((k) => (
                            <option key={k} value={k}>
                              {KIND_META[k].label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Status</label>
                        <select
                          className="select"
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as ShelfStatus)}
                        >
                          <option value="saved">Saved</option>
                          <option value="in_progress">In Progress</option>
                          <option value="done">Done</option>
                        </select>
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>Notes</label>
                        <input
                          className="input"
                          placeholder="Optional note"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                        />
                      </div>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <label className="passcode-remember" style={{ width: 'auto' }}>
                        <input
                          type="checkbox"
                          checked={editPinned}
                          onChange={(e) => setEditPinned(e.target.checked)}
                        />
                        <span>Pin to Quick Links Launchpad</span>
                      </label>
                      <div className="form-actions" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={savingEdit}
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={savingEdit || !editTitle.trim()}
                        >
                          {savingEdit ? (
                            <>
                              <Loader2 size={13} className="spin" /> Saving…
                            </>
                          ) : (
                            'Save'
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={item.id}
                  className={`item-row shelf-item-row ${item.status === 'done' ? 'completed' : ''} ${
                    isBusy ? 'is-busy' : ''
                  }`}
                >
                  <div className="shelf-row-main">
                    <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                      <Icon size={11} />
                      {KIND_META[item.kind].label}
                    </span>

                    <div className="item-main">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {item.url ? (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="item-title"
                            style={{ textDecoration: 'none', fontWeight: 600 }}
                          >
                            {item.title}{' '}
                            <ArrowUpRight
                              size={12}
                              style={{ verticalAlign: 'middle', color: 'var(--accent-aqua)' }}
                            />
                          </a>
                        ) : (
                          <span className="item-title" style={{ fontWeight: 600 }}>
                            {item.title}
                          </span>
                        )}
                        {item.url && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {extractDomain(item.url)}
                          </span>
                        )}
                      </div>
                      {item.notes && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {item.notes}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="shelf-row-actions">
                    <button
                      type="button"
                      className={`badge ${statusTone}`}
                      style={{ border: 'none', cursor: 'pointer' }}
                      disabled={isBusy}
                      onClick={() =>
                        void withBusy(item.id, () =>
                          onUpdate(item.id, { status: NEXT_STATUS[item.status] })
                        )
                      }
                      title="Click to cycle status (Saved → In Progress → Done)"
                    >
                      {isBusy ? (
                        <Loader2 size={11} className="spin" />
                      ) : item.status === 'done' ? (
                        <CheckCircle2 size={11} />
                      ) : item.status === 'in_progress' ? (
                        <Clock size={11} />
                      ) : null}
                      {STATUS_LABEL[item.status]}
                    </button>

                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: 5, borderRadius: 8 }}
                      disabled={isBusy}
                      onClick={() => startEdit(item)}
                      title="Edit item"
                    >
                      <Edit3 size={13} />
                    </button>

                    <button
                      type="button"
                      className="btn-ghost"
                      style={{
                        padding: 5,
                        color: item.pinned ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                      disabled={isBusy}
                      onClick={() =>
                        void withBusy(item.id, () => onUpdate(item.id, { pinned: !item.pinned }))
                      }
                      title={item.pinned ? 'Unpin from Launchpad' : 'Pin to Quick Links Launchpad'}
                    >
                      <Pin size={13} />
                    </button>

                    <button
                      type="button"
                      className="btn-danger-ghost"
                      disabled={isBusy}
                      onClick={() => void withBusy(item.id, () => onDelete(item.id))}
                      title="Delete item"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
