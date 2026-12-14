'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useParams, useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowLeft,
  MapPin,
  History,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Check,
  ChevronRight,
  LogIn,
} from 'lucide-react';
import { Machine, FloorLine, RepairUrgency, PPMSchedule } from '@/types/cmms';
import {
  createBreakdownTicket,
  relocateMachine,
  subscribeRepairs,
} from '@/lib/services/cmmsService';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { AssetHistoryModal } from '@/components/scan/AssetHistoryModal';
import { formatAssetLocation } from '@/lib/formatters';
import { FACTORY_UNITS, matchesUnit } from '@/lib/constants/units';
import { normalizeRole } from '@/lib/constants/roles';
import { textValue } from '@/lib/textValue';

interface PublicTechItem {
  uid: string;
  name: string;
  role: string;
  unit: string;
  employeeId?: string;
}

const MONTHLY_PPM_ACTIVITIES = [
  'Lint & dust blow-off across needle bar, hook & feed mechanism',
  'Rotary hook / looper clearance & needle-to-hook timing check',
  'Oil sump level, wick feed & auto-lubrication pump pressure',
  'Motor drive belt alignment & servo clutch calibration',
  'Electrical wiring, earthing continuity & pedal switch test',
  'Pneumatic FRL air filter drain & pressure gauge inspection',
  'Feed dog height, throat plate & presser foot tension check',
  'Safety finger guard, belt cover & emergency stop verification',
] as const;

const FLOOR_LINE_OPTIONS: FloorLine[] = [
  'Line 01',
  'Line 02',
  'Line 03',
  'Line 04',
  'Buffer Workshop',
  'Cutting Department',
  'Finishing & Pressing',
  'Maintenance Workshop',
  'Scrap Bay',
];

function normalizeAssetCategory(category?: string, type?: string, id?: string): string {
  const raw = (category || '').toUpperCase();
  if (['TABLE', 'CHAIR', 'LIGHT', 'FAN', 'UTILITY', 'VEHICLE', 'APPLIANCES', 'FURNITURE', 'MACHINE'].includes(raw)) {
    return raw;
  }
  const upperType = (type || '').toUpperCase();
  const upperId = (id || '').toUpperCase();
  if (upperType.startsWith('TABLE') || upperId.startsWith('TBL')) return 'TABLE';
  if (upperType.startsWith('CHAIR') || upperId.startsWith('CHR')) return 'CHAIR';
  if (upperType.startsWith('LIGHT') || upperId.startsWith('LGT')) return 'LIGHT';
  if (upperType.startsWith('FAN') || upperId.startsWith('FAN')) return 'FAN';
  if (upperType.startsWith('VEHICLE') || upperId.startsWith('VHC')) return 'VEHICLE';
  if (upperType.startsWith('UTILITY') || upperId.startsWith('UTL')) return 'UTILITY';
  return 'MACHINE';
}

function assetCategoryLabel(category?: string): string {
  const normalized = normalizeAssetCategory(category);
  const labels: Record<string, string> = {
    MACHINE: 'Sewing Machine',
    FURNITURE: 'Furniture',
    TABLE: 'Work Table',
    CHAIR: 'Chair',
    LIGHT: 'Lighting',
    FAN: 'Fan',
    UTILITY: 'Plant Utility',
    VEHICLE: 'Vehicle / Trolley',
    APPLIANCES: 'Appliance',
  };
  return labels[normalized] || 'Asset';
}

function defaultFaultForCategory(category?: string): string {
  const normalized = normalizeAssetCategory(category);
  if (normalized === 'TABLE') return 'Table Surface Damaged / Laminate Chipped';
  if (normalized === 'CHAIR') return 'Pneumatic Gas Cylinder Sinking / Pressure Loss';
  if (normalized === 'LIGHT') return 'High-Bay / Task Light Flickering or Dead Ballast';
  if (normalized === 'FAN') return 'Industrial Fan Motor Bearing Noise / Blade Vibration';
  if (normalized === 'UTILITY') return 'Steam Boiler Heating Element / Pressure Valve Drop';
  if (normalized === 'VEHICLE') return 'Vehicle Engine / Drive System Fault';
  if (normalized === 'APPLIANCES') return 'Appliance Power Supply / Control Fault';
  if (normalized === 'FURNITURE') return 'Furniture Structural / Mounting Damage';
  return 'Skipping Stitches / Looper Timing Misalignment';
}

