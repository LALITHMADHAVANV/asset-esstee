'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRightLeft,
  Search,
  MapPin,
  FileText,
  CheckCircle2,
  XCircle,
  Plus,
  X,
  Clock,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { Machine, FloorLine } from '@/types/cmms';
import {
  apiFetch,
  fetchMachinesOnce,
  fetchRepairsOnce,
  subscribeMachines,
} from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { FACTORY_UNITS, isUserAdmin, matchesUnit } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';

interface RelocationApprovalRequest {
  id: string;
  machineId: string;
  machineLabel: string;
  fromUnit: string;
  fromLine: string;
  fromStation: string;
  toUnit: string;
  toLine: FloorLine;
  toStation: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  status: 'PENDING' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

interface RelocationHistoryRow {
  id: string;
  machineId: string;
  brandModel: string;
  fromUnit?: string;
  toUnit?: string;
  fromLine: string;
  fromStation: string;
  toLine: string;
  toStation: string;
  movedAt: string;
  movedBy: string;
  reason: string;
}

const LINE_OPTIONS: FloorLine[] = [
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

function isPendingStatus(status?: string): boolean {
  return status === 'PENDING' || status === 'PENDING_APPROVAL';
}

export default function RelocationRequestsPage() {
  const { user, role } = useAuth();
  const { showToast } = useToast();
  const companySlug = (user?.companySlug || 'esstee').toLowerCase();
  const canApprove = isUserAdmin(role);

  const [machines, setMachines] = useState<Machine[]>([]);
  const [requests, setRequests] = useState<RelocationApprovalRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [activeTab, setActiveTab] = useState<'APPROVALS' | 'HISTORY'>('APPROVALS');
  const [searchQuery, setSearchQuery] = useState('');
  const [isNewOpen, setIsNewOpen] = useState(false);

  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [toUnit, setToUnit] = useState('UNIT-2');
  const [targetLine, setTargetLine] = useState<FloorLine>('Line 01');
  const [targetStation, setTargetStation] = useState('Station 01');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeRequestId, setActiveRequestId] = useState('');

  const loadRequests = useCallback(
    async (silent = false) => {
      try {
        const res = await apiFetch('/api/relocation-requests');
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || 'Could not load unit relocation requests.');
        }
        setRequests(Array.isArray(json?.data) ? json.data : []);
      } catch (err) {
        if (!silent) {
          showToast(
            err instanceof Error ? err.message : 'Could not load unit relocation requests.',
            'error'
          );
        }
      } finally {
        setLoadingRequests(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    const unsub = subscribeMachines(setMachines);
    const initialTimer = window.setTimeout(() => {
      void loadRequests(true);
    }, 0);
    const interval = window.setInterval(() => void loadRequests(true), 15000);
    return () => {
      unsub();
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [loadRequests]);

  const availableUnits = useMemo(() => {
    const set = new Set<string>(
      FACTORY_UNITS.map((u) => u.id).filter((id) => id !== 'All Units')
    );
    machines.forEach((m) => {
      const u = textValue(m.unit).trim();
      if (u && u !== 'All Units' && u !== 'ALL') set.add(u);
    });
    return Array.from(set);
  }, [machines]);

  const selectedMachine = useMemo(
    () => machines.find((m) => m.id === selectedMachineId) || null,
    [machines, selectedMachineId]
  );

  const destinationUnitsForModal = useMemo(() => {
    if (!selectedMachine?.unit) return availableUnits;
    const filtered = availableUnits.filter((u) => !matchesUnit(selectedMachine.unit, u));
    return filtered.length > 0 ? filtered : availableUnits;
  }, [availableUnits, selectedMachine]);

  const handleSelectMachine = (machineId: string) => {
    setSelectedMachineId(machineId);
    const m = machines.find((item) => item.id === machineId);
    if (m) {
      const otherUnit = availableUnits.find((u) => !matchesUnit(m.unit, u));
      if (otherUnit) setToUnit(otherUnit);
      setTargetStation(m.stationNo || 'Station 01');
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMachineId) return;

    setIsSubmitting(true);
    try {
      const res = await apiFetch('/api/relocation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          machineId: selectedMachineId,
          toUnit,
          toLine: targetLine,
          toStation: targetStation.trim() || 'Station 01',
          reason: reason.trim() || 'Cross-unit production balancing',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to submit relocation request.');
      }

      const created: RelocationApprovalRequest | undefined = json.data;
      if (created) {
        setRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      } else {
        await loadRequests(true);
      }

      showToast(
        `Relocation request ${created?.id || ''} submitted for approval`.trim(),
        'success'
      );
      setIsNewOpen(false);
      setReason('');
      setSelectedMachineId('');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to submit relocation request.',
        'error'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApproveRequest = async (req: RelocationApprovalRequest) => {
    setIsSubmitting(true);
    setActiveRequestId(req.id);
    try {
      const res = await apiFetch('/api/relocation-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: req.id, action: 'APPROVE' }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to approve relocation request.');
      }

      if (json.data) {
        setRequests((prev) => prev.map((r) => (r.id === req.id ? json.data : r)));
      } else {
        await loadRequests(true);
      }

      await Promise.all([fetchMachinesOnce(true), fetchRepairsOnce(true)]);
      showToast(
        `Approved ${req.id}: ${req.machineId} moved to ${req.toUnit} (${req.toLine})`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to approve relocation request.',
        'error'
      );
    } finally {
      setIsSubmitting(false);
      setActiveRequestId('');
    }
  };

  const handleRejectRequest = async (req: RelocationApprovalRequest) => {
    setIsSubmitting(true);
    setActiveRequestId(req.id);
    try {
      const res = await apiFetch('/api/relocation-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: req.id, action: 'REJECT' }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to reject relocation request.');
      }

      if (json.data) {
        setRequests((prev) => prev.map((r) => (r.id === req.id ? json.data : r)));
      } else {
        await loadRequests(true);
      }

      showToast(`Relocation request ${req.id} rejected`, 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to reject relocation request.',
        'error'
      );
    } finally {
      setIsSubmitting(false);
      setActiveRequestId('');
    }
  };

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) =>
      [r.id, r.machineId, r.machineLabel, r.fromUnit, r.toUnit, r.fromLine, r.toLine, r.requestedBy]
        .some((v) => textValue(v).toLowerCase().includes(q))
    );
  }, [requests, searchQuery]);

  const relocationHistory = useMemo(() => {
    const rows: RelocationHistoryRow[] = [];
    machines.forEach((m) => {
      if (Array.isArray(m.relocationHistory) && m.relocationHistory.length > 0) {
        m.relocationHistory.forEach((h, idx) => {
          rows.push({
            id: `${m.id}-${idx}`,
            machineId: m.id,
            brandModel: `${m.brand} ${m.model}`.trim(),
            fromUnit: h.fromUnit,
            toUnit: h.toUnit,
            fromLine: String(h.fromLine || 'Unknown'),
            fromStation: h.fromStation || 'Station',
            toLine: String(h.toLine || m.currentLine),
            toStation: h.toStation || m.stationNo,
            movedAt: h.movedAt || m.lastMovedAt || '',
            movedBy: h.movedBy || m.lastMovedBy || 'Floor Staff',
            reason: h.reason || m.lastMovedReason || 'Line balancing',
          });
        });
      } else if (m.previousLine) {
        rows.push({
          id: `${m.id}-prev`,
          machineId: m.id,
          brandModel: `${m.brand} ${m.model}`.trim(),
          fromUnit: m.previousUnit,
          toUnit: m.unit,
          fromLine: String(m.previousLine),
          fromStation: m.previousStation || 'Station',
          toLine: String(m.currentLine),
          toStation: m.stationNo,
          movedAt: m.lastMovedAt || '',
          movedBy: m.lastMovedBy || 'Floor Staff',
          reason: m.lastMovedReason || 'Line balancing',
        });
      }
    });
    rows.sort((a, b) => new Date(b.movedAt || 0).getTime() - new Date(a.movedAt || 0).getTime());

    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [
        r.machineId,
        r.brandModel,
        r.fromUnit,
        r.toUnit,
        r.fromLine,
        r.toLine,
        r.movedBy,
        r.reason,
      ].some((v) => textValue(v).toLowerCase().includes(q))
    );
  }, [machines, searchQuery]);

  const pendingCount = requests.filter((r) => isPendingStatus(r.status)).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
            <ArrowRightLeft className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
              <span>Unit Relocation Requests</span>
              {pendingCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  {pendingCount} Pending
                </span>
              )}
            </h1>
            <p className="text-xs text-slate-500">
              Inter-unit relocation approval queue, transfer authorization &amp; asset movement log
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setLoadingRequests(true);
              void loadRequests();
            }}
            className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
            title="Refresh requests"
            aria-label="Refresh relocation requests"
          >
            <RefreshCw className={`w-4 h-4 ${loadingRequests ? 'animate-spin' : ''}`} />
          </button>

          <Link
            href={`/${companySlug}/dashboard/relocate-dc`}
            className="px-3.5 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold flex items-center gap-1.5"
          >
            <FileText className="w-4 h-4" />
            <span>Relocation DC</span>
          </Link>

          <button
            type="button"
            onClick={() => setIsNewOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Relocation Request</span>
          </button>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('APPROVALS')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'APPROVALS'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Approval Queue ({requests.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('HISTORY')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'HISTORY'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Movement History ({relocationHistory.length})
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:max-w-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search machine, unit, or line..."
            className="w-full text-xs bg-transparent outline-none"
          />
        </div>
      </div>

      {/* Content */}
      {activeTab === 'APPROVALS' ? (
        <div className="space-y-3">
          {loadingRequests && requests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-400 text-xs font-semibold">
              Loading unit relocation requests...
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-400 space-y-2">
              <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500" />
              <p className="text-sm font-semibold text-slate-600">No relocation approval requests</p>
              <p className="text-xs">
                Requests submitted from QR scans or &ldquo;New Relocation Request&rdquo; appear here.
              </p>
            </div>
          ) : (
            filteredRequests.map((req) => {
              const pending = isPendingStatus(req.status);
              const busy = isSubmitting && activeRequestId === req.id;
              return (
                <div
                  key={req.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-900 border border-slate-200">
                        {req.id}
                      </span>
                      <span className="font-mono text-sm font-extrabold text-indigo-700">
                        {req.machineId}
                      </span>
                      {req.machineLabel && (
                        <span className="text-xs font-semibold text-slate-500">
                          ({req.machineLabel})
                        </span>
                      )}
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          req.status === 'APPROVED'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : req.status === 'REJECTED'
                              ? 'bg-rose-50 text-rose-600 border border-rose-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {req.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="text-xs font-bold text-slate-800">
                      {req.fromUnit} ({req.fromLine}) &rarr;{' '}
                      <span className="text-emerald-700">
                        {req.toUnit} ({req.toLine} &bull; {req.toStation})
                      </span>
                    </div>

                    <p className="text-xs text-slate-500">{req.reason}</p>

                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-3 font-mono">
                      <span>Requested by {req.requestedBy}</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(req.requestedAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {req.reviewedBy && (
                        <span className="text-slate-600">
                          {req.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {req.reviewedBy}
                        </span>
                      )}
                    </div>
                  </div>

                  {pending && canApprove && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy || isSubmitting}
                        onClick={() => void handleRejectRequest(req)}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy || isSubmitting}
                        onClick={() => void handleApproveRequest(req)}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{busy ? 'Processing...' : 'Approve & Move'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {relocationHistory.length === 0 ? (
            <div className="p-12 text-center text-slate-400 space-y-2">
              <MapPin className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-sm font-semibold text-slate-600">No asset relocations recorded yet</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Machine</th>
                    <th className="py-3 px-4">From</th>
                    <th className="py-3 px-4">To</th>
                    <th className="py-3 px-4">Moved By</th>
                    <th className="py-3 px-4">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {relocationHistory.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {r.movedAt ? new Date(r.movedAt).toLocaleDateString('en-IN') : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-slate-900">{r.machineId}</span>
                        <span className="text-[11px] text-slate-500 block">{r.brandModel}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {r.fromUnit ? `${r.fromUnit} • ` : ''}
                        {r.fromLine} ({r.fromStation})
                      </td>
                      <td className="py-3 px-4 font-bold text-emerald-700">
                        {r.toUnit ? `${r.toUnit} • ` : ''}
                        {r.toLine} ({r.toStation})
                      </td>
                      <td className="py-3 px-4 text-slate-700">{r.movedBy}</td>
                      <td className="py-3 px-4 text-slate-500">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {isNewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Request Unit Relocation</h3>
              <button
                type="button"
                onClick={() => setIsNewOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitRequest} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Machine *</label>
                <select
                  required
                  value={selectedMachineId}
                  onChange={(e) => handleSelectMachine(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                >
                  <option value="">-- Select Machine --</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} • {m.unit || 'UNIT - 1'} • {m.currentLine}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-600 mb-1 uppercase">Target Unit *</label>
                  <select
                    required
                    value={toUnit}
                    onChange={(e) => setToUnit(e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  >
                    {destinationUnitsForModal.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1 uppercase">Target Line *</label>
                  <select
                    value={targetLine}
                    onChange={(e) => setTargetLine(e.target.value as FloorLine)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    {LINE_OPTIONS.map((line) => (
                      <option key={line} value={line}>
                        {line}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Target Station</label>
                <input
                  value={targetStation}
                  onChange={(e) => setTargetStation(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Justification *</label>
                <input
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Style changeover / line balancing"
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmitting ? 'Submitting...' : 'Submit Request'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
