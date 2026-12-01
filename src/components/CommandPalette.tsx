import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Calendar,
  CheckSquare,
  ChefHat,
  CreditCard,
  GitBranch,
  LayoutGrid,
  Plus,
  Search,
  ShoppingBasket,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import type { DashboardSnapshot, ModuleTarget } from '../../shared/types';
import type { ActiveTab } from './TopBar';

interface CommandPaletteProps {
  open: boolean;
  data: DashboardSnapshot | null;
  onClose: () => void;
  onSelectTab: (tab: ActiveTab) => void;
  onNavigateModule: (target: ModuleTarget) => void;
  onOpenStockResearch: (symbol: string) => void;
  onQuickAddTodo: (title: string) => Promise<void>;
  onQuickAddGrocery: (storeId: string, name: string) => Promise<void>;
  onQuickAddEvent: (payload: { title: string; date: string; startTime?: string }) => Promise<void>;
  onQuickAddShelf: (payload: { title: string; url?: string }) => Promise<void>;
}

interface PaletteResult {
  id: string;
  group: string;
  label: string;
  sub?: string;
  icon: typeof Search;
  action: () => void | Promise<void>;
}

function getTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function parseSimpleTime(raw: string): { cleanTitle: string; startTime?: string } {
  // Match "4pm", "4:30pm", "16:00", "9am" at end or inside string
  const m12 = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(raw);
  if (m12) {
    let h = Number(m12[1]);
    const min = Number(m12[2] ?? '0');
    const ap = m12[3].toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    const clean = raw.replace(m12[0], '').replace(/\s+(?:at|@)\s*$/i, '').replace(/\s+/g, ' ').trim();
    return {
      cleanTitle: clean || raw.trim(),
      startTime: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    };
  }
  const m24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(raw);
  if (m24) {
    const clean = raw.replace(m24[0], '').replace(/\s+(?:at|@)\s*$/i, '').replace(/\s+/g, ' ').trim();
    return {
      cleanTitle: clean || raw.trim(),
      startTime: `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`,
    };
  }
  return { cleanTitle: raw.trim() };
}

