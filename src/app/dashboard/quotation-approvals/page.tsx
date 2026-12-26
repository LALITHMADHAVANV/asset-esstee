'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  LoaderCircle,
  Paperclip,
  Plus,
  Printer,
  RotateCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { apiFetch, subscribeMachines } from '@/lib/services/cmmsService';
import { normalizeRole } from '@/lib/constants/roles';
import { isAccountsDepartment } from '@/lib/constants/departments';
import { matchesUnit } from '@/lib/constants/units';
import { textValue } from '@/lib/textValue';
import {
  DigitalSignaturePad,
  SignatureCaptureValue,
} from '@/components/quotation/DigitalSignaturePad';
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
  const isAccountsDept = isAccountsDepartment(user?.department, user?.role);
  const canReview = ['CEO', 'ADMIN', 'ASSET_MANAGER'].includes(currentRole);
  const isAccountsOnly = isAccountsDept && !canReview && currentRole !== 'HEAD_MECHANIC_MANAGER';
  const canSubmit =
    !isAccountsOnly &&
    [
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
  const [signaturesById, setSignaturesById] = useState<Record<string, SignatureCaptureValue>>({});
  const [accountsNotes, setAccountsNotes] = useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'APPROVED' | 'PENDING'>('ALL');
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [activeRequestId, setActiveRequestId] = useState('');
  const previousStatuses = useRef<Record<string, string>>({});

  // Quotation Request submission form state
  const [isSubmitOpen, setIsSubmitOpen] = useState(
    () => !['CEO'].includes(currentRole) && !isAccountsDept
  );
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
    const sig = signaturesById[request.id] || {
      signatureType: 'TYPED' as const,
      signatureText: user?.name || currentRole,
    };
    try {
      const response = await apiFetch('/api/quotation-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: request.id,
          status,
          reviewNote,
          ...(status === 'APPROVED_BY_CEO'
            ? {
                signatureType: sig.signatureType,
                signatureText: sig.signatureText,
                signatureImageData: sig.signatureImageData,
              }
            : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update this request.');
      showToast(
        status === 'APPROVED_BY_CEO'
          ? 'Quotation approved and digitally signed.'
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

  const acknowledgeInAccounts = async (request: QuotationApprovalRequest) => {
    setActiveRequestId(request.id);
    try {
      const response = await apiFetch('/api/quotation-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: request.id,
          action: 'ACCOUNTS_ACKNOWLEDGE',
          accountsNote: (accountsNotes[request.id] || '').trim(),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not acknowledge quotation.');
      showToast('Quotation acknowledged for Accounts processing.', 'success');
      await loadRequests();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not acknowledge quotation.',
        'error'
      );
    } finally {
      setActiveRequestId('');
    }
  };

  const printSignedCertificate = (request: QuotationApprovalRequest) => {
    const sig = request.digitalSignature;
    const printWin = window.open('', '_blank', 'width=720,height=860');
    if (!printWin) {
      window.print();
      return;
    }
    const sigVisual = sig?.signatureImageData
      ? `<img src="${sig.signatureImageData}" alt="Digital Signature" style="max-height:70px;display:block;margin:8px 0;" />`
      : `<div style="font-family:Georgia,serif;font-style:italic;font-size:24px;font-weight:700;color:#0f172a;margin:8px 0;">${(sig?.signatureText || request.approvedBy || 'Authorized Officer').replace(/</g, '&lt;')}</div>`;
    printWin.document.write(`<!doctype html>
<html>
  <head>
    <title>Approved Quotation Certificate — ${request.id}</title>
    <style>
      body { font-family: Arial, sans-serif; padding: 32px; color: #0f172a; background: #fff; }
      .card { border: 2px solid #0f172a; border-radius: 14px; padding: 28px; max-width: 640px; margin: 0 auto; }
      .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #dcfce7; color: #166534; font-size: 11px; font-weight: 800; text-transform: uppercase; }
      h1 { font-size: 20px; margin: 12px 0 4px; }
      .meta { margin: 16px 0; font-size: 12px; line-height: 1.7; background: #f8fafc; padding: 14px; border-radius: 10px; border: 1px solid #e2e8f0; }
      .sig-box { margin-top: 20px; padding: 16px; border: 2px dashed #10b981; border-radius: 12px; background: #ecfdf5; }
      .hash { font-family: monospace; font-size: 10px; word-break: break-all; color: #475569; margin-top: 6px; }
    </style>
  </head>
  <body>
    <div class="card">
      <span class="badge">Approved &amp; Digitally Signed</span>
      <h1>${request.quotationName.replace(/</g, '&lt;')}</h1>
      <div class="meta">
        <strong>Request ID:</strong> ${request.id}<br/>
        <strong>Requested By:</strong> ${request.requestedBy.replace(/</g, '&lt;')} (${new Date(request.requestedAt).toLocaleString()})<br/>
        ${request.assetIds?.length || request.assetId ? `<strong>Assets:</strong> ${(request.assetIds || [request.assetId]).filter(Boolean).join(', ')}<br/>` : ''}
        ${request.remark ? `<strong>Remark:</strong> ${request.remark.replace(/</g, '&lt;')}<br/>` : ''}
        ${request.reviewNote ? `<strong>Officer Note:</strong> ${request.reviewNote.replace(/</g, '&lt;')}<br/>` : ''}
      </div>
      <div class="sig-box">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:#065f46;">Verified Officer Digital Signature</div>
        ${sigVisual}
        <div style="font-size:12px;">
          <strong>Signed By:</strong> ${(sig?.signedBy || request.approvedBy || 'Officer').replace(/</g, '&lt;')} (${sig?.signedByRole || request.approvedByRole || 'CEO / ADMIN'})<br/>
          <strong>Signature ID:</strong> ${sig?.signatureId || 'VERIFIED'}<br/>
          <strong>Signed At:</strong> ${new Date(sig?.signedAt || request.approvedAt || request.requestedAt).toLocaleString()}
        </div>
        ${sig?.signatureHash ? `<div class="hash">HMAC-SHA256 Digest: ${sig.signatureHash}</div>` : ''}
      </div>
    </div>
    <script>window.onload = function() { window.print(); };</script>
  </body>
</html>`);
    printWin.document.close();
  };

  const pendingCount = requests.filter((r) => r.status === 'PENDING_CEO_APPROVAL').length;
  const approvedCount = requests.filter((r) => r.status === 'APPROVED_BY_CEO').length;
  const visibleRequests = useMemo(() => {
    if (isAccountsOnly) {
      return requests.filter((r) => r.status === 'APPROVED_BY_CEO');
    }
    if (statusFilter === 'APPROVED') {
      return requests.filter((r) => r.status === 'APPROVED_BY_CEO');
    }
    if (statusFilter === 'PENDING') {
      return requests.filter((r) => r.status === 'PENDING_CEO_APPROVAL');
    }
    return requests;
  }, [requests, statusFilter, isAccountsOnly]);

  return (
    <div className="space-y-6">
      <header className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-600">
              {canReview
                ? 'CEO & Management Review'
                : isAccountsDept
                  ? 'Accounts Department • Signed Approvals'
                  : 'Quotation Approval Request'}
            </p>
            <h1 className="mt-1 text-2xl font-black text-slate-900">
              {canReview
                ? 'Quotation Approvals'
                : isAccountsDept
                  ? 'Approved Quotations & Digital Signatures'
                  : 'Quotation Approval Requests'}
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-500">
              {canReview
                ? 'Review submitted quotation requests and attach your digital signature upon approval for the Accounts department.'
                : isAccountsDept
                  ? 'Receive quotations approved and digitally signed by the CEO / Overall Admin, verify digital signature IDs, and acknowledge receipt.'
                  : 'Submit vendor quotations for machinery repair, spare parts, or overhaul and track CEO/Admin approval and digital signature status.'}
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
              <span className="text-xl font-black font-mono text-amber-700">
                {isAccountsOnly ? approvedCount : pendingCount}
              </span>
              <span className="text-xs font-semibold text-amber-800">
                {isAccountsOnly
                  ? 'approved quotations'
                  : canReview
                    ? 'pending review'
                    : 'awaiting approval'}
              </span>
            </div>

            {!canReview && !isAccountsOnly && (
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
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black text-slate-900">
              {canReview
                ? 'Requests and quotations'
                : isAccountsDept
                  ? 'Approved Quotations Received (Accounts Inbox)'
                  : 'Your Submitted Quotation Requests'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Approved quotations carry a database-stored digital signature from the approving officer.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isAccountsOnly && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                {(['ALL', 'APPROVED', 'PENDING'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                      statusFilter === tab
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab === 'ALL' ? 'All' : tab === 'APPROVED' ? `Approved (${approvedCount})` : `Pending (${pendingCount})`}
                  </button>
                ))}
              </div>
            )}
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
        ) : visibleRequests.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            {isAccountsDept
              ? 'No approved quotations from CEO or Overall Admin yet.'
              : 'No quotation requests match this filter.'}
          </p>
        ) : (
          <div className="space-y-4">
            {visibleRequests.map((request) => {
              const isPending = request.status === 'PENDING_CEO_APPROVAL';
              const isBusy = activeRequestId === request.id;
              const sig = request.digitalSignature;
              const currentSigValue = signaturesById[request.id] || {
                signatureType: 'TYPED' as const,
                signatureText: user?.name || currentRole,
              };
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
                        {request.accountsReceivedAt && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-extrabold text-indigo-700">
                            <CheckCircle2 className="h-3 w-3" />
                            Accounts Received
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-xs text-slate-500">Request ID: {request.id}</p>
                      <p className="mt-2 text-[11px] text-slate-400">
                        Requested by {request.requestedBy} ·{' '}
                        {new Date(request.requestedAt).toLocaleString()}
                      </p>
                      {request.status === 'APPROVED_BY_CEO' && (
                        <div
                          role="status"
                          className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                              <ShieldCheck className="h-4 w-4 text-emerald-600" />
                              Approved &amp; Digitally Signed by{' '}
                              {sig?.signedBy || request.approvedBy || 'CEO / Overall Admin'} (
                              {sig?.signedByRole || request.approvedByRole || 'OFFICER'})
                            </span>
                            {sig?.signatureId && (
                              <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800">
                                {sig.signatureId}
                              </span>
                            )}
                          </div>

                          {sig?.signatureImageData ? (
                            <div className="inline-block rounded-lg border border-emerald-200 bg-white px-3 py-1.5">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={sig.signatureImageData}
                                alt={`Digital signature of ${sig.signedBy}`}
                                className="h-12 object-contain"
                              />
                            </div>
                          ) : (
                            <div className="inline-block rounded-lg border border-emerald-200 bg-white px-4 py-1.5 font-serif italic text-base font-bold text-slate-900">
                              {sig?.signatureText || request.approvedBy || 'Authorized Signatory'}
                            </div>
                          )}

                          <div className="text-[10px] text-emerald-800 space-y-0.5">
                            <div>
                              Signed on:{' '}
                              {new Date(
                                sig?.signedAt || request.approvedAt || request.requestedAt
                              ).toLocaleString()}
                            </div>
                            {sig?.signatureHash && (
                              <div className="font-mono truncate">
                                Verification Hash: {sig.signatureHash}
                              </div>
                            )}
                            {request.accountsReceivedAt && (
                              <div className="font-semibold text-indigo-800 pt-1">
                                Received by Accounts: {request.accountsReceivedBy} on{' '}
                                {new Date(request.accountsReceivedAt).toLocaleString()}
                                {request.accountsNote ? ` — "${request.accountsNote}"` : ''}
                              </div>
                            )}
                          </div>
                        </div>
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
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <a
                          href={`/api/quotation-requests?attachment=${encodeURIComponent(request.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> View quotation ({request.quotationName})
                        </a>
                        {request.status === 'APPROVED_BY_CEO' && (
                          <button
                            type="button"
                            onClick={() => printSignedCertificate(request)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5 text-emerald-700" />
                            <span>Signed Quotation PDF</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isPending && canReview && (
                      <div className="w-full space-y-3 xl:max-w-sm">
                        <DigitalSignaturePad
                          signerName={user?.name || currentRole}
                          value={currentSigValue}
                          onChange={(nextSig) =>
                            setSignaturesById((curr) => ({ ...curr, [request.id]: nextSig }))
                          }
                        />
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
                            Approve &amp; Sign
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

                    {request.status === 'APPROVED_BY_CEO' &&
                      !request.accountsReceivedAt &&
                      (isAccountsDept || ['ADMIN', 'ASSET_MANAGER'].includes(currentRole)) && (
                        <div className="w-full space-y-2.5 xl:max-w-xs rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
                          <p className="text-[11px] font-extrabold text-indigo-950">
                            Accounts Processing Confirmation
                          </p>
                          <input
                            type="text"
                            value={accountsNotes[request.id] || ''}
                            onChange={(e) =>
                              setAccountsNotes((curr) => ({
                                ...curr,
                                [request.id]: e.target.value,
                              }))
                            }
                            placeholder="Voucher / tally / payment note (optional)"
                            className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void acknowledgeInAccounts(request)}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-2 text-xs font-bold text-white cursor-pointer transition"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Acknowledge in Accounts</span>
                          </button>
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
