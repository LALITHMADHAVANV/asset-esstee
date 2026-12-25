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
import { canonicalCompanySlug } from '@/lib/companyIdentity';
import { getPpmChecklistItems } from '@/lib/ppmChecklist';
import { resolveMachineDepartment, resolveUserTrade, resolveWorkTrade } from '@/lib/constants/departments';
import { textValue } from '@/lib/textValue';
import { LoadingWaveMark } from '@/components/layout/PageLoadingIndicator';

interface PublicTechItem {
  uid: string;
  name: string;
  role: string;
  department?: string;
  unit: string;
  employeeId?: string;
}

interface PendingUnitRelocation {
  id: string;
  machineId: string;
  fromUnit: string;
  toUnit: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  status: string;
}

interface BreakdownDraft {
  faultType?: string;
  urgency?: RepairUrgency;
  faultNotes?: string;
  attendedBy?: string;
  reportedBy?: string;
}

const FLOOR_LINE_OPTIONS: FloorLine[] = [
  'Line 01',
  'Line 02',
  'Line 03',
  'Line 04',
  'Line 05',
  'Line 06',
  'Line 07',
  'Line 08',
  'Buffer Workshop',
];

const FAULT_OPTIONS_BY_CATEGORY: Record<string, string[]> = {
  MACHINE: [
    'Skipping Stitches / Looper Timing Misalignment',
    'Thread Breakage / Tension Assembly Fault',
    'Needle Bar Jam / Hook Collision',
    'Oil Leak / Auto-Lubrication Pump Failure',
    'Servo Motor / Control Box Error',
    'Belt Slippage / Pulley Noise',
    'Thread Trimmer Knife Blunt / Solenoid Fault',
    'Other Mechanical / Electrical Fault',
  ],
  TABLE: [
    'Table Surface Damaged / Laminate Chipped',
    'Stand Leg Bent / Leveling Bolt Fault',
    'Edge Binding Loose / Frame Weld Crack',
  ],
  CHAIR: [
    'Pneumatic Gas Cylinder Sinking / Pressure Loss',
    'Caster Wheel Jammed / Base Crack',
    'Backrest / Seat Cushion Detached',
  ],
  LIGHT: [
    'High-Bay / Task Light Flickering or Dead Ballast',
    'Power Switch / Wiring Short',
    'Mounting Bracket Loose',
  ],
  FAN: [
    'Industrial Fan Motor Bearing Noise / Blade Vibration',
    'Regulator / Capacitor Failure',
    'Guard Grill Loose',
  ],
  UTILITY: [
    'Steam Boiler Heating Element / Pressure Valve Drop',
    'Pneumatic Compressor Air Leak / Filter Blockage',
    'Vacuum Motor Suction Loss',
  ],
  VEHICLE: [
    'Vehicle Engine / Drive System Fault',
    'Wheel / Brake Assembly Jam',
    'Battery / Electrical Fault',
  ],
  APPLIANCES: [
    'Appliance Power Supply / Control Fault',
    'Heating / Cooling Element Fault',
    'Body Damage / Loose Fixture',
  ],
  FURNITURE: [
    'Furniture Structural / Mounting Damage',
    'Leveling Pad / Drawer Channel Fault',
  ],
};

function normalizeAssetCategory(category?: string, type?: string, id?: string): string {
  const raw = (category || '').toUpperCase();
  if (
    ['TABLE', 'CHAIR', 'LIGHT', 'FAN', 'UTILITY', 'VEHICLE', 'APPLIANCES', 'FURNITURE', 'MACHINE'].includes(
      raw
    )
  ) {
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

function readBreakdownDraft(key: string): BreakdownDraft {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as BreakdownDraft) : {};
  } catch {
    return {};
  }
}

function formatIstMonthKey(isoDate?: string): string {
  const dt = isoDate ? new Date(isoDate) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'long',
    year: 'numeric',
  });
}

