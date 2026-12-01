import { RotateCcw, X } from 'lucide-react';

interface UndoToastProps {
  label: string;
  token: string;
  onUndo: (token: string) => void;
  onDismiss: () => void;
}

export function UndoToast({ label, token, onUndo, onDismiss }: UndoToastProps) {
  return (
    <div className="undo-toast glass-card" role="status" aria-live="polite">
      <div className="undo-toast-row">
        <span className="undo-toast-label">{label}</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ padding: '4px 11px', fontSize: '0.76rem' }}
            onClick={() => onUndo(token)}
          >
            <RotateCcw size={12} /> Undo
          </button>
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
      <div className="undo-progress-track">
        <div key={token} className="undo-progress-fill" />
      </div>
    </div>
  );
}