import { LoadingWaveMark } from '@/components/layout/PageLoadingIndicator';

function MobileScanContent() {
  const { user, isLoading: authLoading } = useAuth();
  const pathname = usePathname() || '';
  const searchParams = useSearchParams();

  const pathMatch = pathname.match(/^\/([^/]+)\/scan\//)?.[1]?.toLowerCase() || '';
  const queryCompany = (searchParams.get('company') || '').trim().toLowerCase();
  const resolvedSlug = pathMatch || queryCompany || user?.companySlug?.toLowerCase() || 'esstee';

  useEffect(() => {
    if (resolvedSlug && typeof window !== 'undefined') {
      localStorage.setItem('cmms_active_company', resolvedSlug);
      localStorage.setItem('cmms_active_tenant', resolvedSlug);
    }
  }, [resolvedSlug]);

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-slate-100 text-slate-800 flex items-center justify-center p-6">
        <LoadingWaveMark size="xl" />
      </div>
    );
  }

  const expectedCompany = pathMatch || queryCompany;
  if (user && expectedCompany && user.companySlug && expectedCompany !== user.companySlug.toLowerCase()) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-800 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center mx-auto border border-amber-200">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Different company workspace</h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            This QR sticker belongs to <strong>{expectedCompany.toUpperCase()}</strong>, while your active session is signed in to{' '}
            <strong>{user.company || user.companySlug}</strong>.
          </p>
          <Link
            href={`/${expectedCompany}/login`}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in to {expectedCompany.toUpperCase()}</span>
          </Link>
        </div>
      </div>
    );
  }

  return <ScannedAssetWorkspace companySlug={resolvedSlug} />;
}

