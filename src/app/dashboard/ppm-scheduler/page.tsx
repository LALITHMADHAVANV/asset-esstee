'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  CalendarCheck,
  CalendarDays,
  Check,
  X,
  Search,
  Sparkles,
  CheckCheck,
  Camera,
  Edit3,
  Play,
  Pause,
  ClipboardList,
  Clock,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  Machine,
  PPMSchedule,
  PPMFrequency,
  RepairTicket,
  UserProfile,
} from '@/types/cmms';
import {
  subscribeMachines,
  subscribePPMSchedules,
  subscribeRepairs,
  createPPMSchedule,
  createBulkPPMSchedules,
  startPPMTask,
  completePPMTask,
  apiFetch,
} from '@/lib/services/cmmsService';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { useNav } from '@/context/NavContext';
import { matchesUnit, isUserAdmin, getFactoryUnitsFromSettings } from '@/lib/constants/units';
import { normalizeRole, isTechnicalRole, canManageOperations } from '@/lib/constants/roles';
import { getUserAllowedCategories, isCategoryAllowedForUser } from '@/lib/constants/departments';
import { MONTHLY_PPM_ACTIVITIES, SIX_MONTH_PPM_EXTRA_ACTIVITY } from '@/lib/ppmChecklist';
import { textValue } from '@/lib/textValue';

type PpmCategory = 'ALL' | 'ACTIVE' | 'OVERDUE' | 'DUE_SOON' | 'COMPLETED';
type MachinePpmCategory = 'NONE' | 'COMPLETED' | 'OVERDUE' | 'DUE_SOON' | 'ACTIVE';
type MonthMarkStatus = 'DONE' | 'OVERDUE' | 'UPCOMING' | 'NONE';
type MainAssetCategory = 'MACHINE' | 'FURNITURE' | 'APPLIANCES' | 'UTILITY' | 'VEHICLE';

const ASSET_CATEGORY_OPTIONS: Array<{ id: MainAssetCategory; label: string }> = [
  { id: 'MACHINE', label: 'Sewing Machine' },
  { id: 'FURNITURE', label: 'Furniture' },
  { id: 'APPLIANCES', label: 'Appliances' },
  { id: 'UTILITY', label: 'Plant Utilities' },
  { id: 'VEHICLE', label: 'Vehicles & Trolleys' },
];

function getMachineMainCategory(machine: Machine): MainAssetCategory {
  const cat = String(machine.category || '').trim().toUpperCase();
  const type = String(machine.type || '').trim().toUpperCase();
  if (cat === 'FURNITURE' || cat === 'TABLE' || cat === 'CHAIR' || type.startsWith('TABLE_') || type.startsWith('CHAIR_')) {
    return 'FURNITURE';
  }
  if (cat === 'APPLIANCES' || type.startsWith('APPLIANCE')) {
    return 'APPLIANCES';
  }
  if (cat === 'VEHICLE' || type.startsWith('VEHICLE_')) {
    return 'VEHICLE';
  }
  if (
    cat === 'UTILITY' ||
    cat === 'LIGHT' ||
    cat === 'FAN' ||
    type.startsWith('LIGHT_') ||
    type.startsWith('FAN_')
  ) {
    return 'UTILITY';
  }
  return 'MACHINE';
}

interface MonthCellStatus {
  status: MonthMarkStatus;
  completedBy?: string;
  completedAt?: string;
  task?: string;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function hasAllUnitsAccess(unit?: string | null): boolean {
  const clean = textValue(unit).trim().toLowerCase();
  return !clean || clean === 'all' || clean === 'all units' || clean === 'plant-wide';
}

function matchesAssignee(
  assignedTo?: string | null,
  userName?: string | null,
  username?: string | null
): boolean {
  const assigned = textValue(assignedTo).trim().toLowerCase();
  if (!assigned) return false;
  const full = textValue(userName).trim().toLowerCase();
  const handle = textValue(username).trim().toLowerCase();
  if (full && (assigned === full || assigned === full.split(' ')[0])) return true;
  if (handle && assigned === handle) return true;
  return false;
}

function renderSixMonthAggregateCell(cells: MonthCellStatus[]) {
  if (cells.some((c) => c.status === 'DONE')) {
    return <Check className="w-4 h-4 text-emerald-600 mx-auto" />;
  }
  if (cells.some((c) => c.status === 'OVERDUE')) {
    return <X className="w-4 h-4 text-rose-500 mx-auto" />;
  }
  if (cells.some((c) => c.status === 'UPCOMING')) {
    return <Clock className="w-3.5 h-3.5 text-amber-500 mx-auto" />;
  }
  return <span className="text-slate-300 font-mono">—</span>;
}

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateSafe(val?: string | null): Date | null {
  if (!val) return null;
  const dt = new Date(val);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function isPpmRepairRecord(r: RepairTicket): boolean {
  const fc = textValue(r.faultCategory).trim().toLowerCase();
  return (
    fc === 'preventive overhaul' ||
    fc === 'scheduled ppm overhaul' ||
    fc.includes('ppm') ||
    fc.includes('preventive')
  );
}

interface PpmStatusMarkProps {
  cell: MonthCellStatus;
  monthLabel: string;
  machineId: string;
  onClick?: () => void;
}

function PpmStatusMark({ cell, monthLabel, machineId, onClick }: PpmStatusMarkProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ top: number; left: number } | null>(null);

  const showTooltip = () => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    setTooltipPos({
      top: rect.top - 8,
      left: Math.min(window.innerWidth - 120, Math.max(120, rect.left + rect.width / 2)),
    });
  };

  const hideTooltip = () => setTooltipPos(null);

  const markContent = (() => {
    if (cell.status === 'DONE') {
      return (
        <span className="inline-flex w-6 h-6 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 items-center justify-center font-black text-xs">
          <Check className="w-3.5 h-3.5 stroke-[2.75]" />
        </span>
      );
    }
    if (cell.status === 'OVERDUE') {
      return (
        <span className="inline-flex w-6 h-6 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 items-center justify-center font-black text-xs">
          <X className="w-3.5 h-3.5 stroke-[2.75]" />
        </span>
      );
    }
    if (cell.status === 'UPCOMING') {
      return (
        <span className="inline-flex w-6 h-6 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 items-center justify-center font-black text-xs">
          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
        </span>
      );
    }
    return <span className="text-slate-300 font-mono text-xs select-none">—</span>;
  })();

