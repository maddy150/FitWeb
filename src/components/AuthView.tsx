import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getFirebaseStatus } from '../services/firebase/client';

interface AuthViewProps {
  onBackToDashboard: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onBackToDashboard }) => {
  const {
    user,
    authReady,
    authBusy,
    authError,
    userBundle,
    clearAuthError,
    signInWithGoogle,
    loginWithEmail,
    registerWithEmail,
    logout,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const firebaseStatus = getFirebaseStatus();

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setValidationError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setValidationError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register') {
      if (!displayName.trim()) {
        setValidationError('Please enter your full name.');
        return;
      }
      await registerWithEmail(displayName.trim(), trimmedEmail, password);
    } else {
      await loginWithEmail(trimmedEmail, password);
    }
  };

  if (!authReady) {
    return (
      <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-8 text-sm text-[#94A3B8]">
        Checking Firebase authentication session...
      </div>
    );
  }

  if (user) {
    const profile = userBundle?.profile;
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#B8F135] inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Authenticated via Firebase</span>
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold text-[#F2F4F7]">
                {profile?.displayName ?? user.displayName ?? 'FitWeb Athlete'}
              </h2>
              <p className="mt-1 text-sm text-[#94A3B8]">{user.email}</p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onBackToDashboard}
                className="inline-flex items-center gap-2 rounded-lg border border-[#242933] bg-[#090A0C] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Go to Dashboard</span>
              </button>
              <button
                type="button"
                disabled={authBusy}
                onClick={logout}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1A1F28] px-4 py-2 text-xs font-semibold text-[#F2F4F7] hover:bg-[#242B37] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{authBusy ? 'Signing out...' : 'Sign Out'}</span>
              </button>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 divide-y divide-[#1E222A] border-y border-[#1E222A] md:grid-cols-3 md:divide-y-0 md:divide-x">
            <div className="py-4 md:pr-6">
              <p className="text-xs text-[#94A3B8]">Firebase Auth UID</p>
              <p className="mt-1 font-mono text-xs text-[#F2F4F7] break-all">{user.uid}</p>
            </div>
            <div className="py-4 md:px-6">
              <p className="text-xs text-[#94A3B8]">Firestore Project / Database</p>
              <p className="mt-1 font-mono text-xs text-[#F2F4F7] break-all">
                {firebaseStatus.projectId} · {firebaseStatus.databaseId}
              </p>
            </div>
            <div className="py-4 md:pl-6">
              <p className="text-xs text-[#94A3B8]">Saved Personal Records</p>
              <p className="mt-1 font-mono text-xs text-[#B8F135] tabular-nums">
                {(userBundle?.healthMetrics.length ?? 0)} Health · {(userBundle?.sleepRecords.length ?? 0)} Sleep ·{' '}
                {(userBundle?.workouts.length ?? 0)} Workouts · {(userBundle?.nutritionLogs.length ?? 0)} Nutrition
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-[#1E222A] bg-[#101216] p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#B8F135]">
                Firebase Authentication · Spark Free Tier
              </p>
              <h2 className="mt-1.5 font-display text-3xl font-bold text-[#F2F4F7]">
                {mode === 'login' ? 'Sign in to FitWeb' : 'Create your FitWeb account'}
              </h2>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[#1E222A] bg-[#090A0C] p-1 shrink-0">
              <button
                type="button"
                aria-pressed={mode === 'login'}
                onClick={() => {
                  setMode('login');
                  setValidationError(null);
                  clearAuthError();
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#1A1F28] text-[#B8F135]'
                    : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                aria-pressed={mode === 'register'}
                onClick={() => {
                  setMode('register');
                  setValidationError(null);
                  clearAuthError();
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#1A1F28] text-[#B8F135]'
                    : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                }`}
              >
                Register
              </button>
            </div>
          </div>

          {(validationError || authError) && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3.5 text-xs text-[#FCA5A5]"
            >
              {validationError ?? authError}
            </div>
          )}

          <div className="mt-6">
            <button
              type="button"
              disabled={authBusy}
              onClick={signInWithGoogle}
              className="w-full flex items-center justify-center gap-2.5 rounded-lg bg-[#B8F135] px-4 py-2.5 text-sm font-semibold text-[#090A0C] hover:bg-[#C9F75E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <span>{authBusy ? 'Connecting...' : 'Continue with Google'}</span>
            </button>
          </div>

          <div className="my-6 flex items-center gap-3 text-xs text-[#64748B]">
            <div className="h-px flex-1 bg-[#1E222A]" />
            <span>or use Email &amp; Password</span>
            <div className="h-px flex-1 bg-[#1E222A]" />
          </div>

          <form onSubmit={handleEmailSubmit} className="space-y-4" noValidate>
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-[#CBD5E1]"
                >
                  Full Name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2.5 text-sm text-[#F2F4F7] placeholder:text-[#475569] focus:border-[#B8F135] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#CBD5E1]">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2.5 text-sm text-[#F2F4F7] placeholder:text-[#475569] focus:border-[#B8F135] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#CBD5E1]">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="mt-1.5 w-full rounded-lg border border-[#242933] bg-[#090A0C] px-3.5 py-2.5 text-sm text-[#F2F4F7] placeholder:text-[#475569] focus:border-[#B8F135] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-lg border border-[#242933] bg-[#171B22] px-4 py-2.5 text-sm font-semibold text-[#F2F4F7] hover:border-[#B8F135] hover:text-[#B8F135] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {authBusy
                ? 'Authenticating...'
                : mode === 'login'
                ? 'Sign In with Email'
                : 'Create Account'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#1E222A] bg-[#101216] p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-semibold text-[#F2F4F7] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#B8F135]" aria-hidden="true" />
              <span>Multi-User Data Isolation</span>
            </h3>
            <p className="mt-2.5 text-xs leading-relaxed text-[#94A3B8]">
              Every authenticated user receives a dedicated document tree under{' '}
              <span className="font-mono text-[#CBD5E1]">/users/{'{uid}'}</span> enforced by
              deployed Firestore Security Rules.
            </p>
            <ul className="mt-5 space-y-2.5 text-xs text-[#CBD5E1]">
              <li className="flex items-start gap-2">
                <Lock className="h-3.5 w-3.5 text-[#B8F135] mt-0.5 shrink-0" aria-hidden="true" />
                <span>Only your authenticated Firebase UID can read or modify your records.</span>
              </li>
              <li className="flex items-start gap-2">
                <Lock className="h-3.5 w-3.5 text-[#B8F135] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  Demonstration Data Mode remains strictly separated from real personal logs.
                </span>
              </li>
            </ul>
          </div>

          <div className="mt-6 pt-4 border-t border-[#1A1D24]">
            <p className="text-[11px] text-[#64748B]">
              Project: <span className="font-mono text-[#94A3B8]">{firebaseStatus.projectId}</span>
            </p>
            <button
              type="button"
              onClick={onBackToDashboard}
              className="mt-3 text-xs font-medium text-[#B8F135] hover:underline cursor-pointer"
            >
              Continue exploring Demonstration Mode →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
