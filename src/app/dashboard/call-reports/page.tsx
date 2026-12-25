'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ExcelJS from 'exceljs';
import {
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  Clock,
  Volume2,
  RefreshCw,
  Download,
  Search,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Radio,
  Smartphone,
  Globe,
  PlayCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { normalizeRole } from '@/lib/constants/roles';
import type { MechanicCallRecord, MechanicCallOutcome } from '@/types/cmms';
import type { MechanicCallSummary } from '@/lib/services/mechanicCallService';

interface UserOption {
  uid: string;
  name: string;
  role: string;
  unit?: string;
}

function formatDurationSec(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}m ${rem}s`;
}

function formatTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function outcomeBadge(outcome: MechanicCallOutcome): { label: string; tone: string } {
  switch (outcome) {
    case 'ANSWERED_AUTO_CUT':
      return { label: 'Answered (Auto-Cut)', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'ANSWERED_HUNG_UP':
      return { label: 'Answered (Ended Early)', tone: 'bg-teal-50 text-teal-700 border-teal-200' };
    case 'IN_CALL':
      return { label: 'In Call (Speaking)', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    case 'RINGING':
      return { label: 'Ringing Now', tone: 'bg-amber-50 text-amber-800 border-amber-200 animate-pulse' };
    case 'MISSED':
      return { label: 'Missed (No Answer)', tone: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'DECLINED':
      return { label: 'Declined', tone: 'bg-orange-50 text-orange-700 border-orange-200' };
    case 'CANCELLED_WORK_STARTED':
      return { label: 'Stopped (Work Started)', tone: 'bg-slate-100 text-slate-600 border-slate-200' };
    default:
      return { label: String(outcome), tone: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function loopStatusBadge(status: MechanicCallRecord['loopStatus']): { label: string; tone: string } {
  switch (status) {
    case 'ACTIVE':
      return { label: 'ACTIVE LOOP (5m)', tone: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'CLOSED_WORK_STARTED':
      return { label: 'WORK STARTED', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'CLOSED_COMPLETED':
      return { label: 'COMPLETED', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    case 'CLOSED_REJECTED':
      return { label: 'REJECTED', tone: 'bg-slate-100 text-slate-600 border-slate-200' };
    case 'CLOSED_REASSIGNED':
      return { label: 'REASSIGNED', tone: 'bg-amber-50 text-amber-800 border-amber-200' };
    default:
      return { label: status, tone: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

export default function CallReportsPage() {
  const { user, companySlug } = useAuth();
  const { showToast } = useToast();

  const currentRole = normalizeRole(user?.role);
  const canTriggerAnyMechanic = [
    'ADMIN',
    'ASSET_MANAGER',
    'HEAD_MECHANIC_MANAGER',
    'SENIOR_MECHANIC',
    'SENIOR_ELECTRICIAN',
    'EDP_MANAGER',
    'MANAGER',
    'CEO',
  ].includes(currentRole);

  const [calls, setCalls] = useState<MechanicCallRecord[]>([]);
  const [summary, setSummary] = useState<MechanicCallSummary>({
    totalLoops: 0,
    activeLoops: 0,
    closedWorkStarted: 0,
    totalAttempts: 0,
    answeredAttempts: 0,
    missedAttempts: 0,
    declinedAttempts: 0,
    answerRatePercent: 0,
    avgAttendSeconds: 0,
    avgListenSeconds: 0,
    avgAttemptsBeforeStart: 0,
  });
  const [users, setUsers] = useState<UserOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [mechanicFilter, setMechanicFilter] = useState('ALL');
  const [includeTests, setIncludeTests] = useState(false);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);

  const [testTargetMechanic, setTestTargetMechanic] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadReports = useCallback(
    async (silent = false) => {
      if (!silent) setIsRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (statusFilter !== 'ALL') params.set('status', statusFilter);
        if (mechanicFilter !== 'ALL') params.set('mechanic', mechanicFilter);
        if (includeTests) params.set('includeTests', 'true');

        const res = await fetch(`/api/mechanic-calls/reports?${params.toString()}`, {
          credentials: 'include',
          cache: 'no-store',
          headers: { 'x-company-slug': companySlug || 'esstee' },
        });
        const data = await res.json();
        if (res.ok && data?.success) {
          setCalls(Array.isArray(data.calls) ? data.calls : []);
          if (data.summary) setSummary(data.summary);
        }
      } catch {
        if (!silent) showToast('Failed to load call alert reports', 'error');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [companySlug, includeTests, mechanicFilter, showToast, statusFilter]
  );

  useEffect(() => {
    loadReports();
    const refreshTimer = setInterval(() => loadReports(true), 15000);
    const clockTimer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(refreshTimer);
      clearInterval(clockTimer);
    };
  }, [loadReports]);

  useEffect(() => {
    if (!canTriggerAnyMechanic) {
      if (user?.name) setTestTargetMechanic(user.name);
      return;
    }
    fetch('/api/users', {
      credentials: 'include',
      headers: { 'x-company-slug': companySlug || 'esstee' },
    })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.users)) {
          const techs = data.users.filter((u: UserOption) =>
            [
              'MECHANIC',
              'SERVICE_MECHANIC',
              'SENIOR_MECHANIC',
              'ELECTRICIAN',
              'SENIOR_ELECTRICIAN',
              'EDP',
              'EDP_STAFF',
              'EDP_MANAGER',
              'MANAGER',
              'STAFF',
            ].includes(String(u.role || '').toUpperCase())
          );
          setUsers(techs);
          if (techs.length > 0 && !testTargetMechanic) {
            setTestTargetMechanic(techs[0].name);
          }
        }
      })
      .catch(() => {});
  }, [canTriggerAnyMechanic, companySlug, testTargetMechanic, user?.name]);

  const mechanicOptions = useMemo(() => {
    const names = new Set<string>();
    users.forEach((u) => names.add(u.name));
    calls.forEach((c) => {
      if (c.assigneeName) names.add(c.assigneeName);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [calls, users]);

  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return calls;
    return calls.filter((c) =>
      [c.ticketId, c.machineId, c.machineName, c.unit, c.line, c.assigneeName, c.faultCategory]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [calls, searchQuery]);

  const handleSendTestCall = async () => {
    const target = canTriggerAnyMechanic ? testTargetMechanic : user?.name || '';
    if (!target) {
      showToast('Select a mechanic first to send a test call', 'warning');
      return;
    }
    setIsSendingTest(true);
    try {
      const res = await fetch('/api/mechanic-calls/test', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-company-slug': companySlug || 'esstee',
        },
        body: JSON.stringify({ mechanic: target }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to queue test call');
      }
      showToast(`Test voice call sent to ${target}! Phone will ring in ~4 seconds.`, 'success');
      setIncludeTests(true);
      setTimeout(() => loadReports(true), 1200);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to trigger test call', 'error');
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleExportExcel = async () => {
    try {
      const workbook = new ExcelJS.Workbook();
      const summarySheet = workbook.addWorksheet('Call Loops Summary');
      summarySheet.columns = [
        { header: 'Ticket ID', key: 'ticketId', width: 16 },
        { header: 'Machine ID', key: 'machineId', width: 18 },
        { header: 'Unit', key: 'unit', width: 14 },
        { header: 'Line', key: 'line', width: 14 },
        { header: 'Fault', key: 'faultCategory', width: 28 },
        { header: 'Mechanic', key: 'assigneeName', width: 20 },
        { header: 'Loop Status', key: 'loopStatus', width: 22 },
        { header: 'Total Calls', key: 'totalAttempts', width: 12 },
        { header: 'Answered', key: 'answeredAttempts', width: 12 },
        { header: 'Missed', key: 'missedAttempts', width: 10 },
        { header: 'Declined', key: 'declinedAttempts', width: 10 },
        { header: '1st Attend (sec)', key: 'firstAttendSeconds', width: 16 },
        { header: 'Total Listen (sec)', key: 'totalListenSeconds', width: 18 },
        { header: 'Time To Start Work (sec)', key: 'timeToStartWorkSeconds', width: 22 },
        { header: 'Created At', key: 'createdAt', width: 24 },
      ];
      for (const c of filteredCalls) {
        summarySheet.addRow({
          ticketId: c.ticketId,
          machineId: c.machineId,
          unit: c.unit,
          line: c.line,
          faultCategory: c.faultCategory,
          assigneeName: c.assigneeName,
          loopStatus: c.loopStatus,
          totalAttempts: c.totalAttempts,
          answeredAttempts: c.answeredAttempts,
          missedAttempts: c.missedAttempts,
          declinedAttempts: c.declinedAttempts,
          firstAttendSeconds: c.firstAttendSeconds ?? '',
          totalListenSeconds: c.totalListenSeconds ?? 0,
          timeToStartWorkSeconds: c.timeToStartWorkSeconds ?? '',
          createdAt: formatTime(c.createdAt),
        });
      }

      const attemptSheet = workbook.addWorksheet('Attempt Details');
      attemptSheet.columns = [
        { header: 'Ticket ID', key: 'ticketId', width: 16 },
        { header: 'Machine ID', key: 'machineId', width: 18 },
        { header: 'Mechanic', key: 'assigneeName', width: 20 },
        { header: 'Attempt #', key: 'attemptNumber', width: 12 },
        { header: 'Outcome', key: 'outcome', width: 24 },
        { header: 'Attended After (sec)', key: 'attendSeconds', width: 20 },
        { header: 'Listened (sec)', key: 'listenSeconds', width: 16 },
        { header: 'Platform', key: 'clientPlatform', width: 14 },
        { header: 'Ring Started', key: 'ringStartedAt', width: 24 },
        { header: 'Answered At', key: 'answeredAt', width: 24 },
        { header: 'Ended At', key: 'endedAt', width: 24 },
      ];
      for (const c of filteredCalls) {
        for (const a of c.attempts || []) {
          attemptSheet.addRow({
            ticketId: c.ticketId,
            machineId: c.machineId,
            assigneeName: c.assigneeName,
            attemptNumber: a.attemptNumber,
            outcome: a.outcome,
            attendSeconds: a.attendSeconds ?? '',
            listenSeconds: a.listenSeconds ?? 0,
            clientPlatform: a.clientPlatform,
            ringStartedAt: formatTime(a.ringStartedAt),
            answeredAt: formatTime(a.answeredAt),
            endedAt: formatTime(a.endedAt),
          });
        }
      }

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mechanic-call-reports-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Call reports exported to Excel', 'success');
    } catch {
      showToast('Failed to export Excel report', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold uppercase tracking-wider">
              <PhoneCall className="w-3.5 h-3.5" />
              <span>APK Voice Call Dispatch</span>
            </span>
            {summary.activeLoops > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold animate-pulse">
                <Radio className="w-3.5 h-3.5" />
                <span>{summary.activeLoops} Active 5-Min Loop(s)</span>
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
            Mechanic Voice Call Reports
          </h1>
          <p className="text-xs text-slate-500">
            Tracks automated APK breakdown voice calls, response seconds, voice listening time, and 5-minute repeat loops until work starts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Test Call Trigger */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl p-1">
            {canTriggerAnyMechanic && (
              <select
                value={testTargetMechanic}
                onChange={(e) => setTestTargetMechanic(e.target.value)}
                aria-label="Select mechanic for test voice call"
                className="bg-transparent text-xs font-semibold text-slate-700 px-2 py-1.5 outline-none"
              >
                <option value="">Select mechanic...</option>
                {mechanicOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={handleSendTestCall}
              disabled={isSendingTest}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <PhoneIncoming className="w-3.5 h-3.5" />
              <span>{isSendingTest ? 'Calling...' : 'Send Test Call'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadReports(false)}
            disabled={isRefreshing}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Active Loops</span>
            <Radio className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1.5">{summary.activeLoops}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.totalLoops} total loops ({summary.closedWorkStarted} started)
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Answer Rate</span>
            <PhoneCall className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black font-mono text-emerald-700 mt-1.5">
            {summary.answerRatePercent}%
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.answeredAttempts} answered &bull; {summary.missedAttempts + summary.declinedAttempts} missed
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Avg Attend Time</span>
            <Clock className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-black font-mono text-indigo-700 mt-1.5">
            {formatDurationSec(summary.avgAttendSeconds)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Seconds from ring to pick-up</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Avg Listen Time</span>
            <Volume2 className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-black font-mono text-teal-700 mt-1.5">
            {formatDurationSec(summary.avgListenSeconds)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Voice message listening duration</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Avg Calls / Job</span>
            <PhoneMissed className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-black font-mono text-amber-700 mt-1.5">
            {summary.avgAttemptsBeforeStart}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.totalAttempts} total ring attempts
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ticket, machine ID, line, mechanic, fault..."
            className="w-full bg-transparent text-xs text-slate-800 outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
        >
          <option value="ALL">All Loop Statuses</option>
          <option value="ACTIVE">Active (Looping Every 5m)</option>
          <option value="CLOSED_WORK_STARTED">Closed — Work Started</option>
          <option value="CLOSED_COMPLETED">Closed — Completed</option>
          <option value="CLOSED_REJECTED">Closed — Rejected</option>
        </select>

        {canTriggerAnyMechanic && (
          <select
            value={mechanicFilter}
            onChange={(e) => setMechanicFilter(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
          >
            <option value="ALL">All Mechanics</option>
            {mechanicOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none px-2">
          <input
            type="checkbox"
            checked={includeTests}
            onChange={(e) => setIncludeTests(e.target.checked)}
            className="rounded border-slate-300 text-emerald-600"
          />
          <span>Include Test Calls</span>
        </label>
      </div>

      {/* Call Log Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-xs font-semibold text-slate-500">
            Loading mechanic call logs...
          </div>
        ) : filteredCalls.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <PhoneCall className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No breakdown call logs yet</p>
            <p className="text-xs text-slate-500">
              When a supervisor logs a QR breakdown assigned to a mechanic, automated voice call attempts will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Ticket / Machine</th>
                  <th className="px-4 py-3">Location &amp; Issue</th>
                  <th className="px-4 py-3">Mechanic</th>
                  <th className="px-4 py-3">Loop Status</th>
                  <th className="px-4 py-3 text-center">Attempts</th>
                  <th className="px-4 py-3 text-center">Attended In</th>
                  <th className="px-4 py-3 text-center">Listened</th>
                  <th className="px-4 py-3 text-center">Work Started In</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredCalls.map((call) => {
                  const isExpanded = expandedCallId === call.id;
                  const statusMeta = loopStatusBadge(call.loopStatus);
                  const nextInSec =
                    call.loopStatus === 'ACTIVE' && call.nextCallAt
                      ? Math.max(0, Math.round((new Date(call.nextCallAt).getTime() - nowMs) / 1000))
                      : null;

                  return (
                    <React.Fragment key={call.id}>
                      <tr
                        onClick={() => setExpandedCallId(isExpanded ? null : call.id)}
                        className="hover:bg-slate-50/80 cursor-pointer transition"
                      >
                        <td className="px-4 py-3.5 align-top">
                          <div className="font-mono font-bold text-slate-900">{call.machineId}</div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <Link
                              href={call.ticketUrl || `/${companySlug}/assigned-repair/${encodeURIComponent(call.ticketId)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="font-mono text-[11px] font-semibold text-indigo-600 hover:underline"
                            >
                              {call.ticketId}
                            </Link>
                            {call.isTest && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold uppercase">
                                TEST
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {formatTime(call.createdAt)}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <div className="font-bold text-slate-800">
                            {call.unit} &bull; {call.line}
                          </div>
                          <div className="text-slate-600 mt-0.5">{call.faultCategory}</div>
                        </td>

                        <td className="px-4 py-3.5 align-top font-bold text-slate-800">
                          {call.assigneeName}
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border ${statusMeta.tone}`}
                          >
                            {call.loopStatus === 'CLOSED_WORK_STARTED' && (
                              <CheckCircle2 className="w-3 h-3" />
                            )}
                            <span>{statusMeta.label}</span>
                          </span>
                          {nextInSec !== null && (
                            <div className="text-[10px] font-mono font-semibold text-rose-600 mt-1">
                              {call.activeAttemptId
                                ? 'Ringing / In Call now'
                                : nextInSec === 0
                                  ? 'Calling now...'
                                  : `Next call in ${formatDurationSec(nextInSec)}`}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 align-top text-center">
                          <div className="font-mono font-extrabold text-slate-900">
                            {call.totalAttempts}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {call.answeredAttempts}A / {call.missedAttempts}M / {call.declinedAttempts}D
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top text-center font-mono font-bold text-indigo-700">
                          {formatDurationSec(call.firstAttendSeconds)}
                        </td>

                        <td className="px-4 py-3.5 align-top text-center font-mono font-bold text-teal-700">
                          {call.totalListenSeconds > 0 ? formatDurationSec(call.totalListenSeconds) : '—'}
                        </td>

                        <td className="px-4 py-3.5 align-top text-center font-mono font-bold text-emerald-700">
                          {call.workStartedAt
                            ? formatDurationSec(call.timeToStartWorkSeconds)
                            : call.loopStatus === 'ACTIVE'
                              ? 'Pending'
                              : '—'}
                        </td>

                        <td className="px-4 py-3.5 align-top text-right">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700"
                          >
                            <span>Log</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={9} className="px-5 py-4 space-y-3">
                            <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-start gap-2.5">
                              <PlayCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              <div>
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Voice Announcement Script
                                </div>
                                <p className="text-xs text-slate-700 mt-0.5">{call.voiceScript}</p>
                              </div>
                            </div>

                            {(!call.attempts || call.attempts.length === 0) ? (
                              <p className="text-xs text-slate-500 italic">
                                Queued for mechanic APK — awaiting first ring signal...
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                {call.attempts.map((att) => {
                                  const meta = outcomeBadge(att.outcome);
                                  return (
                                    <div
                                      key={att.attemptId}
                                      className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-mono text-xs font-extrabold text-slate-900">
                                          Attempt #{att.attemptNumber}
                                        </span>
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.tone}`}
                                        >
                                          {meta.label}
                                        </span>
                                      </div>

                                      <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                                        <div className="bg-slate-50 rounded-lg p-2">
                                          <div className="text-[10px] text-slate-400 font-bold uppercase">
                                            Attended After
                                          </div>
                                          <div className="font-mono font-bold text-indigo-700">
                                            {formatDurationSec(att.attendSeconds)}
                                          </div>
                                        </div>
                                        <div className="bg-slate-50 rounded-lg p-2">
                                          <div className="text-[10px] text-slate-400 font-bold uppercase">
                                            Listened For
                                          </div>
                                          <div className="font-mono font-bold text-teal-700">
                                            {att.listenSeconds ? formatDurationSec(att.listenSeconds) : '—'}
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-100">
                                        <span>Ring: {formatTime(att.ringStartedAt)}</span>
                                        <span className="inline-flex items-center gap-1 font-semibold">
                                          {att.clientPlatform === 'ANDROID_APK' ? (
                                            <>
                                              <Smartphone className="w-3 h-3 text-emerald-600" />
                                              <span>APK</span>
                                            </>
                                          ) : (
                                            <>
                                              <Globe className="w-3 h-3 text-indigo-600" />
                                              <span>Web</span>
                                            </>
                                          )}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
