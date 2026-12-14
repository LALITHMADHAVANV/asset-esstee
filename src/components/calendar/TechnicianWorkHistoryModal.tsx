'use client';

import React, { useState, useMemo } from 'react';
import {
  X,
  Wrench,
  CalendarCheck,
  Clock,
  Download,
  Printer,
  CheckCircle2,
  User,
} from 'lucide-react';
import { RepairTicket, PPMSchedule, Machine } from '@/types/cmms';
import { textValue } from '@/lib/textValue';
import { exportToExcel, exportToPdfReport, ExportColumn } from '@/lib/utils/exportReports';

export interface TechnicianSummary {
  id: string;
  name: string;
  role: string;
  unit?: string;
  trade?: string;
}

interface TechnicianWorkHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  technician: TechnicianSummary | null;
  repairs: RepairTicket[];
  ppmSchedules: PPMSchedule[];
  machines: Machine[];
}

interface WorkHistoryRow {
  id: string;
  type: 'BREAKDOWN' | 'PPM';
  machineLine: string;
  faultTask: string;
  actionTaken: string;
  sparesUsed: string;
  date: string;
  sortMs: number;
  duration: string;
  status: string;
}

export function TechnicianWorkHistoryModal({
  isOpen,
  onClose,
  technician,
  repairs,
  ppmSchedules,
  machines,
}: TechnicianWorkHistoryModalProps) {
  const [filterTab, setFilterTab] = useState<'ALL' | 'BREAKDOWN' | 'PPM'>('ALL');

  const rows = useMemo<WorkHistoryRow[]>(() => {
    if (!technician) return [];
    const techLower = textValue(technician.name).trim().toLowerCase();
    const firstName = techLower.split(' ')[0] || '';

    const matchesTech = (candidate?: string | null) => {
      const c = textValue(candidate).trim().toLowerCase();
      if (!c) return false;
      return c === techLower || c.includes(techLower) || (firstName.length > 2 && c.includes(firstName));
    };

    const repairRows: WorkHistoryRow[] = repairs
      .filter((r) => matchesTech(r.attendedBy))
      .map((r) => {
        const m = machines.find((x) => x.id === r.machineId);
        const dt = r.resolvedAt || r.reportedAt;
        const spares =
          r.partsUsed && r.partsUsed.length > 0
            ? r.partsUsed.map((p) => `${p.name} x${p.quantity}`).join(', ')
            : 'No Spares Used';
        return {
          id: r.id,
          type: 'BREAKDOWN',
          machineLine: `${r.machineId} / ${r.line || m?.currentLine || 'Floor'}`,
          faultTask: r.faultCategory || r.faultDetails || 'Breakdown Repair',
          actionTaken: r.actionTaken || r.issuesIdentified || '—',
          sparesUsed: spares,
          date: dt ? new Date(dt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
          sortMs: dt ? new Date(dt).getTime() : 0,
          duration: r.downtimeMinutes ? `${r.downtimeMinutes}m` : '—',
          status: r.status,
        };
      });

    const ppmRows: WorkHistoryRow[] = ppmSchedules
      .filter((p) => matchesTech(p.assignedTo))
      .map((p) => {
        const m = machines.find((x) => x.id === p.machineId);
        const dt = p.completedAt || p.lastServiced || p.nextDue;
        return {
          id: p.id,
          type: 'PPM',
          machineLine: `${p.machineId} / ${m?.currentLine || p.unit || 'Floor'}`,
          faultTask: p.task || `${p.frequency} PPM`,
          actionTaken: p.technicianNotes || (p.status === 'COMPLETED' ? 'Routine PPM completed' : 'Scheduled'),
          sparesUsed: 'Routine PPM',
          date: dt ? new Date(dt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
          sortMs: dt ? new Date(dt).getTime() : 0,
          duration: p.actualDurationMinutes ? `${p.actualDurationMinutes}m` : '—',
          status: p.status,
        };
      });

    return [...repairRows, ...ppmRows].sort((a, b) => b.sortMs - a.sortMs);
  }, [technician, repairs, ppmSchedules, machines]);

  const filteredRows = useMemo(() => {
    if (filterTab === 'ALL') return rows;
    return rows.filter((r) => r.type === filterTab);
  }, [rows, filterTab]);

  if (!isOpen || !technician) return null;

  const exportCols: ExportColumn[] = [
    { header: 'ID', key: 'id', width: 14 },
    { header: 'Type', key: 'type', width: 12 },
    { header: 'Machine/Line', key: 'machineLine', width: 22 },
    { header: 'Fault/Task', key: 'faultTask', width: 28 },
    { header: 'Action Taken', key: 'actionTaken', width: 28 },
    { header: 'Spares Used', key: 'sparesUsed', width: 22 },
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Duration', key: 'duration', width: 10 },
    { header: 'Status', key: 'status', width: 14 },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 flex flex-col">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-white px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center text-sm shrink-0">
              {technician.name.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <span>{technician.name} — Work History</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  {technician.unit || 'Plant'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <User className="w-3 h-3" />
                <span>{technician.role} &bull; {rows.length} total assignments</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() =>
                exportToExcel(
                  `work-history-${technician.name.toLowerCase().replace(/\s+/g, '-')}`,
                  'Work History',
                  exportCols,
                  filteredRows.map((r) => ({ ...r }))
                )
              }
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportToPdfReport(
                  `${technician.name} — Work History`,
                  `${technician.role} • Filter: ${filterTab}`,
                  exportCols,
                  filteredRows.map((r) => ({ ...r }))
                )
              }
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          {[
            { id: 'ALL' as const, label: `All Work (${rows.length})` },
            { id: 'BREAKDOWN' as const, label: `Breakdowns (${rows.filter((r) => r.type === 'BREAKDOWN').length})` },
            { id: 'PPM' as const, label: `PPM (${rows.filter((r) => r.type === 'PPM').length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                filterTab === tab.id
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 flex-1">
          {filteredRows.length === 0 ? (
            <div className="py-12 text-center text-slate-400 space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
              <p className="text-sm font-semibold text-slate-600">No work records under this filter</p>
            </div>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">ID</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Machine/Line</th>
                      <th className="py-2.5 px-3">Fault/Task</th>
                      <th className="py-2.5 px-3">Action Taken</th>
                      <th className="py-2.5 px-3">Spares Used</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3 text-right">Duration</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredRows.map((r) => (
                      <tr key={`${r.type}-${r.id}`} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">{r.id}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              r.type === 'BREAKDOWN'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            }`}
                          >
                            {r.type === 'BREAKDOWN' ? <Wrench className="w-3 h-3" /> : <CalendarCheck className="w-3 h-3" />}
                            <span>{r.type}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">{r.machineLine}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-800 max-w-[180px] truncate" title={r.faultTask}>
                          {r.faultTask}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[200px] truncate" title={r.actionTaken}>
                          {r.actionTaken}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[160px] truncate" title={r.sparesUsed}>
                          {r.sparesUsed}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{r.date}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-800 whitespace-nowrap">
                          {r.duration}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              r.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-amber-100 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden space-y-2.5">
                {filteredRows.map((r) => (
                  <div key={`${r.type}-${r.id}`} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{r.id} &bull; {r.type}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200">{r.status}</span>
                    </div>
                    <div className="font-mono text-indigo-700 font-semibold">{r.machineLine}</div>
                    <div className="font-bold text-slate-800">{r.faultTask}</div>
                    <div className="text-slate-600">{r.actionTaken}</div>
                    <div className="flex justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-200 font-mono">
                      <span>{r.sparesUsed}</span>
                      <span>{r.date} &bull; {r.duration}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
