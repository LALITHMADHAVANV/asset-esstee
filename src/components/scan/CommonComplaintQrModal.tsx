'use client';

import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, ExternalLink, Printer, QrCode, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canonicalCompanySlug } from '@/lib/companyIdentity';
import { commonComplaintUrl } from '@/lib/scanUrl';

interface CommonComplaintQrModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function CommonComplaintQrModal({ isOpen, onClose }: CommonComplaintQrModalProps) {
  const { companySlug: authCompanySlug, user } = useAuth();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const companySlug = useMemo(
    () => canonicalCompanySlug(authCompanySlug || user?.companySlug || user?.company || 'esstee'),
    [authCompanySlug, user?.companySlug, user?.company]
  );

  const qrUrl = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://maintanence-zeta.vercel.app';
    return commonComplaintUrl(origin, companySlug);
  }, [companySlug]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(qrUrl);
      setCopied(true);
      showToast('Common Complaint QR link copied.', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Unable to copy link.', 'error');
    }
  };

  const handlePrint = () => {
    const printWin = window.open('', '_blank', 'width=640,height=820');
    if (!printWin) {
      window.print();
      return;
    }
    const svgEl = document.getElementById('common-complaint-qr-svg');
    const svgMarkup = svgEl ? svgEl.outerHTML : '';
    printWin.document.write(`<!doctype html>
<html>
  <head>
    <title>Common Complaint QR Poster</title>
    <style>
      body { font-family: Arial, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #fff; color: #0f172a; }
      .poster { border: 3px solid #0f172a; border-radius: 20px; padding: 36px; text-align: center; max-width: 440px; }
      h1 { margin: 0 0 8px; font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.04em; }
      p { margin: 0 0 20px; font-size: 13px; color: #475569; }
      .qr { display: inline-block; padding: 18px; border: 2px solid #e2e8f0; border-radius: 16px; margin-bottom: 18px; }
      .steps { font-size: 12px; color: #334155; text-align: left; background: #f8fafc; padding: 14px 18px; border-radius: 12px; line-height: 1.6; }
      .url { margin-top: 14px; font-size: 11px; color: #64748b; word-break: break-all; }
    </style>
  </head>
  <body>
    <div class="poster">
      <h1>Common Complaint QR</h1>
      <p>Scan to raise a complaint by category &amp; location — routes automatically to that category's Manager</p>
      <div class="qr">${svgMarkup}</div>
      <div class="steps">
        1. Scan QR with any mobile camera or Gear Track Scanner<br/>
        2. Pick Category &amp; type Location + Fault<br/>
        3. Message automatically goes to that Category's Manager
      </div>
      <div class="url">${qrUrl}</div>
    </div>
    <script>window.onload = function() { window.print(); };</script>
  </body>
</html>`);
    printWin.document.close();
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Common Complaint QR</h2>
              <p className="text-[11px] text-slate-500">
                Single QR routed by category to the responsible manager
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 flex flex-col items-center text-center space-y-4">
          <div className="p-4 bg-white border-2 border-slate-200 rounded-2xl shadow-xs">
            <QRCodeSVG
              id="common-complaint-qr-svg"
              value={qrUrl}
              size={200}
              level="M"
              includeMargin={false}
            />
          </div>

          <div className="w-full space-y-1.5">
            <p className="text-xs font-bold text-slate-800">
              Select Category &amp; type Location to route automatically by category
            </p>
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 break-all">
              {qrUrl}
            </div>
          </div>

          <div className="w-full grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer transition"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print QR</span>
            </button>
            <a
              href={`/${companySlug}/complaint`}
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Form</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
