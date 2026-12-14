'use client';

import React, { useState, useEffect, useMemo } from 'react';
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
} from 'lucide-react';
import { Machine, FloorLine } from '@/types/cmms';
import { subscribeMachines, relocateMachine } from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { tenantPreferences } from '@/lib/tenantPreferences';
import { isUserAdmin } from '@/lib/constants/units';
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
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  reviewedBy?: string;
  reviewedAt?: string;
}

interface RelocationHistoryRow {
  id: string;
  machineId: string;
  brandModel: string;
  fromLine: string;
  fromStation: string;
  toLine: string;
  toStation: string;
  movedAt: string;
  movedBy: string;
  reason: string;
}

const REQUESTS_STORAGE_KEY = 'cmms_unit_relocation_requests';

export default function RelocationRequestsPage() {
  const { user, role } = useAuth();
  const { showToast } = useToast();
  const companySlug = (user?.companySlug || 'esstee').toLowerCase();
  const canApprove = isUserAdmin(role);

  const [machines, setMachines] = useState<Machine[]>([]);
  const [requests, setRequests] = useState<RelocationApprovalRequest[]>([]);
  const [activeTab, setActiveTab] = useState<'APPROVALS' | 'HISTORY'>('APPROVALS');
  const [searchQuery, setSearchQuery] = useState('');
  const [isNewOpen, setIsNewOpen] = useState(false);

  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [toUnit, setToUnit] = useState('UNIT - 1');
  const [targetLine, setTargetLine] = useState<FloorLine>('Line 01');
  const [targetStation, setTargetStation] = useState('Station 01');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const unsub = subscribeMachines(setMachines);
    try {
      const saved = tenantPreferences.getItem(REQUESTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setRequests(parsed);
      }
    } catch {
      // Ignore invalid JSON
    }
    return () => unsub();
  }, []);

  const persistRequests = (next: RelocationApprovalRequest[]) => {
    setRequests(next);
    tenantPreferences.setItem(REQUESTS_STORAGE_KEY, JSON.stringify(next));
  };

  const handleSubmitRequest = (e: React.FormEvent) => {
    e.preventDefault();
    const machine = machines.find((m) => m.id === selectedMachineId);
    if (!machine) return;

    const req: RelocationApprovalRequest = {
      id: `REL-${Date.now().toString().slice(-5)}`,
      machineId: machine.id,
      machineLabel: `${machine.brand} ${machine.model}`.trim(),
      fromUnit: machine.unit || 'UNIT - 1',
      fromLine: String(machine.currentLine || 'Line 01'),
      fromStation: machine.stationNo || 'Station 01',
      toUnit,
      toLine: targetLine,
      toStation: targetStation || 'Station 01',
      reason: reason.trim() || 'Unit / line balancing transfer',
      requestedBy: user?.name || 'Operations',
      requestedAt: new Date().toISOString(),
      status: 'PENDING_APPROVAL',
    };

    persistRequests([req, ...requests]);
    showToast(`Relocation request ${req.id} submitted for approval`, 'success');
    setIsNewOpen(false);
    setReason('');
    setSelectedMachineId('');
  };

  const handleApproveRequest = async (req: RelocationApprovalRequest) => {
    setIsSubmitting(true);
    try {
      await relocateMachine(
        req.machineId,
        req.toLine,
        req.toStation,
        `${req.reason} (Approved ${req.id} • ${req.toUnit})`,
        user?.name || 'Administrator'
      );
      persistRequests(
        requests.map((r) =>
          r.id === req.id
            ? {
                ...r,
                status: 'APPROVED',
                reviewedBy: user?.name || 'Administrator',
                reviewedAt: new Date().toISOString(),
              }
            : r
        )
      );
      showToast(`Approved ${req.id}: ${req.machineId} moved to ${req.toUnit} (${req.toLine})`, 'success');
    } catch {
      showToast('Failed to approve relocation request', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectRequest = (req: RelocationApprovalRequest) => {
    persistRequests(
      requests.map((r) =>
        r.id === req.id
          ? {
              ...r,
              status: 'REJECTED',
              reviewedBy: user?.name || 'Administrator',
              reviewedAt: new Date().toISOString(),
            }
          : r
      )
    );
    showToast(`Relocation request ${req.id} rejected`, 'info');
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
      [r.machineId, r.brandModel, r.fromLine, r.toLine, r.movedBy, r.reason].some((v) =>
        textValue(v).toLowerCase().includes(q)
      )
    );
  }, [machines, searchQuery]);

  const pendingCount = requests.filter((r) => r.status === 'PENDING_APPROVAL').length;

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
              Unit and line relocation approval workflow, transfer authorization &amp; asset movement log
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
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
          {filteredRequests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-400 space-y-2">
              <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500" />
              <p className="text-sm font-semibold text-slate-600">No relocation approval requests</p>
              <p className="text-xs">Click &ldquo;New Relocation Request&rdquo; to initiate a unit or line transfer.</p>
            </div>
          ) : (
            filteredRequests.map((req) => (
              <div
                key={req.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-900 border border-slate-200">
                      {req.id}
                    </span>
                    <span className="font-mono text-sm font-extrabold text-indigo-700">{req.machineId}</span>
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

                  <div className="text-[11px] text-slate-400 flex items-center gap-3 font-mono">
                    <span>Requested by {req.requestedBy}</span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(req.requestedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>

                {req.status === 'PENDING_APPROVAL' && canApprove && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleRejectRequest(req)}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleApproveRequest(req)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Approve &amp; Move</span>
                    </button>
                  </div>
                )}
              </div>
            ))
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
                      <td className="py-3 px-4 text-slate-600">{r.fromLine} ({r.fromStation})</td>
                      <td className="py-3 px-4 font-bold text-emerald-700">{r.toLine} ({r.toStation})</td>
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
              <h3 className="text-sm font-bold text-slate-900">Request Unit / Line Relocation</h3>
              <button type="button" onClick={() => setIsNewOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitRequest} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Machine *</label>
                <select required value={selectedMachineId} onChange={(e) => setSelectedMachineId(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold">
                  <option value="">-- Select Machine --</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>{m.id} • {m.unit || 'UNIT - 1'} • {m.currentLine}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-600 mb-1 uppercase">Target Unit</label>
                  <select value={toUnit} onChange={(e) => setToUnit(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                    <option value="UNIT - 1">UNIT - 1</option>
                    <option value="UNIT-2">UNIT-2</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1 uppercase">Target Line *</label>
                  <select value={targetLine} onChange={(e) => setTargetLine(e.target.value as FloorLine)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                    <option value="Line 01">Line 01</option>
                    <option value="Line 02">Line 02</option>
                    <option value="Line 03">Line 03</option>
                    <option value="Line 04">Line 04</option>
                    <option value="Buffer Workshop">Buffer Workshop</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Target Station</label>
                <input value={targetStation} onChange={(e) => setTargetStation(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl" />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 uppercase">Justification *</label>
                <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Style changeover / line balancing" className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl" />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setIsNewOpen(false)} className="px-4 py-2 rounded-xl text-slate-600 font-semibold hover:bg-slate-100">Cancel</button>
                <button type="submit" className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 cursor-pointer">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Submit Request</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
