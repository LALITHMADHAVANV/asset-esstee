'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  Download,
  X,
  FileText,
  FileSpreadsheet,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { RepairTicket, PPMSchedule, Machine } from '@/types/cmms';
import {
  subscribeRepairs,
  subscribePPMSchedules,
  subscribeMachines,
} from '@/lib/services/cmmsService';
import { useNav, toIstDateKey } from '@/context/NavContext';
import { matchesUnit } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';
import { exportToExcel, exportToPdfReport, ExportColumn } from '@/lib/utils/exportReports';

export type TnaPeriod = 'TODAY' | 'WEEK' | 'MONTH' | 'CUSTOM';
export type TnaStatusFilter = 'ALL' | 'PENDING' | 'COMPLETED';
export type TnaMainCategory = 'MACHINE' | 'VEHICLE' | 'FURNITURE' | 'APPLIANCES' | 'UTILITY';
export type TnaCategoryFilter = 'ALL' | TnaMainCategory;

export const TNA_CATEGORY_OPTIONS: Array<{ id: TnaCategoryFilter; label: string }> = [
  { id: 'ALL', label: 'All Categories' },
  { id: 'MACHINE', label: 'Sewing Machine' },
  { id: 'VEHICLE', label: 'Vehicle' },
  { id: 'FURNITURE', label: 'Furniture' },
  { id: 'APPLIANCES', label: 'Appliances' },
  { id: 'UTILITY', label: 'Plant Utilities' },
];

const CATEGORY_LABEL_MAP: Record<TnaMainCategory, string> = {
  MACHINE: 'Sewing Machine',
  VEHICLE: 'Vehicle',
  FURNITURE: 'Furniture',
  APPLIANCES: 'Appliances',
  UTILITY: 'Plant Utilities',
};

export function resolveTnaAssetCategory(
  machine?: Machine,
  rawCategory?: string | null,
  rawType?: string | null,
  rawId?: string | null
): TnaMainCategory {
  const cat = textValue(machine?.category || rawCategory).trim().toUpperCase();
  const type = textValue(machine?.typeName || machine?.type || rawType).trim().toUpperCase();
  const id = textValue(machine?.id || rawId).trim().toUpperCase();

  if (cat === 'VEHICLE' || type.startsWith('VEHICLE') || id.startsWith('VHC')) {
    return 'VEHICLE';
  }
  if (
    cat === 'FURNITURE' ||
    cat === 'TABLE' ||
    cat === 'CHAIR' ||
    type.startsWith('TABLE') ||
    type.startsWith('CHAIR') ||
    id.startsWith('TBL') ||
    id.startsWith('CHR')
  ) {
    return 'FURNITURE';
  }
  if (
    cat === 'APPLIANCES' ||
    cat === 'APPLIANCE' ||
    type.startsWith('APPLIANCE') ||
    id.startsWith('APL')
  ) {
    return 'APPLIANCES';
  }
  if (
    cat === 'UTILITY' ||
    cat === 'LIGHT' ||
    cat === 'FAN' ||
    type.startsWith('LIGHT') ||
    type.startsWith('FAN') ||
    type.startsWith('UTILITY') ||
    id.startsWith('LGT') ||
    id.startsWith('FAN') ||
    id.startsWith('UTL')
  ) {
    return 'UTILITY';
  }
  return 'MACHINE';
}

export interface TnaRow {
  id: string;
  type: 'BREAKDOWN' | 'PPM';
  reportedAt: string;
  startedAt: string | null;
  filterDateKey: string;
  sortMs: number;
  machineId: string;
  machineName: string;
  assetCategory: TnaMainCategory;
  assetCategoryLabel: string;
  location: string;
  details: string;
  status: string;
  technician: string;
  downtime: number | null;
  downtimeState: 'Final duration' | 'Not started' | 'Rejected' | 'Live';
  completed: boolean;
  unit: string;
}

