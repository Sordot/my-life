import { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  ArrowUpRight,
  Check,
  Copy,
  Edit3,
  Loader2,
  Plus,
  ShoppingBasket,
  Store,
  Trash2,
} from 'lucide-react';
import type { GroceryItem, GroceryStore } from '../../shared/types';

interface GroceryModuleProps {
  stores: GroceryStore[];
  compact?: boolean;
  onOpenFull?: () => void;
  onAddStore: (payload: { name: string; color?: string }) => Promise<boolean | void>;
  onUpdateStore: (
    storeId: string,
    payload: { name?: string; color?: string }
  ) => Promise<boolean | void>;
  onDeleteStore: (storeId: string) => Promise<void>;
  onAddItem: (
    storeId: string,
    payload: { name: string; quantity?: string }
  ) => Promise<boolean | void>;
  onToggleItem: (storeId: string, itemId: string, checked: boolean) => Promise<void>;
  onUpdateItem: (
    storeId: string,
    itemId: string,
    payload: { name?: string; quantity?: string | null }
  ) => Promise<boolean | void>;
  onMoveItem: (storeId: string, itemId: string, targetStoreId: string) => Promise<void>;
  onDeleteItem: (storeId: string, itemId: string) => Promise<void>;
  onClearChecked: (storeId: string) => Promise<void>;
}

const STORE_COLORS = ['#0f9f76', '#0284c7', '#65a30d', '#0d9488', '#d97706', '#7c3aed'];

