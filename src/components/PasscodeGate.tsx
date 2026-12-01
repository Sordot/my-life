import { useState } from 'react';
import { Leaf, Lock, Loader2 } from 'lucide-react';
import { api, setStoredPasscode } from '../api';

interface PasscodeGateProps {
  onUnlocked: () => void;
}

export function PasscodeGate({ onUnlocked }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState('');
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = passcode.trim();
    if (!clean) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.verifyPasscode(clean);
      setStoredPasscode(clean, remember);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect passcode.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="passcode-gate-wrap">
      <form className="glass-card passcode-card" onSubmit={(e) => void handleSubmit(e)}>
        <div className="passcode-orb" aria-hidden="true">
          <Leaf size={22} />
        </div>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 800 }}>My Life</h1>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: 4 }}>
            Enter your personal passcode to unlock your dashboard.
          </p>
        </div>

        <div className="field" style={{ width: '100%' }}>
          <label htmlFor="my-life-passcode-input">Passcode</label>
          <input
            id="my-life-passcode-input"
            type="password"
            className="input"
            placeholder="Enter passcode…"
            autoFocus
            autoComplete="current-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
          />
        </div>

        <label className="passcode-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <span>Keep unlocked on this device</span>
        </label>

        {error && (
          <div className="error-banner" role="alert" style={{ width: '100%' }}>
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: '100%', justifyContent: 'center' }}
          disabled={submitting || !passcode.trim()}
        >
          {submitting ? (
            <>
              <Loader2 size={15} className="spin" /> Unlocking…
            </>
          ) : (
            <>
              <Lock size={15} /> Unlock Dashboard
            </>
          )}
        </button>
      </form>
    </div>
  );
}