function MobileScanContent() {
  const params = useParams();
  const { user, isLoading: authLoading } = useAuth();
  const pathname = usePathname() || '';
  const searchParams = useSearchParams();

  const pathMatch = canonicalCompanySlug(pathname.match(/^\/([^/]+)\/scan\//)?.[1] || '');
  const queryCompany = canonicalCompanySlug(searchParams.get('company') || '');
  const userSlug = canonicalCompanySlug(user?.companySlug || '');
  const resolvedSlug = pathMatch || queryCompany || userSlug || 'esstee';
  const machineId = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';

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
  if (user && expectedCompany && userSlug && expectedCompany !== userSlug) {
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

  return (
    <ScannedAssetWorkspace
      key={`${resolvedSlug}:${machineId}`}
      companySlug={resolvedSlug}
      machineId={machineId}
    />
  );
}

function ScannedAssetWorkspace({
  companySlug,
  machineId,
}: {
  companySlug: string;
  machineId: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = (searchParams.get('tab') || '').toLowerCase();
  const ppmIdParam = (searchParams.get('ppmId') || '').trim();
  const initialTab: 'home' | 'report' | 'ppm' | 'relocate' =
    rawTab === 'report' || rawTab === 'ppm' || rawTab === 'relocate' ? rawTab : 'home';

  const { showToast } = useToast();
  const { user, role } = useAuth();

  const currentRole = normalizeRole(user?.role || role);
  const isManagerRole =
    Boolean(user) &&
    (currentRole === 'ADMIN' ||
      currentRole === 'ASSET_MANAGER' ||
      currentRole === 'HEAD_MECHANIC_MANAGER');

  const [machine, setMachine] = useState<Machine | null>(null);
  const [ppmList, setPpmList] = useState<PPMSchedule[]>([]);
  const [registeredTechs, setRegisteredTechs] = useState<PublicTechItem[]>([]);
  const [pendingUnitRelocation, setPendingUnitRelocation] = useState<PendingUnitRelocation | null>(null);
  const [assetHistoryCount, setAssetHistoryCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(machineId));
  const [loadError, setLoadError] = useState<string | null>(null);

  // Pair tab selection with rawTab source param so URL tab changes apply without setState-in-effect
  const [tabSelection, setTabSelection] = useState<{
    sourceParam: string;
    tab: 'home' | 'report' | 'ppm' | 'relocate';
  }>({ sourceParam: rawTab, tab: initialTab });

  const activeTab = tabSelection.sourceParam === rawTab ? tabSelection.tab : initialTab;
  const setActiveTab = (nextTab: 'home' | 'report' | 'ppm' | 'relocate') => {
    setTabSelection({ sourceParam: rawTab, tab: nextTab });
  };

  const [reportSubTab, setReportSubTab] = useState<'breakdown' | 'relocation'>('breakdown');
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Android Back / geartrack-back bridge listener
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGearTrackBack = (event: Event) => {
      if (isHistoryModalOpen) {
        event.preventDefault();
        setIsHistoryModalOpen(false);
        return;
      }
      if (activeTab !== initialTab && activeTab !== 'home') {
        event.preventDefault();
        setTabSelection({ sourceParam: rawTab, tab: 'home' });
      }
    };
    window.addEventListener('geartrack-back', handleGearTrackBack);
    return () => {
      window.removeEventListener('geartrack-back', handleGearTrackBack);
    };
  }, [isHistoryModalOpen, activeTab, initialTab, rawTab]);

  // Breakdown Form Draft State (lazily restored from sessionStorage)
  const draftKey = `scan-breakdown:${companySlug}:${machineId}`;
  const [faultType, setFaultType] = useState<string>(
    () => readBreakdownDraft(draftKey).faultType || 'Skipping Stitches / Looper Timing Misalignment'
  );
  const [urgency, setUrgency] = useState<RepairUrgency>(
    () => readBreakdownDraft(draftKey).urgency || 'CRITICAL'
  );
  const [faultNotes, setFaultNotes] = useState<string>(
    () => readBreakdownDraft(draftKey).faultNotes || ''
  );
  const [attendedBy, setAttendedBy] = useState<string>(
    () => readBreakdownDraft(draftKey).attendedBy || ''
  );
  const [reportedBy, setReportedBy] = useState<string>(
    () => readBreakdownDraft(draftKey).reportedBy || ''
  );
  const [guestTicketId, setGuestTicketId] = useState<string | null>(null);

  // Line Relocation Form
  const [targetLine, setTargetLine] = useState<FloorLine>('Line 01');
  const [targetStation, setTargetStation] = useState('Station 01');
  const [relocateReason, setRelocateReason] = useState('');
  const [movedBy, setMovedBy] = useState('');
  const [lineRelocateSuccess, setLineRelocateSuccess] = useState(false);

  // PPM Checklist Overlay
  const [ppmPerformedBy, setPpmPerformedBy] = useState('');
  const [ppmNotes, setPpmNotes] = useState('');
  const [checkedActivities, setCheckedActivities] = useState<Set<string>>(new Set());
  const [ppmDoneSuccess, setPpmDoneSuccess] = useState(false);
  const [allowAdHocPpm, setAllowAdHocPpm] = useState(false);

  // Unit Relocate Request Overlay
  const [targetUnit, setTargetUnit] = useState('UNIT-2');
  const [reason, setReason] = useState('');
  const [unitRequestId, setUnitRequestId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !machineId) return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ faultType, urgency, faultNotes, attendedBy, reportedBy })
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [draftKey, machineId, faultType, urgency, faultNotes, attendedBy, reportedBy]);

  // Fetch public scan payload
  useEffect(() => {
    if (!machineId) return;

    let active = true;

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

        const cat = normalizeAssetCategory(found.category, found.type, found.id);
        const catFaults = FAULT_OPTIONS_BY_CATEGORY[cat] || FAULT_OPTIONS_BY_CATEGORY.MACHINE;
        setFaultType((prev) =>
          prev === 'Skipping Stitches / Looper Timing Misalignment' ? catFaults[0] : prev
        );

        if (Array.isArray(data.ppmSchedules)) setPpmList(data.ppmSchedules);
        if (Array.isArray(data.technicians)) setRegisteredTechs(data.technicians);
        if (data.pendingUnitRelocation) setPendingUnitRelocation(data.pendingUnitRelocation);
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

  const faultOptions = useMemo(() => {
    const cat = normalizeAssetCategory(machine?.category, machine?.type, machine?.id);
    return FAULT_OPTIONS_BY_CATEGORY[cat] || FAULT_OPTIONS_BY_CATEGORY.MACHINE;
  }, [machine?.category, machine?.type, machine?.id]);

  // Sort technicians: matching department/trade and machine's unit first, then group by unit
  const groupedTechnicians = useMemo(() => {
    const machineUnit = machine?.unit || '';
    const expectedTrade = machine
      ? resolveWorkTrade({
          machine,
          category: machine.category,
          machineType: machine.type,
          machineId: machine.id,
          department: machine.department,
        })
      : 'MECHANIC';
    const sorted = [...registeredTechs].sort((a, b) => {
      const aTradeMatch = resolveUserTrade(a.role, a.department) === expectedTrade ? 1 : 0;
      const bTradeMatch = resolveUserTrade(b.role, b.department) === expectedTrade ? 1 : 0;
      if (aTradeMatch !== bTradeMatch) return bTradeMatch - aTradeMatch;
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
  }, [registeredTechs, machine]);

  const currentIstMonthLabel = useMemo(() => formatIstMonthKey(), []);

  // Select matching non-completed ppmIdParam else first non-completed schedule
  const activePpmSchedule = useMemo(() => {
    if (ppmIdParam) {
      const exactNonCompleted = ppmList.find(
        (p) =>
          p.status !== 'COMPLETED' &&
          textValue(p.id).trim().toLowerCase() === ppmIdParam.toLowerCase()
      );
      if (exactNonCompleted) return exactNonCompleted;
    }
    return ppmList.find((p) => p.status !== 'COMPLETED') || null;
  }, [ppmList, ppmIdParam]);

  const completedCurrentMonthPpm = useMemo(() => {
    return (
      ppmList.find(
        (p) =>
          p.status === 'COMPLETED' &&
          formatIstMonthKey(p.completedAt || p.lastServiced) === currentIstMonthLabel
      ) || null
    );
  }, [ppmList, currentIstMonthLabel]);

  const ppmChecklistItems = useMemo(
    () => getPpmChecklistItems(activePpmSchedule?.frequency),
    [activePpmSchedule?.frequency]
  );

  const isPpmChecklistComplete =
    ppmChecklistItems.length > 0 &&
    ppmChecklistItems.every((item) => checkedActivities.has(item));

  const destinationUnitOptions = useMemo(() => {
    return FACTORY_UNITS.filter(
      (u) => u.id !== 'All Units' && !matchesUnit(machine?.unit, u.id)
    );
  }, [machine?.unit]);

  const handleOpenPpmPage = async () => {
    setPpmDoneSuccess(false);
    setAllowAdHocPpm(false);
    setCheckedActivities(new Set());
    try {
      const res = await fetch(
        `/api/public/scan?company=${encodeURIComponent(companySlug)}&id=${encodeURIComponent(machineId)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.ppmSchedules)) setPpmList(data.ppmSchedules);
      }
    } catch {
      // Keep cached ppmList when offline
    }
    setActiveTab('ppm');
  };

  const handleBreakdownSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    const trimmedFault = faultType.trim();
    if (!trimmedFault) {
      showToast('Please enter a fault type', 'warning');
      return;
    }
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
          assetCategory: normalizeAssetCategory(
            machine.category,
            machine.type,
            machine.id
          ) as Machine['category'],
          assetCategoryLabel: assetCategoryLabel(machine.category),
          line: machine.currentLine,
          reportedAt: new Date().toISOString(),
          reportedBy: reporter,
          faultCategory: trimmedFault,
          faultDetails: faultNotes.trim() || 'Logged via QR sticker scan.',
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
            faultCategory: trimmedFault,
            notes: faultNotes.trim() || 'Logged via QR sticker scan.',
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
      setFaultNotes('');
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
          relocateReason.trim() || 'Line rebalancing via QR scan',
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
            machineId: machine.id,
            targetLine,
            station: targetStation.trim() || 'Station 01',
            reason: relocateReason.trim() || 'Line rebalancing via QR scan',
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
              status: targetLine === 'Buffer Workshop' ? 'BUFFER' : 'ACTIVE',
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

      const nowIso = new Date().toISOString();
      if (activePpmSchedule) {
        setPpmList((prev) =>
          prev.map((p) =>
            p.id === activePpmSchedule.id
              ? {
                  ...p,
                  status: 'COMPLETED',
                  lastServiced: nowIso.slice(0, 10),
                  completedAt: nowIso,
                  assignedTo: performedBy,
                  technicianNotes: ppmNotes.trim() || p.technicianNotes,
                }
              : p
          )
        );
      } else {
        setPpmList((prev) => [
          {
            id: result.scheduleId || `PPM-${machine.id}`,
            machineId: machine.id,
            unit: machine.unit,
            task,
            intervalDays: 30,
            frequency,
            lastServiced: nowIso.slice(0, 10),
            nextDue: nowIso.slice(0, 10),
            status: 'COMPLETED',
            assignedTo: performedBy,
            completedAt: nowIso,
            technicianNotes: ppmNotes.trim(),
          },
          ...prev,
        ]);
      }

      setPpmDoneSuccess(true);
      setAllowAdHocPpm(false);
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
            reason: reason.trim() || 'Inter-unit transfer request',
            requestedBy: user?.name || reportedBy.trim() || 'Floor QR Scan',
          }),
        }
      );
      const result = await res.json();
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Failed to submit unit relocation request');
      }
      setUnitRequestId(result.requestId || 'SUBMITTED');
      if (result.request) setPendingUnitRelocation(result.request);
      setReason('');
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

  const handleBackNavigation = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(`/${companySlug}/dashboard`);
  };

  const showCompletedForMonth =
    ppmDoneSuccess || (!activePpmSchedule && Boolean(completedCurrentMonthPpm));
  const showNoActiveSchedule =
    !activePpmSchedule && !completedCurrentMonthPpm && !ppmDoneSuccess && !allowAdHocPpm;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 p-4 sm:p-6 pb-safe flex flex-col items-center">
      {/* ─── 2. MOBILE TOP BAR ──────────────────────────────────────────── */}
      <header className="w-full max-w-lg flex items-center justify-between gap-2 mb-4">
        {!user ? (
          <Link
            href={`/${companySlug}/login`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign in</span>
          </Link>
        ) : (
          <button
            type="button"
            onClick={handleBackNavigation}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
        )}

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
                  {machine.area || resolveMachineDepartment(machine)}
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

        {/* 3 Stacked Full-Width Action Buttons */}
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
                  activeTab === 'report'
                    ? 'bg-white/15 text-white'
                    : 'bg-rose-50 text-rose-600 border border-rose-200'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">Breakdown / Line Changes</div>
                <div
                  className={`text-[11px] ${
                    activeTab === 'report' ? 'text-rose-100' : 'text-slate-500'
                  }`}
                >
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
                  activeTab === 'ppm'
                    ? 'bg-white/15 text-white'
                    : 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                }`}
              >
                <CalendarCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">PPM</div>
                <div
                  className={`text-[11px] ${
                    activeTab === 'ppm' ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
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
                  activeTab === 'relocate'
                    ? 'bg-white/15 text-white'
                    : 'bg-indigo-50 text-indigo-600 border border-indigo-200'
                }`}
              >
                <ArrowRightLeft className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold">Unit Relocate</div>
                <div
                  className={`text-[11px] ${
                    activeTab === 'relocate' ? 'text-indigo-100' : 'text-slate-500'
                  }`}
                >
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
              aria-label="Back to scanned asset"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Breakdown / Line Changes</h2>
              <p className="text-[11px] font-mono text-slate-500">
                {machine.id} • {machine.currentLine}
              </p>
            </div>
          </div>

          <div className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4">
            <div role="tablist" className="grid grid-cols-2 gap-2 p-1 bg-white rounded-2xl border border-slate-200">
              <button
                type="button"
                role="tab"
                aria-selected={reportSubTab === 'breakdown'}
                onClick={() => setReportSubTab('breakdown')}
                className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  reportSubTab === 'breakdown'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Book Breakdown
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reportSubTab === 'relocation'}
                onClick={() => setReportSubTab('relocation')}
                className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  reportSubTab === 'relocation'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Line Relocate
              </button>
            </div>

            {reportSubTab === 'breakdown' ? (
              <form
                onSubmit={handleBreakdownSubmit}
                className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs text-xs"
              >
                {guestTicketId && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Breakdown Ticket Logged</span>
                    </div>
                    <div className="font-mono font-black text-sm">{guestTicketId}</div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="scan-fault-type-input" className="font-bold text-slate-700 uppercase block">
                      Fault Type *
                    </label>
                    {faultType && (
                      <button
                        type="button"
                        onClick={() => setFaultType('')}
                        className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        Clear &amp; type
                      </button>
                    )}
                  </div>
                  <input
                    id="scan-fault-type-input"
                    type="text"
                    required
                    list="scan-fault-options"
                    value={faultType}
                    onChange={(e) => setFaultType(e.target.value)}
                    placeholder="Type fault type or choose a quick suggestion below..."
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 focus:bg-white transition"
                  />
                  <datalist id="scan-fault-options">
                    {faultOptions.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {faultOptions.map((opt) => {
                      const active = faultType.trim() === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setFaultType(opt)}
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                            active
                              ? 'bg-rose-50 text-rose-800 border-rose-300'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="font-bold text-slate-700 uppercase block">Severity *</span>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label
                      className={`p-3 rounded-2xl border cursor-pointer transition flex items-start gap-2 ${
                        urgency === 'CRITICAL'
                          ? 'bg-rose-50 border-rose-400 text-rose-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="urgency"
                        value="CRITICAL"
                        checked={urgency === 'CRITICAL'}
                        onChange={() => setUrgency('CRITICAL')}
                        className="mt-0.5 accent-rose-600 cursor-pointer"
                      />
                      <div>
                        <div className="font-extrabold">CRITICAL</div>
                        <div className="text-[10px] opacity-80">Production line stopped</div>
                      </div>
                    </label>

                    <label
                      className={`p-3 rounded-2xl border cursor-pointer transition flex items-start gap-2 ${
                        urgency === 'WARNING'
                          ? 'bg-amber-50 border-amber-400 text-amber-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="urgency"
                        value="WARNING"
                        checked={urgency === 'WARNING'}
                        onChange={() => setUrgency('WARNING')}
                        className="mt-0.5 accent-amber-600 cursor-pointer"
                      />
                      <div>
                        <div className="font-extrabold">WARNING</div>
                        <div className="text-[10px] opacity-80">Minor fault / running</div>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase block">
                    Assign Technician (Optional)
                  </label>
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
                            {t.name} ({t.role})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {!user && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 uppercase block">
                      Reported By (Name / Line)
                    </label>
                    <input
                      value={reportedBy}
                      onChange={(e) => setReportedBy(e.target.value)}
                      placeholder="e.g. Line 02 Supervisor"
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase block">Fault Notes</label>
                  <textarea
                    rows={3}
                    value={faultNotes}
                    onChange={(e) => setFaultNotes(e.target.value)}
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
              <form
                onSubmit={handleRelocateSubmit}
                className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs text-xs"
              >
                {lineRelocateSuccess && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>
                      Asset moved to {machine.currentLine} ({machine.stationNo})
                    </span>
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
                    value={relocateReason}
                    onChange={(e) => setRelocateReason(e.target.value)}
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
              aria-label="Back to scanned asset"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Preventive Maintenance (PPM)</h2>
              <p className="text-[11px] font-mono text-slate-500">
                {machine.id} • {currentIstMonthLabel} checklist
              </p>
            </div>
          </div>

          <div className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4 text-xs">
            <div className="bg-white rounded-3xl border border-slate-200 p-4 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400">
                  {currentIstMonthLabel} checklist
                </div>
                <div className="font-bold text-slate-900">
                  {activePpmSchedule
                    ? `${activePpmSchedule.frequency} · ${activePpmSchedule.task}`
                    : completedCurrentMonthPpm
                    ? `${completedCurrentMonthPpm.frequency} · ${completedCurrentMonthPpm.task}`
                    : 'No active PPM schedule'}
                </div>
                {activePpmSchedule && (
                  <div className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> Due: {activePpmSchedule.nextDue}
                    </span>
                    {activePpmSchedule.assignedTo && (
                      <span>• Assignee: {activePpmSchedule.assignedTo}</span>
                    )}
                  </div>
                )}
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px] shrink-0">
                {currentIstMonthLabel}
              </span>
            </div>

            {showCompletedForMonth ? (
              <div className="bg-white rounded-3xl border border-emerald-200 p-5 space-y-3 shadow-xs">
                <div className="flex items-center gap-2 text-emerald-800 font-extrabold text-sm">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>PPM completed for {currentIstMonthLabel}</span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Signed off by{' '}
                  <strong>
                    {completedCurrentMonthPpm?.assignedTo ||
                      user?.name ||
                      ppmPerformedBy ||
                      'Floor Technician'}
                  </strong>
                  {completedCurrentMonthPpm?.technicianNotes
                    ? ` — "${completedCurrentMonthPpm.technicianNotes}"`
                    : '.'}
                </p>
              </div>
            ) : showNoActiveSchedule ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-6 text-center space-y-3 shadow-xs">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-extrabold text-slate-900">
                    No active PPM schedule
                  </div>
                  <p className="text-slate-500 leading-relaxed">
                    No pending or due PPM schedule is currently assigned to {machine.id}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAllowAdHocPpm(true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Run Ad-Hoc Monthly Checklist
                </button>
              </div>
            ) : (
              <form onSubmit={handlePpmSubmit} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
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
                  {ppmChecklistItems.map((item, idx) => {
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
                        <span className="font-medium leading-snug">
                          {idx + 1}. {item}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {!user && (
                  <div className="space-y-1 pt-2">
                    <label className="font-bold text-slate-700 uppercase block">Completed by *</label>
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
                  <label className="font-bold text-slate-700 uppercase block">Additional notes</label>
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
                  <span>
                    {isSubmitting
                      ? 'Submitting...'
                      : `Complete PPM (${checkedActivities.size}/${ppmChecklistItems.length})`}
                  </span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ─── 4C. OVERLAY: UNIT RELOCATION REQUEST ───────────────────────── */}
      {activeTab === 'relocate' && (
        <div className="fixed inset-0 z-[60] bg-slate-50 overflow-y-auto pb-safe flex flex-col">
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              aria-label="Back to scanned asset"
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

          <div className="w-full max-w-lg mx-auto p-4 sm:p-6 space-y-4 text-xs">
            {unitRequestId && (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                  <span>Request {unitRequestId} submitted</span>
                </div>
              </div>
            )}

            {pendingUnitRelocation ? (
              <div className="bg-amber-50 rounded-3xl border border-amber-200 p-5 space-y-2 shadow-xs">
                <div className="font-extrabold text-amber-900 flex items-center gap-2 text-sm">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Unit relocation request pending</span>
                </div>
                <p className="text-amber-900 leading-relaxed">
                  Transfer <strong>{pendingUnitRelocation.fromUnit}</strong> →{' '}
                  <strong>{pendingUnitRelocation.toUnit}</strong> ({pendingUnitRelocation.id})
                </p>
                <div className="text-[11px] text-amber-800 space-y-0.5">
                  <div>Reason: {pendingUnitRelocation.reason}</div>
                  <div>
                    Requested by {pendingUnitRelocation.requestedBy} on{' '}
                    {new Date(pendingUnitRelocation.requestedAt).toLocaleDateString('en-IN')}
                  </div>
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleUnitRelocationRequest}
                className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs"
              >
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
                  <label className="font-bold text-slate-700 uppercase block">Reason *</label>
                  <textarea
                    required
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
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
              </form>
            )}
          </div>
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