export function GroceryModule({
  stores,
  compact = false,
  onOpenFull,
  onAddStore,
  onUpdateStore,
  onDeleteStore,
  onAddItem,
  onToggleItem,
  onUpdateItem,
  onMoveItem,
  onDeleteItem,
  onClearChecked,
}: GroceryModuleProps) {
  const [selectedStoreId, setSelectedStoreId] = useState<string>(stores[0]?.id ?? '');
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState('');
  const [addingStore, setAddingStore] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreColor, setNewStoreColor] = useState(STORE_COLORS[0]);
  const [editingStore, setEditingStore] = useState(false);
  const [editStoreName, setEditStoreName] = useState('');
  const [editStoreColor, setEditStoreColor] = useState(STORE_COLORS[0]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editItemQty, setEditItemQty] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [movingItemId, setMovingItemId] = useState<string | null>(null);

  useEffect(() => {
    if (stores.length === 0) {
      setSelectedStoreId('');
      return;
    }
    if (!stores.some((s) => s.id === selectedStoreId)) {
      setSelectedStoreId(stores[0].id);
    }
  }, [stores, selectedStoreId]);

  const activeStore = stores.find((s) => s.id === selectedStoreId) ?? stores[0];
  const otherStores = activeStore ? stores.filter((s) => s.id !== activeStore.id) : [];

  const totalUnchecked = stores.reduce(
    (sum, s) => sum + s.items.filter((i) => !i.checked).length,
    0
  );

  const sortedItems = activeStore
    ? [...activeStore.items].sort((a, b) => Number(a.checked) - Number(b.checked))
    : [];
  const uncheckedItems = activeStore ? activeStore.items.filter((i) => !i.checked) : [];
  const checkedCount = activeStore ? activeStore.items.filter((i) => i.checked).length : 0;

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore || !itemName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAddItem(activeStore.id, {
        name: itemName.trim(),
        quantity: itemQty.trim() || undefined,
      });
      if (ok !== false) {
        setItemName('');
        setItemQty('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStoreName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAddStore({ name: newStoreName.trim(), color: newStoreColor });
      if (ok !== false) {
        setNewStoreName('');
        setAddingStore(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startEditStore = () => {
    if (!activeStore) return;
    setEditStoreName(activeStore.name);
    setEditStoreColor(activeStore.color || STORE_COLORS[0]);
    setEditingStore(true);
    setAddingStore(false);
  };

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore || !editStoreName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onUpdateStore(activeStore.id, {
        name: editStoreName.trim(),
        color: editStoreColor,
      });
      if (ok !== false) {
        setEditingStore(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const withBusyItem = async (itemId: string, fn: () => Promise<unknown>) => {
    if (busyItemId === itemId) return;
    setBusyItemId(itemId);
    try {
      await fn();
    } finally {
      setBusyItemId((prev) => (prev === itemId ? null : prev));
    }
  };

  const startEditItem = (item: GroceryItem) => {
    setMovingItemId(null);
    setEditingItemId(item.id);
    setEditItemName(item.name);
    setEditItemQty(item.quantity ?? '');
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore || !editingItemId || !editItemName.trim()) return;
    const targetId = editingItemId;
    await withBusyItem(targetId, async () => {
      const ok = await onUpdateItem(activeStore.id, targetId, {
        name: editItemName.trim(),
        quantity: editItemQty.trim() || null,
      });
      if (ok !== false) {
        setEditingItemId(null);
      }
    });
  };

  const handleCopyList = async () => {
    if (!activeStore || uncheckedItems.length === 0) return;
    const lines = [
      `${activeStore.name}:`,
      ...uncheckedItems.map((i) => `- ${i.name}${i.quantity ? ` (${i.quantity})` : ''}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for non-secure contexts
      const textarea = document.createElement('textarea');
      textarea.value = lines.join('\n');
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <ShoppingBasket size={18} />
          </div>
          <div>
            <h2 className="section-title">Grocery Lists</h2>
            <div className="section-subtitle">
              {totalUnchecked} {totalUnchecked === 1 ? 'item' : 'items'} across {stores.length}{' '}
              {stores.length === 1 ? 'store' : 'stores'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {activeStore && uncheckedItems.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleCopyList()}
              title={`Copy ${activeStore.name} list to clipboard`}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied!' : 'Copy List'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setAddingStore((prev) => !prev)}
          >
            <Store size={13} />
            {addingStore ? 'Cancel' : 'New Store'}
          </button>
          {compact && onOpenFull && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenFull}>
              Expand <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Add Store Inline Panel */}
      {addingStore && (
        <form className="form-panel" onSubmit={handleAddStore}>
          <div className="quick-add-row" style={{ alignItems: 'center' }}>
            <input
              className="input grow"
              placeholder="Store name (e.g. Trader Joe's, Costco, Target)"
              value={newStoreName}
              onChange={(e) => setNewStoreName(e.target.value)}
              required
            />
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {STORE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewStoreColor(c)}
                  aria-label={`Select color ${c}`}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 999,
                    background: c,
                    border:
                      newStoreColor === c
                        ? '2px solid var(--text-primary)'
                        : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              Create Store
            </button>
          </div>
        </form>
      )}

      {/* Store Selector Tabs */}
      {stores.length > 0 && (
        <div className="store-tabs">
          {stores.map((store) => {
            const remaining = store.items.filter((i) => !i.checked).length;
            const active = store.id === activeStore?.id;
            return (
              <button
                key={store.id}
                type="button"
                className={`store-tab ${active ? 'active' : ''}`}
                onClick={() => {
                  setSelectedStoreId(store.id);
                  setMovingItemId(null);
                  setEditingItemId(null);
                  setEditingStore(false);
                }}
              >
                <span
                  className="store-dot"
                  style={{ background: store.color ?? 'var(--accent)' }}
                />
                <span>{store.name}</span>
                <span
                  className="badge badge-neutral"
                  style={{ padding: '1px 7px', fontSize: '0.7rem' }}
                >
                  {remaining}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Edit Active Store Inline Panel */}
      {editingStore && activeStore && (
        <form className="form-panel" onSubmit={handleSaveStore}>
          <strong style={{ fontSize: '0.84rem' }}>Edit Store</strong>
          <div className="quick-add-row" style={{ alignItems: 'center' }}>
            <input
              className="input grow"
              placeholder="Store name"
              value={editStoreName}
              onChange={(e) => setEditStoreName(e.target.value)}
              autoFocus
              required
            />
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {STORE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setEditStoreColor(c)}
                  aria-label={`Select color ${c}`}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 999,
                    background: c,
                    border:
                      editStoreColor === c
                        ? '2px solid var(--text-primary)'
                        : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditingStore(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save Store'}
            </button>
          </div>
        </form>
      )}

      {/* Active Store Content */}
      {!activeStore ? (
        <div className="empty-calm">
          <Store size={22} style={{ color: 'var(--accent)' }} />
          <div>Create a store list to start tracking groceries.</div>
        </div>
      ) : (
        <>
          <form className="quick-add-row" onSubmit={handleAddItem}>
            <input
              className="input grow"
              placeholder={`Add item to ${activeStore.name}…`}
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
            />
            <input
              className="input"
              style={{ width: 110 }}
              placeholder="Qty / note"
              value={itemQty}
              onChange={(e) => setItemQty(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !itemName.trim()}
            >
              {submitting ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
              {submitting ? 'Adding…' : 'Add'}
            </button>
          </form>

          {sortedItems.length === 0 ? (
            <div className="empty-calm">
              <ShoppingBasket size={20} style={{ color: 'var(--accent)' }} />
              <div>{activeStore.name} list is empty.</div>
            </div>
          ) : (
            <div className="item-list">
              {(compact ? sortedItems.slice(0, 7) : sortedItems).map((item) => {
                const isMoving = movingItemId === item.id;
                const isEditing = editingItemId === item.id;
                const isBusy = busyItemId === item.id;

                if (isEditing) {
                  return (
                    <form key={item.id} className="inline-edit-panel" onSubmit={handleSaveItem}>
                      <div className="quick-add-row">
                        <input
                          className="input grow"
                          placeholder="Item name"
                          value={editItemName}
                          onChange={(e) => setEditItemName(e.target.value)}
                          autoFocus
                          required
                        />
                        <input
                          className="input"
                          style={{ width: 120 }}
                          placeholder="Qty / note"
                          value={editItemQty}
                          onChange={(e) => setEditItemQty(e.target.value)}
                        />
                      </div>
                      <div className="form-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isBusy}
                          onClick={() => setEditingItemId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={isBusy || !editItemName.trim()}
                        >
                          {isBusy ? (
                            <>
                              <Loader2 size={13} className="spin" /> Saving…
                            </>
                          ) : (
                            'Save'
                          )}
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={item.id}
                    className={`item-row ${item.checked ? 'completed' : ''} ${
                      isBusy ? 'is-busy' : ''
                    }`}
                  >
                    <button
                      type="button"
                      className={`check-btn ${item.checked ? 'checked' : ''}`}
                      disabled={isBusy}
                      onClick={() =>
                        void withBusyItem(item.id, () =>
                          onToggleItem(activeStore.id, item.id, !item.checked)
                        )
                      }
                      aria-label={item.checked ? 'Uncheck item' : 'Check item'}
                    >
                      {isBusy ? (
                        <Loader2 size={12} className="spin" style={{ color: 'var(--accent-aqua)' }} />
                      ) : (
                        <Check size={13} strokeWidth={3} />
                      )}
                    </button>

                    <div className="item-main">
                      <span className="item-title">{item.name}</span>
                    </div>

                    {item.quantity && <span className="badge badge-neutral">{item.quantity}</span>}

                    {!compact && (
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: 5, borderRadius: 8 }}
                        disabled={isBusy}
                        onClick={() => startEditItem(item)}
                        title="Edit item"
                        aria-label={`Edit ${item.name}`}
                      >
                        <Edit3 size={13} />
                      </button>
                    )}

                    {otherStores.length > 0 &&
                      (isMoving ? (
                        <select
                          className="select"
                          style={{ width: 'auto', padding: '3px 8px', fontSize: '0.74rem' }}
                          defaultValue=""
                          autoFocus
                          onBlur={() => setMovingItemId(null)}
                          onChange={(e) => {
                            const targetId = e.target.value;
                            if (!targetId) return;
                            setMovingItemId(null);
                            void withBusyItem(item.id, () =>
                              onMoveItem(activeStore.id, item.id, targetId)
                            );
                          }}
                          aria-label={`Move ${item.name} to store`}
                        >
                          <option value="" disabled>
                            Move to…
                          </option>
                          {otherStores.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: 5, borderRadius: 8 }}
                          disabled={isBusy}
                          onClick={() => setMovingItemId(item.id)}
                          title="Move to another store"
                          aria-label={`Move ${item.name} to another store`}
                        >
                          <ArrowRightLeft size={13} />
                        </button>
                      ))}

                    <button
                      type="button"
                      className="btn-danger-ghost"
                      disabled={isBusy}
                      onClick={() =>
                        void withBusyItem(item.id, () => onDeleteItem(activeStore.id, item.id))
                      }
                      title="Remove item"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Store Footer Actions */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              paddingTop: 2,
            }}
          >
            {checkedCount > 0 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void onClearChecked(activeStore.id)}
              >
                Clear {checkedCount} checked
              </button>
            ) : (
              <span />
            )}

            {!compact && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={startEditStore}
                >
                  <Edit3 size={13} />
                  Rename {activeStore.name}
                </button>
                {stores.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--negative)' }}
                    onClick={() => void onDeleteStore(activeStore.id)}
                  >
                    <Trash2 size={13} />
                    Delete {activeStore.name}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
