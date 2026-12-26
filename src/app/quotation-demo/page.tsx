'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  Printer,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  DigitalSignaturePad,
  SignatureCaptureValue,
} from '@/components/quotation/DigitalSignaturePad';
import type { QuotationApprovalRequest } from '@/types/cmms';

async function computeBrowserSha256(payload: string): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
}

const INITIAL_DEMO_REQUEST: QuotationApprovalRequest = {
  id: 'DEMO-QUOT-2026-001',
  quotationName: 'Quotation_Juki_Servo_Motor_Assembly_INR48500.pdf',
  quotationMimeType: 'application/pdf',
  assetIds: ['MC-SNLS-102', 'MC-OVK-104'],
  machineMake: 'Juki, Pegasus',
  machineType: 'Single Needle Lockstitch, Overlock',
  remark: 'Urgent spare replacement & motor assembly overhaul — Line 02.',
  status: 'PENDING_CEO_APPROVAL',
  requestedById: 'MGR-MECH-01',
  requestedBy: 'Maintenance Manager',
  requestedAt: '2026-12-26T09:15:00.000Z',
};

export default function QuotationDigitalSignatureDemoPage() {
  const [activeRoleTab, setActiveRoleTab] = useState<'MANAGER' | 'OFFICER' | 'ACCOUNTS'>('OFFICER');
  const [demoRequest, setDemoRequest] = useState<QuotationApprovalRequest>(INITIAL_DEMO_REQUEST);

  // Manager new demo draft state
  const [draftFilename, setDraftFilename] = useState(
    'Quotation_Electrical_Panel_ACB_INR62000.pdf'
  );
  const [draftAssets, setDraftAssets] = useState('UTL-PNL-01');
  const [draftRemark, setDraftRemark] = useState(
    'Main LT panel breaker & contactor replacement quote.'
  );

  // Officer review + digital signature state
  const [officerName, setOfficerName] = useState('Chief Executive Officer');
  const [officerRole, setOfficerRole] = useState<'CEO' | 'ADMIN'>('CEO');
  const [reviewNote, setReviewNote] = useState('Approved for immediate purchase order.');
  const [signatureValue, setSignatureValue] = useState<SignatureCaptureValue>({
    signatureType: 'TYPED',
    signatureText: 'Chief Executive Officer',
  });
  const [isSigning, setIsSigning] = useState(false);

  // Accounts processing state
  const [accountsUser, setAccountsUser] = useState('Accounts Executive');
  const [accountsNote, setAccountsNote] = useState('PO #PO-2026-884 verified against quotation.');
  const [previewMode, setPreviewMode] = useState<'PDF' | 'DB'>('PDF');

  const handleSubmitManagerDemo = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `DEMO-QUOT-${Math.floor(1000 + Math.random() * 9000)}`;
    setDemoRequest({
      id,
      quotationName: draftFilename.trim() || 'Vendor_Quotation.pdf',
      quotationMimeType: 'application/pdf',
      assetIds: draftAssets
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      remark: draftRemark.trim(),
      status: 'PENDING_CEO_APPROVAL',
      requestedById: 'MGR-DEMO-01',
      requestedBy: 'Department Manager (Demo)',
      requestedAt: new Date().toISOString(),
    });
    setActiveRoleTab('OFFICER');
  };

  const handleApproveAndSign = async () => {
    setIsSigning(true);
    try {
      const nowIso = new Date().toISOString();
      const sigId = `DSIG-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
      const payload = `${demoRequest.id}|${demoRequest.quotationName}|${officerRole}|${nowIso}|${sigId}`;
      const hash = await computeBrowserSha256(payload);

      const sigType = signatureValue.signatureImageData
        ? 'DRAWN'
        : signatureValue.signatureText.trim()
          ? 'TYPED'
          : 'VERIFIED_STAMP';

      setDemoRequest((prev) => ({
        ...prev,
        status: 'APPROVED_BY_CEO',
        approvedBy: officerName.trim() || officerRole,
        approvedById: `OFF-${officerRole}-01`,
        approvedByRole: officerRole,
        approvedAt: nowIso,
        reviewNote: reviewNote.trim() || undefined,
        digitalSignature: {
          signatureId: sigId,
          signedBy: officerName.trim() || officerRole,
          signedById: `OFF-${officerRole}-01`,
          signedByRole: officerRole,
          signedAt: nowIso,
          signatureHash: hash,
          signatureType: sigType,
          signatureText: signatureValue.signatureText.trim() || officerName.trim() || officerRole,
          ...(signatureValue.signatureImageData
            ? { signatureImageData: signatureValue.signatureImageData }
            : {}),
        },
      }));
      setActiveRoleTab('ACCOUNTS');
    } finally {
      setIsSigning(false);
    }
  };

  const handleAcknowledgeAccounts = () => {
    if (demoRequest.status !== 'APPROVED_BY_CEO') return;
    setDemoRequest((prev) => ({
      ...prev,
      accountsReceivedBy: accountsUser.trim() || 'Accounts Team',
      accountsReceivedById: 'ACC-01',
      accountsReceivedAt: new Date().toISOString(),
      accountsNote: accountsNote.trim() || undefined,
    }));
  };

  const handleResetDemo = () => {
    setDemoRequest(INITIAL_DEMO_REQUEST);
    setActiveRoleTab('OFFICER');
  };

  const handlePrintDemoCertificate = () => {
    const sig = demoRequest.digitalSignature;
    const win = window.open('', '_blank', 'width=700,height=820');
    if (!win) {
      window.print();
      return;
    }
    const sigVisual = sig?.signatureImageData
      ? `<img src="${sig.signatureImageData}" alt="Digital Signature" style="max-height:70px;display:block;margin:8px 0;" />`
      : `<div style="font-family:Georgia,serif;font-style:italic;font-size:24px;font-weight:700;color:#0f172a;margin:8px 0;">${(sig?.signatureText || demoRequest.approvedBy || 'Authorized Officer').replace(/</g, '&lt;')}</div>`;
    win.document.write(`<!doctype html>
<html>
  <head>
    <title>Signed Quotation Demo — ${demoRequest.id}</title>
    <style>
      body { font-family: Arial, sans-serif; padding: 32px; color: #0f172a; }
      .card { border: 2px solid #0f172a; border-radius: 14px; padding: 26px; max-width: 620px; margin: 0 auto; }
      .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #dcfce7; color: #166534; font-size: 11px; font-weight: 800; text-transform: uppercase; }
      .sig { margin-top: 18px; padding: 14px; border: 2px dashed #10b981; border-radius: 12px; background: #ecfdf5; }
      .hash { font-family: monospace; font-size: 10px; word-break: break-all; color: #475569; margin-top: 6px; }
    </style>
  </head>
  <body>
    <div class="card">
      <span class="badge">Approved &amp; Digitally Signed</span>
      <h2>${demoRequest.quotationName.replace(/</g, '&lt;')}</h2>
      <p><strong>Request ID:</strong> ${demoRequest.id}<br/><strong>Requested By:</strong> ${demoRequest.requestedBy}</p>
      <div class="sig">
        <strong>Verified Officer Digital Signature</strong>
        ${sigVisual}
        <div><strong>Signer:</strong> ${sig?.signedBy || demoRequest.approvedBy} (${sig?.signedByRole || demoRequest.approvedByRole})<br/>
        <strong>Signature ID:</strong> ${sig?.signatureId || 'PENDING'}</div>
        ${sig?.signatureHash ? `<div class="hash">SHA-256 Digest: ${sig.signatureHash}</div>` : ''}
      </div>
    </div>
    <script>window.onload = function() { window.print(); };</script>
  </body>
</html>`);
    win.document.close();
  };

  // Truncated copy for crisp DB document preview
  const dbPreviewDoc = {
    _collection: 'quotation_requests',
    id: demoRequest.id,
    quotationName: demoRequest.quotationName,
    status: demoRequest.status,
    requestedBy: demoRequest.requestedBy,
    approvedBy: demoRequest.approvedBy || null,
    approvedByRole: demoRequest.approvedByRole || null,
    approvedAt: demoRequest.approvedAt || null,
    digitalSignature: demoRequest.digitalSignature
      ? {
          ...demoRequest.digitalSignature,
          signatureImageData: demoRequest.digitalSignature.signatureImageData
            ? `${demoRequest.digitalSignature.signatureImageData.slice(0, 48)}...[PNG_BASE64]`
            : undefined,
        }
      : null,
    accountsReceivedBy: demoRequest.accountsReceivedBy || null,
    accountsReceivedAt: demoRequest.accountsReceivedAt || null,
  };

  return (
    <div className="min-h-screen bg-slate-50 py-6 px-3 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Top Banner */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white rounded-3xl p-5 sm:p-6 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Interactive Workflow Demo</span>
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight">
              Quotation Approval, Digital Signature &amp; Accounts Desk
            </h1>
            <p className="text-xs text-slate-300 max-w-2xl">
              Try all 3 roles in sequence: Manager submits a quotation, CEO / Overall Admin signs &amp; approves with a cryptographic digital signature, and the Accounts department receives &amp; verifies the signed record stored in MongoDB.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href="/demo-signed-quotation.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-extrabold transition"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>Open Sample PDF</span>
            </a>
            <button
              type="button"
              onClick={handleResetDemo}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Demo</span>
            </button>
            <Link
              href="/dashboard/quotation-approvals"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold transition"
            >
              <span>Open Live Page</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {/* 3-Step Interactive Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {[
            {
              key: 'MANAGER' as const,
              step: 'Step 1',
              title: 'Manager / Store Request',
              subtitle: 'Submit quotation for review',
              icon: FileCheck2,
            },
            {
              key: 'OFFICER' as const,
              step: 'Step 2',
              title: 'CEO / Overall Admin Sign-Off',
              subtitle: 'Draw or type digital signature',
              icon: UserCheck,
            },
            {
              key: 'ACCOUNTS' as const,
              step: 'Step 3',
              title: 'Accounts Department Inbox',
              subtitle: 'Receive signed quotation & print',
              icon: Building2,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeRoleTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveRoleTab(tab.key)}
                className={`text-left p-4 rounded-2xl border transition cursor-pointer flex items-center gap-3 ${
                  active
                    ? 'bg-white border-indigo-600 ring-2 ring-indigo-100 shadow-sm'
                    : 'bg-white/80 border-slate-200 hover:bg-white'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600">
                    {tab.step}
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 truncate">
                    {tab.title}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{tab.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Main Split: Active Role Sandbox (Left) + MongoDB Record Preview (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 7 Columns */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
            {activeRoleTab === 'MANAGER' && (
              <form onSubmit={handleSubmitManagerDemo} className="space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="text-base font-black text-slate-900">
                    1. Submit Quotation Approval Request (Manager)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Any department manager creates a new quotation approval request for CEO / Overall Admin.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Quotation Attachment Filename
                  </label>
                  <input
                    type="text"
                    value={draftFilename}
                    onChange={(e) => setDraftFilename(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Linked Asset IDs (Optional)
                  </label>
                  <input
                    type="text"
                    value={draftAssets}
                    onChange={(e) => setDraftAssets(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Requester Remark
                  </label>
                  <textarea
                    rows={2}
                    value={draftRemark}
                    onChange={(e) => setDraftRemark(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-800"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition"
                >
                  <span>Submit Quotation &amp; Advance to CEO Review</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            {activeRoleTab === 'OFFICER' && (
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      2. CEO / Overall Admin Review &amp; Digital Signature
                    </h2>
                    <p className="text-xs text-slate-500">
                      Sign below (Draw or Type) and click Approve &amp; Sign to stamp the quotation.
                    </p>
                  </div>
                  <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    {demoRequest.status.replaceAll('_', ' ')}
                  </span>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
                  <div className="font-bold text-slate-900">{demoRequest.quotationName}</div>
                  <div className="text-slate-600">
                    Requested by: <strong>{demoRequest.requestedBy}</strong> • ID: {demoRequest.id}
                  </div>
                  {demoRequest.remark && (
                    <div className="text-indigo-700 font-medium">{demoRequest.remark}</div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Approving Officer Name
                    </label>
                    <input
                      type="text"
                      value={officerName}
                      onChange={(e) => {
                        setOfficerName(e.target.value);
                        setSignatureValue((curr) => ({
                          ...curr,
                          signatureText: e.target.value,
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Officer Role
                    </label>
                    <select
                      value={officerRole}
                      onChange={(e) => setOfficerRole(e.target.value as 'CEO' | 'ADMIN')}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold cursor-pointer"
                    >
                      <option value="CEO">CEO</option>
                      <option value="ADMIN">ADMIN (Overall Admin)</option>
                    </select>
                  </div>
                </div>

                <DigitalSignaturePad
                  signerName={officerName}
                  value={signatureValue}
                  onChange={setSignatureValue}
                />

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Approval Note
                  </label>
                  <input
                    type="text"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>

                <button
                  type="button"
                  disabled={isSigning}
                  onClick={() => void handleApproveAndSign()}
                  className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition shadow-sm"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isSigning
                      ? 'Generating Digital Signature...'
                      : 'Approve & Digitally Sign Quotation'}
                  </span>
                </button>
              </div>
            )}

            {activeRoleTab === 'ACCOUNTS' && (
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      3. Accounts Department — Received Approved Quotation
                    </h2>
                    <p className="text-xs text-slate-500">
                      Accounts sees CEO/Admin-approved quotations along with the digital signature verification block.
                    </p>
                  </div>
                </div>

                {demoRequest.status !== 'APPROVED_BY_CEO' ? (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-center space-y-3">
                    <p className="text-xs font-bold text-amber-900">
                      This quotation is still pending higher officer approval. Sign &amp; approve it in Step 2 first so Accounts receives it.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveRoleTab('OFFICER')}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      Go to Step 2 (CEO / Admin Sign-Off)
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          Verified Digital Signature Stamp
                        </span>
                        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800">
                          {demoRequest.digitalSignature?.signatureId}
                        </span>
                      </div>

                      {demoRequest.digitalSignature?.signatureImageData ? (
                        <div className="inline-block rounded-xl border border-emerald-200 bg-white px-4 py-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={demoRequest.digitalSignature.signatureImageData}
                            alt="Officer Signature"
                            className="h-14 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="inline-block rounded-xl border border-emerald-200 bg-white px-5 py-2 font-serif italic text-xl font-bold text-slate-900">
                          {demoRequest.digitalSignature?.signatureText || demoRequest.approvedBy}
                        </div>
                      )}

                      <div className="text-[11px] text-emerald-900 space-y-0.5">
                        <div>
                          Signed by: <strong>{demoRequest.digitalSignature?.signedBy}</strong> (
                          {demoRequest.digitalSignature?.signedByRole})
                        </div>
                        <div>
                          Signed at:{' '}
                          {new Date(
                            demoRequest.digitalSignature?.signedAt || demoRequest.approvedAt || ''
                          ).toLocaleString()}
                        </div>
                        <div className="font-mono text-[10px] break-all text-emerald-800">
                          SHA-256 Digest: {demoRequest.digitalSignature?.signatureHash}
                        </div>
                      </div>
                    </div>

                    {demoRequest.accountsReceivedAt ? (
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 text-xs text-indigo-950 space-y-1">
                        <div className="font-extrabold flex items-center gap-1.5 text-indigo-700">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Acknowledged by Accounts Department</span>
                        </div>
                        <div>
                          Processed by: <strong>{demoRequest.accountsReceivedBy}</strong> on{' '}
                          {new Date(demoRequest.accountsReceivedAt).toLocaleString()}
                        </div>
                        {demoRequest.accountsNote && (
                          <div>Voucher / Note: {demoRequest.accountsNote}</div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3 text-xs">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={accountsUser}
                            onChange={(e) => setAccountsUser(e.target.value)}
                            placeholder="Accounts Officer Name"
                            className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={accountsNote}
                            onChange={(e) => setAccountsNote(e.target.value)}
                            placeholder="Voucher / Tally / PO note"
                            className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleAcknowledgeAccounts}
                          className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Acknowledge Receipt in Accounts</span>
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handlePrintDemoCertificate}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      <Printer className="w-4 h-4 text-emerald-600" />
                      <span>Print Signed Approval Certificate</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right 5 Columns: Live A4 PDF Page & MongoDB Record Preview */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-2 shadow-2xs">
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('PDF')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer transition ${
                    previewMode === 'PDF'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF Page Preview</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('DB')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer transition ${
                    previewMode === 'DB'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Database JSON</span>
                </button>
              </div>
              <button
                type="button"
                onClick={handlePrintDemoCertificate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / Save PDF</span>
              </button>
            </div>

            {previewMode === 'PDF' ? (
              <div className="bg-white rounded-2xl border border-slate-300 shadow-sm p-5 space-y-4 text-slate-900">
                <div className="flex items-start justify-between gap-2 border-b-2 border-slate-900 pb-3">
                  <div>
                    <div className="text-xs font-black uppercase tracking-wider">
                      GEAR TRACK • Approved Quotation Sheet
                    </div>
                    <div className="text-[10px] text-slate-500">
                      A4 PDF Document Preview
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                      demoRequest.status === 'APPROVED_BY_CEO'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {demoRequest.status === 'APPROVED_BY_CEO' ? 'Digitally Signed' : 'Pending'}
                  </span>
                </div>

                <div className="text-[11px] space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div className="font-extrabold truncate">{demoRequest.quotationName}</div>
                  <div className="text-slate-600">
                    ID: <span className="font-mono">{demoRequest.id}</span> • By:{' '}
                    {demoRequest.requestedBy}
                  </div>
                  {demoRequest.assetIds && demoRequest.assetIds.length > 0 && (
                    <div className="text-slate-600">
                      Assets: {demoRequest.assetIds.join(', ')}
                    </div>
                  )}
                </div>

                <div className="border-2 border-dashed border-emerald-500 bg-emerald-50/70 rounded-xl p-3.5 space-y-2">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 flex items-center justify-between">
                    <span>Officer Digital Signature Block</span>
                    {demoRequest.digitalSignature?.signatureId && (
                      <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-emerald-200">
                        {demoRequest.digitalSignature.signatureId}
                      </span>
                    )}
                  </div>

                  {demoRequest.digitalSignature ? (
                    <>
                      {demoRequest.digitalSignature.signatureImageData ? (
                        <div className="inline-block bg-white border border-emerald-200 rounded-lg px-2.5 py-1">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={demoRequest.digitalSignature.signatureImageData}
                            alt="Officer Signature"
                            className="h-11 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="inline-block bg-white border border-emerald-200 rounded-lg px-3.5 py-1 font-serif italic text-base font-bold">
                          {demoRequest.digitalSignature.signatureText}
                        </div>
                      )}
                      <div className="text-[10px] text-emerald-900 space-y-0.5">
                        <div>
                          Signed By: <strong>{demoRequest.digitalSignature.signedBy}</strong> (
                          {demoRequest.digitalSignature.signedByRole})
                        </div>
                        <div className="font-mono text-[9px] break-all text-emerald-700">
                          SHA-256: {demoRequest.digitalSignature.signatureHash}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-amber-800 font-semibold py-2">
                      Awaiting CEO / Overall Admin signature in Step 2…
                    </div>
                  )}
                </div>

                {demoRequest.accountsReceivedAt && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-2.5 text-[10px] text-indigo-950">
                    <strong>Accounts Verified:</strong> {demoRequest.accountsReceivedBy} •{' '}
                    {new Date(demoRequest.accountsReceivedAt).toLocaleString()}
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-slate-900 text-slate-100 rounded-2xl border border-slate-800 p-4 shadow-sm space-y-2.5">
                <p className="text-[11px] text-slate-400">
                  Live record stored in <code className="text-emerald-300">quotation_requests</code>:
                </p>
                <pre className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed max-h-[430px]">
                  {JSON.stringify(dbPreviewDoc, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
