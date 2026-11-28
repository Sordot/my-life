import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChefHat,
  Clock,
  Edit3,
  Flame,
  Heart,
  Plus,
  RotateCcw,
  Search,
  ShoppingBasket,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { GroceryStore, RecipeCategory, RecipeItem } from '../../shared/types';
import {
  parseInstructionSteps,
  scaleQuantity,
  scaleServings,
} from '../utils/recipeScale';

interface RecipesModuleProps {
  recipes: RecipeItem[];
  groceryStores: GroceryStore[];
  onAdd: (payload: {
    title: string;
    category: RecipeCategory;
    prepMinutes?: number;
    servings?: string;
    sourceUrl?: string;
    favorite?: boolean;
    tags?: string[];
    ingredients: Array<{ name: string; quantity?: string }>;
    instructions: string;
  }) => Promise<void>;
  onUpdate: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onSendToGroceries: (
    recipeId: string,
    payload: {
      storeId: string;
      ingredientIds?: string[];
      items?: Array<{ name: string; quantity?: string }>;
    }
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const CATEGORIES: RecipeCategory[] = ['Dinner', 'Lunch', 'Breakfast', 'Snack', 'Dessert', 'Drink'];
const SCALE_OPTIONS = [0.5, 1, 2, 3] as const;

interface IngredientDraft {
  name: string;
  quantity: string;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export function RecipesModule({
  recipes,
  groceryStores,
  onAdd,
  onUpdate,
  onSendToGroceries,
  onDelete,
}: RecipesModuleProps) {
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<'all' | 'favorites' | RecipeCategory>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<RecipeCategory>('Dinner');
  const [prepMinutes, setPrepMinutes] = useState('');
  const [servings, setServings] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([
    { name: '', quantity: '' },
    { name: '', quantity: '' },
  ]);
  const [instructions, setInstructions] = useState('');

  // Reader, Scaler & Cook Mode state
  const [scale, setScale] = useState<number>(1);
  const [cookMode, setCookMode] = useState(false);
  const [wakeActive, setWakeActive] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [checkedCookIngs, setCheckedCookIngs] = useState<Record<string, boolean>>({});
  const [checkedShopIngs, setCheckedShopIngs] = useState<Record<string, boolean>>({});
  const [targetStoreId, setTargetStoreId] = useState(groceryStores[0]?.id ?? '');
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const selectedRecipe = recipes.find((r) => r.id === selectedId) ?? null;

  // Screen Wake Lock lifecycle for Cook Mode
  useEffect(() => {
    let active = true;

    const releaseLock = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {
          // ignore release errors
        }
        wakeLockRef.current = null;
      }
      if (active) setWakeActive(false);
    };

    const requestLock = async () => {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!nav.wakeLock) return;
      try {
        const sentinel = await nav.wakeLock.request('screen');
        if (!active) {
          await sentinel.release();
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeActive(true);
      } catch {
        if (active) setWakeActive(false);
      }
    };

    if (cookMode && selectedRecipe) {
      void requestLock();
    } else {
      void releaseLock();
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && cookMode && selectedRecipe) {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      void releaseLock();
    };
  }, [cookMode, selectedRecipe]);

  const openReader = (recipe: RecipeItem) => {
    setSelectedId(recipe.id);
    setScale(1);
    setCookMode(false);
    setCheckedSteps({});
    setCheckedCookIngs({});
    const map: Record<string, boolean> = {};
    for (const ing of recipe.ingredients) map[ing.id] = true;
    setCheckedShopIngs(map);
    if (!targetStoreId && groceryStores[0]) setTargetStoreId(groceryStores[0].id);
    setSentNotice(null);
  };

  const resetForm = () => {
    setTitle('');
    setCategory('Dinner');
    setPrepMinutes('');
    setServings('');
    setSourceUrl('');
    setTagsInput('');
    setIngredients([
      { name: '', quantity: '' },
      { name: '', quantity: '' },
    ]);
    setInstructions('');
    setEditingId(null);
    setShowForm(false);
  };

  const startEdit = (r: RecipeItem) => {
    setEditingId(r.id);
    setTitle(r.title);
    setCategory(r.category);
    setPrepMinutes(r.prepMinutes ? String(r.prepMinutes) : '');
    setServings(r.servings ?? '');
    setSourceUrl(r.sourceUrl ?? '');
    setTagsInput(r.tags.join(', '));
    setIngredients(
      r.ingredients.length > 0
        ? r.ingredients.map((i) => ({ name: i.name, quantity: i.quantity ?? '' }))
        : [{ name: '', quantity: '' }]
    );
    setInstructions(r.instructions);
    setSelectedId(null);
    setCookMode(false);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        category,
        prepMinutes: prepMinutes.trim() ? Number(prepMinutes) : undefined,
        servings: servings.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        ingredients: ingredients
          .map((i) => ({ name: i.name.trim(), quantity: i.quantity.trim() || undefined }))
          .filter((i) => i.name.length > 0),
        instructions: instructions.trim(),
      };
      if (editingId) {
        await onUpdate(editingId, payload);
      } else {
        await onAdd(payload);
      }
      resetForm();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendIngredients = async () => {
    if (!selectedRecipe) return;
    const storeId = targetStoreId || groceryStores[0]?.id;
    if (!storeId) return;

    const scaledItems = selectedRecipe.ingredients
      .filter((ing) => checkedShopIngs[ing.id] !== false)
      .map((ing) => ({
        name: ing.name,
        quantity: scaleQuantity(ing.quantity, scale),
      }));

    if (scaledItems.length === 0) return;

    setSubmitting(true);
    try {
      await onSendToGroceries(selectedRecipe.id, { storeId, items: scaledItems });
      const storeName = groceryStores.find((s) => s.id === storeId)?.name ?? 'Grocery List';
      const scaleSuffix = scale !== 1 ? ` (${scale}×)` : '';
      setSentNotice(
        `Sent ${scaledItems.length} ${
          scaledItems.length === 1 ? 'ingredient' : 'ingredients'
        }${scaleSuffix} to ${storeName}!`
      );
      window.setTimeout(() => setSentNotice(null), 3500);
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = recipes.filter((r) => {
    if (filterCat === 'favorites' && !r.favorite) return false;
    if (filterCat !== 'all' && filterCat !== 'favorites' && r.category !== filterCat) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      r.title.toLowerCase().includes(q) ||
      r.tags.some((t) => t.toLowerCase().includes(q)) ||
      r.ingredients.some((i) => i.name.toLowerCase().includes(q))
    );
  });

  const cookSteps = selectedRecipe ? parseInstructionSteps(selectedRecipe.instructions) : [];
  const completedStepCount = cookSteps.filter((_, idx) => Boolean(checkedSteps[idx])).length;
  const scaledServings = selectedRecipe ? scaleServings(selectedRecipe.servings, scale) : undefined;

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <ChefHat size={18} />
          </div>
          <div>
            <h2 className="section-title">Recipe Box</h2>
            <div className="section-subtitle">
              Scale servings, cook hands-free in Cook Mode, and send scaled ingredients straight to
              Groceries
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            if (showForm) resetForm();
            else {
              setSelectedId(null);
              setCookMode(false);
              setShowForm(true);
            }
          }}
        >
          <Plus size={14} />
          {showForm ? 'Close' : 'Add Recipe'}
        </button>
      </div>

