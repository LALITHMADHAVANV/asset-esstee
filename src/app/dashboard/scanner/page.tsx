'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera } from '@capacitor/camera';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera as CameraIcon, ImageUp, QrCode, RefreshCw, Search } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canonicalCompanySlug } from '@/lib/companyIdentity';

const SCANNER_REGION_ID = 'geartrack-qr-reader';

function extractScanTarget(rawText: string, fallbackCompany: string): { id: string; company: string } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    const segments = url.pathname.split('/').filter(Boolean);
    const scanIdx = segments.findIndex((seg) => seg.toLowerCase() === 'scan');
    if (scanIdx !== -1 && segments[scanIdx + 1]) {
      const id = decodeURIComponent(segments[scanIdx + 1]);
      const queryCompany = url.searchParams.get('company');
      const pathCompany = scanIdx > 0 ? segments[scanIdx - 1] : '';
      const company = canonicalCompanySlug(queryCompany || pathCompany || fallbackCompany);
      return { id, company };
    }
  } catch {
    // Fall back to treating raw text as machine ID
  }

  return {
    id: trimmed,
    company: canonicalCompanySlug(fallbackCompany),
  };
}

export default function ScannerPage() {
  const { companySlug } = useAuth();
  const { showToast } = useToast();

  const [manualId, setManualId] = useState('');
  const [status, setStatus] = useState<'initializing' | 'scanning' | 'error' | 'stopped'>('initializing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isProcessingFile, setIsProcessingFile] = useState(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const navigatingRef = useRef(false);

  const resolveActiveCompany = useCallback(() => {
    if (companySlug) return canonicalCompanySlug(companySlug);
    if (typeof window !== 'undefined') {
      return canonicalCompanySlug(localStorage.getItem('cmms_active_company'));
    }
    return '';
  }, [companySlug]);

  const stopCameraCleanly = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance) return;
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop errors if camera was not active
    }
    try {
      instance.clear();
    } catch {
      // Ignore clear errors
    }
  }, []);

  const navigateToMachine = useCallback(
    async (rawTarget: string) => {
      if (navigatingRef.current) return;
      const parsed = extractScanTarget(rawTarget, resolveActiveCompany());
      if (!parsed?.id) {
        showToast('Enter or scan a valid Machine ID.', 'error');
        return;
      }

      navigatingRef.current = true;
      await stopCameraCleanly();
      const companyParam = parsed.company ? `?company=${encodeURIComponent(parsed.company)}` : '';
      window.location.assign('/scan/' + encodeURIComponent(parsed.id) + companyParam);
    },
    [resolveActiveCompany, showToast, stopCameraCleanly]
  );

  const startScanner = useCallback(async () => {
    setStatus('initializing');
    setErrorMessage(null);

    try {
      if (Capacitor.isNativePlatform()) {
        const perm = await Camera.requestPermissions({ permissions: ['camera'] });
        if (perm.camera !== 'granted' && perm.camera !== 'limited') {
          setStatus('error');
          setErrorMessage('Camera permission denied. Enable camera access or use image upload / manual Machine ID below.');
          return;
        }
      }

      await stopCameraCleanly();
      const instance = new Html5Qrcode(SCANNER_REGION_ID);
      scannerRef.current = instance;

      await instance.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          void navigateToMachine(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );

      setStatus('scanning');
    } catch (err) {
      setStatus('error');
      const message = err instanceof Error ? err.message : 'Unable to start rear camera.';
      setErrorMessage(message);
    }
  }, [navigateToMachine, stopCameraCleanly]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (active) {
        void startScanner();
      }
    }, 50);

    return () => {
      active = false;
      clearTimeout(timer);
      void stopCameraCleanly();
    };
  }, [startScanner, stopCameraCleanly]);

  const handleFileScan = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsProcessingFile(true);
    try {
      await stopCameraCleanly();
      const instance = scannerRef.current ?? new Html5Qrcode(SCANNER_REGION_ID);
      scannerRef.current = instance;
      const decodedText = await instance.scanFile(file, true);
      await navigateToMachine(decodedText);
    } catch {
      showToast('Could not detect a valid QR code in that image.', 'error');
      setStatus('stopped');
    } finally {
      setIsProcessingFile(false);
    }
  };

  const handleManualSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void navigateToMachine(manualId);
  };

  return (
    <div className="max-w-xl mx-auto space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">Asset QR Scanner</h1>
              <p className="text-xs text-slate-500">Point the rear camera at a machine QR tag</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void startScanner()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Restart
          </button>
        </div>

        <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-800 min-h-[280px] flex items-center justify-center">
          <div id={SCANNER_REGION_ID} className="w-full" />
          {status === 'initializing' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/80 text-slate-200 text-xs">
              <CameraIcon className="w-6 h-6 text-emerald-400 animate-pulse" />
              <span>Starting rear camera...</span>
            </div>
          )}
        </div>

        {errorMessage && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
            {errorMessage}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileScan}
            className="hidden"
          />
          <button
            type="button"
            disabled={isProcessingFile}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors disabled:opacity-60"
          >
            <ImageUp className="w-4 h-4 text-emerald-400" />
            {isProcessingFile ? 'Scanning Image...' : 'Scan from Image File'}
          </button>
        </div>

        <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-100 space-y-2">
          <label htmlFor="manual-machine-id" className="block text-xs font-semibold text-slate-700">
            Manual Machine ID Entry
          </label>
          <div className="flex gap-2">
            <input
              id="manual-machine-id"
              type="text"
              value={manualId}
              onChange={(e) => setManualId(e.target.value)}
              placeholder="e.g. SNL-001"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
            >
              <Search className="w-4 h-4" />
              Open
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
