'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  User,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  Building2,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { GearTrackLogo } from '@/components/layout/GearTrackLogo';
import { LoadingWaveIcon } from '@/components/layout/PageLoadingIndicator';

interface PreLoginFormProps {
  companySlug?: string;
  companyName?: string;
  description?: string;
}

export function PreLoginForm({ companySlug, companyName, description }: PreLoginFormProps = {}) {
  const { user, isLoading, loginWithEmail } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isLoading || !user?.companySlug) return;
    const next = new URLSearchParams(window.location.search).get('next');
    const slug = user.companySlug;
    const prefix = `/${encodeURIComponent(slug)}/`;
    const safeNext =
      Boolean(next) &&
      next!.startsWith(prefix) &&
      !next!.includes('\\') &&
      !/[\r\n]/.test(next!);
    window.location.replace(safeNext && next ? next : `${prefix}dashboard`);
  }, [isLoading, user]);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPending(true);
    try {
      const user = await loginWithEmail(identifier, password, companySlug);
      const next = new URLSearchParams(window.location.search).get('next');
      const slug = user.companySlug || companySlug || 'esstee';
      const prefix = `/${encodeURIComponent(slug)}/`;
      const safeNext =
        Boolean(next) &&
        next!.startsWith(prefix) &&
        !next!.includes('\\') &&
        !/[\r\n]/.test(next!);
      window.location.assign(safeNext && next ? next : `${prefix}dashboard`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign in. Please try again.');
      setPending(false);
    }
  }

  return (
    <main className="login-page min-h-screen bg-slate-100 text-slate-800 grid grid-cols-1 lg:grid-cols-2">
      {/* ─── LEFT STORY PANEL (desktop only, hidden on mobile/APK) ───────── */}
      <section className="login-story hidden lg:flex bg-slate-900 text-white p-8 sm:p-12 lg:p-14 flex-col justify-between gap-10 relative overflow-hidden">
        <div className="space-y-8 relative z-10">
          {/* Brand Mark */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="bg-white/95 rounded-xl p-1 shadow-xs inline-flex items-center justify-center">
                <GearTrackLogo size={28} />
              </div>
              <span className="text-xl font-extrabold tracking-tight text-white">GEAR TRACK</span>
            </div>

            {companyName && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200">
                <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>{companyName}</span>
              </span>
            )}
          </div>

          {/* Eyebrow + Headline */}
          <div className="space-y-3 max-w-md">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-400">
              YOUR PLANT. CONNECTED.
            </p>
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white leading-tight">
              One sign-in. Your workspace.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              {description ||
                'Real-time floor breakdown dispatch, preventive maintenance (PPM) schedules, and spare parts tracking built for garment manufacturing.'}
            </p>
          </div>

          {/* Animated 3-Machine Plant Illustration */}
          <div className="plant-illustration grid grid-cols-3 gap-3 max-w-md">
            {[
              { code: 'MC-SNLS', label: 'Lockstitch', state: 'RUNNING', tone: 'bg-emerald-500' },
              { code: 'MC-OL04', label: 'Overlock', state: 'PPM DUE', tone: 'bg-amber-400' },
              { code: 'MC-FL02', label: 'Flatlock', state: 'REPAIR', tone: 'bg-rose-500' },
            ].map((unit, idx) => (
              <div
                key={unit.code}
                className="rounded-2xl bg-slate-800/90 border border-slate-700/90 p-3.5 space-y-2.5 animate-pulse"
                style={{ animationDelay: `${idx * 220}ms`, animationDuration: '2.6s' }}
              >
                <div className="flex items-center justify-between">
                  <span className={`w-2 h-2 rounded-full ${unit.tone}`} />
                  <span className="text-[9px] font-mono font-bold text-slate-400">
                    {unit.state}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs font-mono font-bold text-white">{unit.code}</div>
                  <div className="text-[11px] text-slate-400">{unit.label}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 3-Step Feature Strip + Footer */}
        <div className="space-y-6 relative z-10">
          <div className="grid grid-cols-3 gap-3 max-w-md pt-6 border-t border-slate-800">
            <div>
              <div className="text-[10px] font-mono font-bold text-emerald-400">01</div>
              <div className="text-xs font-bold text-white mt-0.5">Sign in</div>
              <div className="text-[11px] text-slate-400">Email or ID</div>
            </div>
            <div>
              <div className="text-[10px] font-mono font-bold text-emerald-400">02</div>
              <div className="text-xs font-bold text-white mt-0.5">Your company</div>
              <div className="text-[11px] text-slate-400">Unit &amp; role scope</div>
            </div>
            <div>
              <div className="text-[10px] font-mono font-bold text-emerald-400">03</div>
              <div className="text-xs font-bold text-white mt-0.5">Get to work</div>
              <div className="text-[11px] text-slate-400">Live floor jobs</div>
            </div>
          </div>

          <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">
            BUILT FOR THE FACTORY FLOOR
          </div>
        </div>
      </section>

      {/* ─── RIGHT FORM PANEL (login-form-side) ─────────────────────────── */}
      <section className="login-form-side min-h-screen lg:min-h-0 flex flex-col items-center justify-center p-5 sm:p-10 bg-slate-100">
        {/* Compact Mobile / APK Brand Header */}
        <div className="lg:hidden w-full max-w-md flex items-center justify-between gap-3 mb-5 px-1">
          <div className="flex items-center gap-2.5">
            <div className="bg-white rounded-xl p-1.5 border border-slate-200 shadow-xs inline-flex items-center justify-center">
              <GearTrackLogo size={26} />
            </div>
            <span className="text-lg font-extrabold tracking-tight text-slate-900">GEAR TRACK</span>
          </div>

          {companyName && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-xs font-bold text-slate-700 shadow-xs">
              <Building2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>{companyName}</span>
            </span>
          )}
        </div>

        <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              {companySlug && (
                <Link
                  href="/login"
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 hover:underline"
                >
                  Switch Workspace
                </Link>
              )}
            </div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-700 pt-1">
              LET&apos;S GET TO WORK
            </p>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Welcome back
            </h2>
            <p className="text-xs text-slate-500">
              Sign in with your assigned work email or employee username to open your floor desk.
            </p>
          </div>

          <form className="space-y-4" onSubmit={signIn}>
            <div className="space-y-1.5">
              <label
                htmlFor="login-identifier"
                className="block text-xs font-bold uppercase tracking-wider text-slate-600"
              >
                Work Email or Username
              </label>
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus-within:bg-white focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/15 transition">
                <User className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  id="login-identifier"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Enter work email or username"
                  disabled={pending}
                  required
                  className="w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-400 outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-bold uppercase tracking-wider text-slate-600"
              >
                Password
              </label>
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus-within:bg-white focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/15 transition">
                <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  id="login-password"
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  disabled={pending}
                  required
                  className="w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-400 outline-none"
                />
                <button
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer p-1"
                >
                  {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={pending}
              className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-sm font-bold shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {pending ? (
                <>
                  <LoadingWaveIcon />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <span>Sign in</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Access belongs to your account. Contact your supervisor if locked out.</span>
          </div>
        </div>
      </section>
    </main>
  );
}
