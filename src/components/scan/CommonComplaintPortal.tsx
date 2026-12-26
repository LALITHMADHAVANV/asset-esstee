'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Filter,
  Flame,
  MapPin,
  QrCode,
  Send,
  ShieldCheck,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canonicalCompanySlug } from '@/lib/companyIdentity';
import {
  getCategoryMeta,
  MainAssetCategory,
  MANAGED_ASSET_CATEGORIES,
  normalizeMainAssetCategory,
} from '@/lib/constants/departments';
import { RepairUrgency } from '@/types/cmms';

interface ManagerSummary {
  uid: string;
  name: string;
  role: string;
  title: string;
  department: string;
  unit: string;
  assignedCategories: string[];
}

function findCategoryManager(
  managers: ManagerSummary[],
  category: MainAssetCategory
): ManagerSummary | null {
  const catMeta = getCategoryMeta(category);
  const deptLower = catMeta.department.trim().toLowerCase();

  // 1. Explicit category-scoped admin / manager
  const explicit = managers.find(
    (m) =>
      !m.assignedCategories.includes('ALL') &&
      m.assignedCategories.includes(category)
  );
  if (explicit) return explicit;

  // 2. Department match
  const deptMatch = managers.find(
    (m) => m.department.trim().toLowerCase() === deptLower
  );
  if (deptMatch) return deptMatch;

  // 3. Trade-aligned fallback
  if (category === 'APPLIANCES') {
    const edp = managers.find((m) => m.role.includes('EDP'));
    if (edp) return edp;
  }
  if (category === 'UTILITY') {
    const elec = managers.find((m) => m.role.includes('ELECTRICIAN'));
    if (elec) return elec;
  }
  if (category === 'MACHINE') {
    const mech = managers.find(
      (m) => m.role === 'SENIOR_MECHANIC' || m.role === 'HEAD_MECHANIC_MANAGER'
    );
    if (mech) return mech;
  }

  return (
    managers.find((m) =>
      ['HEAD_MECHANIC_MANAGER', 'ASSET_MANAGER', 'ADMIN'].includes(m.role)
    ) || null
  );
}

