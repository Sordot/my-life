import { useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Plus,
  Repeat,
  Star,
  Trash2,
} from 'lucide-react';
import type { TodoItem, TodoPriority, TodoRecurrence } from '../../shared/types';
import { getDueDateMeta } from '../utils/format';

interface TodoModuleProps {
  todos: TodoItem[];
  compact?: boolean;
  onOpenFull?: () => void;
  onAdd: (payload: {
    title: string;
    dueDate?: string;
    priority?: TodoPriority;
    recurrence?: TodoRecurrence;
  }) => Promise<void>;
  onUpdate: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onSnooze: (id: string, days: number) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClearCompleted: () => Promise<void>;
}

const RECURRENCE_LABELS: Record<TodoRecurrence, string> = {
  none: 'One-time',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
};

export function TodoModule({
  todos,
  compact = false,
  onOpenFull,
  onAdd,
  onUpdate,
  onSnooze,
  onDelete,
  onClearCompleted,
}: TodoModuleProps) {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('normal');
  const [recurrence, setRecurrence] = useState<TodoRecurrence>('none');
  const [filter, setFilter] = useState<'active' | 'all' | 'completed'>('all');
  const [submitting, setSubmitting] = useState(false);
  const [recurNotice, setRecurNotice] = useState<string | null>(null);

  const activeTodos = todos.filter((t) => !t.completed);
  const completedTodos = todos.filter((t) => t.completed);

  const sortTodos = (list: TodoItem[]) =>
    [...list].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      const aHigh = a.priority === 'high' ? 1 : 0;
      const bHigh = b.priority === 'high' ? 1 : 0;
      if (aHigh !== bHigh) return bHigh - aHigh;
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const filtered = sortTodos(
    filter === 'active'
      ? activeTodos
      : filter === 'completed'
        ? completedTodos
        : todos
  );

  const displayed = compact ? filtered.slice(0, 6) : filtered;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      await onAdd({
        title: title.trim(),
        dueDate: dueDate || undefined,
        priority,
        recurrence,
      });
      setTitle('');
      setDueDate('');
      setPriority('normal');
      setRecurrence('none');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleComplete = async (todo: TodoItem) => {
    const isRecurring = todo.recurrence && todo.recurrence !== 'none';
    await onUpdate(todo.id, { completed: !todo.completed });
    if (!todo.completed && isRecurring) {
      setRecurNotice(
        `Completed "${todo.title}" — scheduled next ${RECURRENCE_LABELS[todo.recurrence!].toLowerCase()} occurrence.`
      );
      window.setTimeout(() => setRecurNotice(null), 4000);
    }
  };

  return (
    <section className="glass-card module-card">
      <div className="section-header">
        <div className="section-title-group">
          <div className="section-icon">
            <CheckSquare size={18} />
          </div>
          <div>
            <h2 className="section-title">To-Do List</h2>
            <div className="section-subtitle">
              {activeTodos.length} remaining · {completedTodos.length} completed
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {completedTodos.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void onClearCompleted()}
            >
              Clear done
            </button>
          )}
          {compact && onOpenFull && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenFull}>
              Expand <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Quick Add with Priority & Recurrence */}
      <form className="quick-add-row" onSubmit={handleAdd}>
        <input
          className="input grow"
          placeholder="Add a task…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          className="input"
          type="date"
          style={{ width: 146 }}
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          title="Optional due date"
          aria-label="Optional due date"
        />
        <select
          className="select"
          style={{ width: 126 }}
          value={recurrence}
          onChange={(e) => setRecurrence(e.target.value as TodoRecurrence)}
          title="Repeat cadence"
          aria-label="Repeat cadence"
        >
          <option value="none">One-time</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="quarterly">Quarterly</option>
        </select>
        <button
          type="button"
          className={`btn btn-icon ${priority === 'high' ? 'star-btn-active' : ''}`}
          onClick={() => setPriority((p) => (p === 'high' ? 'normal' : 'high'))}
          title={priority === 'high' ? 'High priority enabled' : 'Mark high priority'}
          aria-label="Toggle high priority"
        >
          <Star size={15} fill={priority === 'high' ? 'currentColor' : 'none'} />
        </button>
        <button type="submit" className="btn btn-primary" disabled={submitting || !title.trim()}>
          <Plus size={15} />
          Add
        </button>
      </form>

      {recurNotice && (
        <div className="recur-toast" role="status">
          <Repeat size={14} style={{ color: 'var(--accent)' }} />
          <span>{recurNotice}</span>
        </div>
      )}

      {/* Filters (full view) */}
      {!compact && (
        <div className="filter-row">
          {(
            [
              { id: 'all', label: `All (${todos.length})` },
              { id: 'active', label: `Active (${activeTodos.length})` },
              { id: 'completed', label: `Completed (${completedTodos.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`filter-chip ${filter === f.id ? 'active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Task List */}
      {displayed.length === 0 ? (
        <div className="empty-calm">
          <CheckSquare size={22} style={{ color: 'var(--accent)' }} />
          <div>Nothing on your list right now. Add a task above whenever something comes up.</div>
        </div>
      ) : (
        <div className="item-list">
          {displayed.map((todo) => {
            const isHigh = todo.priority === 'high';
            const isRecurring = todo.recurrence && todo.recurrence !== 'none';
            const dueMeta = !todo.completed ? getDueDateMeta(todo.dueDate) : null;
            const badgeTone =
              dueMeta?.tone === 'urgent'
                ? 'badge-urgent'
                : dueMeta?.tone === 'attention'
                  ? 'badge-attention'
                  : dueMeta?.tone === 'info'
                    ? 'badge-aqua'
                    : 'badge-neutral';

            return (
              <div
                key={todo.id}
                className={`item-row todo-item-row ${todo.completed ? 'completed' : ''} ${
                  isHigh && !todo.completed ? 'priority-high' : ''
                }`}
              >
                <div className="todo-row-primary">
                  <button
                    type="button"
                    className={`check-btn ${todo.completed ? 'checked' : ''}`}
                    onClick={() => void handleToggleComplete(todo)}
                    aria-label={
                      isRecurring
                        ? 'Complete and schedule next occurrence'
                        : todo.completed
                          ? 'Mark incomplete'
                          : 'Mark complete'
                    }
                    title={
                      isRecurring
                        ? 'Check off to advance to next scheduled occurrence'
                        : undefined
                    }
                  >
                    <Check size={13} strokeWidth={3} />
                  </button>

                  <button
                    type="button"
                    className={`star-inline-btn ${isHigh ? 'active' : ''}`}
                    onClick={() =>
                      void onUpdate(todo.id, { priority: isHigh ? 'normal' : 'high' })
                    }
                    title={isHigh ? 'Remove high priority' : 'Star as high priority'}
                    aria-label="Toggle task priority"
                  >
                    <Star size={14} fill={isHigh ? 'currentColor' : 'none'} />
                  </button>

                  <div className="item-main">
                    <span className="item-title">{todo.title}</span>
                  </div>

                  <button
                    type="button"
                    className="btn-danger-ghost todo-delete-mobile"
                    onClick={() => void onDelete(todo.id)}
                    title="Delete task"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="todo-row-controls">
                  {isRecurring && (
                    <span className="badge badge-eco" style={{ fontSize: '0.7rem' }}>
                      <Repeat size={10} />
                      {RECURRENCE_LABELS[todo.recurrence!]}
                    </span>
                  )}

                  {dueMeta && (
                    <span className={`badge ${badgeTone}`}>
                      <Calendar size={11} />
                      {dueMeta.label}
                    </span>
                  )}

                  {!compact && !todo.completed && (
                    <>
                      <div className="snooze-group">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '3px 7px', fontSize: '0.72rem' }}
                          onClick={() => void onSnooze(todo.id, 1)}
                          title="Snooze to tomorrow"
                        >
                          <Clock size={11} /> +1d
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '3px 7px', fontSize: '0.72rem' }}
                          onClick={() => void onSnooze(todo.id, 7)}
                          title="Snooze +1 week"
                        >
                          +1w
                        </button>
                      </div>
                      <input
                        type="date"
                        className="input todo-inline-date"
                        value={todo.dueDate ?? ''}
                        onChange={(e) =>
                          void onUpdate(todo.id, { dueDate: e.target.value || null })
                        }
                        title="Change due date"
                        aria-label="Change due date"
                      />
                    </>
                  )}

                  <button
                    type="button"
                    className="btn-danger-ghost todo-delete-desktop"
                    onClick={() => void onDelete(todo.id)}
                    title="Delete task"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {compact && filtered.length > displayed.length && onOpenFull && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={onOpenFull}
        >
          View all {filtered.length} tasks <ArrowUpRight size={13} />
        </button>
      )}
    </section>
  );
}