      {/* Add / Edit Recipe Form */}
      {showForm && (
        <form className="form-panel" onSubmit={handleSubmit}>
          <strong style={{ fontSize: '0.9rem' }}>
            {editingId ? 'Edit Recipe' : 'Save a Recipe'}
          </strong>
          <div className="form-grid">
            <div className="field">
              <label>Recipe Title *</label>
              <input
                className="input"
                placeholder="e.g. Weeknight Garlic Lemon Pasta"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Category</label>
              <select
                className="select"
                value={category}
                onChange={(e) => setCategory(e.target.value as RecipeCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Time (mins)</label>
              <input
                className="input"
                type="number"
                min="1"
                placeholder="e.g. 25"
                value={prepMinutes}
                onChange={(e) => setPrepMinutes(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Servings</label>
              <input
                className="input"
                placeholder="e.g. 4"
                value={servings}
                onChange={(e) => setServings(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Tags (comma-separated)</label>
              <input
                className="input"
                placeholder="e.g. quick, high-protein"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Source URL (optional)</label>
              <input
                className="input"
                placeholder="https://..."
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Ingredients</label>
              <button
                type="button"
                className="feed-link"
                onClick={() => setIngredients((prev) => [...prev, { name: '', quantity: '' }])}
              >
                + Add ingredient row
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {ingredients.map((ing, idx) => (
                <div key={idx} className="quick-add-row">
                  <input
                    className="input grow"
                    placeholder="Ingredient (e.g. Fresh basil)"
                    value={ing.name}
                    onChange={(e) => {
                      const next = [...ingredients];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setIngredients(next);
                    }}
                  />
                  <input
                    className="input"
                    style={{ width: 140 }}
                    placeholder="Qty (e.g. 1/2 cup)"
                    value={ing.quantity}
                    onChange={(e) => {
                      const next = [...ingredients];
                      next[idx] = { ...next[idx], quantity: e.target.value };
                      setIngredients(next);
                    }}
                  />
                  {ingredients.length > 1 && (
                    <button
                      type="button"
                      className="btn-danger-ghost"
                      onClick={() => setIngredients(ingredients.filter((_, i) => i !== idx))}
                      aria-label="Remove ingredient"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Steps / Notes (one step per line for Cook Mode)</label>
            <textarea
              className="input"
              rows={5}
              placeholder={'1. Bring salted water to a boil.\n2. Sauté garlic in olive oil.\n3. Toss pasta with lemon zest and parmesan.'}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              style={{ resize: 'vertical' }}
            />
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : editingId ? 'Save Changes' : 'Save Recipe'}
            </button>
          </div>
        </form>
      )}

      {/* Recipe Reader & Cook Mode Panel */}
      {selectedRecipe && (
        <div className={`form-panel ${cookMode ? 'cook-mode-panel' : ''}`} style={{ gap: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: cookMode ? '1.35rem' : '1.15rem', fontWeight: 700 }}>
                  {selectedRecipe.title}
                </h3>
                <span className="badge badge-eco">{selectedRecipe.category}</span>
                {selectedRecipe.prepMinutes && (
                  <span className="badge badge-neutral">
                    <Clock size={11} /> {selectedRecipe.prepMinutes}m
                  </span>
                )}
                {scaledServings && (
                  <span className="badge badge-aqua tabular">
                    <Users size={11} /> {scaledServings}
                  </span>
                )}
                {cookMode && wakeActive && (
                  <span className="badge badge-positive">
                    <Sun size={11} /> Screen awake
                  </span>
                )}
              </div>
              {selectedRecipe.sourceUrl && !cookMode && (
                <a
                  href={selectedRecipe.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="feed-link"
                  style={{ marginTop: 4 }}
                >
                  Original source <ArrowUpRight size={12} />
                </a>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {/* Serving Scaler */}
              <div className="segmented" aria-label="Scale servings">
                {SCALE_OPTIONS.map((mult) => (
                  <button
                    key={mult}
                    type="button"
                    className={scale === mult ? 'active' : ''}
                    onClick={() => setScale(mult)}
                  >
                    {mult}×
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`btn btn-sm ${cookMode ? 'btn-primary' : ''}`}
                onClick={() => setCookMode((v) => !v)}
              >
                <Flame size={13} />
                {cookMode ? 'Exit Cook Mode' : 'Cook Mode'}
              </button>

              {!cookMode && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => startEdit(selectedRecipe)}
                >
                  <Edit3 size={13} /> Edit
                </button>
              )}

              <button
                type="button"
                className="btn-danger-ghost"
                onClick={() => {
                  setSelectedId(null);
                  setCookMode(false);
                }}
                aria-label="Close recipe"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {cookMode ? (
            /* Distraction-Free Cook Mode */
            <div className="cook-mode-grid">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span className="weather-section-label">
                  Ingredients {scale !== 1 ? `(${scale}× scaled)` : ''} — tap as you prep
                </span>
                <div className="item-list">
                  {selectedRecipe.ingredients.map((ing) => {
                    const done = Boolean(checkedCookIngs[ing.id]);
                    const scaledQty = scaleQuantity(ing.quantity, scale);
                    return (
                      <button
                        key={ing.id}
                        type="button"
                        className={`item-row cook-ing-row ${done ? 'completed' : ''}`}
                        onClick={() =>
                          setCheckedCookIngs((prev) => ({ ...prev, [ing.id]: !done }))
                        }
                      >
                        <span className={`check-btn ${done ? 'checked' : ''}`}>
                          <Check size={13} strokeWidth={3} />
                        </span>
                        <span className="item-title" style={{ flex: 1, textAlign: 'left', fontSize: '0.96rem' }}>
                          {ing.name}
                        </span>
                        {scaledQty && (
                          <span className="badge badge-aqua tabular" style={{ fontSize: '0.82rem' }}>
                            {scaledQty}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="weather-section-label">
                    Steps — {completedStepCount} of {cookSteps.length} done
                  </span>
                  {completedStepCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setCheckedSteps({});
                        setCheckedCookIngs({});
                      }}
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                  )}
                </div>

                {cookSteps.length > 0 && (
                  <div className="budget-bar-track" style={{ height: 8 }}>
                    <div
                      className="budget-bar-fixed"
                      style={{
                        width: `${Math.round((completedStepCount / cookSteps.length) * 100)}%`,
                      }}
                    />
                  </div>
                )}

                {cookSteps.length === 0 ? (
                  <div className="empty-calm">No steps added for this recipe yet.</div>
                ) : (
                  <div className="cook-steps-list">
                    {cookSteps.map((step, idx) => {
                      const done = Boolean(checkedSteps[idx]);
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={`cook-step-card ${done ? 'done' : ''}`}
                          onClick={() =>
                            setCheckedSteps((prev) => ({ ...prev, [idx]: !done }))
                          }
                        >
                          <span className={`cook-step-num ${done ? 'done' : ''}`}>
                            {done ? <Check size={14} strokeWidth={3} /> : idx + 1}
                          </span>
                          <span className="cook-step-text">{step}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Standard Recipe Reader + Scaled Send-to-Groceries */
            <div className="recipe-reader-grid">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="weather-section-label">
                  Ingredients ({selectedRecipe.ingredients.length})
                  {scale !== 1 ? ` · ${scale}× scaled` : ''} — uncheck items you already have
                </span>
                {selectedRecipe.ingredients.length === 0 ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    No ingredients listed yet.
                  </div>
                ) : (
                  <div className="item-list">
                    {selectedRecipe.ingredients.map((ing) => {
                      const isChecked = checkedShopIngs[ing.id] !== false;
                      const scaledQty = scaleQuantity(ing.quantity, scale);
                      return (
                        <label
                          key={ing.id}
                          className="item-row"
                          style={{ cursor: 'pointer', padding: '7px 10px' }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) =>
                              setCheckedShopIngs((prev) => ({
                                ...prev,
                                [ing.id]: e.target.checked,
                              }))
                            }
                          />
                          <span className="item-title" style={{ flex: 1 }}>
                            {ing.name}
                          </span>
                          {scaledQty && (
                            <span
                              className={`badge tabular ${
                                scale !== 1 ? 'badge-aqua' : 'badge-neutral'
                              }`}
                            >
                              {scaledQty}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}

                {selectedRecipe.ingredients.length > 0 && groceryStores.length > 0 && (
                  <div className="quick-add-row" style={{ alignItems: 'center', marginTop: 4 }}>
                    <select
                      className="select"
                      style={{ flex: 1, minWidth: 140 }}
                      value={targetStoreId || groceryStores[0].id}
                      onChange={(e) => setTargetStoreId(e.target.value)}
                    >
                      {groceryStores.map((s) => (
                        <option key={s.id} value={s.id}>
                          Send to {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={submitting}
                      onClick={() => void handleSendIngredients()}
                    >
                      <ShoppingBasket size={13} />
                      {scale !== 1 ? `Send (${scale}×) to Groceries` : 'Send to Groceries'}
                    </button>
                  </div>
                )}

                {sentNotice && (
                  <div className="recur-toast" role="status">
                    <Check size={14} style={{ color: 'var(--accent)' }} />
                    <span>{sentNotice}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="weather-section-label">Steps &amp; Notes</span>
                <div className="recipe-instructions">
                  {selectedRecipe.instructions || 'No instructions added yet.'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Filters (hidden while Cook Mode is open for zero distractions) */}
      {!cookMode && (
        <>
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
                className={`filter-chip ${filterCat === 'all' ? 'active' : ''}`}
                onClick={() => setFilterCat('all')}
              >
                All ({recipes.length})
              </button>
              <button
                type="button"
                className={`filter-chip ${filterCat === 'favorites' ? 'active' : ''}`}
                onClick={() => setFilterCat('favorites')}
              >
                Favorites ({recipes.filter((r) => r.favorite).length})
              </button>
              {CATEGORIES.map((c) => {
                const count = recipes.filter((r) => r.category === c).length;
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

            <div className="weather-search-input-wrap search-box-responsive">
              <Search size={14} className="weather-search-icon" />
              <input
                className="input weather-search-input"
                placeholder="Search recipes or ingredients…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {/* Recipe Cards */}
          {filtered.length === 0 ? (
            <div className="empty-calm">
              <ChefHat size={24} style={{ color: 'var(--accent)' }} />
              <div style={{ fontWeight: 600 }}>
                {recipes.length === 0 ? 'Your Recipe Box is empty' : 'No recipes match that filter'}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Save your go-to dishes with ingredients and push what you need straight to a Grocery
                List.
              </div>
            </div>
          ) : (
            <div className="upkeep-grid">
              {filtered.map((recipe) => (
                <article key={recipe.id} className="splc-edge-card">
                  <div className="splc-edge-head">
                    <button
                      type="button"
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        textAlign: 'left',
                        cursor: 'pointer',
                        flex: 1,
                      }}
                      onClick={() => openReader(recipe)}
                    >
                      <strong style={{ fontSize: '0.96rem', display: 'block' }}>
                        {recipe.title}
                      </strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 3 }}>
                        {recipe.ingredients.length} ingredients
                        {recipe.prepMinutes ? ` · ${recipe.prepMinutes}m` : ''}
                        {recipe.servings ? ` · ${recipe.servings} srv` : ''}
                      </div>
                    </button>

                    <button
                      type="button"
                      className="btn-ghost"
                      style={{
                        padding: 4,
                        color: recipe.favorite ? '#e11d48' : 'var(--text-muted)',
                      }}
                      onClick={() => void onUpdate(recipe.id, { favorite: !recipe.favorite })}
                      title={recipe.favorite ? 'Remove from favorites' : 'Favorite recipe'}
                    >
                      <Heart size={15} fill={recipe.favorite ? 'currentColor' : 'none'} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <span className="badge badge-eco" style={{ fontSize: '0.68rem' }}>
                      {recipe.category}
                    </span>
                    {recipe.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="badge badge-neutral"
                        style={{ fontSize: '0.68rem' }}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>

                  <div className="splc-edge-footer">
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '3px 10px', fontSize: '0.73rem' }}
                      onClick={() => openReader(recipe)}
                    >
                      Open &amp; Cook
                    </button>
                    <div style={{ display: 'inline-flex', gap: 2 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: 4 }}
                        onClick={() => startEdit(recipe)}
                        title="Edit recipe"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-danger-ghost"
                        onClick={() => void onDelete(recipe.id)}
                        title="Delete recipe"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
