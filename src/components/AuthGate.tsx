import { BarChart3, Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { UserRecord } from '../types/crm';

export interface AuthStatusResponse {
  configured: boolean;
  apiKeyConfigured: boolean;
  currency: string;
  timezone: string;
}

interface AuthGateProps {
  status: AuthStatusResponse;
  onAuthenticated: (user: UserRecord) => void;
}

export function AuthGate({ status, onAuthenticated }: AuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) {
      setError('Enter the workspace passcode.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: UserRecord }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setAuthToken(res.token);
      setPasscode('');
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-light-surface-container-low flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-light-surface border border-light-outline-variant rounded-md p-6 sm:p-8 shadow-sm flex flex-col gap-6">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-[8px] bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col">
            <h1 className="font-headline text-[20px] leading-[28px] font-semibold text-light-on-surface">
              Meridian CRM
            </h1>
            <span className="font-body text-[12px] text-light-on-surface-variant">
              Server-verified workspace login · INR · IST
            </span>
          </div>
        </div>

        {!status.configured && (
          <div
            role="alert"
            className="p-3.5 rounded-[8px] bg-warning-container text-on-warning-container font-body text-[13px] leading-relaxed"
          >
            <strong className="font-semibold block mb-1">Admin setup required</strong>
            Set <code className="font-mono text-[12px]">ADMIN_PASSCODE</code> in your Netlify Environment Variables and redeploy to enable sign-in.{' '}
            <code className="font-mono text-[12px]">SESSION_SECRET</code> and{' '}
            <code className="font-mono text-[12px]">LEADS_API_KEY</code> are generated and stored automatically if not provided.
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-light-on-surface-variant" aria-hidden="true" />
              <span>Admin passcode</span>
            </span>
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter passcode"
              className="w-full px-3.5 py-2.5 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !status.configured}
            className="w-full py-2.5 px-4 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50 transition-colors"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <p className="font-body text-[12px] text-light-on-surface-variant text-center">
          Protected with server-side passcode verification and signed session tokens.
        </p>
      </div>
    </div>
  );
}
