'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  PhoneCall,
  AlertTriangle,
  CalendarCheck,
  ArrowRightLeft,
  Maximize2,
  Minimize2,
  Search,
  RefreshCw,
  QrCode,
  CheckCircle2,
  Clock,
  Wrench,
  ArrowLeft,
  Radio,
  ChevronRight,
} from 'lucide-react';
import { Machine, RepairTicket, PPMSchedule, FloorLine, RepairUrgency } from '@/types/cmms';
import {
  subscribeMachines,
  subscribeRepairs,
  subscribePPMSchedules,
  createBreakdownTicket,
  createPPMSchedule,
  relocateMachine,
} from '@/lib/services/cmmsService';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { textValue } from '@/lib/textValue';
import { ScanModal } from '@/components/scan/ScanModal';
import { CameraScannerModal } from '@/components/scan/CameraScannerModal';

interface OpenCallBookingViewProps {
  companySlug?: string;
}

export function OpenCallBookingView({ companySlug }: OpenCallBookingViewProps) {
  const { showToast } = useToast();
  const { user } = useAuth();

  const resolvedSlug = (companySlug || user?.companySlug || 'esstee').toLowerCase();

  useEffect(() => {
    if (resolvedSlug && typeof window !== 'undefined') {
      localStorage.setItem('cmms_active_company', resolvedSlug);
      localStorage.setItem('cmms_active_tenant', resolvedSlug);
    }
  }, [resolvedSlug]);

  const [activeTab, setActiveTab] = useState<'book' | 'booked'>('book');
  const [selectedAction, setSelectedAction] = useState<'breakdown' | 'ppm' | 'relocate'>('breakdown');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [machines, setMachines] = useState<Machine[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Booked Calls filters
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Form states
  const [machineSearch, setMachineSearch] = useState('');
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [callerName, setCallerName] = useState('');
  const [faultCategory, setFaultCategory] = useState('Skipping Stitches / Looper Timing Misalignment');
  const [urgency, setUrgency] = useState<RepairUrgency>('CRITICAL');
  const [notes, setNotes] = useState('');
  const [ppmTask, setPpmTask] = useState('Scheduled Preventive Maintenance & Lubrication');
  const [ppmDueDate, setPpmDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetLine, setTargetLine] = useState<FloorLine>('Line 01');
  const [targetStation, setTargetStation] = useState('Station 01');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // QR Scanner Modals
  const [isScanOpen, setIsScanOpen] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  useEffect(() => {
    const unsubM = subscribeMachines(setMachines);
    const unsubR = subscribeRepairs(setRepairs);
    const unsubP = subscribePPMSchedules(setPpmSchedules);
    return () => {
      unsubM();
      unsubR();
      unsubP();
    };
  }, []);

  const filteredMachines = useMemo(() => {
    const q = machineSearch.trim().toLowerCase();
    if (!q) return machines.slice(0, 80);
    return machines
      .filter((m) =>
        [m.id, m.brand, m.model, m.currentLine, m.unit, m.area]
          .some((v) => textValue(v).toLowerCase().includes(q))
      )
      .slice(0, 80);
  }, [machines, machineSearch]);

  const selectedMachine = useMemo(
    () => machines.find((m) => m.id === selectedMachineId) || null,
    [machines, selectedMachineId]
  );

  const handleToggleFullscreen = async () => {
    if (typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch('/api/repairs', { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data?.data)) {
        setRepairs(data.data);
      }
      showToast('Call queue refreshed', 'info');
    } catch {
      showToast('Unable to refresh call queue', 'error');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSubmitCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMachine) {
      showToast('Please select a machine first', 'warning');
      return;
    }
    setIsSubmitting(true);

    try {
      const actor = callerName.trim() || user?.name || 'Floor Kiosk';
      if (selectedAction === 'breakdown') {
        const ticketId = await createBreakdownTicket({
          machineId: selectedMachine.id,
          machineType: selectedMachine.typeName || selectedMachine.type,
          line: selectedMachine.currentLine,
          reportedAt: new Date().toISOString(),
          reportedBy: actor,
          faultCategory,
          faultDetails: notes.trim() || 'Booked via Open Call Booking terminal.',
          urgency,
          attendedBy: null,
          assignedBy: actor,
        });
        showToast(`Call #${ticketId} booked for ${selectedMachine.id}`, 'success');
        setActiveTab('booked');
      } else if (selectedAction === 'ppm') {
        const ppmId = `PPM-${selectedMachine.id}-${Date.now().toString().slice(-4)}`;
        await createPPMSchedule({
          id: ppmId,
          machineId: selectedMachine.id,
          unit: selectedMachine.unit || 'UNIT - 1',
          task: ppmTask.trim() || 'Preventive Maintenance Check',
          intervalDays: 30,
          frequency: 'Monthly',
          lastServiced: new Date().toISOString().slice(0, 10),
          nextDue: ppmDueDate,
          status: 'PENDING',
          assignedBy: actor,
          technicianNotes: notes.trim() || undefined,
        });
        showToast(`PPM call ${ppmId} booked for ${selectedMachine.id}`, 'success');
      } else {
        await relocateMachine(
          selectedMachine.id,
          targetLine,
          targetStation || 'Station 01',
          notes.trim() || 'Floor line relocation request',
          actor
        );
        showToast(`Relocation logged for ${selectedMachine.id} to ${targetLine}`, 'success');
      }
      setNotes('');
    } catch {
      showToast('Failed to submit floor call', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return repairs.filter((r) => {
      const statusNorm = r.status === 'PENDING' || r.status === 'ASSIGNED' ? 'OPEN' : r.status;
      if (statusFilter === 'OPEN' && statusNorm !== 'OPEN') return false;
      if (statusFilter === 'IN_PROGRESS' && r.status !== 'IN_PROGRESS') return false;
      if (statusFilter === 'COMPLETED' && r.status !== 'COMPLETED') return false;
      if (!q) return true;
      return [r.id, r.machineId, r.line, r.faultCategory, r.faultDetails, r.attendedBy, r.reportedBy]
        .some((v) => textValue(v).toLowerCase().includes(q));
    });
  }, [repairs, statusFilter, searchQuery]);

  return (
    <div className={`min-h-screen bg-slate-100 text-slate-800 flex flex-col pb-safe ${isFullscreen ? 'fixed inset-0 z-50 overflow-y-auto' : ''}`}>
      {/* Sticky Top Tab Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href={user ? `/${resolvedSlug}/dashboard` : `/${resolvedSlug}/login`}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-base font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-emerald-600" />
                <span>Open Call Booking</span>
              </h1>
              <p className="text-[11px] text-slate-500 font-mono uppercase">{resolvedSlug} &bull; Shop-Floor Kiosk</p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('book')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  activeTab === 'book'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Book Call
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('booked')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'booked'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Booked Calls</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-white/20">
                  {repairs.filter((r) => r.status !== 'COMPLETED').length}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              title="Toggle Full Screen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              <span className="hidden sm:inline">Full Screen</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto p-4 sm:p-6 space-y-5 flex-1">
        {activeTab === 'book' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: 3 Stacked Action Buttons */}
            <div className="lg:col-span-5 space-y-3">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                  1. Choose Floor Action
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedAction('breakdown')}
                  className={`w-full py-3.5 px-4 rounded-2xl border text-left transition flex items-center justify-between cursor-pointer ${
                    selectedAction === 'breakdown'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Breakdown / Line Changes</div>
                      <div className={`text-[11px] ${selectedAction === 'breakdown' ? 'text-rose-100' : 'text-rose-600/80'}`}>
                        Machine halt or line setup change
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedAction('ppm')}
                  className={`w-full py-3.5 px-4 rounded-2xl border text-left transition flex items-center justify-between cursor-pointer ${
                    selectedAction === 'ppm'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <CalendarCheck className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">PPM</div>
                      <div className={`text-[11px] ${selectedAction === 'ppm' ? 'text-indigo-100' : 'text-indigo-600/80'}`}>
                        Preventive maintenance call ({ppmSchedules.filter((p) => p.status !== 'COMPLETED').length} pending)
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedAction('relocate')}
                  className={`w-full py-3.5 px-4 rounded-2xl border text-left transition flex items-center justify-between cursor-pointer ${
                    selectedAction === 'relocate'
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <ArrowRightLeft className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Unit Relocate</div>
                      <div className={`text-[11px] ${selectedAction === 'relocate' ? 'text-amber-50' : 'text-amber-700/80'}`}>
                        Move asset to another sewing line
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsScanOpen(true)}
                  className="w-full py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer mt-2"
                >
                  <QrCode className="w-4 h-4 text-indigo-600" />
                  <span>Scan Machine QR Instead</span>
                </button>
              </div>
            </div>

            {/* Right: Call Booking Form */}
            <div className="lg:col-span-7">
              <form
                onSubmit={handleSubmitCall}
                className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4"
              >
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                  2. Select Machine &amp; Submit Call
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Search Machine</label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={machineSearch}
                        onChange={(e) => setMachineSearch(e.target.value)}
                        placeholder="Code, Line, Brand..."
                        className="w-full pl-9 pr-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Machine *</label>
                    <select
                      value={selectedMachineId}
                      onChange={(e) => setSelectedMachineId(e.target.value)}
                      required
                      className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none font-semibold"
                    >
                      <option value="">-- Select Machine ({filteredMachines.length}) --</option>
                      {filteredMachines.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} • {m.currentLine} ({m.brand})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedAction === 'breakdown' && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Fault / Changeover *</label>
                      <select
                        value={faultCategory}
                        onChange={(e) => setFaultCategory(e.target.value)}
                        className="w-full px-3 py-3 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium"
                      >
                        <option value="Skipping Stitches / Looper Timing Misalignment">Skipping Stitches / Looper Timing</option>
                        <option value="Frequent Needle Breakage">Frequent Needle Breakage</option>
                        <option value="Thread Tension / Puckering">Thread Tension / Puckering</option>
                        <option value="Motor Error / E-07 Controller">Motor / Controller Error</option>
                        <option value="Line Changeover Setup">Line Changeover / Folder Setup</option>
                        <option value="Power problem">Electrical / Power Problem</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className={`flex items-center p-3 rounded-xl border text-xs font-bold cursor-pointer ${urgency === 'CRITICAL' ? 'bg-rose-50 border-rose-500 text-rose-700' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                        <input type="radio" checked={urgency === 'CRITICAL'} onChange={() => setUrgency('CRITICAL')} className="mr-2" />
                        <span>Critical</span>
                      </label>
                      <label className={`flex items-center p-3 rounded-xl border text-xs font-bold cursor-pointer ${urgency === 'WARNING' ? 'bg-amber-100 border-amber-500 text-amber-800' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                        <input type="radio" checked={urgency === 'WARNING'} onChange={() => setUrgency('WARNING')} className="mr-2" />
                        <span>Warning</span>
                      </label>
                    </div>
                  </>
                )}

                {selectedAction === 'ppm' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">PPM Task *</label>
                      <input
                        type="text"
                        value={ppmTask}
                        onChange={(e) => setPpmTask(e.target.value)}
                        required
                        className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Due Date *</label>
                      <input
                        type="date"
                        value={ppmDueDate}
                        onChange={(e) => setPpmDueDate(e.target.value)}
                        required
                        className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none font-mono"
                      />
                    </div>
                  </div>
                )}

                {selectedAction === 'relocate' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Destination Line *</label>
                      <select
                        value={targetLine}
                        onChange={(e) => setTargetLine(e.target.value as FloorLine)}
                        className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium"
                      >
                        <option value="Line 01">Line 01</option>
                        <option value="Line 02">Line 02</option>
                        <option value="Line 03">Line 03</option>
                        <option value="Line 04">Line 04</option>
                        <option value="Buffer Workshop">Buffer Workshop</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Station</label>
                      <input
                        type="text"
                        value={targetStation}
                        onChange={(e) => setTargetStation(e.target.value)}
                        className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Reported By (Name / Line)</label>
                  <input
                    type="text"
                    value={callerName}
                    onChange={(e) => setCallerName(e.target.value)}
                    placeholder={user?.name || 'e.g. Line 02 Supervisor'}
                    className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Notes / Details</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Additional machine fault or relocation details..."
                    className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Radio className="w-4 h-4" />
                  <span>{isSubmitting ? 'Booking...' : 'Submit Floor Call'}</span>
                </button>
              </form>
            </div>
          </div>
        ) : (
          /* Booked Calls Live Queue */
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(['ALL', 'OPEN', 'IN_PROGRESS', 'COMPLETED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                      statusFilter === status
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {status.replace('_', ' ')}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search machine, ticket, line..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  disabled={isRefreshing}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  title="Refresh Queue"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {filteredCalls.length === 0 ? (
              <div className="py-12 text-center text-slate-400 space-y-2">
                <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
                <p className="text-sm font-semibold text-slate-600">No calls matching current filter</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredCalls.slice(0, 40).map((t) => (
                  <div
                    key={t.id}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {t.id} &bull; {t.machineId}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          t.status === 'COMPLETED'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : t.status === 'IN_PROGRESS'
                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{t.faultCategory}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-2">{t.faultDetails}</p>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-200/80">
                      <span>{t.line} &bull; {t.attendedBy || 'Unassigned'}</span>
                      <span className="font-mono flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(t.reportedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <ScanModal
        isOpen={isScanOpen}
        onClose={() => setIsScanOpen(false)}
        onOpenLiveScanner={() => {
          setIsScanOpen(false);
          setIsCameraOpen(true);
        }}
      />
      <CameraScannerModal isOpen={isCameraOpen} onClose={() => setIsCameraOpen(false)} />
    </div>
  );
}
