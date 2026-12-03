import { AlertCircle, CheckCircle2, RotateCcw, X } from 'lucide-react';

export type FloatingToast =
  | { kind: 'undo'; id: string; label: string; token: string }
  | { kind: 'success'; id: string; label: string }
  | { kind: 'error'; id: string; label: string };

interface UndoToastProps {
  toast: FloatingToast;
  onUndo: (token: string) => void;
  onDismiss: () => void;
}

export function UndoToast({ toast, onUndo, onDismiss }: UndoToastProps) {
  const isError = toast.kind === 'error';
  const isSuccess = toast.kind === 'success';

  return (
    <div
      className={`undo-toast glass-card ${isError ? 'toast-error' : isSuccess ? 'toast-success' : ''}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
    >
      <div className="undo-toast-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
          {isError && (
            <AlertCircle size={16} style={{ color: 'var(--negative)', flexShrink: 0 }} />
          )}
          {isSuccess && (
            <CheckCircle2 size={16} style={{ color: 'var(--positive)', flexShrink: 0 }} />
          )}
          <span className="undo-toast-label">{toast.label}</span>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {toast.kind === 'undo' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ padding: '4px 11px', fontSize: '0.76rem' }}
              onClick={() => onUndo(toast.token)}
            >
              <RotateCcw size={12} /> Undo
            </button>
          )}
          <button
            type="button"
            className="btn-danger-ghost"
            onClick={onDismiss}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {toast.kind === 'undo' && (
        <div className="undo-progress-track">
          <div key={toast.token} className="undo-progress-fill" />
        </div>
      )}
    </div>
  );
}