export function CommandPalette({
  open,
  data,
  onClose,
  onSelectTab,
  onNavigateModule,
  onOpenStockResearch,
  onQuickAddTodo,
  onQuickAddGrocery,
  onQuickAddEvent,
  onQuickAddShelf,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const firstStore = data?.groceryStores[0];

  const results = useMemo<PaletteResult[]>(() => {
    const q = query.trim();
    const lower = q.toLowerCase();
    const list: PaletteResult[] = [];

    // 1. Explicit quick-capture prefixes (todo:, groc:, event:, stock:, shelf:)
    const prefixMatch = /^(todo|t|groc|g|event|e|stock|s|shelf|link):\s*(.+)$/i.exec(q);
    if (prefixMatch) {
      const cmd = prefixMatch[1].toLowerCase();
      const body = prefixMatch[2].trim();

      if (cmd === 'todo' || cmd === 't') {
        list.push({
          id: 'cap_todo',
          group: 'Quick Capture',
          label: `Add To-Do: "${body}"`,
          sub: 'Saves straight to Life → To-Do',
          icon: CheckSquare,
          action: async () => {
            await onQuickAddTodo(body);
            onClose();
          },
        });
      } else if ((cmd === 'groc' || cmd === 'g') && firstStore) {
        list.push({
          id: 'cap_groc',
          group: 'Quick Capture',
          label: `Add "${body}" to ${firstStore.name}`,
          sub: 'Saves straight to Kitchen → Groceries',
          icon: ShoppingBasket,
          action: async () => {
            await onQuickAddGrocery(firstStore.id, body);
            onClose();
          },
        });
      } else if (cmd === 'event' || cmd === 'e') {
        const parsed = parseSimpleTime(body);
        list.push({
          id: 'cap_event',
          group: 'Quick Capture',
          label: `Schedule Today: "${parsed.cleanTitle}"`,
          sub: parsed.startTime ? `Today at ${parsed.startTime}` : 'Today (All day)',
          icon: Calendar,
          action: async () => {
            await onQuickAddEvent({
              title: parsed.cleanTitle,
              date: getTodayStr(),
              startTime: parsed.startTime,
            });
            onClose();
          },
        });
      } else if (cmd === 'stock' || cmd === 's') {
        const sym = body.toUpperCase().replace(/[^A-Z0-9.-]/g, '');
        if (sym) {
          list.push({
            id: 'cap_stock',
            group: 'SPLC Research',
            label: `Research ${sym} Supply Chain & 10-K`,
            sub: 'Opens Finance → Stocks → Research',
            icon: GitBranch,
            action: () => {
              onOpenStockResearch(sym);
              onClose();
            },
          });
        }
      } else if (cmd === 'shelf' || cmd === 'link') {
        const isUrl = /^https?:\/\//i.test(body);
        list.push({
          id: 'cap_shelf',
          group: 'Quick Capture',
          label: `Save to Shelf: "${body}"`,
          sub: 'Saves to Shelf queue',
          icon: Bookmark,
          action: async () => {
            await onQuickAddShelf({ title: body, url: isUrl ? body : undefined });
            onClose();
          },
        });
      }
      return list;
    }

    // 2. Module navigation shortcuts
    const navShortcuts: Array<{
      id: string;
      label: string;
      sub: string;
      keywords: string;
      icon: typeof Search;
      go: () => void;
    }> = [
      {
        id: 'nav_overview',
        label: 'Overview — Activity Feed & Week',
        sub: 'Home dashboard',
        keywords: 'overview home feed week activity',
        icon: LayoutGrid,
        go: () => onSelectTab('overview'),
      },
      {
        id: 'nav_agenda',
        label: 'Agenda & Calendar',
        sub: 'Schedule, ICS feeds & overlays',
        keywords: 'agenda calendar schedule events ics',
        icon: Calendar,
        go: () => onNavigateModule('agenda'),
      },
      {
        id: 'nav_stocks',
        label: 'Stocks & Watchlist',
        sub: 'Finance → Portfolio & SPLC Research',
        keywords: 'stocks portfolio watchlist finance tickers',
        icon: TrendingUp,
        go: () => onNavigateModule('stocks'),
      },
      {
        id: 'nav_bills',
        label: 'Bills & Subscriptions',
        sub: 'Finance → Cash-flow & utility history',
        keywords: 'bills subscriptions utilities budget',
        icon: CreditCard,
        go: () => onNavigateModule('subscriptions'),
      },
      {
        id: 'nav_todos',
        label: 'To-Do List',
        sub: 'Life → Tasks & recurring routines',
        keywords: 'todo tasks checklist routines',
        icon: CheckSquare,
        go: () => onNavigateModule('todos'),
      },
      {
        id: 'nav_upkeep',
        label: 'Home & Vehicle Upkeep',
        sub: 'Life → Maintenance & renewals',
        keywords: 'upkeep maintenance car home oil filter',
        icon: Wrench,
        go: () => onNavigateModule('upkeep'),
      },
      {
        id: 'nav_groceries',
        label: 'Grocery Lists',
        sub: 'Kitchen → Multi-store lists',
        keywords: 'groceries shopping store kitchen',
        icon: ShoppingBasket,
        go: () => onNavigateModule('groceries'),
      },
      {
        id: 'nav_recipes',
        label: 'Recipe Box',
        sub: 'Kitchen → Recipes, scaler & Cook Mode',
        keywords: 'recipes cook food dinner kitchen',
        icon: ChefHat,
        go: () => onNavigateModule('recipes'),
      },
      {
        id: 'nav_shelf',
        label: 'Shelf — Quick Links & Watchlist',
        sub: 'Bookmarks, articles, books & movies',
        keywords: 'shelf links bookmarks reading movies books watchlist',
        icon: Bookmark,
        go: () => onNavigateModule('shelf'),
      },
    ];

    for (const nav of navShortcuts) {
      if (!lower || nav.label.toLowerCase().includes(lower) || nav.keywords.includes(lower)) {
        list.push({
          id: nav.id,
          group: 'Jump to Module',
          label: nav.label,
          sub: nav.sub,
          icon: nav.icon,
          action: () => {
            nav.go();
            onClose();
          },
        });
      }
    }

    // 3. Search across live personal data when user types >= 1 char
    if (data && lower.length >= 1) {
      for (const s of data.stocks) {
        if (s.symbol.toLowerCase().includes(lower) || s.name.toLowerCase().includes(lower)) {
          list.push({
            id: `res_stk_${s.id}`,
            group: 'Stocks & Research',
            label: `${s.symbol} — ${s.name}`,
            sub: 'Open SPLC Research & 10-K Scanner',
            icon: GitBranch,
            action: () => {
              onOpenStockResearch(s.symbol);
              onClose();
            },
          });
        }
      }

      for (const b of data.subscriptions) {
        if (b.name.toLowerCase().includes(lower) || b.category.toLowerCase().includes(lower)) {
          list.push({
            id: `res_sub_${b.id}`,
            group: 'Bills & Subs',
            label: b.name,
            sub: `${b.category} · ${b.kind}`,
            icon: CreditCard,
            action: () => {
              onNavigateModule('subscriptions');
              onClose();
            },
          });
        }
      }

      for (const t of data.todos) {
        if (t.title.toLowerCase().includes(lower)) {
          list.push({
            id: `res_todo_${t.id}`,
            group: 'To-Do List',
            label: t.title,
            sub: t.completed ? 'Completed' : t.dueDate ? `Due ${t.dueDate}` : 'Active task',
            icon: CheckSquare,
            action: () => {
              onNavigateModule('todos');
              onClose();
            },
          });
        }
      }

      for (const u of data.upkeepItems) {
        if (u.name.toLowerCase().includes(lower) || u.category.toLowerCase().includes(lower)) {
          list.push({
            id: `res_upk_${u.id}`,
            group: 'Upkeep',
            label: u.name,
            sub: u.nextDueDate ? `${u.category} · Due ${u.nextDueDate}` : u.category,
            icon: Wrench,
            action: () => {
              onNavigateModule('upkeep');
              onClose();
            },
          });
        }
      }

      for (const r of data.recipes) {
        if (
          r.title.toLowerCase().includes(lower) ||
          r.ingredients.some((i) => i.name.toLowerCase().includes(lower))
        ) {
          list.push({
            id: `res_rec_${r.id}`,
            group: 'Recipe Box',
            label: r.title,
            sub: `${r.category} · ${r.ingredients.length} ingredients`,
            icon: ChefHat,
            action: () => {
              onNavigateModule('recipes');
              onClose();
            },
          });
        }
      }

      for (const store of data.groceryStores) {
        for (const item of store.items) {
          if (item.name.toLowerCase().includes(lower)) {
            list.push({
              id: `res_groc_${item.id}`,
              group: 'Groceries',
              label: item.name,
              sub: `${store.name}${item.quantity ? ` · ${item.quantity}` : ''}`,
              icon: ShoppingBasket,
              action: () => {
                onNavigateModule('groceries');
                onClose();
              },
            });
          }
        }
      }

      for (const sh of data.shelfItems) {
        if (
          sh.title.toLowerCase().includes(lower) ||
          (sh.url ?? '').toLowerCase().includes(lower)
        ) {
          list.push({
            id: `res_sh_${sh.id}`,
            group: 'Shelf',
            label: sh.title,
            sub: sh.url ? sh.url : sh.kind,
            icon: Bookmark,
            action: () => {
              if (sh.url) window.open(sh.url, '_blank', 'noopener,noreferrer');
              else onNavigateModule('shelf');
              onClose();
            },
          });
        }
      }

      for (const ev of data.agendaEvents) {
        if (ev.title.toLowerCase().includes(lower)) {
          list.push({
            id: `res_ev_${ev.id}`,
            group: 'Agenda',
            label: ev.title,
            sub: `${ev.date}${ev.startTime ? ` · ${ev.startTime}` : ' · All day'}`,
            icon: Calendar,
            action: () => {
              onNavigateModule('agenda');
              onClose();
            },
          });
        }
      }

      // 4. Always offer 1-click Quick-Capture actions for any freeform query
      list.push({
        id: 'quick_todo_fallback',
        group: 'Quick Capture',
        label: `Add "${q}" to To-Do List`,
        sub: 'Create task right now',
        icon: Plus,
        action: async () => {
          await onQuickAddTodo(q);
          onClose();
        },
      });

      if (firstStore) {
        list.push({
          id: 'quick_groc_fallback',
          group: 'Quick Capture',
          label: `Add "${q}" to ${firstStore.name}`,
          sub: 'Add grocery item right now',
          icon: ShoppingBasket,
          action: async () => {
            await onQuickAddGrocery(firstStore.id, q);
            onClose();
          },
        });
      }

      if (/^[A-Z]{1,5}$/i.test(q)) {
        const sym = q.toUpperCase();
        list.push({
          id: 'quick_stock_research',
          group: 'SPLC Research',
          label: `Research ${sym} Supply Chain & 10-K`,
          sub: 'Look up ticker in SEC EDGAR + Yahoo Finance',
          icon: GitBranch,
          action: () => {
            onOpenStockResearch(sym);
            onClose();
          },
        });
      }
    }

    return list.slice(0, 12);
  }, [
    query,
    data,
    firstStore,
    onClose,
    onSelectTab,
    onNavigateModule,
    onOpenStockResearch,
    onQuickAddTodo,
    onQuickAddGrocery,
    onQuickAddEvent,
    onQuickAddShelf,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const executeResult = async (res: PaletteResult | undefined) => {
    if (!res || running) return;
    setRunning(true);
    try {
      await res.action();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="glass-card command-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Global search and quick capture"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="command-input-bar">
          <Search size={17} style={{ color: 'var(--accent-aqua)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            className="command-input"
            placeholder="Search anything or capture (todo:, groc:, event:, stock:)…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void executeResult(results[activeIdx]);
              }
            }}
          />
          <button
            type="button"
            className="btn-danger-ghost"
            onClick={onClose}
            aria-label="Close command palette"
          >
            <X size={16} />
          </button>
        </div>

        {/* Quick Prefix Hints */}
        <div className="command-hints">
          {[
            { prefix: 'todo: ', label: '+ Task' },
            { prefix: 'groc: ', label: '+ Grocery' },
            { prefix: 'event: ', label: '+ Event' },
            { prefix: 'stock: ', label: 'Research Ticker' },
          ].map((h) => (
            <button
              key={h.prefix}
              type="button"
              className="filter-chip"
              style={{ padding: '3px 9px', fontSize: '0.72rem' }}
              onClick={() => {
                setQuery(h.prefix);
                inputRef.current?.focus();
              }}
            >
              {h.label}
            </button>
          ))}
        </div>

        <div className="command-results">
          {results.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Type to search across all modules or capture a quick item.
            </div>
          ) : (
            results.map((res, idx) => {
              const Icon = res.icon;
              const isActive = idx === activeIdx;
              return (
                <button
                  key={res.id}
                  type="button"
                  className={`command-row ${isActive ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => void executeResult(res)}
                  disabled={running}
                >
                  <span className="command-row-icon">
                    <Icon size={15} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <span className="command-row-title">{res.label}</span>
                    {res.sub && <span className="command-row-sub">{res.sub}</span>}
                  </span>
                  <span className="badge badge-neutral" style={{ fontSize: '0.67rem' }}>
                    {res.group}
                  </span>
                  <ArrowRight size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                </button>
              );
            })
          )}
        </div>

        <div className="command-footer">
          <span>↑↓ Navigate · Enter Select · Esc Close</span>
          <span>Shortcuts: Ctrl+K · 1–6 Tabs</span>
        </div>
      </div>
    </div>
  );
}