function ScannedAssetWorkspace({ companySlug }: { companySlug: string }) {
  const params = useParams();
  const router = useRouter();
  const machineId = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';

  const { showToast } = useToast();
  const { user, role } = useAuth();

  const currentRole = normalizeRole(user?.role || role);
  const isManagerRole =
    Boolean(user) &&
    (currentRole === 'ADMIN' ||
      currentRole === 'ASSET_MANAGER' ||
      currentRole === 'HEAD_MECHANIC_MANAGER');

  const [machine, setMachine] = useState<Machine | null>(null);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [registeredTechs, setRegisteredTechs] = useState<PublicTechItem[]>([]);
  const [assetHistoryCount, setAssetHistoryCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'home' | 'report' | 'ppm' | 'relocate'>('home');
  const [reportSubTab, setReportSubTab] = useState<'breakdown' | 'relocation'>('breakdown');
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Breakdown Draft State
  const draftKey = `scan-breakdown:${companySlug}:${machineId}`;
  const [faultCategory, setFaultCategory] = useState('Skipping Stitches / Looper Timing Misalignment');
  const [urgency, setUrgency] = useState<RepairUrgency>('CRITICAL');
  const [notes, setNotes] = useState('');
  const [attendedBy, setAttendedBy] = useState('');
  const [reportedBy, setReportedBy] = useState('');
  const [guestTicketId, setGuestTicketId] = useState<string | null>(null);

  // Line Relocation Form
  const [targetLine, setTargetLine] = useState<FloorLine>('Line 01');
  const [targetStation, setTargetStation] = useState('Station 01');
  const [lineRelocateReason, setLineRelocateReason] = useState('');
  const [movedBy, setMovedBy] = useState('');
  const [lineRelocateSuccess, setLineRelocateSuccess] = useState(false);

  // PPM Checklist Overlay
  const [ppmPerformedBy, setPpmPerformedBy] = useState('');
  const [ppmNotes, setPpmNotes] = useState('');
  const [checkedActivities, setCheckedActivities] = useState<Set<string>>(new Set());
  const [ppmDoneSuccess, setPpmDoneSuccess] = useState(false);

  // Unit Relocate Request Overlay
  const [targetUnit, setTargetUnit] = useState('UNIT-2');
  const [unitRelocateReason, setUnitRelocateReason] = useState('');
  const [unitRequestId, setUnitRequestId] = useState<string | null>(null);

  // Restore breakdown draft from sessionStorage
  useEffect(() => {
    if (typeof window === 'undefined' || !machineId) return;
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed.faultCategory) setFaultCategory(parsed.faultCategory);
      if (parsed.urgency) setUrgency(parsed.urgency);
      if (typeof parsed.notes === 'string') setNotes(parsed.notes);
      if (typeof parsed.attendedBy === 'string') setAttendedBy(parsed.attendedBy);
      if (typeof parsed.reportedBy === 'string') setReportedBy(parsed.reportedBy);
    } catch {
      // Ignore corrupt draft
    }
  }, [draftKey, machineId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !machineId) return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ faultCategory, urgency, notes, attendedBy, reportedBy })
      );
    } catch {
      // Ignore quota errors
    }
  }, [draftKey, machineId, faultCategory, urgency, notes, attendedBy, reportedBy]);

  // Fetch public scan payload
  useEffect(() => {
    if (!machineId) {
      setIsLoading(false);
      return;
    }

    let active = true;
    setIsLoading(true);
    setLoadError(null);

    fetch(
      `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machineId)}`,
      { cache: 'no-store' }
    )
      .then(async (r) => {
        const data = await r.json();
        if (!active) return;
        if (!r.ok || !data?.success || !data?.machine) {
          setLoadError(data?.error || 'Unregistered QR');
          setMachine(null);
          return;
        }
        const found: Machine = data.machine;
        setMachine(found);
        setTargetLine(found.currentLine || 'Line 01');
        setTargetStation(found.stationNo || 'Station 01');
        setFaultCategory((prev) =>
          prev === 'Skipping Stitches / Looper Timing Misalignment'
            ? defaultFaultForCategory(normalizeAssetCategory(found.category, found.type, found.id))
            : prev
        );
        if (Array.isArray(data.ppmSchedules)) setPpmSchedules(data.ppmSchedules);
        if (Array.isArray(data.technicians)) setRegisteredTechs(data.technicians);
        if (typeof data.repairCount === 'number') setAssetHistoryCount(data.repairCount);

        const unitOptions = FACTORY_UNITS.filter(
          (u) => u.id !== 'All Units' && !matchesUnit(found.unit, u.id)
        );
        if (unitOptions.length > 0) setTargetUnit(unitOptions[0].id);
      })
      .catch(() => {
        if (active) setLoadError('Unable to Load Asset');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [companySlug, machineId]);

  // Live repair history count when logged in
  useEffect(() => {
    if (!user || !machineId) return;
    const unsub = subscribeRepairs((repairs) => {
      const count = repairs.filter(
        (r) => textValue(r.machineId).trim().toLowerCase() === machineId.trim().toLowerCase()
      ).length;
      setAssetHistoryCount(count);
    });
    return () => unsub();
  }, [user, machineId]);

  // Sort technicians: machine's unit first, then group by unit
  const groupedTechnicians = useMemo(() => {
    const machineUnit = machine?.unit || '';
    const sorted = [...registeredTechs].sort((a, b) => {
      const aMatch = machineUnit && matchesUnit(a.unit, machineUnit) ? 1 : 0;
      const bMatch = machineUnit && matchesUnit(b.unit, machineUnit) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      const uCmp = textValue(a.unit).localeCompare(textValue(b.unit));
      if (uCmp !== 0) return uCmp;
      return textValue(a.name).localeCompare(textValue(b.name));
    });

    const groups: Record<string, PublicTechItem[]> = {};
    sorted.forEach((tech) => {
      const key = textValue(tech.unit).trim() || 'All Units';
      if (!groups[key]) groups[key] = [];
      groups[key].push(tech);
    });
    return groups;
  }, [registeredTechs, machine?.unit]);

  // Active PPM schedule & checklist items
  const activePpmSchedule = useMemo(() => {
    return (
      ppmSchedules.find((p) => p.status !== 'COMPLETED') ||
      ppmSchedules[0] ||
      null
    );
  }, [ppmSchedules]);

  const ppmChecklistItems = useMemo(() => {
    const base = [...MONTHLY_PPM_ACTIVITIES] as string[];
    if (activePpmSchedule?.frequency === '6-Month') {
      base.push('Oil Service');
    }
    return base;
  }, [activePpmSchedule?.frequency]);

  const isPpmChecklistComplete =
    ppmChecklistItems.length > 0 &&
    ppmChecklistItems.every((item) => checkedActivities.has(item));

  const currentIstMonthLabel = useMemo(() => {
    return new Date().toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      month: 'long',
      year: 'numeric',
    });
  }, []);

  const destinationUnitOptions = useMemo(() => {
    return FACTORY_UNITS.filter(
      (u) => u.id !== 'All Units' && !matchesUnit(machine?.unit, u.id)
    );
  }, [machine?.unit]);

  const handleOpenPpmPage = async () => {
    setPpmDoneSuccess(false);
    setCheckedActivities(new Set());
    try {
      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machineId)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.ppmSchedules)) setPpmSchedules(data.ppmSchedules);
      }
    } catch {
      // Keep existing state if offline
    }
    setActiveTab('ppm');
  };

  const handleBreakdownSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setIsSubmitting(true);
    setGuestTicketId(null);

    try {
      const reporter = user
        ? `${user.name} (${user.title || 'Staff'})`
        : reportedBy.trim() || 'Floor Operator (QR Scan)';

      if (isManagerRole) {
        const ticketId = await createBreakdownTicket({
          machineId: machine.id,
          machineType: machine.typeName || machine.type,
          assetCategory: normalizeAssetCategory(machine.category, machine.type, machine.id) as Machine['category'],
          assetCategoryLabel: assetCategoryLabel(machine.category),
          line: machine.currentLine,
          reportedAt: new Date().toISOString(),
          reportedBy: reporter,
          faultCategory,
          faultDetails: notes.trim() || 'Logged via QR sticker scan.',
          urgency,
          attendedBy: attendedBy.trim() || null,
          assignedBy: user?.name || reporter,
        });
        if (typeof window !== 'undefined') sessionStorage.removeItem(draftKey);
        showToast(`Breakdown #${ticketId} created`, 'success');
        router.push(`/${companySlug}/dashboard`);
        return;
      }

      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machine.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'breakdown',
            machineId: machine.id,
            faultCategory,
            notes: notes.trim() || 'Logged via QR sticker scan.',
            urgency,
            attendedBy: attendedBy.trim() || null,
            reportedBy: reporter,
          }),
        }
      );
      const result = await res.json();
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Failed to submit breakdown ticket');
      }

      setMachine((prev) => (prev ? { ...prev, status: 'BREAKDOWN' } : prev));
      setGuestTicketId(result.ticketId || 'BOOKED');
      if (typeof window !== 'undefined') sessionStorage.removeItem(draftKey);
      setNotes('');
      showToast(`Breakdown #${result.ticketId} submitted`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit breakdown', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRelocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setIsSubmitting(true);
    setLineRelocateSuccess(false);

    try {
      const actor = user?.name || movedBy.trim() || 'Floor Staff';
      if (isManagerRole) {
        await relocateMachine(
          machine.id,
          targetLine,
          targetStation.trim() || 'Station 01',
          lineRelocateReason.trim() || 'Line rebalancing via QR scan',
          actor
        );
        showToast(`Relocated ${machine.id} to ${targetLine}`, 'success');
        router.push(`/${companySlug}/dashboard`);
        return;
      }

      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machine.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'relocate',
            machineId: machine.id,
            targetLine,
            station: targetStation.trim() || 'Station 01',
            reason: lineRelocateReason.trim() || 'Line rebalancing via QR scan',
            movedBy: actor,
          }),
        }
      );
      const result = await res.json();
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Failed to relocate machine');
      }

      setMachine((prev) =>
        prev
          ? {
              ...prev,
              previousLine: prev.currentLine,
              previousStation: prev.stationNo,
              currentLine: targetLine,
              stationNo: targetStation.trim() || 'Station 01',
              lastMovedAt: new Date().toISOString(),
            }
          : prev
      );
      setLineRelocateSuccess(true);
      showToast(`${machine.id} moved to ${targetLine}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Line relocation failed', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePpmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine || !isPpmChecklistComplete) return;
    setIsSubmitting(true);
    setPpmDoneSuccess(false);

    try {
      const performedBy = user?.name || ppmPerformedBy.trim() || 'Floor Technician';
      const task = activePpmSchedule?.task || 'Monthly Preventive Maintenance';
      const frequency = activePpmSchedule?.frequency || 'Monthly';

      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machine.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'ppm',
            machineId: machine.id,
            scheduleId: activePpmSchedule?.id,
            task,
            frequency,
            performedBy,
            notes: ppmNotes.trim() || 'All PPM checklist points verified via QR scan.',
          }),
        }
      );
      const result = await res.json();
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Failed to log PPM completion');
      }

      setPpmDoneSuccess(true);
      showToast(`PPM signed off for ${machine.id}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to complete PPM', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnitRelocationRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setIsSubmitting(true);
    setUnitRequestId(null);

    try {
      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machine.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'unit-relocation-request',
            machineId: machine.id,
            targetUnit,
            reason: unitRelocateReason.trim() || 'Inter-unit transfer request',
            requestedBy: user?.name || reportedBy.trim() || 'Floor QR Scan',
          }),
        }
      );
      const result = await res.json();
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Failed to submit unit relocation request');
      }
      setUnitRequestId(result.requestId || 'SUBMITTED');
      setUnitRelocateReason('');
      showToast(`Unit relocation request ${result.requestId} created`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unit relocation request failed', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 1. Loading State
  if (isLoading) {
    return (
      <div className="min-h-screen w-full bg-slate-100 text-slate-800 flex items-center justify-center p-6">
        <LoadingWaveMark size="xl" />
      </div>
    );
  }

  // 2. Unregistered / Error State
  if (!machine) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-800 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-xl text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="inline-flex px-3 py-1 rounded-full bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-slate-700">
            Tag: {machineId || 'UNKNOWN'}
          </div>
          <h1 className="text-lg font-extrabold text-slate-900">
            {loadError === 'Unable to Load Asset' ? 'Unable to Load Asset' : 'Unregistered QR'}
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            No machinery record matched tag <span className="font-mono font-semibold">{machineId}</span> in{' '}
            <strong>{companySlug.toUpperCase()}</strong>.
          </p>
          <Link
            href={user ? `/${companySlug}/dashboard` : `/${companySlug}/login`}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{user ? 'Return to Dashboard' : 'Go to Sign In'}</span>
          </Link>
        </div>
      </div>
    );
  }

  const backHref = user ? `/${companySlug}/dashboard` : `/${companySlug}/login`;
  const backLabel = !user
    ? 'Sign in'
    : currentRole === 'CEO'
    ? 'Executive Dashboard'
    : 'Maintenance Dashboard';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 p-4 sm:p-6 pb-safe flex flex-col items-center">
      {/* ─── 2. MOBILE TOP BAR ──────────────────────────────────────────── */}
      <header className="w-full max-w-lg flex items-center justify-between gap-2 mb-4">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </Link>

        {user && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsHistoryModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold transition cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Asset History</span>
              <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white font-mono text-[10px]">
                {assetHistoryCount}
              </span>
            </button>

            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold uppercase">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span>Live Floor Terminal</span>
            </span>
          </div>
        )}
      </header>

      {/* ─── 3. MAIN SCANNED ASSET CARD ─────────────────────────────────── */}
      <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        {/* Machine Identity Banner */}
        <div className="bg-gradient-to-br from-indigo-50/70 via-white to-slate-50 p-5 sm:p-6 border-b border-slate-200 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-600">
                SCANNED ASSET
              </div>
              <h1 className="text-2xl font-black font-mono text-slate-900 tracking-tight truncate">
                {machine.id}
              </h1>
              <p className="text-xs font-semibold text-slate-600 truncate">
                {machine.brand} • {machine.model}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-bold uppercase">
                  {machine.unit || 'UNIT - 1'}
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  {machine.area || machine.department || 'Sewing Floor'}
                </span>
              </div>
            </div>

            <div className="flex flex-col items-end gap-2 shrink-0">
              <span
                className={`px-3 py-1 rounded-full text-[10px] font-extrabold uppercase border ${
                  machine.status === 'BREAKDOWN'
                    ? 'bg-rose-100 text-rose-800 border-rose-300 urgent-pulse'
                    : machine.status === 'BUFFER'
                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                    : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                }`}
              >
                {machine.status}
              </span>

              {user && (
                <button
                  type="button"
                  onClick={() => setIsHistoryModalOpen(true)}
                  className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                >
                  Timeline ({assetHistoryCount})
                </button>
              )}
            </div>
          </div>

          {/* 2-Column Specs Strip */}
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 text-xs">
            <div className="bg-white/90 rounded-2xl p-3 border border-slate-200/80">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Class / Type
              </div>
              <div className="font-bold text-slate-800 mt-0.5 truncate">
                {machine.typeName || assetCategoryLabel(machine.category)}
              </div>
            </div>

            <div className="bg-white/90 rounded-2xl p-3 border border-slate-200/80">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-indigo-500" />
                <span>Located Area</span>
              </div>
              <div className="font-bold text-slate-800 mt-0.5 truncate">
                {formatAssetLocation(machine)}
              </div>
            </div>
          </div>

          {/* Held Before Banner */}
          {machine.previousLine && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
              <span>
                Held before: <strong>{machine.previousLine}</strong> ({machine.previousStation || 'Station'})
              </span>
              {machine.lastMovedAt && (
                <span className="font-mono text-[10px] text-amber-700 shrink-0">
                  {new Date(machine.lastMovedAt).toLocaleDateString('en-IN')}
                </span>
              )}
            </div>
          )}
        </div>

        {/* 3 Stacked Action Buttons */}
        <div className="bg-slate-50 p-4 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => {
              setGuestTicketId(null);
              setLineRelocateSuccess(false);
              setActiveTab('report');
            }}
            className={`w-full p-4 rounded-2xl border text-left transition flex items-center justify-between gap-3 cursor-pointer ${
              activeTab === 'report'
                ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                : 'bg-white hover:border-rose-300 border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  activeTab === 'report' ? 'bg-white/15 text-white' : 'bg-rose-50 text-rose-600 border border-rose-200'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">Breakdown / Line Changes</div>
                <div className={`text-[11px] ${activeTab === 'report' ? 'text-rose-100' : 'text-slate-500'}`}>
                  Report urgent machine fault or relocate floor line
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0 opacity-60" />
          </button>

          <button
            type="button"
            onClick={() => void handleOpenPpmPage()}
            className={`w-full p-4 rounded-2xl border text-left transition flex items-center justify-between gap-3 cursor-pointer ${
              activeTab === 'ppm'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : 'bg-white hover:border-emerald-300 border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  activeTab === 'ppm' ? 'bg-white/15 text-white' : 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                }`}
              >
                <CalendarCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">PPM</div>
                <div className={`text-[11px] ${activeTab === 'ppm' ? 'text-emerald-100' : 'text-slate-500'}`}>
                  Execute scheduled preventive maintenance checklist
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0 opacity-60" />
          </button>

          <button
            type="button"
            onClick={() => {
              setUnitRequestId(null);
              setActiveTab('relocate');
            }}
            className={`w-full p-4 rounded-2xl border text-left transition flex items-center justify-between gap-3 cursor-pointer ${
              activeTab === 'relocate'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white hover:border-indigo-300 border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  activeTab === 'relocate' ? 'bg-white/15 text-white' : 'bg-indigo-50 text-indigo-600 border border-indigo-200'
                }`}
              >
                <ArrowRightLeft className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">Unit Relocate</div>
                <div className={`text-[11px] ${activeTab === 'relocate' ? 'text-indigo-100' : 'text-slate-500'}`}>
                  Request inter-unit equipment transfer approval
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0 opacity-60" />
          </button>
        </div>
      </div>

      {/* ─── 4A. OVERLAY: BREAKDOWN / LINE CHANGES ──────────────────────── */}
      {activeTab === 'report' && (
        <div className="fixed inset-0 z-[60] bg-slate-50 overflow-y-auto pb-safe flex flex-col">
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              aria-label="Back to asset hub"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Breakdown / Line Changes</h2>
              <p className="text-[11px] font-mono text-slate-500">{machine.id} • {machine.currentLine}</p>
            </div>
          </div>

          <div className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 bg-white rounded-2xl border border-slate-200">
              <button
                type="button"
                onClick={() => setReportSubTab('breakdown')}
                className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  reportSubTab === 'breakdown'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Book Breakdown Call
              </button>
              <button
                type="button"
                onClick={() => setReportSubTab('relocation')}
                className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  reportSubTab === 'relocation'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Line Relocation
              </button>
            </div>

            {reportSubTab === 'breakdown' ? (
              <form onSubmit={handleBreakdownSubmit} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs text-xs">
                {guestTicketId && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Breakdown Ticket Logged</span>
                    </div>
                    <div className="font-mono font-black text-sm">{guestTicketId}</div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase block">Fault Category *</label>
                  <input
                    required
                    value={faultCategory}
                    onChange={(e) => setFaultCategory(e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Urgency</label>
                    <select
                      value={urgency}
                      onChange={(e) => setUrgency(e.target.value as RepairUrgency)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="CRITICAL">CRITICAL (Line Stop)</option>
                      <option value="WARNING">WARNING (Minor Fault)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Assign Mechanic</label>
                    <select
                      value={attendedBy}
                      onChange={(e) => setAttendedBy(e.target.value)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="">-- Open Floor Queue --</option>
                      {Object.entries(groupedTechnicians).map(([unitName, techs]) => (
                        <optgroup key={unitName} label={unitName}>
                          {techs.map((t) => (
                            <option key={t.uid || t.name} value={t.name}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                </div>

                {!user && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Reported By (Name / Line)</label>
                    <input
                      value={reportedBy}
                      onChange={(e) => setReportedBy(e.target.value)}
                      placeholder="e.g. Line 02 Supervisor"
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase block">Notes / Symptoms</label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Describe needle jam, motor noise, oil leak..."
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold text-sm cursor-pointer"
                >
                  {isSubmitting ? 'Submitting...' : 'Submit Breakdown Call'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRelocateSubmit} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs text-xs">
                {lineRelocateSuccess && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Asset moved to {machine.currentLine} ({machine.stationNo})</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Target Line *</label>
                    <select
                      value={targetLine}
                      onChange={(e) => setTargetLine(e.target.value as FloorLine)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      {FLOOR_LINE_OPTIONS.map((line) => (
                        <option key={line} value={line}>
                          {line}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Target Station *</label>
                    <input
                      required
                      value={targetStation}
                      onChange={(e) => setTargetStation(e.target.value)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    />
                  </div>
                </div>

                {!user && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">Moved By</label>
                    <input
                      value={movedBy}
                      onChange={(e) => setMovedBy(e.target.value)}
                      placeholder="Technician or supervisor name"
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase block">Relocation Reason *</label>
                  <input
                    required
                    value={lineRelocateReason}
                    onChange={(e) => setLineRelocateReason(e.target.value)}
                    placeholder="Style changeover / line balancing"
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm cursor-pointer"
                >
                  {isSubmitting ? 'Moving...' : 'Confirm Line Relocation'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ─── 4B. OVERLAY: PREVENTIVE MAINTENANCE (PPM) ──────────────────── */}
      {activeTab === 'ppm' && (
        <div className="fixed inset-0 z-[60] bg-slate-50 overflow-y-auto pb-safe flex flex-col">
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              aria-label="Back to asset hub"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Preventive Maintenance (PPM)</h2>
              <p className="text-[11px] font-mono text-slate-500">{machine.id} • {currentIstMonthLabel}</p>
            </div>
          </div>

          <form onSubmit={handlePpmSubmit} className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4 text-xs">
            <div className="bg-white rounded-3xl border border-slate-200 p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-400">Schedule Status</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {activePpmSchedule ? `${activePpmSchedule.frequency} · ${activePpmSchedule.task}` : 'Ad-Hoc Monthly Checklist'}
                </div>
                {activePpmSchedule?.nextDue && (
                  <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1 mt-0.5">
                    <Clock className="w-3 h-3" /> Due: {activePpmSchedule.nextDue}
                  </div>
                )}
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px] shrink-0">
                {currentIstMonthLabel}
              </span>
            </div>

            {ppmDoneSuccess && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>PPM Checklist completed &amp; recorded!</span>
              </div>
            )}

            <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                  Inspection Checklist ({checkedActivities.size}/{ppmChecklistItems.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setCheckedActivities(new Set(ppmChecklistItems))}
                  className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  Check all
                </button>
              </div>

              <div className="space-y-2">
                {ppmChecklistItems.map((item) => {
                  const checked = checkedActivities.has(item);
                  return (
                    <label
                      key={item}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                        checked
                          ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setCheckedActivities((prev) => {
                            const next = new Set(prev);
                            if (next.has(item)) next.delete(item);
                            else next.add(item);
                            return next;
                          });
                        }}
                        className="mt-0.5 w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                      />
                      <span className="font-medium leading-snug">{item}</span>
                    </label>
                  );
                })}
              </div>

              {!user && (
                <div className="space-y-1 pt-2">
                  <label className="font-bold text-slate-700 uppercase block">Performed By *</label>
                  <input
                    required
                    value={ppmPerformedBy}
                    onChange={(e) => setPpmPerformedBy(e.target.value)}
                    placeholder="Technician name"
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              )}

              <div className="space-y-1 pt-1">
                <label className="font-bold text-slate-700 uppercase block">Inspection Notes</label>
                <textarea
                  rows={2}
                  value={ppmNotes}
                  onChange={(e) => setPpmNotes(e.target.value)}
                  placeholder="Observations, parts replaced, oil level notes..."
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <button
                type="submit"
                disabled={!isPpmChecklistComplete || isSubmitting}
                className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{isSubmitting ? 'Submitting...' : 'Complete & Sign Off PPM'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── 4C. OVERLAY: UNIT RELOCATION REQUEST ───────────────────────── */}
      {activeTab === 'relocate' && (
        <div className="fixed inset-0 z-[60] bg-slate-50 overflow-y-auto pb-safe flex flex-col">
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              aria-label="Back to asset hub"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Unit Relocation Request</h2>
              <p className="text-[11px] font-mono text-slate-500">
                {machine.id} • Current: {machine.unit || 'UNIT - 1'}
              </p>
            </div>
          </div>

          <form onSubmit={handleUnitRelocationRequest} className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4 text-xs">
            <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs">
              {unitRequestId && (
                <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                    <span>Unit Relocation Request Submitted</span>
                  </div>
                  <div className="font-mono font-black text-sm">{unitRequestId}</div>
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase block">Destination Unit *</label>
                <select
                  value={targetUnit}
                  onChange={(e) => setTargetUnit(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                >
                  {destinationUnitOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase block">Justification *</label>
                <textarea
                  required
                  rows={3}
                  value={unitRelocateReason}
                  onChange={(e) => setUnitRelocateReason(e.target.value)}
                  placeholder="Order transfer, line balancing, or unit maintenance..."
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm cursor-pointer"
              >
                {isSubmitting ? 'Submitting...' : 'Submit Unit Relocation Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── 5. HISTORY MODAL ───────────────────────────────────────────── */}
      {isHistoryModalOpen && (
        <AssetHistoryModal
          isOpen={isHistoryModalOpen}
          onClose={() => setIsHistoryModalOpen(false)}
          machine={machine}
        />
      )}
    </div>
  );
}

export default function ScanAssetPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-slate-100 text-slate-800 flex items-center justify-center p-6">
          <LoadingWaveMark size="xl" />
        </div>
      }
    >
      <MobileScanContent />
    </Suspense>
  );
}