  const statusText =
    cell.status === 'DONE'
      ? 'Completed'
      : cell.status === 'OVERDUE'
      ? 'Overdue'
      : cell.status === 'UPCOMING'
      ? 'Scheduled / Due'
      : 'Not Scheduled';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onClick}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
        aria-label={`${machineId} ${monthLabel}: ${statusText}`}
        className="w-full h-8 flex items-center justify-center rounded-lg hover:bg-slate-100/80 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        {markContent}
      </button>

      {tooltipPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            style={{ top: tooltipPos.top, left: tooltipPos.left }}
            className="fixed -translate-x-1/2 -translate-y-full z-[90] pointer-events-none bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-[11px] text-slate-700 w-52 space-y-0.5"
          >
            <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
              <span className="font-mono">{machineId}</span>
              <span className="text-slate-400">{monthLabel}</span>
            </div>
            <div
              className={`font-bold ${
                cell.status === 'DONE'
                  ? 'text-emerald-700'
                  : cell.status === 'OVERDUE'
                  ? 'text-rose-600'
                  : cell.status === 'UPCOMING'
                  ? 'text-amber-700'
                  : 'text-slate-400'
              }`}
            >
              {statusText}
            </div>
            {cell.task && <div className="text-slate-500 truncate">{cell.task}</div>}
            {cell.completedBy && (
              <div className="text-slate-600">
                Done by: <span className="font-semibold text-slate-800">{cell.completedBy}</span>
              </div>
            )}
            {cell.completedAt && (
              <div className="font-mono text-[10px] text-slate-400">
                Date:{' '}
                {new Date(cell.completedAt).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}

export default function PPMSchedulerPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { user, role } = useAuth();
  const { selectedUnit, setSelectedUnit } = useNav();

  const currentRole = normalizeRole(user?.role || role);
  const companySlug = textValue(user?.companySlug || 'esstee').toLowerCase();
  const canSwitchUnits = isUserAdmin(currentRole);
  const canBulkSchedule = canManageOperations(currentRole);

  const [machines, setMachines] = useState<Machine[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [techUsers, setTechUsers] = useState<UserProfile[]>([]);
  const [configuredUnitNames, setConfiguredUnitNames] = useState<string[]>(['UNIT - 1', 'UNIT-2']);

  // Toolbar & Filter State
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [isSamplePreview, setIsSamplePreview] = useState(false);
  const [activeTab, setActiveTab] = useState<PpmCategory>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedZone, setSelectedZone] = useState<string>('ALL');
  const [selectedLine, setSelectedLine] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Auto-scroll Matrix Viewport
  const tableViewportRef = useRef<HTMLDivElement | null>(null);
  const [isAutoScrollEnabled, setIsAutoScrollEnabled] = useState(false);
  const isHoveringTableRef = useRef(false);

  // Custom Select & Bulk Modal State
  const [isCustomSelectMode, setIsCustomSelectMode] = useState(false);
  const [customSelectedMachineIds, setCustomSelectedMachineIds] = useState<Set<string>>(new Set());
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkTargetMode, setBulkTargetMode] = useState<'FILTERED' | 'CUSTOM'>('FILTERED');
  const [bulkSelectedType, setBulkSelectedType] = useState<string>('ALL');
  const [bulkSelectedCategory, setBulkSelectedCategory] = useState<string>('ALL');
  const [bulkSelectedZone, setBulkSelectedZone] = useState<string>('ALL');
  const [bulkSelectedLine, setBulkSelectedLine] = useState<string>('ALL');
  const [bulkTaskName, setBulkTaskName] = useState('Monthly Overhaul & Mechanical Lubrication');
  const [bulkFrequency, setBulkFrequency] = useState<PPMFrequency>('Monthly');
  const [bulkIntervalDays, setBulkIntervalDays] = useState<number>(30);
  const [bulkStartDate, setBulkStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return toDateKey(d);
  });
  const [bulkAssignedTechnician, setBulkAssignedTechnician] = useState<string>('');
  const [isSubmittingBulk, setIsSubmittingBulk] = useState(false);

  // Single Machine Schedule Modal State
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [selectedMachineForSchedule, setSelectedMachineForSchedule] = useState<Machine | null>(null);
  const [taskName, setTaskName] = useState('Routine Preventative Maintenance & Lubrication');
  const [frequency, setFrequency] = useState<PPMFrequency>('Monthly');
  const [intervalDays, setIntervalDays] = useState<number>(30);
  const [nextDueDate, setNextDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return toDateKey(d);
  });
  const [assignedTechnician, setAssignedTechnician] = useState<string>('');
  const [isSubmittingSchedule, setIsSubmittingSchedule] = useState(false);

  // Activity Checklist Modal State
  const [checklistMachine, setChecklistMachine] = useState<Machine | null>(null);

  // Complete PPM Modal State
  const [isCompleteModalOpen, setIsCompleteModalOpen] = useState(false);
  const [selectedPpmForComplete, setSelectedPpmForComplete] = useState<PPMSchedule | null>(null);
  const [completionNotes, setCompletionNotes] = useState('');
  const [completionDuration, setCompletionDuration] = useState<number>(30);
  const [completionProofImg, setCompletionProofImg] = useState<string | null>(null);
  const [isSubmittingComplete, setIsSubmittingComplete] = useState(false);

  // 1. Live Subscriptions
  useEffect(() => {
    const unsubMachines = subscribeMachines((data) => {
      if (Array.isArray(data)) setMachines(data);
    });
    const unsubPpm = subscribePPMSchedules((data) => {
      if (Array.isArray(data)) setPpmSchedules(data);
    });
    const unsubRepairs = subscribeRepairs((data) => {
      if (Array.isArray(data)) setRepairs(data);
    });
    return () => {
      unsubMachines();
      unsubPpm();
      unsubRepairs();
    };
  }, []);

  // 2. Fetch Technicians from /api/users
  useEffect(() => {
    let active = true;
    async function loadTechnicians() {
      try {
        const res = await apiFetch('/api/users');
        if (!res.ok) return;
        const json = await res.json();
        const usersList: UserProfile[] = Array.isArray(json?.users) ? json.users : [];
        const technical = usersList.filter(
          (u) => u.status !== 'INACTIVE' && isTechnicalRole(u.role)
        );
        if (active) setTechUsers(technical);
      } catch {
        // Silent fallback when offline
      }
    }
    loadTechnicians();
    const rafId = window.requestAnimationFrame(() => {
      const units = getFactoryUnitsFromSettings()
        .map((u) => u.code || u.name)
        .filter(Boolean);
      if (units.length > 0) setConfiguredUnitNames(units);
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const availableUnits = useMemo(() => {
    const seen = new Map<string, string>();
    const addUnit = (raw?: string | null) => {
      const clean = textValue(raw).trim();
      if (!clean || hasAllUnitsAccess(clean)) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    };
    configuredUnitNames.forEach(addUnit);
    machines.forEach((m) => addUnit(m.unit));
    addUnit(selectedUnit);
    return Array.from(seen.values());
  }, [configuredUnitNames, machines, selectedUnit]);

  const groupedTechnicians = useMemo(() => {
    const groups: Record<string, UserProfile[]> = {};
    techUsers.forEach((u) => {
      const unitKey = textValue(u.unit).trim() || 'All Units';
      if (!groups[unitKey]) groups[unitKey] = [];
      groups[unitKey].push(u);
    });
    return groups;
  }, [techUsers]);

  // Lock scoped non-admin users to their assigned unit if selectedUnit wasn't constrained
  useEffect(() => {
    if (!canSwitchUnits && user?.unit && !hasAllUnitsAccess(user.unit)) {
      setSelectedUnit(user.unit);
    }
  }, [canSwitchUnits, user?.unit, setSelectedUnit]);

  // 3. Unit & Category Scoping
  const hasCategoryRestriction = getUserAllowedCategories(user) !== 'ALL';

  const scopedMachines = useMemo(() => {
    const unitList = hasAllUnitsAccess(selectedUnit)
      ? machines
      : machines.filter((m) => matchesUnit(m.unit, selectedUnit));
    return hasCategoryRestriction
      ? unitList.filter((m) => isCategoryAllowedForUser(user, m))
      : unitList;
  }, [machines, selectedUnit, hasCategoryRestriction, user]);

  const scopedMachineIdSet = useMemo(() => {
    return new Set(scopedMachines.map((m) => textValue(m.id).trim().toUpperCase()));
  }, [scopedMachines]);

  const scopedPpm = useMemo(() => {
    if (hasAllUnitsAccess(selectedUnit) && !hasCategoryRestriction) return ppmSchedules;
    return ppmSchedules.filter((p) => {
      const idMatch = scopedMachineIdSet.has(textValue(p.machineId).trim().toUpperCase());
      if (hasCategoryRestriction) return idMatch;
      return idMatch || matchesUnit(p.unit, selectedUnit);
    });
  }, [ppmSchedules, selectedUnit, scopedMachineIdSet, hasCategoryRestriction]);

  const scopedRepairs = useMemo(() => {
    if (hasAllUnitsAccess(selectedUnit) && !hasCategoryRestriction) return repairs;
    return repairs.filter((r) => {
      const idMatch = scopedMachineIdSet.has(textValue(r.machineId).trim().toUpperCase());
      if (hasCategoryRestriction) return idMatch;
      return idMatch || matchesUnit(r.unit, selectedUnit);
    });
  }, [repairs, selectedUnit, scopedMachineIdSet, hasCategoryRestriction]);

  // Auto-scroll effect respecting hover and prefers-reduced-motion
  useEffect(() => {
    if (!isAutoScrollEnabled || typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      const vp = tableViewportRef.current;
      if (!vp || isHoveringTableRef.current) return;
      if (vp.scrollWidth <= vp.clientWidth) return;
      if (vp.scrollLeft + vp.clientWidth >= vp.scrollWidth - 2) {
        vp.scrollLeft = 0;
      } else {
        vp.scrollLeft += 1;
      }
    }, 60);

    return () => window.clearInterval(timer);
  }, [isAutoScrollEnabled]);

  // 4. Machine PPM Status Categorization
  const machinesWithPpm = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const byMachine = new Map<string, PPMSchedule[]>();
    scopedPpm.forEach((p) => {
      const key = textValue(p.machineId).trim().toUpperCase();
      if (!byMachine.has(key)) byMachine.set(key, []);
      byMachine.get(key)!.push(p);
    });

    return scopedMachines.map((machine) => {
      const list = byMachine.get(textValue(machine.id).trim().toUpperCase()) || [];
      const activeSchedule =
        list.find((p) => p.status !== 'COMPLETED') ||
        [...list].sort((a, b) => (b.nextDue || '').localeCompare(a.nextDue || ''))[0] ||
        null;

      let category: MachinePpmCategory = 'NONE';
      let diffDays: number | null = null;

      if (activeSchedule) {
        if (activeSchedule.status === 'COMPLETED') {
          category = 'COMPLETED';
        } else {
          const due = parseDateSafe(activeSchedule.nextDue);
          if (due) {
            due.setHours(0, 0, 0, 0);
            diffDays = Math.round((due.getTime() - today.getTime()) / 86400000);
            if (diffDays < 0) category = 'OVERDUE';
            else if (diffDays <= 7) category = 'DUE_SOON';
            else category = 'ACTIVE';
          } else {
            category = 'ACTIVE';
          }
        }
      }

      return {
        machine,
        activePpm: activeSchedule,
        allMachinePpms: list,
        category,
        diffDays,
      };
    });
  }, [scopedMachines, scopedPpm]);

  // 5. KPI Stats
  const stats = useMemo(() => {
    let scheduled = 0;
    let overdue = 0;
    let dueSoon = 0;
    let completed = 0;
    let unscheduled = 0;

    machinesWithPpm.forEach((item) => {
      if (item.category === 'ACTIVE') scheduled += 1;
      else if (item.category === 'OVERDUE') overdue += 1;
      else if (item.category === 'DUE_SOON') dueSoon += 1;
      else if (item.category === 'COMPLETED') completed += 1;
      else unscheduled += 1;
    });

    return {
      total: machinesWithPpm.length,
      scheduled: scheduled + overdue + dueSoon,
      overdue,
      dueSoon,
      completed,
      unscheduled,
    };
  }, [machinesWithPpm]);

  // Dropdown Options
  const availableZones = useMemo(() => {
    const set = new Set<string>();
    scopedMachines
      .filter((m) => selectedCategory === 'ALL' || getMachineMainCategory(m) === selectedCategory)
      .forEach((m) => {
        const z = textValue(m.zone).trim();
        if (z) set.add(z);
      });
    return Array.from(set).sort();
  }, [scopedMachines, selectedCategory]);

  const availableLines = useMemo(() => {
    const set = new Set<string>();
    scopedMachines
      .filter((m) => {
        if (selectedCategory !== 'ALL' && getMachineMainCategory(m) !== selectedCategory) return false;
        if (selectedZone !== 'ALL' && textValue(m.zone).trim() !== selectedZone) return false;
        return true;
      })
      .forEach((m) => {
        const l = textValue(m.currentLine).trim();
        if (l) set.add(l);
      });
    return Array.from(set).sort();
  }, [scopedMachines, selectedCategory, selectedZone]);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    scopedMachines
      .filter((m) => {
        if (selectedCategory !== 'ALL' && getMachineMainCategory(m) !== selectedCategory) return false;
        if (selectedZone !== 'ALL' && textValue(m.zone).trim() !== selectedZone) return false;
        return true;
      })
      .forEach((m) => {
        const t = textValue(m.typeName || m.type).trim();
        if (t) set.add(t);
      });
    return Array.from(set).sort();
  }, [scopedMachines, selectedCategory, selectedZone]);

  const bulkAvailableLines = useMemo(() => {
    const set = new Set<string>();
    scopedMachines
      .filter((m) => {
        if (bulkSelectedCategory !== 'ALL' && getMachineMainCategory(m) !== bulkSelectedCategory) return false;
        if (bulkSelectedZone !== 'ALL' && textValue(m.zone).trim() !== bulkSelectedZone) return false;
        return true;
      })
      .forEach((m) => {
        const l = textValue(m.currentLine).trim();
        if (l) set.add(l);
      });
    return Array.from(set).sort();
  }, [scopedMachines, bulkSelectedCategory, bulkSelectedZone]);

  const bulkAvailableTypes = useMemo(() => {
    const set = new Set<string>();
    scopedMachines
      .filter((m) => {
        if (bulkSelectedCategory !== 'ALL' && getMachineMainCategory(m) !== bulkSelectedCategory) return false;
        if (bulkSelectedZone !== 'ALL' && textValue(m.zone).trim() !== bulkSelectedZone) return false;
        return true;
      })
      .forEach((m) => {
        const t = textValue(m.typeName || m.type).trim();
        if (t) set.add(t);
      });
    return Array.from(set).sort();
  }, [scopedMachines, bulkSelectedCategory, bulkSelectedZone]);

  // 6. Multi-Filter Pipeline
  const filteredMachines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return machinesWithPpm.filter(({ machine, activePpm, category }) => {
      if (activeTab === 'ACTIVE' && category !== 'ACTIVE' && category !== 'DUE_SOON' && category !== 'OVERDUE') {
        return false;
      }
      if (activeTab === 'OVERDUE' && category !== 'OVERDUE') return false;
      if (activeTab === 'DUE_SOON' && category !== 'DUE_SOON') return false;
      if (activeTab === 'COMPLETED' && category !== 'COMPLETED') return false;

      if (selectedCategory !== 'ALL' && getMachineMainCategory(machine) !== selectedCategory) {
        return false;
      }
      if (selectedZone !== 'ALL' && textValue(machine.zone).trim() !== selectedZone) {
        return false;
      }
      if (selectedLine !== 'ALL' && textValue(machine.currentLine).trim() !== selectedLine) {
        return false;
      }
      if (selectedType !== 'ALL' && textValue(machine.typeName || machine.type).trim() !== selectedType) {
        return false;
      }

      if (q) {
        const haystack = [
          machine.id,
          machine.brand,
          machine.model,
          machine.typeName,
          machine.type,
          machine.zone,
          activePpm?.assignedTo,
          activePpm?.task,
        ]
          .map((v) => textValue(v).toLowerCase())
          .join(' ');
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [machinesWithPpm, activeTab, selectedCategory, selectedZone, selectedLine, selectedType, searchQuery]);

  // 7. 12-Month Matrix Calculation for selectedYear
  const monthlyStatusByMachine = useMemo(() => {
    const now = new Date();
    const nowYear = now.getFullYear();
    const nowMonth = now.getMonth();

    const completedRepairsByMachine = new Map<string, RepairTicket[]>();
    scopedRepairs.forEach((r) => {
      if (r.status !== 'COMPLETED' || !isPpmRepairRecord(r)) return;
      const key = textValue(r.machineId).trim().toUpperCase();
      if (!completedRepairsByMachine.has(key)) completedRepairsByMachine.set(key, []);
      completedRepairsByMachine.get(key)!.push(r);
    });

    const schedulesByMachine = new Map<string, PPMSchedule[]>();
    scopedPpm.forEach((s) => {
      const key = textValue(s.machineId).trim().toUpperCase();
      if (!schedulesByMachine.has(key)) schedulesByMachine.set(key, []);
      schedulesByMachine.get(key)!.push(s);
    });

    const matrix = new Map<string, MonthCellStatus[]>();

    scopedMachines.forEach((machine, machineIdx) => {
      const key = textValue(machine.id).trim().toUpperCase();
      const machineSchedules = schedulesByMachine.get(key) || [];
      const machineRepairs = completedRepairsByMachine.get(key) || [];

      const months: MonthCellStatus[] = Array.from({ length: 12 }, () => ({ status: 'NONE' }));

      // Mark scheduled due months
      machineSchedules.forEach((sched) => {
        const dueDate = parseDateSafe(sched.nextDue);
        const startYear = dueDate ? dueDate.getFullYear() : selectedYear;
        const startMonth = dueDate ? dueDate.getMonth() : 0;

        const intervalMonths = sched.frequency === '6-Month' ? 6 : 1;
        for (let m = 0; m < 12; m++) {
          const dueMonth = (selectedYear - startYear) * 12 + (m - startMonth);
          const isMatch = dueMonth >= 0 && dueMonth % intervalMonths === 0;

          if (!isMatch) continue;

          const isPastMonth =
            selectedYear < nowYear || (selectedYear === nowYear && m < nowMonth);
          const isPastDueInCurrentMonth =
            selectedYear === nowYear &&
            m === nowMonth &&
            dueDate &&
            dueDate.getFullYear() === nowYear &&
            dueDate.getMonth() === nowMonth &&
            dueDate.getDate() < now.getDate();

          if (sched.status === 'COMPLETED' && sched.completedAt) {
            const compDt = parseDateSafe(sched.completedAt);
            if (compDt && compDt.getFullYear() === selectedYear && compDt.getMonth() === m) {
              months[m] = {
                status: 'DONE',
                completedBy: sched.assignedTo || 'Technician',
                completedAt: sched.completedAt,
                task: sched.task,
              };
              continue;
            }
          }

          if (months[m].status !== 'DONE') {
            months[m] = {
              status: isPastMonth || isPastDueInCurrentMonth || sched.status === 'OVERDUE' ? 'OVERDUE' : 'UPCOMING',
              task: sched.task,
              completedBy: sched.assignedTo,
            };
          }
        }
      });

      // Overlay completed PPM schedules from completedAt / lastServiced
      machineSchedules.forEach((sched) => {
        if (sched.status !== 'COMPLETED') return;
        const compDt = parseDateSafe(sched.completedAt || sched.lastServiced);
        if (!compDt || compDt.getFullYear() !== selectedYear) return;
        const m = compDt.getMonth();
        months[m] = {
          status: 'DONE',
          completedBy: sched.assignedTo || 'Technician',
          completedAt: compDt.toISOString(),
          task: sched.task,
        };
      });

      // Overlay completed PPM repairs
      machineRepairs.forEach((rep) => {
        const compDt = parseDateSafe(rep.resolvedAt || rep.completedAt || rep.reportedAt);
        if (!compDt || compDt.getFullYear() !== selectedYear) return;
        const m = compDt.getMonth();
        months[m] = {
          status: 'DONE',
          completedBy: rep.attendedBy || rep.reportedBy || 'Technician',
          completedAt: compDt.toISOString(),
          task: rep.faultDetails || rep.faultCategory,
        };
      });

      // Sample Preview Mode fallback overlay for visual demonstration
      if (isSamplePreview && machineSchedules.length === 0 && machineRepairs.length === 0) {
        for (let m = 0; m < 12; m++) {
          if (m < nowMonth) {
            const isMissed = (machineIdx + m) % 7 === 0;
            months[m] = isMissed
              ? { status: 'OVERDUE', task: 'Sample Monthly Overhaul' }
              : {
                  status: 'DONE',
                  completedBy: 'Floor Technician',
                  completedAt: new Date(selectedYear, m, 15).toISOString(),
                  task: 'Sample Monthly Overhaul',
                };
          } else {
            months[m] = { status: 'UPCOMING', task: 'Sample Scheduled PPM' };
          }
        }
      }

      matrix.set(machine.id, months);
    });

    return matrix;
  }, [scopedMachines, scopedPpm, scopedRepairs, selectedYear, isSamplePreview]);

  const machineLookupMap = useMemo(() => {
    const map = new Map<string, Machine>();
    machines.forEach((m) => {
      map.set(textValue(m.id).trim().toUpperCase(), m);
    });
    return map;
  }, [machines]);

  const myAssignedPpms = useMemo(() => {
    return scopedPpm
      .filter(
        (p) =>
          p.status !== 'COMPLETED' &&
          matchesAssignee(p.assignedTo, user?.name, user?.username)
      )
      .sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
  }, [scopedPpm, user?.name, user?.username]);

  const activeChecklistPpm = useMemo(() => {
    if (!checklistMachine) return null;
    const entry = machinesWithPpm.find(
      (item) =>
        textValue(item.machine.id).trim().toUpperCase() ===
        textValue(checklistMachine.id).trim().toUpperCase()
    );
    return entry?.activePpm || null;
  }, [checklistMachine, machinesWithPpm]);

  const handleStartAssignedPpm = async (ppm: PPMSchedule) => {
    try {
      await startPPMTask(ppm.id, user?.name || 'Technician');
      showToast(`Started PPM checklist for ${ppm.machineId}`, 'success');
      router.push(
        `/${companySlug}/scan/${encodeURIComponent(ppm.machineId)}?tab=ppm&ppmId=${encodeURIComponent(ppm.id)}`
      );
    } catch {
      showToast('Failed to start PPM checklist', 'error');
    }
  };

  // 8. Bulk Target Machines Calculation
  const bulkTargetMachines = useMemo(() => {
    return scopedMachines.filter((m) => {
      if (bulkSelectedType !== 'ALL' && textValue(m.typeName || m.type).trim() !== bulkSelectedType) {
        return false;
      }
      if (bulkSelectedCategory !== 'ALL' && getMachineMainCategory(m) !== bulkSelectedCategory) {
        return false;
      }
      if (bulkSelectedZone !== 'ALL' && textValue(m.zone).trim() !== bulkSelectedZone) {
        return false;
      }
      if (bulkSelectedLine !== 'ALL' && textValue(m.currentLine).trim() !== bulkSelectedLine) {
        return false;
      }
      return true;
    });
  }, [scopedMachines, bulkSelectedType, bulkSelectedCategory, bulkSelectedZone, bulkSelectedLine]);

  const modalTargetMachines = useMemo(() => {
    if (bulkTargetMode === 'CUSTOM') {
      return scopedMachines.filter((m) => customSelectedMachineIds.has(m.id));
    }
    return bulkTargetMachines;
  }, [bulkTargetMode, scopedMachines, customSelectedMachineIds, bulkTargetMachines]);

  // Custom Select Handlers
  const toggleCustomSelectMode = () => {
    setIsCustomSelectMode((prev) => !prev);
    setCustomSelectedMachineIds(new Set());
  };

  const toggleMachineSelection = (machineId: string) => {
    setCustomSelectedMachineIds((prev) => {
      const next = new Set(prev);
      if (next.has(machineId)) next.delete(machineId);
      else next.add(machineId);
      return next;
    });
  };

  const allFilteredSelected =
    filteredMachines.length > 0 &&
    filteredMachines.every(({ machine }) => customSelectedMachineIds.has(machine.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setCustomSelectedMachineIds((prev) => {
        const next = new Set(prev);
        filteredMachines.forEach(({ machine }) => next.delete(machine.id));
        return next;
      });
    } else {
      setCustomSelectedMachineIds((prev) => {
        const next = new Set(prev);
        filteredMachines.forEach(({ machine }) => next.add(machine.id));
        return next;
      });
    }
  };

  // Single Schedule Modal Open
  const openSingleScheduleModal = (machine: Machine, existingPpm?: PPMSchedule | null) => {
    setSelectedMachineForSchedule(machine);
    setTaskName(existingPpm?.task || 'Routine Preventative Maintenance & Lubrication');
    setFrequency(existingPpm?.frequency || 'Monthly');
    setIntervalDays(existingPpm?.intervalDays || 30);
    setNextDueDate(
      existingPpm?.nextDue ||
        (() => {
          const d = new Date();
          d.setDate(d.getDate() + 30);
          return toDateKey(d);
        })()
    );
    setAssignedTechnician(existingPpm?.assignedTo || '');
    setIsScheduleModalOpen(true);
  };

  const handleSubmitSingleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMachineForSchedule) return;
    setIsSubmittingSchedule(true);
    try {
      const sched: PPMSchedule = {
        id: `PPM-${Date.now().toString().slice(-6)}-${selectedMachineForSchedule.id}`,
        machineId: selectedMachineForSchedule.id,
        unit: selectedMachineForSchedule.unit || (hasAllUnitsAccess(selectedUnit) ? 'UNIT - 1' : selectedUnit),
        task: taskName.trim() || 'Routine Preventive Maintenance',
        intervalDays: Math.max(1, intervalDays),
        frequency,
        lastServiced: toDateKey(new Date()),
        nextDue: nextDueDate,
        status: 'PENDING',
        assignedTo: assignedTechnician || undefined,
        assignedBy: user?.name || 'Operations',
      };
      await createPPMSchedule(sched);
      showToast(`PPM scheduled for ${selectedMachineForSchedule.id}`, 'success');
      setIsScheduleModalOpen(false);
    } catch {
      showToast('Failed to save PPM schedule', 'error');
    } finally {
      setIsSubmittingSchedule(false);
    }
  };

  const handleSubmitBulkSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalTargetMachines.length === 0) {
      showToast('No machines selected for bulk scheduling', 'warning');
      return;
    }
    setIsSubmittingBulk(true);
    try {
      const todayKey = toDateKey(new Date());
      const stamp = Date.now().toString().slice(-6);
      const schedules: PPMSchedule[] = modalTargetMachines.map((m, idx) => ({
        id: `PPM-BLK-${stamp}-${idx}-${m.id}`,
        machineId: m.id,
        unit: m.unit || (hasAllUnitsAccess(selectedUnit) ? 'UNIT - 1' : selectedUnit),
        task: bulkTaskName.trim() || 'Monthly Overhaul & Mechanical Lubrication',
        intervalDays: Math.max(1, bulkIntervalDays),
        frequency: bulkFrequency,
        lastServiced: todayKey,
        nextDue: bulkStartDate,
        status: 'PENDING',
        assignedTo: bulkAssignedTechnician || undefined,
        assignedBy: user?.name || 'Operations',
      }));
      await createBulkPPMSchedules(schedules);
      showToast(`Scheduled PPM for ${schedules.length} machines`, 'success');
      setIsBulkModalOpen(false);
      if (bulkTargetMode === 'CUSTOM') {
        setIsCustomSelectMode(false);
        setCustomSelectedMachineIds(new Set());
      }
    } catch {
      showToast('Failed to execute bulk PPM schedule', 'error');
    } finally {
      setIsSubmittingBulk(false);
    }
  };

  const openCompleteModal = (ppm: PPMSchedule) => {
    setSelectedPpmForComplete(ppm);
    setCompletionNotes('');
    setCompletionDuration(30);
    setCompletionProofImg(null);
    setIsCompleteModalOpen(true);
  };

  const handleProofFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select a valid image file (JPG, PNG, WebP)', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCompletionProofImg(ev.target?.result as string);
      showToast('Photo proof attached', 'success');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitCompletePPM = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPpmForComplete) return;
    setIsSubmittingComplete(true);
    try {
      await completePPMTask(
        selectedPpmForComplete.id,
        user?.name || selectedPpmForComplete.assignedTo || 'Technician',
        completionProofImg || undefined,
        completionDuration,
        completionNotes.trim() || 'Routine PPM inspection & overhaul signed off.'
      );
      showToast(`PPM ${selectedPpmForComplete.id} marked COMPLETED`, 'success');
      setIsCompleteModalOpen(false);
      setSelectedPpmForComplete(null);
    } catch {
      showToast('Failed to complete PPM task', 'error');
    } finally {
      setIsSubmittingComplete(false);
    }
  };

  return (
    <div className="space-y-4 pb-12">
      {/* ─── 1. HEADER & ACTION CONTROLS ────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
              <span>PPM Scheduler</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono">
                {stats.total} Assets
              </span>
            </h1>
            <p className="text-xs text-slate-500">
              12-month preventive maintenance schedule matrix &amp; bulk overhaul planning
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Unit Selector */}
          <select
            value={hasAllUnitsAccess(selectedUnit) ? 'All Units' : selectedUnit}
            disabled={!canSwitchUnits}
            onChange={(e) => {
              setSelectedUnit(e.target.value);
              setSelectedZone('ALL');
              setSelectedLine('ALL');
            }}
            aria-label="Select Factory Unit"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60 cursor-pointer disabled:cursor-not-allowed"
          >
            <option value="All Units">All Units</option>
            {availableUnits.map((unitName) => (
              <option key={unitName} value={unitName}>
                {unitName}
              </option>
            ))}
          </select>

          {/* Year Selector */}
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="Select Matrix Year"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold font-mono text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
          >
            {[selectedYear - 2, selectedYear - 1, selectedYear, selectedYear + 1, selectedYear + 2].map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          {/* Sample Preview Toggle */}
          <button
            type="button"
            onClick={() => setIsSamplePreview((prev) => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              isSamplePreview
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {isSamplePreview ? 'Hide sample PPM' : 'Show sample PPM'}
          </button>

          {/* Bulk Action Controls */}
          {canBulkSchedule && (
            <>
              <button
                type="button"
                onClick={toggleCustomSelectMode}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                  isCustomSelectMode
                    ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <CheckCheck className="w-4 h-4" />
                <span>
                  {isCustomSelectMode
                    ? `Cancel Custom (${customSelectedMachineIds.size})`
                    : 'Custom Select'}
                </span>
              </button>

              {isCustomSelectMode && (
                <button
                  type="button"
                  disabled={customSelectedMachineIds.size === 0}
                  onClick={() => {
                    setBulkTargetMode('CUSTOM');
                    setIsBulkModalOpen(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                >
                  <CalendarCheck className="w-4 h-4" />
                  <span>Schedule Selected ({customSelectedMachineIds.size})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setBulkTargetMode('FILTERED');
                  setIsBulkModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
              >
                <Sparkles className="w-4 h-4" />
                <span>Bulk Schedule PPM</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Assigned Tasks Section (Logged-in User) */}
      {myAssignedPpms.length > 0 && (
        <div className="bg-white rounded-2xl border border-indigo-200/80 p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <span>Assigned PPM Tasks</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono">
                    {myAssignedPpms.length}
                  </span>
                </h2>
                <p className="text-[11px] text-slate-500">
                  Tasks assigned to you — start the QR checklist or sign off directly
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {myAssignedPpms.map((ppm) => {
              const machineInfo = machineLookupMap.get(textValue(ppm.machineId).trim().toUpperCase());
              const isStarted = ppm.status === 'IN_PROGRESS' || Boolean(ppm.startedAt);
              return (
                <div
                  key={ppm.id}
                  className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white transition flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold font-mono text-slate-900">
                        {ppm.machineId}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isStarted
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        }`}
                      >
                        {isStarted ? 'In Progress' : ppm.frequency}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-slate-800 line-clamp-2">{ppm.task}</p>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{machineInfo?.currentLine || 'Floor'}</span>
                      <span>·</span>
                      <span className="font-mono">Due {ppm.nextDue}</span>
                      <span>·</span>
                      <span>By {ppm.assignedBy || 'Operations'}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleStartAssignedPpm(ppm)}
                      className="flex-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>{isStarted ? 'Open Checklist' : 'Start'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCompleteModal(ppm)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1"
                    >
                      <Check className="w-3 h-3" />
                      <span>Complete &amp; Sign Off</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Fleet</div>
          <div className="text-xl font-black text-slate-900 font-mono tabular-nums mt-0.5">{stats.total}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">Scheduled</div>
          <div className="text-xl font-black text-indigo-600 font-mono tabular-nums mt-0.5">{stats.scheduled}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600">Overdue</div>
          <div className="text-xl font-black text-rose-600 font-mono tabular-nums mt-0.5">{stats.overdue}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-600">Due Soon (7d)</div>
          <div className="text-xl font-black text-amber-600 font-mono tabular-nums mt-0.5">{stats.dueSoon}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Completed</div>
          <div className="text-xl font-black text-emerald-600 font-mono tabular-nums mt-0.5">{stats.completed}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Unscheduled</div>
          <div className="text-xl font-black text-slate-700 font-mono tabular-nums mt-0.5">{stats.unscheduled}</div>
        </div>
      </div>

      {/* ─── 2. FILTER & STATUS TAB BAR ─────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {(
            [
              { id: 'ALL', label: `All (${stats.total})` },
              { id: 'ACTIVE', label: `Active (${stats.scheduled})` },
              { id: 'OVERDUE', label: `Overdue (${stats.overdue})`, tone: 'rose' },
              { id: 'DUE_SOON', label: `Due Soon (${stats.dueSoon})`, tone: 'amber' },
              { id: 'COMPLETED', label: `Completed (${stats.completed})`, tone: 'emerald' },
            ] as Array<{ id: PpmCategory; label: string; tone?: 'rose' | 'amber' | 'emerald' }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shrink-0 ${
                activeTab === tab.id
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : tab.tone === 'rose' && stats.overdue > 0
                  ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                  : tab.tone === 'amber' && stats.dueSoon > 0
                  ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                  : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={selectedCategory}
            onChange={(e) => {
              setSelectedCategory(e.target.value);
              setSelectedZone('ALL');
              setSelectedType('ALL');
              setSelectedLine('ALL');
            }}
            aria-label="Filter by Category"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All Categories</option>
            {ASSET_CATEGORY_OPTIONS.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>

          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            aria-label="Filter by Machine Type"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All Types</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={selectedZone}
            onChange={(e) => {
              setSelectedZone(e.target.value);
              setSelectedLine('ALL');
            }}
            aria-label="Filter by Zone"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All Zones</option>
            {availableZones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>

          <select
            value={selectedLine}
            onChange={(e) => setSelectedLine(e.target.value)}
            aria-label="Filter by Line"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
          >
            <option value="ALL">All Lines</option>
            {availableLines.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <div className="relative min-w-[210px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ID, model, brand, tech, task..."
              className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </div>
      </div>

      {/* ─── 3. 12-MONTH PPM MATRIX TABLE ───────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-bold text-slate-700 font-mono">
              {selectedYear} Compliance Matrix ({filteredMachines.length} machines)
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
              <Check className="w-3.5 h-3.5" /> Done
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-rose-600 font-semibold">
              <X className="w-3.5 h-3.5" /> Overdue
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 font-semibold">
              <Check className="w-3.5 h-3.5" /> Scheduled
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsAutoScrollEnabled((prev) => !prev)}
            className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
              isAutoScrollEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {isAutoScrollEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isAutoScrollEnabled ? 'Auto-Scroll: ON' : 'Auto-Scroll'}</span>
          </button>
        </div>

        <div
          ref={tableViewportRef}
          onMouseEnter={() => {
            isHoveringTableRef.current = true;
          }}
          onMouseLeave={() => {
            isHoveringTableRef.current = false;
          }}
          className="overflow-auto max-h-[640px]"
        >
          {filteredMachines.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-2">
              <ShieldCheck className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-sm font-bold text-slate-600">No machinery matches the active filters</p>
              <p className="text-xs">Try adjusting the Category, Line, Type, Status tab, or search input.</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-50 border-r border-slate-200 py-3 px-4 min-w-[200px]">
                    <div className="flex items-center gap-2.5">
                      {isCustomSelectMode && (
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label="Select all visible machines"
                          className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                        />
                      )}
                      <span>Asset / Type</span>
                    </div>
                  </th>
                  {MONTH_LABELS.map((m) => (
                    <th key={m} className="py-3 px-2.5 text-center min-w-[54px]">
                      {m}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMachines.map(({ machine, activePpm, category }) => {
                  const rowMonths = monthlyStatusByMachine.get(machine.id) || [];
                  return (
                    <tr key={machine.id} className="hover:bg-emerald-50/40 transition group">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-emerald-50/40 border-r border-slate-200 py-2.5 px-4 min-w-[200px]">
                        <div className="flex items-start gap-2.5">
                          {isCustomSelectMode && (
                            <input
                              type="checkbox"
                              checked={customSelectedMachineIds.has(machine.id)}
                              onChange={() => toggleMachineSelection(machine.id)}
                              aria-label={`Select ${machine.id}`}
                              className="w-4 h-4 mt-0.5 accent-emerald-600 rounded cursor-pointer shrink-0"
                            />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-slate-900 truncate">
                                {machine.id}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                                  category === 'OVERDUE'
                                    ? 'bg-rose-100 text-rose-700'
                                    : category === 'DUE_SOON'
                                    ? 'bg-amber-100 text-amber-800'
                                    : category === 'COMPLETED'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : category === 'ACTIVE'
                                    ? 'bg-indigo-100 text-indigo-700'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {category === 'NONE' ? 'Unsched' : category.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {machine.typeName || machine.type} · {machine.currentLine || 'Floor'}
                            </div>
                            <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => openSingleScheduleModal(machine, activePpm)}
                                title={activePpm ? 'Edit PPM Schedule' : 'Schedule PPM'}
                                className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                <span>{activePpm ? 'Edit' : 'Schedule'}</span>
                              </button>
                              {activePpm && activePpm.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  onClick={() => openCompleteModal(activePpm)}
                                  title="Complete Active PPM"
                                  className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-2.5 h-2.5" />
                                  <span>Complete</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setChecklistMachine(machine)}
                                title="View 12-Month Activity Checklist"
                                className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <CalendarDays className="w-2.5 h-2.5" />
                                <span>Checklist</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </td>
                      {MONTH_LABELS.map((monthLabel, mIdx) => (
                        <td key={monthLabel} className="py-2 px-1.5 text-center">
                          <PpmStatusMark
                            cell={rowMonths[mIdx] || { status: 'NONE' }}
                            monthLabel={`${monthLabel} ${selectedYear}`}
                            machineId={machine.id}
                            onClick={() => setChecklistMachine(machine)}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ─── MODAL 1: SINGLE MACHINE SCHEDULE MODAL ─────────────────────── */}
      {isScheduleModalOpen && selectedMachineForSchedule && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto pb-safe shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Schedule Preventive Maintenance</h3>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {selectedMachineForSchedule.id} · {selectedMachineForSchedule.brand} {selectedMachineForSchedule.model}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsScheduleModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitSingleSchedule} className="p-5 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Task Name *
                </label>
                <input
                  type="text"
                  required
                  value={taskName}
                  onChange={(e) => setTaskName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase tracking-wider block">
                    Frequency *
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => {
                      const f = e.target.value as PPMFrequency;
                      setFrequency(f);
                      const days = f === 'Weekly' ? 7 : f === 'Monthly' ? 30 : 180;
                      setIntervalDays(days);
                      const d = new Date();
                      d.setDate(d.getDate() + days);
                      setNextDueDate(toDateKey(d));
                    }}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none cursor-pointer"
                  >
                    <option value="Weekly">Weekly (7d)</option>
                    <option value="Monthly">Monthly (30d)</option>
                    <option value="6-Month">6-Month (180d)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase tracking-wider block">
                    Interval Days *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={intervalDays}
                    onChange={(e) => setIntervalDays(Number(e.target.value) || 30)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold font-mono text-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Next Due Date *
                </label>
                <input
                  type="date"
                  required
                  value={nextDueDate}
                  onChange={(e) => setNextDueDate(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-semibold text-slate-800 outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Assigned Technician
                </label>
                <select
                  value={assignedTechnician}
                  onChange={(e) => setAssignedTechnician(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none cursor-pointer"
                >
                  <option value="">-- Unassigned (Floor Pool) --</option>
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

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsScheduleModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingSchedule}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  {isSubmittingSchedule ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 2: BULK SCHEDULE MODAL ───────────────────────────────── */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto pb-safe shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {bulkTargetMode === 'CUSTOM'
                      ? `Custom Selected Machines (${modalTargetMachines.length})`
                      : `Bulk Schedule PPM (${modalTargetMachines.length})`}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Generate preventive work orders across selected equipment
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitBulkSchedule} className="p-5 space-y-4 text-xs">
              {bulkTargetMode === 'CUSTOM' ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-900 font-semibold">
                  Custom Selected Machines (<span className="font-mono font-bold">{modalTargetMachines.length}</span>): ready for batch PPM scheduling.
                </div>
              ) : (
                <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Target Scope ({modalTargetMachines.length} matching machines)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={bulkSelectedCategory}
                      onChange={(e) => {
                        setBulkSelectedCategory(e.target.value);
                        setBulkSelectedZone('ALL');
                        setBulkSelectedType('ALL');
                        setBulkSelectedLine('ALL');
                      }}
                      className="px-2.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-700 outline-none"
                    >
                      <option value="ALL">All Categories</option>
                      {ASSET_CATEGORY_OPTIONS.filter((cat) =>
                        isCategoryAllowedForUser(user, { category: cat.id })
                      ).map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={bulkSelectedType}
                      onChange={(e) => setBulkSelectedType(e.target.value)}
                      className="px-2.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-700 outline-none"
                    >
                      <option value="ALL">All Types</option>
                      {bulkAvailableTypes.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <select
                      value={bulkSelectedZone}
                      onChange={(e) => {
                        setBulkSelectedZone(e.target.value);
                        setBulkSelectedLine('ALL');
                      }}
                      className="px-2.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-700 outline-none"
                    >
                      <option value="ALL">All Zones</option>
                      {availableZones.map((z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      ))}
                    </select>
                    <select
                      value={bulkSelectedLine}
                      onChange={(e) => setBulkSelectedLine(e.target.value)}
                      className="px-2.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-700 outline-none"
                    >
                      <option value="ALL">All Lines</option>
                      {bulkAvailableLines.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Task Name *
                </label>
                <input
                  type="text"
                  required
                  value={bulkTaskName}
                  onChange={(e) => setBulkTaskName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase tracking-wider block">
                    Frequency *
                  </label>
                  <select
                    value={bulkFrequency}
                    onChange={(e) => {
                      const f = e.target.value as PPMFrequency;
                      setBulkFrequency(f);
                      const days = f === 'Weekly' ? 7 : f === 'Monthly' ? 30 : 180;
                      setBulkIntervalDays(days);
                      const d = new Date();
                      d.setDate(d.getDate() + days);
                      setBulkStartDate(toDateKey(d));
                    }}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none"
                  >
                    <option value="Weekly">Weekly (7d)</option>
                    <option value="Monthly">Monthly (30d)</option>
                    <option value="6-Month">6-Month (180d)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 uppercase tracking-wider block">
                    Next Due Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={bulkStartDate}
                    onChange={(e) => setBulkStartDate(e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-semibold text-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Assign Lead Technician (Optional)
                </label>
                <select
                  value={bulkAssignedTechnician}
                  onChange={(e) => setBulkAssignedTechnician(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none"
                >
                  <option value="">-- Unassigned (Floor Pool) --</option>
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

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsBulkModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingBulk || modalTargetMachines.length === 0}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  {isSubmittingBulk
                    ? 'Scheduling...'
                    : `Create ${modalTargetMachines.length} Schedules`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 3: MACHINE ACTIVITY CHECKLIST MODAL ──────────────────── */}
      {checklistMachine && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setChecklistMachine(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-5xl w-full max-h-[90vh] overflow-y-auto pb-safe shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Machine Activity Checklist — {checklistMachine.id} ({selectedYear})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {checklistMachine.typeName || checklistMachine.type} · {checklistMachine.currentLine || 'Floor'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChecklistMachine(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-x-auto">
              <table className="w-full min-w-[780px] text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3 w-12 text-center">S.No.</th>
                    <th className="py-2.5 px-3 min-w-[260px]">Activity</th>
                    {MONTH_LABELS.map((m) => (
                      <th key={m} className="py-2.5 px-2 text-center">
                        {m}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {MONTHLY_PPM_ACTIVITIES.map((activity, idx) => {
                    const rowMonths = monthlyStatusByMachine.get(checklistMachine.id) || [];
                    return (
                      <tr key={activity} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">{activity}</td>
                        {MONTH_LABELS.map((m, mIdx) => {
                          const cell = rowMonths[mIdx] || { status: 'NONE' };
                          return (
                            <td key={m} className="py-2 px-1.5 text-center">
                              {cell.status === 'DONE' ? (
                                <Check className="w-4 h-4 text-emerald-600 mx-auto" />
                              ) : cell.status === 'OVERDUE' ? (
                                <X className="w-4 h-4 text-rose-500 mx-auto" />
                              ) : cell.status === 'UPCOMING' ? (
                                <Clock className="w-3.5 h-3.5 text-amber-500 mx-auto" />
                              ) : (
                                <span className="text-slate-300 font-mono">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {(() => {
                    const rowMonths = monthlyStatusByMachine.get(checklistMachine.id) || [];
                    const firstHalf = rowMonths.slice(0, 6);
                    const secondHalf = rowMonths.slice(6, 12);
                    return (
                      <tr className="bg-amber-50/40 hover:bg-amber-50/70">
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-amber-700">
                          10
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          <span>{SIX_MONTH_PPM_EXTRA_ACTIVITY}</span>
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                            6-Month
                          </span>
                        </td>
                        <td colSpan={6} className="py-2 px-2 text-center border-x border-slate-100">
                          {renderSixMonthAggregateCell(firstHalf)}
                        </td>
                        <td colSpan={6} className="py-2 px-2 text-center">
                          {renderSixMonthAggregateCell(secondHalf)}
                        </td>
                      </tr>
                    );
                  })()}
                </tbody>
              </table>
            </div>

            <div className="sticky bottom-0 z-10 bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                {activeChecklistPpm ? (
                  <span>
                    Active Schedule: <strong className="text-slate-800">{activeChecklistPpm.frequency}</strong> · Next Due{' '}
                    <span className="font-mono font-semibold text-slate-700">{activeChecklistPpm.nextDue}</span>
                  </span>
                ) : (
                  <span>No active PPM schedule configured yet for this asset.</span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {activeChecklistPpm && activeChecklistPpm.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetPpm = activeChecklistPpm;
                      setChecklistMachine(null);
                      openCompleteModal(targetPpm);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Complete &amp; Sign Off</span>
                  </button>
                )}
                {canBulkSchedule && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetMachine = checklistMachine;
                      const existingPpm = activeChecklistPpm;
                      setChecklistMachine(null);
                      openSingleScheduleModal(targetMachine, existingPpm);
                    }}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Change PPM Schedule</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL 4: COMPLETE PPM MODAL ────────────────────────────────── */}
      {isCompleteModalOpen && selectedPpmForComplete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto pb-safe shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
                  <CheckCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Complete &amp; Sign Off PPM Routine</h3>
                  <p className="text-[11px] text-emerald-700 font-mono font-semibold">
                    {selectedPpmForComplete.id} · {selectedPpmForComplete.machineId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCompleteModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitCompletePPM} className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1">
                <div className="font-bold text-slate-800">{selectedPpmForComplete.task}</div>
                <div className="text-[11px] text-slate-500 flex justify-between font-mono">
                  <span>{selectedPpmForComplete.frequency}</span>
                  <span>Due: {selectedPpmForComplete.nextDue}</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Actual Duration (Minutes) *
                </label>
                <input
                  type="number"
                  min={5}
                  max={480}
                  required
                  value={completionDuration}
                  onChange={(e) => setCompletionDuration(Number(e.target.value) || 30)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-slate-800 outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Completion Notes
                </label>
                <textarea
                  rows={3}
                  value={completionNotes}
                  onChange={(e) => setCompletionNotes(e.target.value)}
                  placeholder="Observations, parts lubricated, calibration notes..."
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 uppercase tracking-wider block">
                  Optional Photo Proof
                </label>
                <div className="flex items-center gap-3">
                  <label className="flex-1 py-2.5 px-3 bg-slate-50 hover:bg-slate-100 border border-slate-300 border-dashed rounded-xl cursor-pointer text-center text-slate-600 transition flex items-center justify-center gap-2">
                    <Camera className="w-4 h-4 text-slate-500" />
                    <span>Upload Proof Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleProofFileChange}
                      className="hidden"
                    />
                  </label>
                  {completionProofImg && (
                    <div className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={completionProofImg} alt="PPM Proof" className="w-full h-full object-cover" />
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCompleteModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingComplete}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>{isSubmittingComplete ? 'Signing Off...' : 'Sign Off PPM'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
