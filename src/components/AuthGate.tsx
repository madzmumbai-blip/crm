import { BarChart3, Lock, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiRequest, ApiError, setAuthToken } from '../lib/api';
import type { AuthBootstrapStatus, UserRecord } from '../types/crm';

interface AuthGateProps {
  bootstrap: AuthBootstrapStatus;
  onAuthenticated: (user: UserRecord) => void;
}

export function AuthGate({ bootstrap, onAuthenticated }: AuthGateProps) {
  const initialMode = !bootstrap.adminClaimed ? 'claim' : 'login';
  const [mode, setMode] = useState<'login' | 'claim'>(initialMode);
  const [email, setEmail] = useState(
    !bootstrap.adminClaimed ? bootstrap.adminEmail : ''
  );
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isFirstAdminSetup = !bootstrap.adminClaimed && mode === 'claim';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === 'claim' ? '/api/auth/claim-account' : '/api/auth/login';
      const payload =
        mode === 'claim'
          ? { email: email.trim(), password, name: name.trim() || undefined }
          : { email: email.trim(), password };
      const res = await apiRequest<{ token: string; user: UserRecord }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.needsActivation) {
          setMode('claim');
        }
        setError(err.message);
      } else {
        setError('Unable to sign in. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-light-surface-container-low flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-light-surface border border-light-outline-variant rounded-md p-5 sm:p-8 flex flex-col gap-6">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-[8px] bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col">
            <span className="font-headline text-[18px] leading-[22px] font-semibold text-light-on-surface">
              Meridian CRM
            </span>
            <span className="font-body text-[12px] leading-[16px] text-light-on-surface-variant">
              INR · Asia/Kolkata (IST)
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            {isFirstAdminSetup
              ? 'Set up Admin account'
              : mode === 'claim'
              ? 'Activate approved account'
              : 'Sign in to workspace'}
          </h1>
          <p className="font-body text-[14px] leading-[20px] text-light-on-surface-variant">
            {isFirstAdminSetup
              ? `Create a password for the first Admin account (${bootstrap.adminEmail}).`
              : mode === 'claim'
              ? 'Enter your Admin-approved email to set your password and enter.'
              : 'Only emails approved by an Admin can access Meridian CRM.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-light-surface-container-low border border-light-outline-variant rounded-[8px]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 py-1.5 px-3 rounded-[6px] font-body text-[13px] font-semibold transition-colors whitespace-nowrap ${
              mode === 'login'
                ? 'bg-light-surface text-light-on-surface border border-light-outline-variant'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('claim');
              setError(null);
            }}
            className={`flex-1 py-1.5 px-3 rounded-[6px] font-body text-[13px] font-semibold transition-colors whitespace-nowrap ${
              mode === 'claim'
                ? 'bg-light-surface text-light-on-surface border border-light-outline-variant'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            {isFirstAdminSetup ? 'First Admin Setup' : 'Activate Account'}
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px] leading-[18px]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === 'claim' && (
            <label className="flex flex-col gap-1.5">
              <span className="font-body text-[13px] font-semibold text-light-on-surface">
                Full name
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rohan Kulkarni"
                className="w-full px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface">
              Work email
            </span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.in"
              className="w-full px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface">
              {mode === 'claim' ? 'Create password (min. 8 characters)' : 'Password'}
            </span>
            <input
              type="password"
              required
              minLength={mode === 'claim' ? 8 : 1}
              autoComplete={mode === 'claim' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 transition-colors"
          >
            {mode === 'claim' ? (
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Lock className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? 'Please wait...'
                : isFirstAdminSetup
                ? 'Create Admin & Enter'
                : mode === 'claim'
                ? 'Activate & Enter'
                : 'Sign In'}
            </span>
          </button>
        </form>

        <div className="pt-4 border-t border-light-outline-variant flex items-start justify-between gap-3 text-[12px] leading-[16px] text-light-on-surface-variant">
          <span>
            Role access is enforced on the server: Admin, Manager, and Sales.
          </span>
        </div>
      </div>
    </div>
  );
}