function CommonComplaintContent({ forcedCompanySlug }: { forcedCompanySlug?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, companySlug: authCompanySlug } = useAuth();
  const isAuthenticated = Boolean(user);
  const { showToast } = useToast();

  const companyFromPath = useMemo(() => {
    if (forcedCompanySlug) return canonicalCompanySlug(forcedCompanySlug);
    const parts = (pathname || '').split('/').filter(Boolean);
    if (parts.length >= 2 && parts[1] === 'complaint') {
      return canonicalCompanySlug(parts[0]);
    }
    return '';
  }, [forcedCompanySlug, pathname]);

  const queryCompany = searchParams.get('company') || '';
  const rawCategoryParam = (searchParams.get('category') || '').toUpperCase();
  const initialCategory: MainAssetCategory = rawCategoryParam
    ? normalizeMainAssetCategory(rawCategoryParam)
    : 'MACHINE';

  const resolvedCompanySlug = useMemo(() => {
    if (companyFromPath) return companyFromPath;
    if (queryCompany) return canonicalCompanySlug(queryCompany);
    if (authCompanySlug) return canonicalCompanySlug(authCompanySlug);
    return canonicalCompanySlug('esstee');
  }, [companyFromPath, queryCompany, authCompanySlug]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [companyLabel, setCompanyLabel] = useState('');
  const [managers, setManagers] = useState<ManagerSummary[]>([]);

  const [selectedCategory, setSelectedCategory] = useState<MainAssetCategory>(initialCategory);
  const [locationText, setLocationText] = useState<string>('');
  const [faultCategory, setFaultCategory] = useState<string>('');
  const [urgency, setUrgency] = useState<RepairUrgency>('CRITICAL');
  const [notes, setNotes] = useState<string>('');
  const [reportedBy, setReportedBy] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    ticketId: string;
    categoryLabel: string;
    locationLabel: string;
    department: string;
    managerName: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/complaint?company=${encodeURIComponent(resolvedCompanySlug)}`, {
      cache: 'no-store',
    })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok || !data?.success) {
          setLoadError(data?.error || 'Unable to load complaint portal data.');
          return;
        }
        setLoadError(null);
        setCompanyLabel(data.company || resolvedCompanySlug);
        setManagers(Array.isArray(data.managers) ? data.managers : []);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Network error while loading categories.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedCompanySlug, reloadNonce]);

  const handleRetryLoad = () => {
    setIsLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  };

  const effectiveReporter = reportedBy || user?.name || '';
  const selectedCategoryMeta = useMemo(
    () => getCategoryMeta(selectedCategory),
    [selectedCategory]
  );

  const matchedManager = useMemo(
    () => findCategoryManager(managers, selectedCategory),
    [managers, selectedCategory]
  );

  const handleResetForNew = () => {
    setSubmittedResult(null);
    setFaultCategory('');
    setLocationText('');
    setNotes('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationText.trim()) {
      showToast('Please enter the location.', 'error');
      return;
    }
    if (!faultCategory.trim()) {
      showToast('Please enter the complaint / fault details.', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/complaint?company=${encodeURIComponent(resolvedCompanySlug)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: selectedCategory,
            location: locationText.trim(),
            faultCategory: faultCategory.trim(),
            notes: notes.trim(),
            urgency,
            reportedBy: effectiveReporter.trim() || 'Floor Staff (Common QR)',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        showToast(data?.error || 'Failed to submit complaint ticket.', 'error');
        return;
      }

      setSubmittedResult({
        ticketId: data.ticketId,
        categoryLabel: data.category || selectedCategoryMeta.label,
        locationLabel: data.location || locationText.trim(),
        department: data.department || selectedCategoryMeta.department,
        managerName: data.managerName || null,
      });
      showToast(
        `Complaint ${data.ticketId} sent to ${data.category || selectedCategoryMeta.label}${data.managerName ? ` (${data.managerName})` : ''}.`,
        'success'
      );
    } catch {
      showToast('Network error submitting complaint.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md w-full text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3 animate-pulse">
            <QrCode className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-slate-900">Loading Complaint Desk...</p>
          <p className="text-xs text-slate-500 mt-1">
            Preparing categories &amp; routing contacts
          </p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-rose-200 rounded-2xl p-8 max-w-md w-full text-center shadow-sm space-y-4">
          <AlertTriangle className="w-10 h-10 text-rose-500 mx-auto" />
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">Unable to Open Complaint Portal</h1>
            <p className="text-xs text-slate-600 mt-1">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={handleRetryLoad}
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (submittedResult) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white border border-emerald-200 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-lg space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div>
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                Complaint Ticket Registered
              </span>
              <h1 className="text-xl font-black text-slate-900">{submittedResult.ticketId}</h1>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 font-semibold">Category</span>
              <span className="font-bold text-slate-900 text-right">{submittedResult.categoryLabel}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 font-semibold">Location</span>
              <span className="font-bold text-slate-900 text-right">{submittedResult.locationLabel}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 font-semibold">Sent To Manager</span>
              <span className="font-bold text-emerald-700 text-right">
                {submittedResult.managerName || `${submittedResult.categoryLabel} Manager`}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={handleResetForNew}
              className="flex-1 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer transition"
            >
              Raise Another Complaint
            </button>
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => router.push('/dashboard')}
                className="flex-1 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer transition"
              >
                Back to Dashboard
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-5 px-3 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          {isAuthenticated ? (
            <button
              type="button"
              onClick={() => router.back()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Staff Sign In</span>
            </Link>
          )}
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-700">
            <QrCode className="w-3.5 h-3.5" />
            <span>{companyLabel} • Common Complaint QR</span>
          </span>
        </div>

        {/* Main Card */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden"
        >
          {/* Header */}
          <div className="px-5 sm:px-7 py-5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                <Wrench className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <h1 className="text-lg sm:text-xl font-black tracking-tight">
                  Raise Complaint
                </h1>
                <p className="text-xs text-slate-300 mt-0.5">
                  Select category, type location and complaint — the message is sent automatically to that category&apos;s Manager.
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-7 space-y-6">
            {/* Step 1: Select Category */}
            <div className="space-y-3">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-indigo-600" />
                <span>1. Category *</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {MANAGED_ASSET_CATEGORIES.map((cat) => {
                  const isActive = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer ${
                        isActive
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{cat.label}</div>
                      <div
                        className={`text-[10px] mt-0.5 truncate ${
                          isActive ? 'text-indigo-100' : 'text-slate-500'
                        }`}
                      >
                        {cat.description}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Message Routed By Category ({selectedCategoryMeta.label})
                  </p>
                  <p className="text-xs font-extrabold text-emerald-950 truncate">
                    {matchedManager
                      ? `Will notify ${matchedManager.name} (${matchedManager.title || matchedManager.role})`
                      : `Will notify ${selectedCategoryMeta.label} / ${selectedCategoryMeta.department} Manager`}
                  </p>
                </div>
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Step 2: Typable Location */}
            <div className="space-y-2">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                <span>2. Location *</span>
              </label>
              <input
                type="text"
                required
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
                placeholder="Type location (e.g. Unit 1, Line 03, Office Floor 2...)"
                className="w-full px-3.5 py-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <hr className="border-slate-100" />

            {/* Step 3: Complaint Details (Type-able fault input with NO placeholder text) */}
            <div className="space-y-4">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                <span>3. Complaint Details</span>
              </h2>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Fault / Complaint *
                </label>
                <input
                  type="text"
                  required
                  value={faultCategory}
                  onChange={(e) => setFaultCategory(e.target.value)}
                  className="w-full px-3.5 py-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Priority / Urgency
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setUrgency('CRITICAL')}
                    className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                      urgency === 'CRITICAL'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-rose-50'
                    }`}
                  >
                    <Flame className="w-4 h-4" />
                    <span>CRITICAL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUrgency('WARNING')}
                    className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                      urgency === 'WARNING'
                        ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4" />
                    <span>WARNING</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Your Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={effectiveReporter}
                    onChange={(e) => setReportedBy(e.target.value)}
                    placeholder="Reporter name"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Additional Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Any extra observations"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-black shadow-sm transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? 'Sending Complaint...'
                  : `Send Complaint (${selectedCategoryMeta.label})`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CommonComplaintPortal({ forcedCompanySlug }: { forcedCompanySlug?: string }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-xs font-bold text-slate-500">
          Loading Complaint Portal...
        </div>
      }
    >
      <CommonComplaintContent forcedCompanySlug={forcedCompanySlug} />
    </Suspense>
  );
}
