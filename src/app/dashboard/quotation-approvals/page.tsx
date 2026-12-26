'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileCheck2,
  LoaderCircle,
  Paperclip,
  Plus,
  RotateCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { apiFetch, subscribeMachines } from '@/lib/services/cmmsService';
import { normalizeRole } from '@/lib/constants/roles';
import { matchesUnit } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';
import type { Machine, QuotationApprovalRequest } from '@/types/cmms';

const MAX_QUOTATION_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function statusStyle(status: QuotationApprovalRequest['status']) {
  if (status === 'APPROVED_BY_CEO') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'REJECTED') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

export default function QuotationApprovalsPage() {
  const { user, role } = useAuth();
  const { showToast } = useToast();

  const currentRole = normalizeRole(user?.role || role);
  const canReview = ['CEO', 'ADMIN', 'ASSET_MANAGER'].includes(currentRole);
  const canSubmit = [
    'ADMIN',
    'ASSET_MANAGER',
    'HEAD_MECHANIC_MANAGER',
    'SENIOR_MECHANIC',
    'SENIOR_ELECTRICIAN',
    'EDP_MANAGER',
    'MANAGER',
    'STORE_PERSON',
  ].includes(currentRole);

  const [requests, setRequests] = useState<QuotationApprovalRequest[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [activeRequestId, setActiveRequestId] = useState('');
  const previousStatuses = useRef<Record<string, string>>({});

  // Quotation Request submission form state
  const [isSubmitOpen, setIsSubmitOpen] = useState(() => !['CEO'].includes(currentRole));
  const [machines, setMachines] = useState<Machine[]>([]);
  const [assetSearch, setAssetSearch] = useState('');
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [remark, setRemark] = useState('');
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRequests = useCallback(
    async (silent = false) => {
      try {
        const response = await apiFetch('/api/quotation-requests');
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load approval requests.');
        const nextRequests: QuotationApprovalRequest[] = Array.isArray(result.data) ? result.data : [];
        nextRequests.forEach((request) => {
          const previousStatus = previousStatuses.current[request.id];
          const reviewerId = request.approvedById || request.rejectedById;
          if (
            previousStatus === 'PENDING_CEO_APPROVAL' &&
            request.status !== previousStatus &&
            reviewerId &&
            reviewerId !== user?.uid
          ) {
            const reviewer = request.approvedBy || request.rejectedBy || 'Management';
            const decision = request.status === 'REJECTED' ? 'rejected' : 'approved';
            showToast(
              `${reviewer} ${decision} quotation ${request.quotationName}.`,
              request.status === 'REJECTED' ? 'error' : 'info'
            );
          }
          previousStatuses.current[request.id] = request.status;
        });
        setRequests(nextRequests);
        setPageError('');
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Could not load approval requests.';
        setPageError(message);
        if (!silent) showToast(message, 'error');
      } finally {
        setLoading(false);
      }
    },
    [showToast, user?.uid]
  );

  useEffect(() => {
    // The loader updates state only after its API request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (user) void loadRequests();
  }, [loadRequests, user]);

  useEffect(() => {
    if (!user) return;
    const interval = window.setInterval(() => void loadRequests(true), 8000);
    return () => window.clearInterval(interval);
  }, [loadRequests, user]);

  useEffect(() => {
    if (!canSubmit) return;
    const unsub = subscribeMachines((list) => {
      if (Array.isArray(list)) setMachines(list);
    });
    return () => unsub();
  }, [canSubmit]);

  const scopedMachines = useMemo(() => {
    const userUnit = textValue(user?.unit).trim();
    const isAllUnits =
      !userUnit || userUnit.toLowerCase() === 'all units' || userUnit.toLowerCase() === 'all';
    if (isAllUnits || canReview) return machines;
    return machines.filter((m) => matchesUnit(m.unit, userUnit));
  }, [machines, user?.unit, canReview]);

  const matchingAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    const list = !q
      ? scopedMachines
      : scopedMachines.filter((m) =>
          [m.id, m.brand, m.model, m.typeName, m.type, m.currentLine, m.unit]
            .map((v) => textValue(v).toLowerCase())
            .join(' ')
            .includes(q)
        );
    return list.slice(0, 30);
  }, [scopedMachines, assetSearch]);

  const toggleAssetSelection = (machineId: string) => {
    setSelectedAssetIds((prev) => {
      if (prev.includes(machineId)) return prev.filter((id) => id !== machineId);
      if (prev.length >= 50) {
        showToast('You can link up to 50 assets per quotation request.', 'warning');
        return prev;
      }
      return [...prev, machineId];
    });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    if (!file) return;
    if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
      showToast('Upload a valid PDF, JPG, PNG, or WEBP quotation file.', 'error');
      event.target.value = '';
      return;
    }
    if (file.size < 1 || file.size > MAX_QUOTATION_BYTES) {
      showToast('Quotation file must be between 1 byte and 5 MB.', 'error');
      event.target.value = '';
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmitQuotationRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFile) {
      showToast('Select a PDF or image quotation file to submit.', 'warning');
      return;
    }

    setIsSubmittingRequest(true);
    try {
      const formData = new FormData();
      formData.append('quotation', selectedFile);
      selectedAssetIds.forEach((id) => formData.append('assetIds', id));
      if (remark.trim()) {
        formData.append('remark', remark.trim());
      }

      const response = await apiFetch('/api/quotation-requests', {
        method: 'POST',
        body: formData,
      });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Could not submit quotation approval request.');
      }

      showToast('Quotation approval request submitted for CEO review!', 'success');
      setSelectedFile(null);
      setSelectedAssetIds([]);
      setRemark('');
      setAssetSearch('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadRequests();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Failed to submit quotation request.',
        'error'
      );
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const reviewRequest = async (
    request: QuotationApprovalRequest,
    status: 'APPROVED_BY_CEO' | 'REJECTED'
  ) => {
    const reviewNote = (reviewNotes[request.id] || '').trim();
    if (status === 'REJECTED' && !reviewNote) {
      showToast('Add a reason before rejecting this request.', 'error');
      return;
    }

    setActiveRequestId(request.id);
    try {
      const response = await apiFetch('/api/quotation-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: request.id, status, reviewNote }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update this request.');
      showToast(
        status === 'APPROVED_BY_CEO'
          ? 'Quotation request approved.'
          : 'Quotation request rejected.',
        'success'
      );
      await loadRequests();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not update this request.',
        'error'
      );
    } finally {
      setActiveRequestId('');
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'PENDING_CEO_APPROVAL').length;
  const approvedCount = requests.filter((r) => r.status === 'APPROVED_BY_CEO').length;

  return (
    <div className="space-y-6">
      <header className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-600">
              {canReview ? 'CEO & Management Review' : 'Quotation Approval Request'}
            </p>
            <h1 className="mt-1 text-2xl font-black text-slate-900">
              {canReview ? 'Quotation Approvals' : 'Quotation Approval Requests'}
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-500">
              {canReview
                ? 'Review independently submitted quotation requests and attachments. This approval flow is separate from the DC system.'
                : 'Submit vendor quotations for machinery repair, spare parts, or overhaul and track CEO approval status.'}
            </p>
          </div>

          <div className="flex items-center gap-3 self-start sm:self-auto">
            {canSubmit && (
              <button
                type="button"
                onClick={() => setIsSubmitOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 px-3.5 py-2.5 text-xs font-bold text-white shadow-xs transition cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{isSubmitOpen ? 'Hide Request Form' : 'New Quotation Request'}</span>
              </button>
            )}

            <div className="flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5">
              <span className="text-xl font-black font-mono text-amber-700">{pendingCount}</span>
              <span className="text-xs font-semibold text-amber-800">
                {canReview ? 'pending review' : 'awaiting approval'}
              </span>
            </div>

            {!canReview && (
              <div className="hidden sm:flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5">
                <span className="text-xl font-black font-mono text-emerald-700">
                  {approvedCount}
                </span>
                <span className="text-xs font-semibold text-emerald-800">approved</span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Submit Quotation Approval Request Form */}
      {canSubmit && isSubmitOpen && (
        <section className="rounded-2xl border border-indigo-200/80 bg-white p-5 sm:p-6 shadow-sm">
          <div className="flex items-center gap-2.5 pb-4 border-b border-slate-100">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
              <FileCheck2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">
                Submit Quotation Approval Request
              </h2>
              <p className="text-xs text-slate-500">
                Attach a vendor quotation (PDF, JPG, PNG, or WEBP up to 5 MB) and optionally tag related machinery.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitQuotationRequest} className="mt-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left: File Upload & Remark */}
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 uppercase tracking-wider block">
                    Quotation Attachment *
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {selectedFile ? (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="w-4 h-4 text-emerald-700 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-bold text-emerald-950 truncate">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] font-mono text-emerald-700">
                            {(selectedFile.size / 1024).toFixed(1)} KB
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="p-1.5 rounded-lg text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        aria-label="Remove selected quotation file"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 bg-slate-50/70 hover:bg-indigo-50/40 px-4 py-6 text-center transition cursor-pointer flex flex-col items-center justify-center gap-2"
                    >
                      <Upload className="w-5 h-5 text-indigo-600" />
                      <span className="font-bold text-slate-800">
                        Choose Quotation File (PDF, JPG, PNG, WEBP)
                      </span>
                      <span className="text-[11px] text-slate-500">Maximum file size: 5 MB</span>
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="quotation-remark"
                      className="font-bold text-slate-700 uppercase tracking-wider"
                    >
                      Remark / Justification (Optional)
                    </label>
                    <span className="text-[10px] font-mono text-slate-400">
                      {remark.length}/1000
                    </span>
                  </div>
                  <textarea
                    id="quotation-remark"
                    rows={4}
                    maxLength={1000}
                    value={remark}
                    onChange={(e) => setRemark(e.target.value)}
                    placeholder="Explain urgency, breakdown part details, vendor note, or repair scope..."
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 focus:bg-white px-3 py-2.5 text-xs text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              {/* Right: Optional Machine Multi-Select */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700 uppercase tracking-wider">
                    Tag Assets (Optional · {selectedAssetIds.length}/50 selected)
                  </label>
                  {selectedAssetIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedAssetIds([])}
                      className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                {selectedAssetIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-indigo-50/70 border border-indigo-200 max-h-24 overflow-y-auto">
                    {selectedAssetIds.map((id) => (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-indigo-200 px-2.5 py-1 text-[11px] font-bold font-mono text-indigo-800"
                      >
                        <span>{id}</span>
                        <button
                          type="button"
                          onClick={() => toggleAssetSelection(id)}
                          className="text-indigo-500 hover:text-rose-600 cursor-pointer"
                          aria-label={`Remove asset ${id}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder="Filter assets by ID, brand, model, line, or unit..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs text-slate-800 outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {matchingAssets.length === 0 ? (
                    <div className="py-6 text-center text-[11px] text-slate-400">
                      No matching machinery found.
                    </div>
                  ) : (
                    matchingAssets.map((machine) => {
                      const checked = selectedAssetIds.includes(machine.id);
                      return (
                        <label
                          key={machine.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition ${
                            checked ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAssetSelection(machine.id)}
                              className="w-3.5 h-3.5 accent-indigo-600 rounded cursor-pointer shrink-0"
                            />
                            <span className="font-mono font-bold text-slate-900 shrink-0">
                              {machine.id}
                            </span>
                            <span className="text-slate-500 truncate">
                              {machine.brand} {machine.model}
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                            {machine.currentLine}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={!selectedFile || isSubmittingRequest}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition cursor-pointer"
              >
                {isSubmittingRequest ? (
                  <LoaderCircle className="w-4 h-4 animate-spin" />
                ) : (
                  <FileCheck2 className="w-4 h-4" />
                )}
                <span>
                  {isSubmittingRequest ? 'Submitting Request...' : 'Submit Quotation Request'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Requests and Quotations List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black text-slate-900">
              {canReview ? 'Requests and quotations' : 'Your Submitted Quotation Requests'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              A valid quotation attachment is required for every approval request.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadRequests();
            }}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RotateCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        {pageError && (
          <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
            {pageError}
          </p>
        )}
        {loading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            Loading approval requests…
          </div>
        ) : requests.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            No quotation requests have been submitted yet.
          </p>
        ) : (
          <div className="space-y-4">
            {requests.map((request) => {
              const isPending = request.status === 'PENDING_CEO_APPROVAL';
              const isBusy = activeRequestId === request.id;
              return (
                <article key={request.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-black text-slate-900">{request.quotationName}</h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${statusStyle(
                            request.status
                          )}`}
                        >
                          {request.status.replaceAll('_', ' ')}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-500">Request ID: {request.id}</p>
                      <p className="mt-2 text-[11px] text-slate-400">
                        Requested by {request.requestedBy} ·{' '}
                        {new Date(request.requestedAt).toLocaleString()}
                      </p>
                      {request.status === 'APPROVED_BY_CEO' && (
                        <p
                          role="status"
                          className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs font-semibold text-emerald-800"
                        >
                          Approved by {request.approvedBy || 'CEO'}
                        </p>
                      )}
                      {request.status === 'REJECTED' && (
                        <p
                          role="status"
                          className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-semibold text-rose-800"
                        >
                          Rejected by {request.rejectedBy || 'CEO'}
                        </p>
                      )}
                      {(request.assetIds?.length || request.assetId) && (
                        <p className="mt-2 text-xs font-semibold text-slate-700">
                          Asset IDs:{' '}
                          {(request.assetIds || [request.assetId]).filter(Boolean).join(', ')}
                        </p>
                      )}
                      {request.machineMake && (
                        <p className="mt-1 text-xs text-slate-700">
                          Machine make: {request.machineMake}
                        </p>
                      )}
                      {request.machineType && (
                        <p className="mt-1 text-xs text-slate-700">
                          Machine type: {request.machineType}
                        </p>
                      )}
                      {request.remark && (
                        <p className="mt-2 rounded-lg bg-indigo-50 p-2 text-xs text-slate-700">
                          Requester remark: {request.remark}
                        </p>
                      )}
                      {request.status === 'REJECTED' && request.reviewNote && (
                        <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                          Rejection remark: {request.reviewNote}
                        </p>
                      )}
                      {request.status !== 'REJECTED' && request.reviewNote && (
                        <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                          Review note: {request.reviewNote}
                        </p>
                      )}
                      <a
                        href={`/api/quotation-requests?attachment=${encodeURIComponent(request.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> View quotation ({request.quotationName})
                      </a>
                    </div>

                    {isPending && canReview && (
                      <div className="w-full space-y-3 xl:max-w-sm">
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-bold text-slate-600">
                            Review note{' '}
                            {request.reviewNote ? '(optional)' : '(required if rejecting)'}
                          </span>
                          <textarea
                            value={reviewNotes[request.id] || ''}
                            onChange={(event) =>
                              setReviewNotes((current) => ({
                                ...current,
                                [request.id]: event.target.value,
                              }))
                            }
                            maxLength={500}
                            rows={2}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                            placeholder="Add a note or rejection reason"
                          />
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void reviewRequest(request, 'APPROVED_BY_CEO')}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            {isBusy ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}{' '}
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void reviewRequest(request, 'REJECTED')}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
