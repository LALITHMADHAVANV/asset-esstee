'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Filter,
  Flame,
  Layers,
  MapPin,
  QrCode,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canonicalCompanySlug } from '@/lib/companyIdentity';
import {
  MANAGED_ASSET_CATEGORIES,
  normalizeMainAssetCategory,
  resolveMachineDepartment,
} from '@/lib/constants/departments';
import { formatAssetLocation } from '@/lib/formatters';
import { textValue } from '@/lib/textValue';
import { Machine, RepairUrgency } from '@/types/cmms';

interface DepartmentOption {
  name: string;
  description?: string;
}

interface ManagerSummary {
  uid: string;
  name: string;
  role: string;
  title: string;
  department: string;
  unit: string;
}

function getMachineLocations(machine: Machine): string[] {
  const candidates = [
    machine.unit,
    machine.area,
    machine.zone,
    machine.currentLine,
  ]
    .map((val) => textValue(val).trim())
    .filter(Boolean);
  return Array.from(new Set(candidates));
}

function findMatchingManager(
  managers: ManagerSummary[],
  department: string,
  preferredUnit?: string
): ManagerSummary | null {
  const target = department.trim().toLowerCase();
  if (!target) return null;

  const deptMatches = managers.filter(
    (m) => m.department.trim().toLowerCase() === target
  );
  const pool =
    deptMatches.length > 0
      ? deptMatches
      : managers.filter((m) => {
          const d = m.department.trim().toLowerCase();
          return d.includes(target) || target.includes(d);
        });

  if (pool.length === 0) return null;
  if (preferredUnit) {
    const unitLower = preferredUnit.trim().toLowerCase();
    const sameUnit = pool.find((m) => m.unit.trim().toLowerCase() === unitLower);
    if (sameUnit) return sameUnit;
  }
  return pool[0];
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
  const initialCategoryParam = (searchParams.get('category') || 'ALL').toUpperCase();
  const initialDeptParam = searchParams.get('department') || '';
  const initialAssetParam = searchParams.get('asset') || '';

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
  const [machines, setMachines] = useState<Machine[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [managers, setManagers] = useState<ManagerSummary[]>([]);

  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategoryParam || 'ALL');
  const [selectedLocation, setSelectedLocation] = useState<string>('ALL');
  const [assetSearch, setAssetSearch] = useState<string>('');
  const [selectedMachineId, setSelectedMachineId] = useState<string>(initialAssetParam || '');
  const [customAssetId, setCustomAssetId] = useState<string>('');

  const [selectedDepartment, setSelectedDepartment] = useState<string>(initialDeptParam);
  const [faultCategory, setFaultCategory] = useState<string>('');
  const [urgency, setUrgency] = useState<RepairUrgency>('CRITICAL');
  const [notes, setNotes] = useState<string>('');
  const [reportedBy, setReportedBy] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    ticketId: string;
    department: string;
    managerName: string | null;
    assetLabel: string;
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
        setMachines(Array.isArray(data.machines) ? data.machines : []);
        setDepartments(Array.isArray(data.departments) ? data.departments : []);
        setManagers(Array.isArray(data.managers) ? data.managers : []);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Network error while loading assets and departments.');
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

  // Pre-fill reporter name when signed in
  const effectiveReporter = reportedBy || user?.name || '';

  // Category-filtered machines
  const categoryFilteredMachines = useMemo(() => {
    if (selectedCategory === 'ALL') return machines;
    return machines.filter(
      (m) => normalizeMainAssetCategory(m.category, m.type, m.id) === selectedCategory
    );
  }, [machines, selectedCategory]);

  // Dynamic location options derived from category-filtered machines
  const locationOptions = useMemo(() => {
    const locSet = new Set<string>();
    categoryFilteredMachines.forEach((m) => {
      getMachineLocations(m).forEach((loc) => locSet.add(loc));
    });
    return Array.from(locSet).sort((a, b) => a.localeCompare(b));
  }, [categoryFilteredMachines]);

  // Final filtered machines (category + location + search)
  const filteredMachines = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    return categoryFilteredMachines.filter((m) => {
      if (selectedLocation !== 'ALL') {
        const locs = getMachineLocations(m);
        if (!locs.some((l) => l.toLowerCase() === selectedLocation.toLowerCase())) {
          return false;
        }
      }
      if (!q) return true;
      const hay = [
        m.id,
        m.name,
        m.typeName,
        m.type,
        m.brand,
        m.model,
        m.unit,
        m.area,
        m.zone,
        m.currentLine,
        m.stationNo,
        m.department,
      ]
        .map((v) => textValue(v).toLowerCase())
        .join(' ');
      return hay.includes(q);
    });
  }, [categoryFilteredMachines, selectedLocation, assetSearch]);

  const selectedMachine = useMemo(() => {
    if (!selectedMachineId || selectedMachineId === 'GENERAL') return null;
    return machines.find((m) => m.id === selectedMachineId) || null;
  }, [machines, selectedMachineId]);

  const effectiveSelectedLocation =
    selectedLocation !== 'ALL'
      ? selectedLocation
      : selectedMachine
        ? formatAssetLocation(selectedMachine)
        : '';

  const matchedManager = useMemo(() => {
    if (!selectedDepartment) return null;
    return findMatchingManager(
      managers,
      selectedDepartment,
      selectedMachine?.unit || (selectedLocation !== 'ALL' ? selectedLocation : undefined)
    );
  }, [managers, selectedDepartment, selectedMachine?.unit, selectedLocation]);

  const handleSelectMachine = (machine: Machine) => {
    setSelectedMachineId(machine.id);
    // Auto-hint department if user hasn't picked one yet and the asset's department is in the department list
    if (!selectedDepartment) {
      const inferredDept = textValue(resolveMachineDepartment(machine)).trim();
      const matchedDept = departments.find(
        (d) => d.name.trim().toLowerCase() === inferredDept.toLowerCase()
      );
      if (matchedDept) {
        setSelectedDepartment(matchedDept.name);
      }
    }
  };

  const handleCategoryChange = (cat: string) => {
    setSelectedCategory(cat);
    setSelectedLocation('ALL');
  };

  const handleResetForNew = () => {
    setSubmittedResult(null);
    setFaultCategory('');
    setNotes('');
    setCustomAssetId('');
    setSelectedMachineId('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDepartment.trim()) {
      showToast('Please select the department for this complaint.', 'error');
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
            machineId: selectedMachine?.id || '',
            customAssetId:
              !selectedMachine && customAssetId.trim() ? customAssetId.trim() : undefined,
            category:
              selectedCategory !== 'ALL'
                ? selectedCategory
                : selectedMachine?.category || undefined,
            location: effectiveSelectedLocation || undefined,
            department: selectedDepartment.trim(),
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

      const assetLabel = selectedMachine
        ? `${selectedMachine.id} (${selectedMachine.name || selectedMachine.typeName || selectedMachine.type})`
        : customAssetId.trim() || 'General / Location Complaint';

      setSubmittedResult({
        ticketId: data.ticketId,
        department: data.department,
        managerName: data.managerName || null,
        assetLabel,
      });
      showToast(
        `Complaint ${data.ticketId} routed to ${data.department}${data.managerName ? ` (${data.managerName})` : ''}.`,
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
            Fetching plant assets, locations, and departments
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
              <span className="text-slate-500 font-semibold">Asset</span>
              <span className="font-bold text-slate-900 text-right">{submittedResult.assetLabel}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 font-semibold">Target Department</span>
              <span className="font-bold text-indigo-700 text-right">{submittedResult.department}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 font-semibold">Routed To Manager</span>
              <span className="font-bold text-emerald-700 text-right">
                {submittedResult.managerName || `${submittedResult.department} Manager`}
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
      <div className="max-w-3xl mx-auto space-y-4">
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
                  Raise Asset / Facility Complaint
                </h1>
                <p className="text-xs text-slate-300 mt-0.5">
                  Filter by category &amp; location, choose the asset and department — the ticket routes directly to that Department&apos;s Manager.
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-7 space-y-6">
            {/* Step 1: Asset Category & Location Filters */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-indigo-600" />
                  <span>1. Filter &amp; Select Asset</span>
                </h2>
                <span className="text-[11px] font-semibold text-slate-500">
                  {filteredMachines.length} matching asset{filteredMachines.length === 1 ? '' : 's'}
                </span>
              </div>

              {/* Category pills */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCategoryChange('ALL')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    selectedCategory === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All Categories
                </button>
                {MANAGED_ASSET_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleCategoryChange(cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      selectedCategory === cat.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Location Filter + Search */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-indigo-600" />
                    <span>Location (Unit / Area / Line)</span>
                  </label>
                  <select
                    value={selectedLocation}
                    onChange={(e) => setSelectedLocation(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="ALL">All Locations ({locationOptions.length})</option>
                    {locationOptions.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                    <Search className="w-3 h-3 text-indigo-600" />
                    <span>Search Asset ID / Name / Model</span>
                  </label>
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder="Type ID, model, zone..."
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Asset Picker Dropdown + Quick Select List */}
              <div className="space-y-2">
                <label className="block text-[11px] font-bold text-slate-600 flex items-center gap-1">
                  <Layers className="w-3 h-3 text-indigo-600" />
                  <span>Select Asset</span>
                </label>
                <select
                  value={selectedMachineId}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val || val === 'GENERAL') {
                      setSelectedMachineId(val);
                      return;
                    }
                    const found = machines.find((m) => m.id === val);
                    if (found) handleSelectMachine(found);
                    else setSelectedMachineId(val);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">-- Choose an asset from list --</option>
                  <option value="GENERAL">Other / Unlisted Asset (Enter Reference Below)</option>
                  {filteredMachines.slice(0, 200).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} — {m.name || m.typeName || m.type} ({formatAssetLocation(m)})
                    </option>
                  ))}
                </select>

                {/* Quick clickable chips for top matches */}
                {filteredMachines.length > 0 && filteredMachines.length <= 12 && !selectedMachine && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {filteredMachines.slice(0, 6).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSelectMachine(m)}
                        className="text-left p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 transition cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-slate-900">{m.id}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                            {m.unit || 'UNIT - 1'}
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-slate-700 truncate mt-0.5">
                          {m.name || m.typeName || m.type}
                        </p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {formatAssetLocation(m)}
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                {selectedMachine && (
                  <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black text-indigo-950">{selectedMachine.id}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white text-indigo-700 border border-indigo-200">
                          {normalizeMainAssetCategory(
                            selectedMachine.category,
                            selectedMachine.type,
                            selectedMachine.id
                          )}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-800 truncate">
                        {selectedMachine.name || selectedMachine.typeName || selectedMachine.type}
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        Location: {formatAssetLocation(selectedMachine)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedMachineId('')}
                      className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 cursor-pointer shrink-0"
                    >
                      Change
                    </button>
                  </div>
                )}

                {selectedMachineId === 'GENERAL' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Unlisted Asset ID or Location Spot
                    </label>
                    <input
                      type="text"
                      value={customAssetId}
                      onChange={(e) => setCustomAssetId(e.target.value)}
                      placeholder="e.g. Conference Room AC, Generator Bay, Cabin Light..."
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                )}
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Step 2: Department Selection -> Manager Routing */}
            <div className="space-y-3">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>2. Choose Department (Routes to Department Manager) *</span>
              </h2>

              <select
                required
                value={selectedDepartment}
                onChange={(e) => setSelectedDepartment(e.target.value)}
                className="w-full px-3.5 py-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="">-- Select Department --</option>
                {departments.map((dept) => (
                  <option key={dept.name} value={dept.name}>
                    {dept.name}
                    {dept.description ? ` — ${dept.description}` : ''}
                  </option>
                ))}
              </select>

              {selectedDepartment && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <UserCheck className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        Routed To {selectedDepartment} Manager
                      </p>
                      <p className="text-xs font-extrabold text-emerald-950 truncate">
                        {matchedManager
                          ? `${matchedManager.name} (${matchedManager.title || matchedManager.role})`
                          : `Active Manager in ${selectedDepartment} Department`}
                      </p>
                    </div>
                  </div>
                </div>
              )}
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
                  ? 'Routing Complaint Ticket...'
                  : selectedDepartment
                    ? `Raise Complaint & Notify ${selectedDepartment} Manager`
                    : 'Raise Complaint Ticket'}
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
