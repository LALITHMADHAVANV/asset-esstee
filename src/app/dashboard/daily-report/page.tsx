'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ClipboardList,
  Calendar,
  Download,
  Printer,
  Wrench,
  CheckCircle2,
  Clock,
  IndianRupee,
  AlertTriangle,
} from 'lucide-react';
import { Machine, RepairTicket, PPMSchedule, SparePart } from '@/types/cmms';
import {
  subscribeMachines,
  subscribeRepairs,
  subscribePPMSchedules,
  subscribeParts,
} from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { matchesUnit, isUserAdmin, getUserScopedUnit } from '@/lib/constants/units';
import { exportToExcel, exportToPdfReport, ExportColumn } from '@/lib/utils/exportReports';

export default function DailyReportPage() {
  const { user, role } = useAuth();
  const isAdmin = isUserAdmin(role);
  const effectiveUnit = getUserScopedUnit(user, role);

  const [reportDate, setReportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [machines, setMachines] = useState<Machine[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [parts, setParts] = useState<SparePart[]>([]);

  useEffect(() => {
    const uM = subscribeMachines(setMachines);
    const uR = subscribeRepairs(setRepairs);
    const uP = subscribePPMSchedules(setPpmSchedules);
    const uS = subscribeParts(setParts);
    return () => {
      uM();
      uR();
      uP();
      uS();
    };
  }, []);

  const activeUnit = isAdmin ? unitFilter : effectiveUnit;

  const scopedRepairs = useMemo(() => {
    return repairs.filter((r) => {
      const repDate = r.reportedAt?.slice(0, 10);
      const resDate = r.resolvedAt?.slice(0, 10);
      if (repDate !== reportDate && resDate !== reportDate) return false;
      if (activeUnit && activeUnit !== 'ALL' && activeUnit !== 'All Units') {
        const m = machines.find((x) => x.id === r.machineId);
        return matchesUnit(r.unit || m?.unit, activeUnit);
      }
      return true;
    });
  }, [repairs, reportDate, activeUnit, machines]);

  const scopedPpms = useMemo(() => {
    return ppmSchedules.filter((p) => {
      const dueDate = p.nextDue?.slice(0, 10);
      const compDate = p.completedAt?.slice(0, 10) || p.lastServiced?.slice(0, 10);
      if (dueDate !== reportDate && compDate !== reportDate) return false;
      if (activeUnit && activeUnit !== 'ALL' && activeUnit !== 'All Units') {
        const m = machines.find((x) => x.id === p.machineId);
        return matchesUnit(p.unit || m?.unit, activeUnit);
      }
      return true;
    });
  }, [ppmSchedules, reportDate, activeUnit, machines]);

  const summary = useMemo(() => {
    const totalCalls = scopedRepairs.length;
    const completed = scopedRepairs.filter((r) => r.status === 'COMPLETED').length;
    const downtimeMins = scopedRepairs.reduce((s, r) => s + (r.downtimeMinutes || 0), 0);
    const partsSpend = scopedRepairs.reduce((s, r) => {
      if (typeof r.partsCost === 'number' && r.partsCost > 0) return s + r.partsCost;
      const calc = (r.partsUsed || []).reduce((pAcc, pu) => {
        const sp = parts.find((p) => p.partId === pu.partId || p.sku === pu.sku);
        return pAcc + (sp ? sp.unitCost * pu.quantity : 0);
      }, 0);
      return s + calc;
    }, 0);
    const ppmCompleted = scopedPpms.filter((p) => p.status === 'COMPLETED').length;

    return { totalCalls, completed, downtimeMins, partsSpend, ppmCompleted };
  }, [scopedRepairs, scopedPpms, parts]);

  const exportCols: ExportColumn[] = [
    { header: 'Ticket ID', key: 'id', width: 16 },
    { header: 'Machine', key: 'machineId', width: 16 },
    { header: 'Line', key: 'line', width: 14 },
    { header: 'Fault / Category', key: 'faultCategory', width: 28 },
    { header: 'Technician', key: 'attendedBy', width: 18 },
    { header: 'Downtime (m)', key: 'downtimeMinutes', width: 14 },
    { header: 'Parts Cost (INR)', key: 'partsCost', width: 16 },
    { header: 'Status', key: 'status', width: 14 },
  ];

  const exportRows = scopedRepairs.map((r) => ({
    id: r.id,
    machineId: r.machineId,
    line: r.line,
    faultCategory: r.faultCategory,
    attendedBy: r.attendedBy || 'Unassigned',
    downtimeMinutes: r.downtimeMinutes || 0,
    partsCost: r.partsCost || 0,
    status: r.status,
  }));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
              Daily Maintenance Report
            </h1>
            <p className="text-xs text-slate-500">
              Shift breakdown summary, PPM completions, downtime &amp; parts expenditure (no labor)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className="bg-transparent font-mono font-bold text-slate-800 outline-none"
            />
          </div>

          {isAdmin && (
            <select
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 outline-none"
            >
              <option value="ALL">All Units</option>
              <option value="UNIT - 1">UNIT - 1</option>
              <option value="UNIT-2">UNIT-2</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => exportToExcel(`daily-report-${reportDate}`, 'Daily Report', exportCols, exportRows)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>

          <button
            type="button"
            onClick={() =>
              exportToPdfReport(
                `Daily Maintenance Report (${reportDate})`,
                `Unit: ${activeUnit || 'All Units'}`,
                exportCols,
                exportRows
              )
            }
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>PDF / Print</span>
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center justify-between">
            <span>Calls Logged</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">{summary.totalCalls}</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center justify-between">
            <span>Repairs Closed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-emerald-700 mt-1">{summary.completed}</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center justify-between">
            <span>PPM Completed</span>
            <Wrench className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-indigo-700 mt-1">{summary.ppmCompleted}</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center justify-between">
            <span>Total Downtime</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">{summary.downtimeMins}m</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center justify-between">
            <span>Parts Spend</span>
            <IndianRupee className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">
            ₹{summary.partsSpend.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Report Table (Desktop) + Stacked Cards (Mobile) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Work Orders on {reportDate}</h2>
          <span className="text-xs font-mono text-slate-500">{scopedRepairs.length} entries</span>
        </div>

        {scopedRepairs.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No maintenance tickets recorded on {reportDate}.
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Machine / Line</th>
                    <th className="py-3 px-4">Fault &amp; Action</th>
                    <th className="py-3 px-4">Technician</th>
                    <th className="py-3 px-4 text-right">Duration</th>
                    <th className="py-3 px-4 text-right">Parts Cost</th>
                    <th className="py-3 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {scopedRepairs.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{r.id}</td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-indigo-700">{r.machineId}</span>
                        <span className="text-slate-500 block text-[11px]">{r.line}</span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{r.faultCategory}</div>
                        <div className="text-[11px] text-slate-500">{r.actionTaken || r.faultDetails}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{r.attendedBy || 'Unassigned'}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{r.downtimeMinutes || 0}m</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold">
                        ₹{(r.partsCost || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-right">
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

            <div className="md:hidden divide-y divide-slate-200">
              {scopedRepairs.map((r) => (
                <div key={r.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-slate-900">{r.id} &bull; {r.machineId}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100">{r.status}</span>
                  </div>
                  <div className="font-semibold text-slate-800">{r.faultCategory}</div>
                  <div className="text-slate-500 flex justify-between font-mono">
                    <span>{r.attendedBy || 'Unassigned'}</span>
                    <span>{r.downtimeMinutes || 0}m &bull; ₹{(r.partsCost || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
