'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  Flame,
  ShieldCheck,
  CheckCircle2,
  Users,
  Search,
  X,
  AlertCircle,
} from 'lucide-react';
import { RepairTicket, Machine, PPMSchedule, UserProfile } from '@/types/cmms';
import {
  subscribeRepairs,
  subscribeMachines,
  subscribePPMSchedules,
  apiFetch,
} from '@/lib/services/cmmsService';
import { useNav, toIstDateKey } from '@/context/NavContext';
import { normalizeRole } from '@/lib/constants/roles';
import { matchesUnit } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';

type HistoryFilter = 'ALL' | 'REPAIR' | 'PPM';

interface WorkHistoryRow {
  id: string;
  workType: 'REPAIR' | 'PPM';
  machineLine: string;
  faultTask: string;
  actionTaken: string;
  sparesUsed: string;
  date: string;
  sortMs: number;
  durationMinutes: number | null;
  status: string;
}

const TECHNICAL_ROLES = new Set([
  'SENIOR_MECHANIC',
  'MECHANIC',
  'SERVICE_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'ELECTRICIAN',
]);

function isTechnicalRole(role?: string | null): boolean {
  if (!role) return false;
  return TECHNICAL_ROLES.has(normalizeRole(role));
}

function hasAllUnitsAccess(unit?: string | null): boolean {
  const clean = textValue(unit).trim().toLowerCase();
  return !clean || clean === 'all' || clean === 'all units' || clean === 'plant-wide';
}

function getNormalizedPersonIdentifiers(person: UserProfile): string[] {
  const raw = [person.uid, person.employeeId, person.username, person.email, person.name];
  const set = new Set<string>();
  raw.forEach((v) => {
    const clean = textValue(v).trim().toLowerCase();
    if (clean) set.add(clean);
  });
  return Array.from(set);
}

function matchesPersonIdentifier(candidate: string | null | undefined, identifiers: string[]): boolean {
  const clean = textValue(candidate).trim().toLowerCase();
  if (!clean) return false;
  return identifiers.includes(clean);
}

function mechanicTicketsForPerson(person: UserProfile, repairs: RepairTicket[]): RepairTicket[] {
  const identifiers = getNormalizedPersonIdentifiers(person);
  if (identifiers.length === 0) return [];
  return repairs.filter((ticket) => {
    const attendedById = (ticket as RepairTicket & { attendedById?: string }).attendedById;
    return (
      matchesPersonIdentifier(ticket.attendedBy, identifiers) ||
      matchesPersonIdentifier(attendedById, identifiers)
    );
  });
}

function mechanicTicketSummary(
  person: UserProfile,
  repairs: RepairTicket[]
): { total: number; open: number; completed: number } {
  const tickets = mechanicTicketsForPerson(person, repairs);
  const completed = tickets.filter((t) => t.status === 'COMPLETED').length;
  const open = tickets.filter((t) => t.status !== 'COMPLETED' && t.status !== 'REJECTED').length;
  return {
    total: tickets.length,
    open,
    completed,
  };
}

