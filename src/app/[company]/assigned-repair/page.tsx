'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Wrench,
  Search,
  Clock,
  Play,
  Pause,
  CheckCircle2,
  Package,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import DashboardLayout from '@/app/dashboard/layout';
import { RepairTicket } from '@/types/cmms';
import {
  subscribeRepairs,
  startRepairTicket,
  stopRepairTicket,
} from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { normalizeRole } from '@/lib/constants/roles';
import { textValue } from '@/lib/textValue';

export default function AssignedRepairsListPage() {
  const params = useParams();
  const router = useRouter();
  const { user, role } = useAuth();
  const { showToast } = useToast();

  const companySlug = (typeof params?.company === 'string' ? params.company : user?.companySlug || 'esstee').toLowerCase();
  const currentRole = normalizeRole(user?.role || role);
  const isTechOnly = currentRole === 'MECHANIC' || currentRole === 'ELECTRICIAN';

  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'IN_PROGRESS' | 'COMPLETED'>('OPEN');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const unsub = subscribeRepairs(setRepairs);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsub();
      clearInterval(tick);
    };
  }, []);

  const filteredRepairs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const userNameLower = textValue(user?.name).trim().toLowerCase();

    return repairs.filter((r) => {
      if (isTechOnly && userNameLower) {
        const assigned = textValue(r.attendedBy).trim().toLowerCase();
        if (assigned && !assigned.includes(userNameLower) && !userNameLower.includes(assigned.split(' ')[0] || '')) {
          return false;
        }
      }

      if (statusFilter === 'OPEN' && (r.status === 'COMPLETED' || r.status === 'REJECTED')) return false;
      if (statusFilter === 'IN_PROGRESS' && r.status !== 'IN_PROGRESS') return false;
      if (statusFilter === 'COMPLETED' && r.status !== 'COMPLETED') return false;

      if (!q) return true;
      return [r.id, r.machineId, r.line, r.faultCategory, r.faultDetails, r.attendedBy]
        .some((v) => textValue(v).toLowerCase().includes(q));
    });
  }, [repairs, statusFilter, searchQuery, isTechOnly, user?.name]);

  const handleStart = async (ticket: RepairTicket) => {
    setBusyId(ticket.id);
    try {
      await startRepairTicket(ticket.id, user?.name || 'Technician');
      showToast(`Started work timer on ${ticket.id}`, 'success');
    } catch {
      showToast('Could not start repair timer', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleStop = async (ticket: RepairTicket) => {
    setBusyId(ticket.id);
    try {
      await stopRepairTicket(ticket.id);
      showToast(`Paused work timer on ${ticket.id}`, 'info');
    } catch {
      showToast('Could not pause repair timer', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
                Assigned Repairs
              </h1>
              <p className="text-xs text-slate-500">
                Active work order queue with live repair timers, spare requests, and resolution sign-off
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'ALL'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        {/* Search */}
        <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex items-center gap-3">
          <Search className="w-4 h-4 text-slate-400 ml-1 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Ticket ID, Machine Code, Line, Fault, or Technician..."
            className="w-full text-xs bg-transparent outline-none text-slate-800"
          />
          <span className="text-xs font-mono font-bold text-slate-500 shrink-0">
            {filteredRepairs.length} tickets
          </span>
        </div>

        {/* Work Orders Grid */}
        {filteredRepairs.length === 0 ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
            <p className="text-sm font-bold text-slate-800">No repairs in this view</p>
            <p className="text-xs text-slate-500">All assigned repair tickets matching your filter are clear.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredRepairs.map((t) => {
              const isRunning = t.status === 'IN_PROGRESS' && Boolean(t.startedAt);
              const elapsedSecs = isRunning && t.startedAt
                ? (t.downtimeMinutes || 0) * 60 + Math.max(0, Math.floor((nowMs - new Date(t.startedAt).getTime()) / 1000))
                : (t.downtimeMinutes || 0) * 60;
              const mins = Math.floor(elapsedSecs / 60);
              const secs = elapsedSecs % 60;

              return (
                <div
                  key={t.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-indigo-300 transition"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-xs px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-900 border border-slate-200">
                          {t.id}
                        </span>
                        <span className="font-mono font-bold text-sm text-indigo-700">
                          {t.machineId}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            t.urgency === 'CRITICAL'
                              ? 'bg-rose-50 text-rose-600 border border-rose-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {t.urgency}
                        </span>
                      </div>

                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          t.status === 'COMPLETED'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : t.status === 'IN_PROGRESS'
                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-slate-900">{t.faultCategory}</div>
                    <p className="text-xs text-slate-500 line-clamp-2">{t.faultDetails}</p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                      <span>Line: <strong className="text-slate-700">{t.line}</strong></span>
                      <span>Tech: <strong className="text-slate-700">{t.attendedBy || 'Unassigned'}</strong></span>
                      <span className="font-mono font-bold text-emerald-700 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {mins}m {secs.toString().padStart(2, '0')}s
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {t.status !== 'COMPLETED' && (
                        isRunning ? (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleStop(t)}
                            className="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleStart(t)}
                            className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>Start Work</span>
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => router.push(`/${companySlug}/dashboard/inventory?machine=${t.machineId}`)}
                        className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Package className="w-3.5 h-3.5 text-amber-600" />
                        <span>Request Spare</span>
                      </button>
                    </div>

                    <Link
                      href={`/${companySlug}/assigned-repair/${encodeURIComponent(t.id)}`}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <span>{t.status === 'COMPLETED' ? 'View Report' : 'Open & Complete'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
