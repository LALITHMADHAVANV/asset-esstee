'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Download,
  MapPin,
  Package,
  Search,
  User,
  Wrench,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  fetchPartsOnce,
  subscribeMachines,
  subscribeParts,
} from '@/lib/services/cmmsService';
import {
  loadStoreIssueRecords,
  saveStoreIssueRecords,
  STORE_ISSUES_UPDATED_EVENT,
  StoreIssueRecord,
  submitStoreSpareIssue,
} from '@/lib/services/storeIssueService';
import {
  FACTORY_MECHANICS_ROSTER,
  MechanicDuty,
  userToMechanicDuty,
} from '@/lib/constants/mechanics';
import { getStoreLocationCatalog } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';
import type { Machine, SparePart } from '@/types/cmms';

interface ApiUserRow {
  employeeId?: string;
  uid?: string;
  name?: string;
  role?: string;
  department?: string;
  title?: string;
  phone?: string;
  unit?: string;
  zone?: string;
  zones?: string[];
}

export default function StoreIssueLocationsPage() {
  const { user, companySlug } = useAuth();
  const { showToast } = useToast();

  const [parts, setParts] = useState<SparePart[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [registeredStaff, setRegisteredStaff] = useState<MechanicDuty[]>([]);
  const [issueRecords, setIssueRecords] = useState<StoreIssueRecord[]>(loadStoreIssueRecords);

  // Location catalog synced from Settings + Asset Locations + Machines
  const [locationRevision, setLocationRevision] = useState(0);
  const [selectedUnit, setSelectedUnit] = useState('');
  const [selectedZone, setSelectedZone] = useState('');
  const [selectedLine, setSelectedLine] = useState('');
  const [customLocation, setCustomLocation] = useState('');
  const [machineId, setMachineId] = useState('');

  // Spare Part & Recipient form state
  const [selectedPartId, setSelectedPartId] = useState('');
  const [partSearch, setPartSearch] = useState('');
  const [issueQty, setIssueQty] = useState(1);
  const [selectedMechanicId, setSelectedMechanicId] = useState('');
  const [receivedByOverride, setReceivedByOverride] = useState<string | null>(null);
  const [receiverEmpIdOverride, setReceiverEmpIdOverride] = useState<string | null>(null);
  const [receiverPhone, setReceiverPhone] = useState('');
  const [oldPartReturned, setOldPartReturned] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Ledger table filters
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerUnitFilter, setLedgerUnitFilter] = useState('ALL');

  useEffect(() => {
    const unsubParts = subscribeParts((list) => setParts(list));
    const unsubMachines = subscribeMachines((list) => setMachines(list));

    fetch('/api/users')
      .then((r) => r.json())
      .then((data) => {
        if (data.users && Array.isArray(data.users)) {
          const staff = (data.users as ApiUserRow[]).filter((u) =>
            [
              'MECHANIC',
              'SENIOR_MECHANIC',
              'ELECTRICIAN',
              'SENIOR_ELECTRICIAN',
              'EDP',
              'EDP_STAFF',
              'EDP_MANAGER',
              'MANAGER',
              'STAFF',
              'STORE_PERSON',
              'ADMIN',
            ].includes(String(u.role || '').toUpperCase())
          );
          if (staff.length > 0) {
            setRegisteredStaff(staff.map(userToMechanicDuty));
          }
        }
      })
      .catch(() => {});

    const onLocChange = () => setLocationRevision((v) => v + 1);
    const onLedgerChange = () => setIssueRecords(loadStoreIssueRecords());
    window.addEventListener('cmms_settings_factory_units_changed', onLocChange);
    window.addEventListener('storage', onLocChange);
    window.addEventListener(STORE_ISSUES_UPDATED_EVENT, onLedgerChange);

    return () => {
      unsubParts();
      unsubMachines();
      window.removeEventListener('cmms_settings_factory_units_changed', onLocChange);
      window.removeEventListener('storage', onLocChange);
      window.removeEventListener(STORE_ISSUES_UPDATED_EVENT, onLedgerChange);
    };
  }, []);

  const activeStaffRoster =
    registeredStaff.length > 0 ? registeredStaff : FACTORY_MECHANICS_ROSTER;

  const activeMechanic = useMemo(() => {
    if (activeStaffRoster.length === 0) return null;
    if (selectedMechanicId) {
      const found = activeStaffRoster.find((m) => m.id === selectedMechanicId);
      if (found) return found;
    }
    return activeStaffRoster[0];
  }, [activeStaffRoster, selectedMechanicId]);

  const effectiveMechanicId = activeMechanic?.id || 'STAFF-GEN';
  const effectiveMechanicName = activeMechanic?.name || 'Maintenance Personnel';
  const receivedByPerson =
    receivedByOverride !== null ? receivedByOverride : effectiveMechanicName;
  const receiverEmpId =
    receiverEmpIdOverride !== null ? receiverEmpIdOverride : effectiveMechanicId;

  const locationCatalog = useMemo(() => {
    void locationRevision;
    return getStoreLocationCatalog(machines);
  }, [machines, locationRevision]);

  const selectedUnitNode = useMemo(() => {
    if (locationCatalog.length === 0) return null;
    if (selectedUnit) {
      const exact = locationCatalog.find((u) => u.code === selectedUnit);
      if (exact) return exact;
    }
    if (user?.unit && user.unit !== 'All Units') {
      const userMatch = locationCatalog.find((u) => u.code === user.unit);
      if (userMatch) return userMatch;
    }
    return locationCatalog[0];
  }, [locationCatalog, selectedUnit, user]);

  const effectiveUnit = selectedUnitNode?.code || selectedUnit || 'UNIT - 1';
  const availableZones = useMemo(() => selectedUnitNode?.zones || [], [selectedUnitNode]);

  const selectedZoneNode = useMemo(() => {
    if (availableZones.length === 0) return null;
    if (selectedZone) {
      const found = availableZones.find(
        (z) => z.name === selectedZone || z.id === selectedZone
      );
      if (found) return found;
    }
    return availableZones[0];
  }, [availableZones, selectedZone]);

  const effectiveZone = selectedZoneNode?.name || selectedZone || '';
  const availableLines = useMemo(() => selectedZoneNode?.lines || [], [selectedZoneNode]);

  const effectiveLine = useMemo(() => {
    if (selectedLine === '__CUSTOM__') return '__CUSTOM__';
    if (selectedLine && availableLines.includes(selectedLine)) return selectedLine;
    return availableLines[0] || '__CUSTOM__';
  }, [availableLines, selectedLine]);

  const filteredMachinesForLocation = useMemo(() => {
    return machines.filter((m) => {
      if (effectiveUnit && m.unit && m.unit !== effectiveUnit) return false;
      if (effectiveZone && m.zone) {
        const zLower = effectiveZone.toLowerCase();
        const mZoneLower = String(m.zone).toLowerCase();
        if (!zLower.includes(mZoneLower) && !mZoneLower.includes(zLower)) return false;
      }
      return true;
    });
  }, [machines, effectiveUnit, effectiveZone]);

  const filteredParts = useMemo(() => {
    const q = partSearch.trim().toLowerCase();
    if (!q) return parts;
    return parts.filter((p) =>
      [p.name, p.sku, p.category, p.shelfLocation]
        .map((v) => textValue(v).toLowerCase())
        .join(' ')
        .includes(q)
    );
  }, [parts, partSearch]);

  const selectedPart = useMemo(() => {
    if (filteredParts.length === 0) return parts[0] || null;
    if (selectedPartId) {
      const found = filteredParts.find((p) => p.partId === selectedPartId);
      if (found) return found;
    }
    return filteredParts[0];
  }, [filteredParts, parts, selectedPartId]);

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPart) {
      showToast('No spare parts available in catalog.', 'error');
      return;
    }
    if (issueQty <= 0) {
      showToast('Quantity must be greater than 0.', 'warning');
      return;
    }
    if (issueQty > (selectedPart.stock || 0)) {
      showToast(
        `Insufficient stock! Only ${selectedPart.stock} ${selectedPart.unit} available.`,
        'error'
      );
      return;
    }

    const resolvedLine =
      effectiveLine === '__CUSTOM__' ? customLocation.trim() : effectiveLine;
    if (!resolvedLine) {
      showToast('Please select or type the factory location.', 'warning');
      return;
    }
    if (!receivedByPerson.trim() || !receiverEmpId.trim()) {
      showToast('Enter recipient name and employee ID.', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      const record = await submitStoreSpareIssue({
        part: selectedPart,
        quantity: issueQty,
        mechanicId: effectiveMechanicId,
        mechanicName: effectiveMechanicName,
        receivedByPerson: receivedByPerson.trim(),
        receiverEmpId: receiverEmpId.trim(),
        receiverPhone: receiverPhone.trim() || undefined,
        targetUnit: effectiveUnit,
        targetZone: effectiveZone || undefined,
        targetLine: resolvedLine,
        targetMachineId: machineId.trim() || undefined,
        oldPartReturned,
        remarks: remarks.trim() || undefined,
        storekeeperName: user?.name || 'Store In-Charge',
      });

      setIssueRecords(loadStoreIssueRecords());
      await fetchPartsOnce(true);
      showToast(
        `Moved ${issueQty} ${selectedPart.unit} of ${selectedPart.name} to ${effectiveUnit} • ${resolvedLine} (Slip #${record.id}).`,
        'success'
      );
      setIssueQty(1);
      setMachineId('');
      setRemarks('');
      setCustomLocation('');
    } catch {
      showToast('Failed to issue spare part.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleScrap = (id: string) => {
    const updated = issueRecords.map((r) =>
      r.id === id ? { ...r, oldPartReturned: !r.oldPartReturned } : r
    );
    saveStoreIssueRecords(updated);
    setIssueRecords(updated);
    showToast('Scrap return status updated.', 'info');
  };

  const filteredLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return issueRecords.filter((r) => {
      if (ledgerUnitFilter !== 'ALL' && r.targetUnit !== ledgerUnitFilter) return false;
      if (!q) return true;
      return [
        r.id,
        r.partName,
        r.sku,
        r.mechanicName,
        r.receivedByPerson,
        r.targetUnit,
        r.targetZone,
        r.targetLine,
        r.targetMachineId,
      ]
        .map((v) => textValue(v).toLowerCase())
        .join(' ')
        .includes(q);
    });
  }, [issueRecords, ledgerSearch, ledgerUnitFilter]);

  const handleExportCsv = () => {
    if (filteredLedger.length === 0) {
      showToast('No issue records to export.', 'info');
      return;
    }
    const headers = [
      'Slip No',
      'Date & Time',
      'Spare Part',
      'SKU',
      'Qty',
      'Unit',
      'Factory / Unit',
      'Zone / Section',
      'Line / Location',
      'Machine ID',
      'Mechanic',
      'Received By',
      'Scrap Returned',
      'Remarks',
    ];
    const rows = filteredLedger.map((r) => [
      `"${r.id}"`,
      `"${new Date(r.date).toLocaleString('en-IN')}"`,
      `"${r.partName.replace(/"/g, '""')}"`,
      `"${r.sku}"`,
      r.quantity,
      `"${r.unit}"`,
      `"${(r.targetUnit || '').replace(/"/g, '""')}"`,
      `"${(r.targetZone || '').replace(/"/g, '""')}"`,
      `"${(r.targetLine || '').replace(/"/g, '""')}"`,
      `"${r.targetMachineId || 'Floor'}"`,
      `"${r.mechanicName.replace(/"/g, '""')}"`,
      `"${(r.receivedByPerson || r.mechanicName).replace(/"/g, '""')}"`,
      r.oldPartReturned ? 'YES' : 'PENDING',
      `"${(r.remarks || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Store_Location_Issues_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const dashboardHref = `/${companySlug || 'esstee'}/dashboard`;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <ArrowRightLeft className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">
              Issue &amp; Move Spares to Factory Locations
            </h1>
            <p className="text-xs text-slate-500">
              Dispatch spare parts directly to your configured Factory, Units, Zones &amp; Floor Locations
            </p>
          </div>
        </div>
        <Link
          href={dashboardHref}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Store Overview</span>
        </Link>
      </div>

      {/* Main Grid: Form (Left) + Live Location Dispatch Ledger (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleIssueSubmit}
          className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600" />
              <span>Location Transfer &amp; Issue Form</span>
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              Live Stock Deduct
            </span>
          </div>

          {/* 1. Factory -> Unit -> Zone -> Location */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              <span>1. Target Factory, Unit &amp; Zone</span>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Factory / Unit *
              </label>
              <select
                value={effectiveUnit}
                onChange={(e) => {
                  setSelectedUnit(e.target.value);
                  setSelectedZone('');
                  setSelectedLine('');
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 cursor-pointer focus:ring-2 focus:ring-emerald-500"
              >
                {locationCatalog.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.code}
                    {u.campus ? ` (${u.campus})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Zone / Section
                </label>
                <select
                  value={effectiveZone}
                  onChange={(e) => {
                    setSelectedZone(e.target.value);
                    setSelectedLine('');
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer focus:ring-2 focus:ring-emerald-500"
                >
                  {availableZones.length > 0 ? (
                    availableZones.map((z) => (
                      <option key={z.id} value={z.name}>
                        {z.name}
                      </option>
                    ))
                  ) : (
                    <option value="General Floor">General Floor</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Line / Specific Location *
                </label>
                <select
                  value={effectiveLine}
                  onChange={(e) => setSelectedLine(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer focus:ring-2 focus:ring-emerald-500"
                >
                  {availableLines.map((line) => (
                    <option key={line} value={line}>
                      {line}
                    </option>
                  ))}
                  <option value="__CUSTOM__">+ Type Custom Location</option>
                </select>
              </div>
            </div>

            {effectiveLine === '__CUSTOM__' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Custom Location Spot *
                </label>
                <input
                  type="text"
                  required
                  value={customLocation}
                  onChange={(e) => setCustomLocation(e.target.value)}
                  placeholder="Type bay, line, room, or floor location"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Machine / Asset ID (Optional)
              </label>
              <input
                type="text"
                list="page-issue-machine-options"
                value={machineId}
                onChange={(e) => setMachineId(e.target.value)}
                placeholder="Select or type Asset ID"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-emerald-500"
              />
              <datalist id="page-issue-machine-options">
                {filteredMachinesForLocation.slice(0, 120).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name || m.typeName || m.type} ({m.currentLine || m.area || m.unit})
                  </option>
                ))}
              </datalist>
            </div>
          </div>

          {/* 2. Spare Part Selection & Quantity */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-indigo-600" />
              <span>2. Select Spare Part &amp; Quantity</span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={partSearch}
                onChange={(e) => setPartSearch(e.target.value)}
                placeholder="Filter spares by name, SKU, shelf..."
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <select
              value={selectedPart?.partId || ''}
              onChange={(e) => setSelectedPartId(e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 cursor-pointer focus:bg-white focus:ring-2 focus:ring-emerald-500"
            >
              {filteredParts.length === 0 ? (
                <option value="">No spare parts match</option>
              ) : (
                filteredParts.map((p) => (
                  <option key={p.partId} value={p.partId}>
                    {p.name} (Stock: {p.stock} {p.unit}) — {p.shelfLocation || 'Tool Crib'}
                  </option>
                ))
              )}
            </select>

            {selectedPart && (
              <div className="flex items-center justify-between text-[11px] text-slate-600 bg-emerald-50/60 border border-emerald-200 rounded-xl px-3 py-2">
                <span>
                  SKU: <strong className="font-mono text-slate-900">{selectedPart.sku}</strong>
                </span>
                <span>
                  In Stock:{' '}
                  <strong className="font-mono text-emerald-700">
                    {selectedPart.stock} {selectedPart.unit}
                  </strong>
                </span>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Quantity to Move / Issue *
              </label>
              <input
                type="number"
                min={1}
                max={selectedPart ? Math.max(1, selectedPart.stock) : 999}
                required
                value={issueQty}
                onChange={(e) => setIssueQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* 3. Mechanic & Recipient */}
          <div className="p-3.5 bg-indigo-50/50 border border-indigo-200/80 rounded-xl space-y-2.5">
            <div className="text-[11px] font-extrabold text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-indigo-600" />
              <span>3. Mechanic &amp; Recipient Handover</span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                Responsible Technician / Staff
              </label>
              <select
                value={effectiveMechanicId}
                onChange={(e) => {
                  setSelectedMechanicId(e.target.value);
                  setReceivedByOverride(null);
                  setReceiverEmpIdOverride(null);
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer"
              >
                {activeStaffRoster.length > 0 ? (
                  activeStaffRoster.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))
                ) : (
                  <option value="STAFF-GEN">Maintenance Personnel</option>
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                  Person Receiving *
                </label>
                <input
                  type="text"
                  required
                  value={receivedByPerson}
                  onChange={(e) => setReceivedByOverride(e.target.value)}
                  placeholder="Recipient name"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                  Employee ID *
                </label>
                <input
                  type="text"
                  required
                  value={receiverEmpId}
                  onChange={(e) => setReceiverEmpIdOverride(e.target.value)}
                  placeholder="Employee ID"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900"
                />
              </div>
            </div>

            <input
              type="text"
              value={receiverPhone}
              onChange={(e) => setReceiverPhone(e.target.value)}
              placeholder="Contact phone / ext (optional)"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs"
            />
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2.5">
            <input
              type="checkbox"
              id="pageScrapReturned"
              checked={oldPartReturned}
              onChange={(e) => setOldPartReturned(e.target.checked)}
              className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
            />
            <label htmlFor="pageScrapReturned" className="text-xs text-amber-950 font-medium cursor-pointer">
              <strong>1:1 Scrap Returned:</strong> Broken/worn spare received back into crib.
            </label>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Remarks / Movement Notes
            </label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Reason or replacement note (optional)"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting || !selectedPart}
            className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>
              {isSubmitting ? 'Issuing & Deducting Stock...' : 'Issue & Move Spare to Location'}
            </span>
          </button>
        </form>

        {/* Right: Location Issue Register */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-600" />
                <span>Location Dispatch &amp; Spare Movement Log</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {filteredLedger.length} spare movement record{filteredLedger.length === 1 ? '' : 's'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search part, slip, unit, zone, line, mechanic..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white"
              />
            </div>
            <select
              value={ledgerUnitFilter}
              onChange={(e) => setLedgerUnitFilter(e.target.value)}
              className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-700 cursor-pointer"
            >
              <option value="ALL">All Units</option>
              {locationCatalog.map((u) => (
                <option key={u.code} value={u.code}>
                  {u.code}
                </option>
              ))}
            </select>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Slip / Date</th>
                  <th className="py-2.5 px-3">Spare Part &amp; Qty</th>
                  <th className="py-2.5 px-3">Moved To Location</th>
                  <th className="py-2.5 px-3">Recipient</th>
                  <th className="py-2.5 px-3 text-center">Scrap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredLedger.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400 text-xs">
                      No spares moved to locations yet. Use the form to issue spares.
                    </td>
                  </tr>
                ) : (
                  filteredLedger.map((r) => (
                    <tr key={r.id} className="hover:bg-emerald-50/40 transition">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-indigo-700 text-[11px]">
                          {r.id}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {new Date(r.date).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                          })}{' '}
                          •{' '}
                          {new Date(r.date).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{r.partName}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {r.quantity} {r.unit} • SKU {r.sku}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-800">{r.targetLine}</div>
                        <div className="text-[10px] text-indigo-700 font-semibold">
                          {[r.targetUnit, r.targetZone].filter(Boolean).join(' • ') || 'Floor'}
                          {r.targetMachineId ? ` • ${r.targetMachineId}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800">
                          {r.receivedByPerson || r.mechanicName}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {r.receiverEmpId || r.mechanicId}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleScrap(r.id)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                            r.oldPartReturned
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {r.oldPartReturned ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Returned</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="w-3 h-3" />
                              <span>Pending</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