function getInitials(name?: string | null): string {
  const parts = textValue(name)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatIstDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return '—';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return isoOrDate;
  return parsed.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function toTimestampMs(isoOrDate?: string | null): number {
  if (!isoOrDate) return 0;
  const ms = new Date(isoOrDate).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

import { LoadingWaveMark } from '@/components/layout/PageLoadingIndicator';

function isInMonth(dateVal: string | null | undefined, yearMonth: string): boolean {
  if (!dateVal) return false;
  const istKey = toIstDateKey(dateVal);
  if (istKey) return istKey.startsWith(yearMonth);
  return String(dateVal).slice(0, 7) === yearMonth;
}

export default function TeamOverviewPage() {
  const { selectedUnit } = useNav();

  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [technicians, setTechnicians] = useState<UserProfile[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(true);
  const [teamError, setTeamError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTechnician, setSelectedTechnician] = useState<UserProfile | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');

  // 1. Live CMMS Subscriptions
  useEffect(() => {
    const unsubRepairs = subscribeRepairs((data) => {
      if (Array.isArray(data)) setRepairs(data);
    });
    const unsubMachines = subscribeMachines((data) => {
      if (Array.isArray(data)) setMachines(data);
    });
    const unsubPpm = subscribePPMSchedules((data) => {
      if (Array.isArray(data)) setPpmSchedules(data);
    });

    return () => {
      unsubRepairs();
      unsubMachines();
      unsubPpm();
    };
  }, []);

  // 2. Fetch Team Roster via /api/users
  useEffect(() => {
    let active = true;
    async function loadTeam() {
      setLoadingTeam(true);
      setTeamError(null);
      try {
        const res = await apiFetch('/api/users');
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || 'Unable to load team roster');
        }
        const rawUsers: UserProfile[] = Array.isArray(json?.users) ? json.users : [];
        const technicalStaff = rawUsers.filter(
          (person) => person.status !== 'INACTIVE' && isTechnicalRole(person.role)
        );
        if (active) {
          setTechnicians(technicalStaff);
        }
      } catch (err) {
        if (active) {
          setTeamError(err instanceof Error ? err.message : 'Failed to load technicians');
        }
      } finally {
        if (active) {
          setLoadingTeam(false);
        }
      }
    }
    loadTeam();
    return () => {
      active = false;
    };
  }, []);

  // Close popup on Escape
  useEffect(() => {
    if (!selectedTechnician) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedTechnician(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTechnician]);

  // 3. Build machineId -> unit map & scope records by selectedUnit
  const machineUnitMap = useMemo(() => {
    const map = new Map<string, string>();
    machines.forEach((m) => {
      if (!m.id || !m.unit) return;
      map.set(m.id, m.unit);
      map.set(m.id.trim().toUpperCase(), m.unit);
    });
    return map;
  }, [machines]);

  const machineLineMap = useMemo(() => {
    const map = new Map<string, string>();
    machines.forEach((m) => {
      if (!m.id || !m.currentLine) return;
      map.set(m.id, m.currentLine);
      map.set(m.id.trim().toUpperCase(), m.currentLine);
    });
    return map;
  }, [machines]);

  const scopedRepairs = useMemo(() => {
    if (hasAllUnitsAccess(selectedUnit)) return repairs;
    return repairs.filter((r) => {
      const mUnit =
        machineUnitMap.get(r.machineId) ||
        machineUnitMap.get(textValue(r.machineId).trim().toUpperCase());
      return matchesUnit(mUnit || r.unit, selectedUnit);
    });
  }, [repairs, selectedUnit, machineUnitMap]);

  const scopedPpm = useMemo(() => {
    if (hasAllUnitsAccess(selectedUnit)) return ppmSchedules;
    return ppmSchedules.filter((p) => {
      const mUnit =
        machineUnitMap.get(p.machineId) ||
        machineUnitMap.get(textValue(p.machineId).trim().toUpperCase());
      return matchesUnit(mUnit || p.unit, selectedUnit);
    });
  }, [ppmSchedules, selectedUnit, machineUnitMap]);

  // 4. Monthly Metrics (YYYY-MM in IST)
  const currentYearMonth = useMemo(() => {
    const todayIst = toIstDateKey(new Date());
    return todayIst ? todayIst.slice(0, 7) : new Date().toISOString().slice(0, 7);
  }, []);

  const stats = useMemo(() => {
    const monthRepairs = scopedRepairs.filter(
      (r) => isInMonth(r.reportedAt, currentYearMonth) || isInMonth(r.resolvedAt, currentYearMonth)
    );
    const monthPpm = scopedPpm.filter((p) => isInMonth(p.nextDue, currentYearMonth));
    const criticalActive = scopedRepairs.filter(
      (r) => r.urgency === 'CRITICAL' && r.status !== 'COMPLETED'
    ).length;
    const completedFixes = scopedRepairs.filter((r) => r.status === 'COMPLETED').length;

    return {
      monthJobs: monthRepairs.length + monthPpm.length,
      criticalActive,
      ppmSchedulesCount: monthPpm.length,
      completedFixes,
    };
  }, [scopedRepairs, scopedPpm, currentYearMonth]);

  // 5. Technician Cards
  const cards = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return technicians
      .filter((person) => {
        if (!hasAllUnitsAccess(selectedUnit) && !hasAllUnitsAccess(person.unit)) {
          if (!matchesUnit(person.unit, selectedUnit)) return false;
        }
        if (!query) return true;
        const fields = [person.name, person.username, person.employeeId];
        return fields.some((f) => textValue(f).toLowerCase().includes(query));
      })
      .sort((a, b) => textValue(a.name).localeCompare(textValue(b.name)))
      .map((person) => ({
        person,
        summary: mechanicTicketSummary(person, scopedRepairs),
      }));
  }, [technicians, selectedUnit, searchQuery, scopedRepairs]);

  // 6. Work History Popup Rows
  const selectedWorkHistory = useMemo(() => {
    if (!selectedTechnician) return [];
    const identifiers = getNormalizedPersonIdentifiers(selectedTechnician);

    const repairRows: WorkHistoryRow[] = mechanicTicketsForPerson(selectedTechnician, scopedRepairs).map(
      (r) => {
        const line =
          r.line ||
          machineLineMap.get(r.machineId) ||
          machineLineMap.get(textValue(r.machineId).trim().toUpperCase()) ||
          'Floor';
        const dateIso = r.resolvedAt || r.completedAt || r.reportedAt;
        const spares =
          Array.isArray(r.partsUsed) && r.partsUsed.length > 0
            ? r.partsUsed.map((p) => `${p.name} x${p.quantity}`).join(', ')
            : 'No Spares Used';
        return {
          id: r.id,
          workType: 'REPAIR',
          machineLine: `${r.machineId} / ${line}`,
          faultTask: r.faultCategory || r.faultDetails || 'Breakdown Repair',
          actionTaken: r.actionTaken || r.issuesIdentified || '—',
          sparesUsed: spares,
          date: formatIstDate(dateIso),
          sortMs: toTimestampMs(dateIso),
          durationMinutes: typeof r.downtimeMinutes === 'number' && r.downtimeMinutes > 0 ? r.downtimeMinutes : null,
          status: r.status || 'PENDING',
        };
      }
    );

    const ppmRows: WorkHistoryRow[] = scopedPpm
      .filter((p) => matchesPersonIdentifier(p.assignedTo, identifiers))
      .map((p) => {
        const line =
          machineLineMap.get(p.machineId) ||
          machineLineMap.get(textValue(p.machineId).trim().toUpperCase()) ||
          p.unit ||
          'Floor';
        const dateIso = p.completedAt || p.nextDue || p.lastServiced;
        return {
          id: p.id,
          workType: 'PPM',
          machineLine: `${p.machineId} / ${line}`,
          faultTask: p.task || `${p.frequency} Preventive Maintenance`,
          actionTaken: p.technicianNotes || (p.status === 'COMPLETED' ? 'PPM completed' : 'Scheduled routine'),
          sparesUsed: 'No Spares Used',
          date: formatIstDate(dateIso),
          sortMs: toTimestampMs(dateIso),
          durationMinutes:
            typeof p.actualDurationMinutes === 'number' && p.actualDurationMinutes > 0
              ? p.actualDurationMinutes
              : null,
          status: p.status || 'PENDING',
        };
      });

    return [...repairRows, ...ppmRows]
      .filter((row) => (historyFilter === 'ALL' ? true : row.workType === historyFilter))
      .sort((a, b) => b.sortMs - a.sortMs);
  }, [selectedTechnician, scopedRepairs, scopedPpm, machineLineMap, historyFilter]);

  const handleOpenTechnician = (person: UserProfile) => {
    setHistoryFilter('ALL');
    setSelectedTechnician(person);
  };

  return (
    <div className="space-y-5 pb-12">
      {/* ─── 1. MONTHLY METRICS STRIP ────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Month Jobs */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Month Jobs</div>
            <div className="text-2xl font-black text-slate-900 font-mono tabular-nums mt-0.5">
              {stats.monthJobs}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <CalendarIcon className="w-5 h-5" />
          </div>
        </div>

        {/* Critical Active */}
        <div
          className={`rounded-2xl border p-4 shadow-xs flex items-center justify-between ${
            stats.criticalActive > 0
              ? 'bg-rose-50/80 border-rose-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
              <span>Critical Active</span>
              {stats.criticalActive > 0 && (
                <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping" />
              )}
            </div>
            <div className="text-2xl font-black text-rose-700 font-mono tabular-nums mt-0.5">
              {stats.criticalActive}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5" />
          </div>
        </div>

        {/* PPM Schedules */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600">PPM Schedules</div>
            <div className="text-2xl font-black text-blue-700 font-mono tabular-nums mt-0.5">
              {stats.ppmSchedulesCount}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>

        {/* Completed Fixes */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Completed Fixes</div>
            <div className="text-2xl font-black text-emerald-700 font-mono tabular-nums mt-0.5">
              {stats.completedFixes}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* ─── 2. HEADER & SEARCH ROW ──────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">Team Overview</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {selectedUnit || 'All Units'} · Breakdown ticket totals across all dates, including mechanics with no tickets.
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search mechanics..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 transition"
          />
        </div>
      </div>

      {/* ─── 3. TECHNICIAN CARDS GRID ────────────────────────────────────── */}
      {loadingTeam ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex min-h-[45dvh] w-full items-center justify-center p-6">
            <LoadingWaveMark size="xl" />
          </div>
        </div>
      ) : teamError ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 flex items-center gap-3 text-rose-800 text-xs font-semibold">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{teamError}</span>
        </div>
      ) : cards.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-xs space-y-2">
          <Users className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No mechanics or technicians found</p>
          <p className="text-xs text-slate-400">
            Try clearing the search query or switching the active unit filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {cards.map(({ person, summary }) => (
            <div
              key={person.uid || person.employeeId || person.name}
              role="button"
              tabIndex={0}
              onClick={() => handleOpenTechnician(person)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleOpenTechnician(person);
                }
              }}
              className="rounded-2xl border border-slate-200 bg-white p-5 hover:border-emerald-400 hover:shadow-md transition cursor-pointer flex flex-col justify-between gap-4 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {/* Top Profile */}
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-extrabold text-sm flex items-center justify-center shrink-0">
                  {getInitials(person.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-bold text-slate-900 truncate">{person.name}</h2>
                  <p className="text-xs text-slate-500 truncate">{person.title || person.role}</p>
                  <p className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                    {person.unit || 'All Units'}
                    {person.employeeId ? ` / ${person.employeeId}` : ''}
                  </p>
                </div>
              </div>

              {/* Ticket Totals */}
              <div className="space-y-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total tickets
                  </div>
                  <div className="text-3xl font-bold text-slate-900 font-mono tabular-nums">
                    {summary.total}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                  <div className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Open</div>
                    <div className="text-base font-bold text-amber-700 font-mono tabular-nums">
                      {summary.open}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Completed</div>
                    <div className="text-base font-bold text-emerald-700 font-mono tabular-nums">
                      {summary.completed}
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="text-xs font-bold text-emerald-700 flex items-center justify-between pt-1">
                <span>View work history →</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ─── 4. WORK HISTORY POPUP MODAL ─────────────────────────────────── */}
      {selectedTechnician && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setSelectedTechnician(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-5xl w-full max-h-[88dvh] overflow-hidden shadow-2xl border border-slate-200 flex flex-col animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Dark Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                  {getInitials(selectedTechnician.name)}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold truncate">
                    {selectedTechnician.name} — Work History
                  </h3>
                  <p className="text-[11px] text-slate-300 font-mono truncate">
                    {selectedTechnician.role} · {selectedTechnician.unit || 'All Units'}
                    {selectedTechnician.employeeId ? ` · ${selectedTechnician.employeeId}` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTechnician(null)}
                aria-label="Close work history"
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter Bar */}
            <div className="bg-slate-50 border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: 'ALL', label: 'All Work' },
                    { id: 'REPAIR', label: 'Breakdowns' },
                    { id: 'PPM', label: 'PPM' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHistoryFilter(tab.id)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                      historyFilter === tab.id
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="text-xs font-semibold font-mono tabular-nums text-slate-500">
                {selectedWorkHistory.length} {selectedWorkHistory.length === 1 ? 'record' : 'records'}
              </span>
            </div>

            {/* Scrollable Table */}
            <div className="flex-1 min-h-0 overflow-auto">
              {selectedWorkHistory.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-400 space-y-1">
                  <p className="text-sm font-bold text-slate-600">No matching work records</p>
                  <p>No {historyFilter === 'ALL' ? '' : `${historyFilter.toLowerCase()} `}entries logged for this technician in {selectedUnit || 'All Units'}.</p>
                </div>
              ) : (
                <table className="w-full min-w-[780px] text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-3 px-4">ID</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Machine / Line</th>
                      <th className="py-3 px-4">Fault / Task</th>
                      <th className="py-3 px-4">Action Taken</th>
                      <th className="py-3 px-4">Spares Used</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Duration</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {selectedWorkHistory.map((row) => (
                      <tr key={`${row.workType}-${row.id}`} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {row.id}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              row.workType === 'PPM'
                                ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                : 'bg-amber-100 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {row.workType}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">
                          {row.machineLine}
                        </td>
                        <td className="py-3 px-4 max-w-[200px]">
                          <div className="font-medium text-slate-800 line-clamp-2">{row.faultTask}</div>
                        </td>
                        <td className="py-3 px-4 max-w-[220px]">
                          <div className="text-slate-600 line-clamp-2">{row.actionTaken}</div>
                        </td>
                        <td className="py-3 px-4 max-w-[180px]">
                          <span className={row.sparesUsed === 'No Spares Used' ? 'text-slate-400 italic' : 'text-slate-700 font-medium'}>
                            {row.sparesUsed}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {row.durationMinutes !== null ? `${row.durationMinutes} min` : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              row.status === 'COMPLETED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : row.status === 'IN_PROGRESS'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {row.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
