'use client';

import React, { useState, useMemo } from 'react';
import {
  Bell,
  AlertTriangle,
  CalendarCheck,
  Flame,
  RefreshCw,
  X,
  Clock,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react';
import { Machine, PPMSchedule, RepairTicket } from '@/types/cmms';
import { textValue } from '@/lib/textValue';

interface MaintenanceReminderCenterProps {
  machines: Machine[];
  repairs: RepairTicket[];
  ppmSchedules: PPMSchedule[];
  onRefresh?: () => void;
  isLoading?: boolean;
  onQuickCompletePPM?: (ppmId: string, machineId: string) => void;
}

export function MaintenanceReminderCenter({
  machines,
  repairs,
  ppmSchedules,
  onRefresh,
  isLoading = false,
  onQuickCompletePPM,
}: MaintenanceReminderCenterProps) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<'ALL' | 'UNATTENDED' | 'PPM_URGENT'>('ALL');

  const reminderItems = useMemo(() => {
    const nowMs = Date.now();
    const items: Array<{
      id: string;
      kind: 'UNATTENDED' | 'PPM_OVERDUE' | 'PPM_DUE_SOON';
      machineId: string;
      line: string;
      title: string;
      detail: string;
      assignedTo: string;
      badge: string;
      severity: 'CRITICAL' | 'WARNING';
      rawPpmId?: string;
    }> = [];

    repairs.forEach((r) => {
      if (r.status === 'COMPLETED' || r.status === 'REJECTED') return;
      const hasAttendant = Boolean(
        r.attendedBy &&
          textValue(r.attendedBy).trim() !== '' &&
          textValue(r.attendedBy).toLowerCase() !== 'unassigned'
      );
      const elapsedMin = r.reportedAt ? Math.floor((nowMs - new Date(r.reportedAt).getTime()) / 60000) : 0;
      if (!hasAttendant && elapsedMin >= 5) {
        const m = machines.find((x) => x.id === r.machineId);
        items.push({
          id: `REM-REP-${r.id}`,
          kind: 'UNATTENDED',
          machineId: r.machineId,
          line: r.line || m?.currentLine || 'Floor',
          title: `${r.faultCategory || 'Breakdown'} (${r.id})`,
          detail: r.faultDetails || 'Unattended breakdown awaiting technician custody',
          assignedTo: r.attendedBy || 'Unassigned',
          badge: `${elapsedMin}m Idle`,
          severity: 'CRITICAL',
        });
      }
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    ppmSchedules.forEach((p) => {
      if (p.status === 'COMPLETED') return;
      const due = new Date(p.nextDue);
      due.setHours(0, 0, 0, 0);
      const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      const m = machines.find((x) => x.id === p.machineId);

      if (p.status === 'OVERDUE' || diffDays < 0) {
        items.push({
          id: `REM-PPM-${p.id}`,
          kind: 'PPM_OVERDUE',
          machineId: p.machineId,
          line: m?.currentLine || p.unit || 'Floor',
          title: p.task || `${p.frequency} PPM Overhaul`,
          detail: `Target date ${p.nextDue}`,
          assignedTo: p.assignedTo || 'Unassigned',
          badge: `Overdue ${Math.abs(diffDays)}d`,
          severity: 'CRITICAL',
          rawPpmId: p.id,
        });
      } else if (p.status === 'DUE_SOON' || diffDays <= 7) {
        items.push({
          id: `REM-PPM-${p.id}`,
          kind: 'PPM_DUE_SOON',
          machineId: p.machineId,
          line: m?.currentLine || p.unit || 'Floor',
          title: p.task || `${p.frequency} PPM Overhaul`,
          detail: `Scheduled for ${p.nextDue}`,
          assignedTo: p.assignedTo || 'Unassigned',
          badge: diffDays === 0 ? 'Due Today' : `Due in ${diffDays}d`,
          severity: 'WARNING',
          rawPpmId: p.id,
        });
      }
    });

    return items;
  }, [repairs, ppmSchedules, machines]);

  const unattendedCount = reminderItems.filter((i) => i.kind === 'UNATTENDED').length;
  const overduePpmCount = reminderItems.filter((i) => i.kind === 'PPM_OVERDUE').length;
  const dueSoonPpmCount = reminderItems.filter((i) => i.kind === 'PPM_DUE_SOON').length;

  const filteredItems = useMemo(() => {
    if (filterTab === 'UNATTENDED') return reminderItems.filter((i) => i.kind === 'UNATTENDED');
    if (filterTab === 'PPM_URGENT') return reminderItems.filter((i) => i.kind !== 'UNATTENDED');
    return reminderItems;
  }, [reminderItems, filterTab]);

  const hasCritical = unattendedCount > 0 || overduePpmCount > 0;

  return (
    <>
      {/* Full-Width Top Reminder Banner */}
      <div
        className={`rounded-2xl border p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition ${
          hasCritical
            ? 'bg-gradient-to-r from-rose-50 via-white to-amber-50/70 border-rose-200'
            : 'bg-white border-slate-200/90'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              hasCritical
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-emerald-50 text-emerald-600 border border-emerald-200'
            }`}
          >
            {hasCritical ? <Flame className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
          </div>

          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold text-slate-900">
                Maintenance Reminder Center
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-50 text-rose-600 border border-rose-200">
                {unattendedCount} Unattended (&gt;5m)
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-100 text-amber-800 border border-amber-200">
                {overduePpmCount} Overdue PPM
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                {dueSoonPpmCount} Due Soon
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {reminderItems.length > 0
                ? `${reminderItems.length} urgent maintenance reminders require supervisor review or dispatch.`
                : 'All scheduled PPM checks and floor response SLAs are on track.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Refresh Maintenance Reminders"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsDialogOpen(true)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Open Reminder Dialog ({reminderItems.length})</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Wide 1200px Max-Width Reminder Dialog */}
      {isDialogOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-3xl max-w-[1200px] w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 flex flex-col pb-safe">
            <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Maintenance Reminder Center
                  </h3>
                  <p className="text-xs text-slate-500">
                    Urgent PPM overhauls, unattended floor breakdowns, and preventive service deadlines
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {onRefresh && (
                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={isLoading}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsDialogOpen(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Filter Pills */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFilterTab('ALL')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    filterTab === 'ALL' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  All Reminders ({reminderItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterTab('UNATTENDED')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    filterTab === 'UNATTENDED' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  Unattended Breakdowns ({unattendedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterTab('PPM_URGENT')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    filterTab === 'PPM_URGENT' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700'
                  }`}
                >
                  PPM Overdue &amp; Due Soon ({overduePpmCount + dueSoonPpmCount})
                </button>
              </div>

              {filteredItems.length === 0 ? (
                <div className="py-12 text-center text-slate-400 space-y-2 border border-slate-200 rounded-2xl">
                  <CheckCircle2 className="w-9 h-9 mx-auto text-emerald-500" />
                  <p className="text-sm font-bold text-slate-700">No urgent reminders in this view</p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                        <tr>
                          <th className="py-3 px-4">Machine</th>
                          <th className="py-3 px-4">Line</th>
                          <th className="py-3 px-4">Reminder / Task</th>
                          <th className="py-3 px-4">Assigned To</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {item.machineId}
                            </td>
                            <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{item.line}</td>
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-800">{item.title}</div>
                              <div className="text-[11px] text-slate-500">{item.detail}</div>
                            </td>
                            <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{item.assignedTo}</td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                  item.severity === 'CRITICAL'
                                    ? 'bg-rose-50 text-rose-600 border border-rose-200'
                                    : 'bg-amber-100 text-amber-800 border border-amber-200'
                                }`}
                              >
                                {item.severity === 'CRITICAL' ? (
                                  <AlertTriangle className="w-3 h-3" />
                                ) : (
                                  <Clock className="w-3 h-3" />
                                )}
                                {item.badge}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {item.rawPpmId && onQuickCompletePPM ? (
                                <button
                                  type="button"
                                  onClick={() => onQuickCompletePPM(item.rawPpmId!, item.machineId)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Complete PPM
                                </button>
                              ) : (
                                <span className="text-[11px] font-semibold text-slate-400">Review Floor</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