function hasAllUnitsAccess(unit?: string | null): boolean {
  const clean = textValue(unit).trim().toLowerCase();
  return !clean || clean === 'all' || clean === 'all units' || clean === 'plant-wide';
}

function toMs(val?: string | null): number {
  if (!val) return 0;
  const ms = new Date(val).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function formatDuration(minutes: number | null): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—';
  const rounded = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function formatIstDateTime(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function tnaDateRange(
  period: TnaPeriod,
  customStart: string,
  customEnd: string,
  nowMs: number = Date.now()
): { start: string; end: string } {
  const todayKey = toIstDateKey(new Date(nowMs)) || new Date(nowMs).toISOString().slice(0, 10);

  if (period === 'TODAY') {
    return { start: todayKey, end: todayKey };
  }

  if (period === 'WEEK') {
    const dt = new Date(`${todayKey}T00:00:00Z`);
    const dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    dt.setUTCDate(dt.getUTCDate() - diffToMonday);
    const weekStart = dt.toISOString().slice(0, 10);
    return { start: weekStart, end: todayKey };
  }

  if (period === 'MONTH') {
    return { start: `${todayKey.slice(0, 7)}-01`, end: todayKey };
  }

  return { start: customStart, end: customEnd };
}

export function tnaWithinRange(row: TnaRow, range: { start: string; end: string }): boolean {
  if (!range.start || !range.end || range.start > range.end) return false;
  if (!row.filterDateKey) return false;
  return row.filterDateKey >= range.start && row.filterDateKey <= range.end;
}

export function tnaRows(
  repairs: RepairTicket[],
  schedules: PPMSchedule[],
  machines: Machine[],
  now: number
): TnaRow[] {
  const machineMap = new Map<string, Machine>();
  machines.forEach((m) => {
    if (!m.id) return;
    machineMap.set(m.id, m);
    machineMap.set(m.id.trim().toUpperCase(), m);
  });

  const findMachine = (id?: string | null) => {
    const clean = textValue(id).trim();
    if (!clean) return undefined;
    return machineMap.get(clean) || machineMap.get(clean.toUpperCase());
  };

  const breakdownRows: TnaRow[] = repairs.map((r) => {
    const machine = findMachine(r.machineId);
    const machineName =
      textValue(machine?.name).trim() ||
      [machine?.brand, machine?.model].filter(Boolean).join(' ').trim() ||
      textValue(machine?.typeName || r.machineType).trim() ||
      'Machinery Asset';
    const line = r.line || machine?.currentLine || 'Floor';
    const station = machine?.stationNo || '';
    const location = station ? `${line} · ${station}` : line;
    const unit = textValue(machine?.unit || r.unit).trim() || 'UNIT - 1';
    const isCompleted = r.status === 'COMPLETED';
    const isRejected = r.status === 'REJECTED';
    const startedAt = r.startedAt || null;

    let downtime: number | null = null;
    let downtimeState: TnaRow['downtimeState'] = 'Not started';

    if (isCompleted) {
      if (typeof r.downtimeMinutes === 'number' && r.downtimeMinutes > 0) {
        downtime = r.downtimeMinutes;
      } else {
        const endMs = toMs(r.resolvedAt || r.completedAt);
        const startMs = toMs(startedAt || r.reportedAt);
        downtime = endMs && startMs ? Math.max(1, Math.round((endMs - startMs) / 60000)) : 0;
      }
      downtimeState = 'Final duration';
    } else if (isRejected) {
      downtime = null;
      downtimeState = 'Rejected';
    } else if (startedAt || r.status === 'IN_PROGRESS') {
      const startMs = toMs(startedAt || r.reportedAt);
      downtime = startMs ? Math.max(1, Math.round((now - startMs) / 60000)) : 0;
      downtimeState = 'Live';
    }

    const filterDateKey = toIstDateKey(r.reportedAt) || String(r.reportedAt || '').slice(0, 10);
    const assetCategory = resolveTnaAssetCategory(
      machine,
      r.assetCategory,
      r.machineType,
      r.machineId
    );

    return {
      id: r.id,
      type: 'BREAKDOWN',
      reportedAt: r.reportedAt,
      startedAt,
      filterDateKey,
      sortMs: toMs(r.reportedAt),
      machineId: r.machineId,
      machineName,
      assetCategory,
      assetCategoryLabel: CATEGORY_LABEL_MAP[assetCategory],
      location,
      details: textValue(r.faultDetails || r.faultCategory).trim() || 'Breakdown repair ticket',
      status: r.status || 'PENDING',
      technician: textValue(r.attendedBy).trim() || 'Unassigned',
      downtime,
      downtimeState,
      completed: isCompleted,
      unit,
    };
  });

  const ppmRows: TnaRow[] = schedules.map((s) => {
    const machine = findMachine(s.machineId);
    const machineName =
      textValue(machine?.name).trim() ||
      [machine?.brand, machine?.model].filter(Boolean).join(' ').trim() ||
      textValue(machine?.typeName || machine?.type).trim() ||
      'Machinery Asset';
    const line = machine?.currentLine || 'Floor';
    const station = machine?.stationNo || '';
    const location = station ? `${line} · ${station}` : line;
    const unit = textValue(machine?.unit || s.unit).trim() || 'UNIT - 1';
    const isCompleted = s.status === 'COMPLETED';
    const startedAt = s.startedAt || null;
    const reportedAt = s.startedAt || s.nextDue || s.lastServiced;

    let downtime: number | null = null;
    let downtimeState: TnaRow['downtimeState'] = 'Not started';

    if (isCompleted) {
      downtime = typeof s.actualDurationMinutes === 'number' ? s.actualDurationMinutes : 30;
      downtimeState = 'Final duration';
    } else if (startedAt || s.status === 'IN_PROGRESS') {
      const startMs = toMs(startedAt || reportedAt);
      downtime = startMs ? Math.max(1, Math.round((now - startMs) / 60000)) : 0;
      downtimeState = 'Live';
    }

    const dateAnchor = s.startedAt || s.nextDue || s.lastServiced;
    const filterDateKey = toIstDateKey(dateAnchor) || String(dateAnchor || '').slice(0, 10);
    const assetCategory = resolveTnaAssetCategory(machine, undefined, undefined, s.machineId);

    return {
      id: s.id,
      type: 'PPM',
      reportedAt,
      startedAt,
      filterDateKey,
      sortMs: toMs(s.completedAt || reportedAt),
      machineId: s.machineId,
      machineName,
      assetCategory,
      assetCategoryLabel: CATEGORY_LABEL_MAP[assetCategory],
      location,
      details: textValue(s.task).trim() || `${s.frequency} Preventive Maintenance`,
      status: s.status || 'PENDING',
      technician: textValue(s.assignedTo).trim() || 'Unassigned',
      downtime,
      downtimeState,
      completed: isCompleted,
      unit,
    };
  });

  return [...breakdownRows, ...ppmRows].sort((a, b) => b.sortMs - a.sortMs);
}

export async function downloadTna(
  format: 'PDF' | 'EXCEL',
  rows: TnaRow[],
  range: { start: string; end: string },
  selectedUnit: string
): Promise<void> {
  const columns: ExportColumn[] = [
    { header: '#', key: 'idx', width: 6 },
    { header: 'Reported / Started', key: 'reported', width: 22 },
    { header: 'Ticket #', key: 'id', width: 14 },
    { header: 'Type', key: 'type', width: 12 },
    { header: 'Category', key: 'category', width: 16 },
    { header: 'Machine ID', key: 'machineId', width: 14 },
    { header: 'Machine & Location', key: 'machineLocation', width: 28 },
    { header: 'Issue / Task Details', key: 'details', width: 32 },
    { header: 'Current Status', key: 'status', width: 16 },
    { header: 'Attending Technician', key: 'technician', width: 20 },
    { header: 'Live Downtime', key: 'downtime', width: 16 },
    { header: 'Action', key: 'action', width: 12 },
  ];

  const exportRows = rows.map((row, idx) => ({
    idx: idx + 1,
    reported: `${formatIstDateTime(row.reportedAt)}${row.startedAt ? ` (Started: ${formatIstDateTime(row.startedAt)})` : ''}`,
    id: row.id,
    type: row.type === 'PPM' ? 'PPM' : 'Breakdown',
    category: row.assetCategoryLabel,
    machineId: row.machineId,
    machineLocation: `${row.machineName} (${row.location})`,
    details: row.details,
    status: row.status.replace(/_/g, ' '),
    technician: row.technician,
    downtime: `${formatDuration(row.downtime)} (${row.downtimeState})`,
    action: row.completed ? 'Completed' : 'Pending',
  }));

  const fileSlug = `tna-report-${range.start}-to-${range.end}`;
  if (format === 'EXCEL') {
    await exportToExcel(fileSlug, 'T&A Report', columns, exportRows);
  } else {
    exportToPdfReport(
      'T&A (Time & Action) Report',
      `${selectedUnit || 'All Units'} · ${range.start} to ${range.end} (IST) · ${rows.length} records`,
      columns,
      exportRows
    );
  }
}

export function TnaPage() {
  const { selectedUnit } = useNav();

  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [schedules, setSchedules] = useState<PPMSchedule[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [now, setNow] = useState<number>(() => Date.now());

  const [period, setPeriod] = useState<TnaPeriod>('MONTH');
  const [customStart, setCustomStart] = useState<string>(() => {
    const today = toIstDateKey(new Date()) || new Date().toISOString().slice(0, 10);
    return `${today.slice(0, 7)}-01`;
  });
  const [customEnd, setCustomEnd] = useState<string>(
    () => toIstDateKey(new Date()) || new Date().toISOString().slice(0, 10)
  );
  const [statusFilter, setStatusFilter] = useState<TnaStatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<TnaCategoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Export dialog state
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'PDF' | 'EXCEL' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // 1. Live Subscriptions
  useEffect(() => {
    const unsubRepairs = subscribeRepairs((data) => {
      if (Array.isArray(data)) setRepairs(data);
    });
    const unsubPpm = subscribePPMSchedules((data) => {
      if (Array.isArray(data)) setSchedules(data);
    });
    const unsubMachines = subscribeMachines((data) => {
      if (Array.isArray(data)) setMachines(data);
    });
    return () => {
      unsubRepairs();
      unsubPpm();
      unsubMachines();
    };
  }, []);

  // 2. Live 30s Downtime Ticker
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  // 3. Date Range & Validation
  const range = useMemo(
    () => tnaDateRange(period, customStart, customEnd, now),
    [period, customStart, customEnd, now]
  );

  const invalidRange = !range.start || !range.end || range.start > range.end;

  // 4. Normalize & Filter Rows
  const normalizedRows = useMemo(
    () => tnaRows(repairs, schedules, machines, now),
    [repairs, schedules, machines, now]
  );

  const rows = useMemo(() => {
    if (invalidRange) return [];
    const q = searchQuery.trim().toLowerCase();

    return normalizedRows.filter((row) => {
      if (!hasAllUnitsAccess(selectedUnit) && !matchesUnit(row.unit, selectedUnit)) {
        return false;
      }
      if (!tnaWithinRange(row, range)) {
        return false;
      }
      if (statusFilter === 'COMPLETED' && !row.completed) return false;
      if (statusFilter === 'PENDING' && row.completed) return false;
      if (categoryFilter !== 'ALL' && row.assetCategory !== categoryFilter) return false;

      if (q) {
        const haystack = [
          row.id,
          row.machineId,
          row.machineName,
          row.assetCategoryLabel,
          row.details,
          row.technician,
          row.location,
        ]
          .map((v) => textValue(v).toLowerCase())
          .join(' ');
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [normalizedRows, selectedUnit, range, invalidRange, statusFilter, categoryFilter, searchQuery]);

  const openExportDialog = () => {
    setExportError(null);
    dialogRef.current?.showModal();
  };

  const closeExportDialog = () => {
    setExportError(null);
    dialogRef.current?.close();
  };

  const handleExport = async (format: 'PDF' | 'EXCEL') => {
    setExportingFormat(format);
    setExportError(null);
    try {
      await downloadTna(format, rows, range, selectedUnit);
      closeExportDialog();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed. Please try again.');
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div className="space-y-4 pb-12">
      {/* ─── 1. PAGE HEADER ──────────────────────────────────────────────── */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">T&amp;A</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Active and completed breakdown tickets and PPM work / {selectedUnit || 'All Units'}
        </p>
      </div>

      {/* ─── 2. SINGLE-ROW FILTER & ACTION TOOLBAR ───────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs overflow-x-auto">
        <div className="flex items-center gap-2.5 min-w-max sm:min-w-0">
          {/* Date Range Select */}
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as TnaPeriod)}
            aria-label="Date range"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer shrink-0"
          >
            <option value="TODAY">Today</option>
            <option value="WEEK">This Week</option>
            <option value="MONTH">This Month</option>
            <option value="CUSTOM">Custom Date</option>
          </select>

          {period === 'CUSTOM' && (
            <div className="flex items-center gap-2 shrink-0">
              <label className="flex items-center gap-1.5 text-xs text-slate-500 font-semibold">
                <span>From</span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 outline-none focus:border-emerald-500"
                />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-500 font-semibold">
                <span>To</span>
                <input
                  type="date"
                  value={customEnd}
                  min={customStart}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 outline-none focus:border-emerald-500"
                />
              </label>
            </div>
          )}

          {/* Action Status Select */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TnaStatusFilter)}
            aria-label="Action status"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer shrink-0"
          >
            <option value="ALL">All Actions</option>
            <option value="PENDING">Pending</option>
            <option value="COMPLETED">Completed</option>
          </select>

          {/* Asset Category Select */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as TnaCategoryFilter)}
            aria-label="Asset category"
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer shrink-0"
          >
            {TNA_CATEGORY_OPTIONS.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>

          {/* Search Input */}
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticket, machine, technician..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 transition"
            />
          </div>

          {/* Export Button */}
          <button
            type="button"
            disabled={invalidRange || rows.length === 0}
            onClick={openExportDialog}
            className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs"
          >
            <Download className="w-4 h-4" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* ─── 3. SUMMARY / VALIDATION LINE ────────────────────────────────── */}
      {invalidRange ? (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs font-semibold text-rose-700 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>Invalid custom date range: ensure both dates are selected and &ldquo;From&rdquo; is on or before &ldquo;To&rdquo;.</span>
        </div>
      ) : (
        <p className="text-xs text-slate-500 font-medium px-1">
          <span className="font-mono font-bold text-slate-700">{rows.length}</span> records /{' '}
          <span className="font-mono text-slate-700">{range.start}</span> to{' '}
          <span className="font-mono text-slate-700">{range.end}</span> (IST). Filters use reported date for breakdowns and started or scheduled date for PPM.
        </p>
      )}

      {/* ─── 4. 10-COLUMN T&A DATA TABLE ─────────────────────────────────── */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1250px] text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3 px-3 w-12 text-center">#</th>
                <th className="py-3 px-3.5">Reported / Started</th>
                <th className="py-3 px-3.5">Ticket #</th>
                <th className="py-3 px-3.5">Type</th>
                <th className="py-3 px-3.5">Machine &amp; Location</th>
                <th className="py-3 px-3.5">Issue / Task Details</th>
                <th className="py-3 px-3.5">Current Status</th>
                <th className="py-3 px-3.5">Attending Technician</th>
                <th className="py-3 px-3.5">Live Downtime</th>
                <th className="py-3 px-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-14 text-center text-sm font-semibold text-slate-400">
                    No T&amp;A records match these filters.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr key={`${row.type}-${row.id}-${idx}`} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-3 text-center font-mono text-slate-400 font-semibold">
                      {idx + 1}
                    </td>

                    <td className="py-3 px-3.5 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-800">
                        {formatIstDateTime(row.reportedAt)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        Started: {row.startedAt ? formatIstDateTime(row.startedAt) : '—'}
                      </div>
                    </td>

                    <td className="py-3 px-3.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {row.id}
                    </td>

                    <td className="py-3 px-3.5 whitespace-nowrap">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                          row.type === 'PPM'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {row.type === 'PPM' ? 'PPM' : 'Breakdown'}
                      </span>
                    </td>

                    <td className="py-3 px-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-slate-900">{row.machineId}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold uppercase border border-slate-200">
                          {row.assetCategoryLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate max-w-[200px]">
                        {row.machineName}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[200px]">
                        {row.location}
                      </div>
                    </td>

                    <td className="py-3 px-3.5 max-w-[240px]">
                      <div className="text-slate-700 line-clamp-2">{row.details}</div>
                    </td>

                    <td className="py-3 px-3.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                        {row.status.replace(/_/g, ' ')}
                      </span>
                    </td>

                    <td className="py-3 px-3.5 font-medium text-slate-800 whitespace-nowrap">
                      {row.technician}
                    </td>

                    <td className="py-3 px-3.5 whitespace-nowrap">
                      <div className="font-mono font-bold tabular-nums text-slate-900">
                        {formatDuration(row.downtime)}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          row.downtimeState === 'Live'
                            ? 'text-rose-600'
                            : row.downtimeState === 'Final duration'
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {row.downtimeState}
                      </div>
                    </td>

                    <td className="py-3 px-3.5 text-right whitespace-nowrap">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border ${
                          row.completed
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-100 text-amber-800 border-amber-200'
                        }`}
                      >
                        {row.completed ? 'Completed' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── 5. EXPORT MODAL (<dialog>) ─────────────────────────────────── */}
      <dialog
        ref={dialogRef}
        onCancel={(e) => {
          e.preventDefault();
          closeExportDialog();
        }}
        className="m-auto rounded-3xl border border-slate-200 bg-white p-0 shadow-2xl max-w-md w-[calc(100%-2rem)] backdrop:bg-slate-900/60 backdrop:backdrop-blur-xs"
      >
        <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Export table</h3>
            <p className="text-[11px] text-slate-500 font-mono mt-0.5">
              {rows.length} records · {range.start} to {range.end}
            </p>
          </div>
          <button
            type="button"
            onClick={closeExportDialog}
            aria-label="Close export modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {exportError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
              {exportError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport('PDF')}
              className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-rose-300 hover:bg-rose-50/40 transition flex flex-col items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {exportingFormat === 'PDF' ? (
                <Loader2 className="w-7 h-7 text-rose-600 animate-spin" />
              ) : (
                <FileText className="w-7 h-7 text-rose-600" />
              )}
              <span className="text-xs font-bold text-slate-900">PDF</span>
              <span className="text-[10px] text-slate-500">Print / Save PDF</span>
            </button>

            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport('EXCEL')}
              className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/40 transition flex flex-col items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {exportingFormat === 'EXCEL' ? (
                <Loader2 className="w-7 h-7 text-emerald-600 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-7 h-7 text-emerald-600" />
              )}
              <span className="text-xs font-bold text-slate-900">Excel (.xlsx)</span>
              <span className="text-[10px] text-slate-500">Workbook download</span>
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
