'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Wrench,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Play,
  Pause,
  Package,
  IndianRupee,
  Camera,
  Upload,
} from 'lucide-react';
import DashboardLayout from '@/app/dashboard/layout';
import { RepairTicket, Machine, SparePart } from '@/types/cmms';
import {
  subscribeRepairs,
  subscribeMachines,
  subscribeParts,
  startRepairTicket,
  stopRepairTicket,
  resolveRepairTicket,
} from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { textValue } from '@/lib/textValue';
import { detectMachineCategory, filterSparesForMachine, findMachineForTicket } from '@/lib/utils/spareMapping';

export default function AssignedRepairDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();

  const companySlug = (typeof params?.company === 'string' ? params.company : user?.companySlug || 'esstee').toLowerCase();
  const ticketId = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';

  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [parts, setParts] = useState<SparePart[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [issuesIdentified, setIssuesIdentified] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [selectedPartId, setSelectedPartId] = useState('');
  const [selectedPartQty, setSelectedPartQty] = useState(1);
  const [partsCost, setPartsCost] = useState(0);
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [showAllSpares, setShowAllSpares] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const uR = subscribeRepairs(setRepairs);
    const uM = subscribeMachines(setMachines);
    const uP = subscribeParts(setParts);
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      uR();
      uM();
      uP();
      clearInterval(timer);
    };
  }, []);

  const ticket = useMemo(
    () => repairs.find((r) => textValue(r.id).toLowerCase() === ticketId.toLowerCase()) || null,
    [repairs, ticketId]
  );

  const machine = useMemo(
    () => (ticket ? findMachineForTicket(machines, ticket.machineId) : null),
    [machines, ticket]
  );

  const detectedCategory = useMemo(() => {
    if (!ticket) return '';
    return detectMachineCategory(machine || ticket.machineType || ticket.machineId);
  }, [machine, ticket]);

  const visibleParts = useMemo(() => {
    if (!ticket || showAllSpares) return parts;
    return filterSparesForMachine(parts, machine || ticket.machineType || ticket.machineId);
  }, [parts, ticket, machine, showAllSpares]);

  useEffect(() => {
    if (ticket) {
      if (ticket.issuesIdentified && !issuesIdentified) setIssuesIdentified(ticket.issuesIdentified);
      if (ticket.actionTaken && !actionTaken) setActionTaken(ticket.actionTaken);
      if (typeof ticket.partsCost === 'number') setPartsCost(ticket.partsCost);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket?.id]);

  const elapsedMinutes = useMemo(() => {
    if (!ticket) return 0;
    const base = ticket.downtimeMinutes || 0;
    if (ticket.status === 'IN_PROGRESS' && ticket.startedAt) {
      const extra = Math.max(1, Math.round((nowMs - new Date(ticket.startedAt).getTime()) / 60000));
      return base + extra;
    }
    return Math.max(1, base);
  }, [ticket, nowMs]);

  const handlePartChange = (pid: string, qty: number) => {
    setSelectedPartId(pid);
    setSelectedPartQty(qty);
    const part = parts.find((p) => p.partId === pid);
    if (part) {
      setPartsCost((part.unitCost || 0) * Math.max(1, qty));
    }
  };

  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (ev) => setProofImage((ev.target?.result as string) || null);
    reader.readAsDataURL(file);
  };

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    setIsSubmitting(true);
    try {
      const partObj = parts.find((p) => p.partId === selectedPartId);
      const partsUsed = partObj
        ? [{ partId: partObj.partId, sku: partObj.sku, name: partObj.name, quantity: selectedPartQty }]
        : ticket.partsUsed || [];

      await resolveRepairTicket(
        ticket.id,
        elapsedMinutes,
        actionTaken.trim() || 'Fault corrected and test run verified.',
        user?.name || ticket.attendedBy || 'Technician',
        partsUsed,
        {
          issuesIdentified: issuesIdentified.trim() || ticket.faultCategory,
          partsCost,
          repairCost: partsCost,
          proofImage: proofImage || undefined,
        }
      );
      showToast(`Repair ${ticket.id} resolved (₹${partsCost})`, 'success');
      router.push(`/${companySlug}/assigned-repair`);
    } catch {
      showToast('Failed to complete repair ticket', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Link
            href={`/${companySlug}/assigned-repair`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Assigned Repairs</span>
          </Link>

          {ticket && (
            <span className="font-mono text-xs font-bold px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-800">
              {ticket.id}
            </span>
          )}
        </div>

        {!ticket ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <p className="text-sm font-bold text-slate-800">Repair ticket {ticketId} not found</p>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
            {/* Header */}
            <div className="p-6 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-lg font-extrabold text-slate-900">{ticket.machineId}</span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {ticket.line}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      ticket.status === 'COMPLETED'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-600 border border-rose-200'
                    }`}
                  >
                    {ticket.status}
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-600 mt-1">
                  {machine ? `${machine.brand} ${machine.model} • ${machine.unit || 'UNIT - 1'}` : ticket.machineType}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">{ticket.faultCategory} — {ticket.faultDetails}</p>
              </div>

              {ticket.status !== 'COMPLETED' && (
                <div className="flex items-center gap-2 shrink-0">
                  {ticket.status === 'IN_PROGRESS' ? (
                    <button
                      type="button"
                      onClick={() => stopRepairTicket(ticket.id)}
                      className="px-3.5 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pause className="w-4 h-4" />
                      <span>Stop Timer</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startRepairTicket(ticket.id, user?.name || 'Technician')}
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      <span>Start Work</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleResolve} className="p-6 space-y-5 text-xs">
              {/* Auto-tracked Duration Banner */}
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Clock className="w-5 h-5 text-emerald-600" />
                  <div>
                    <div className="font-bold text-emerald-900">Start-to-Finish Tracked Duration</div>
                    <div className="text-[11px] text-emerald-700">
                      Started: {ticket.startedAt ? new Date(ticket.startedAt).toLocaleTimeString() : new Date(ticket.reportedAt).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
                <span className="font-mono tabular-nums text-base font-extrabold text-emerald-800 bg-white px-3 py-1 rounded-xl border border-emerald-200">
                  {elapsedMinutes} min
                </span>
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Issues Identified / Root Cause *
                </label>
                <textarea
                  rows={2}
                  required
                  value={issuesIdentified}
                  onChange={(e) => setIssuesIdentified(e.target.value)}
                  disabled={ticket.status === 'COMPLETED'}
                  placeholder="Describe the root cause found during inspection..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Action Taken &amp; Corrective Fix *
                </label>
                <textarea
                  rows={2}
                  required
                  value={actionTaken}
                  onChange={(e) => setActionTaken(e.target.value)}
                  disabled={ticket.status === 'COMPLETED'}
                  placeholder="Describe parts replaced, timing adjusted, and test verification..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                />
              </div>

              {/* Spares Consumed */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span>Spares Consumed</span>
                      {detectedCategory && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono">
                          {detectedCategory}
                        </span>
                      )}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowAllSpares((prev) => !prev)}
                      className="text-[10px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                    >
                      {showAllSpares ? 'Show compatible only' : `Show all (${parts.length})`}
                    </button>
                  </div>
                  <select
                    value={selectedPartId}
                    onChange={(e) => handlePartChange(e.target.value, selectedPartQty)}
                    disabled={ticket.status === 'COMPLETED'}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                  >
                    <option value="">No spare consumed</option>
                    {visibleParts.map((p) => (
                      <option key={p.partId} value={p.partId}>
                        {p.name} ({p.sku} · {p.machineType || 'GENERAL'}) — ₹{p.unitCost}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    value={selectedPartQty}
                    onChange={(e) => handlePartChange(selectedPartId, Math.max(1, Number(e.target.value) || 1))}
                    disabled={ticket.status === 'COMPLETED'}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-mono"
                  />
                </div>
              </div>

              {/* Repair & Maintenance Cost Breakdown (₹) — Parts Cost only */}
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                    <IndianRupee className="w-4 h-4 text-emerald-600" />
                    <span>Repair &amp; Maintenance Cost Breakdown (₹)</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-white p-3 rounded-xl border border-emerald-200">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Parts Cost (₹)</span>
                    <input
                      type="number"
                      min={0}
                      value={partsCost}
                      onChange={(e) => setPartsCost(Math.max(0, Number(e.target.value) || 0))}
                      disabled={ticket.status === 'COMPLETED'}
                      className="w-full mt-1 font-mono tabular-nums text-sm font-bold text-slate-900 outline-none"
                    />
                  </div>
                  <div className="bg-emerald-100/70 p-3 rounded-xl border border-emerald-200">
                    <span className="text-[10px] font-bold uppercase text-emerald-800 block">Total Incurred</span>
                    <span className="font-mono tabular-nums text-base font-extrabold text-emerald-900 mt-1 block">
                      ₹{partsCost.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Optional Repair Photo Proof */}
              {ticket.status !== 'COMPLETED' && (
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Repair Photo Proof (Optional)</span>
                  </label>
                  <label className="flex items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer">
                    <Upload className="w-4 h-4 text-indigo-600" />
                    <span className="font-semibold text-slate-600">
                      {proofImage ? 'Photo attached — click to replace' : 'Upload or capture repair proof'}
                    </span>
                    <input type="file" accept="image/*" onChange={handleProofUpload} className="hidden" />
                  </label>
                </div>
              )}

              {ticket.status !== 'COMPLETED' && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => router.push(`/${companySlug}/dashboard/inventory?machine=${ticket.machineId}`)}
                    className="px-4 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Package className="w-4 h-4" />
                    <span>Request Spare</span>
                  </button>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm Resolution (₹{partsCost.toLocaleString('en-IN')})</span>
                  </button>
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
