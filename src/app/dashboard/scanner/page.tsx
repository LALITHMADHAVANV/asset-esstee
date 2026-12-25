'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { Camera as CapacitorCamera } from '@capacitor/camera';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  ImageUp,
  MapPin,
  QrCode,
  RefreshCw,
  Search,
  AlertCircle,
  ChevronRight,
} from 'lucide-react';
import { Machine } from '@/types/cmms';
import { subscribeMachines } from '@/lib/services/cmmsService';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canonicalCompanySlug } from '@/lib/companyIdentity';
import { parseAssetScan } from '@/lib/scanUrl';
import { textValue } from '@/lib/textValue';
import { CommonComplaintQrModal } from '@/components/scan/CommonComplaintQrModal';

const SCANNER_REGION_ID = 'geartrack-page-qr-reader';

export default function ScannerPage() {
  const router = useRouter();
  const { companySlug } = useAuth();
  const { showToast } = useToast();

  const [machines, setMachines] = useState<Machine[]>([]);
  const [manualInput, setManualInput] = useState('');
  const [scannerKey, setScannerKey] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(true);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [isComplaintQrOpen, setIsComplaintQrOpen] = useState(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const navigatedRef = useRef(false);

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
      // Ignore stop errors if camera was not actively scanning
    }
    try {
      instance.clear();
    } catch {
      // Ignore clear errors if DOM region was already detached
    }
    scannerRef.current = null;
  }, []);

  const navigateToTarget = useCallback(
    async (rawText: string) => {
      if (navigatedRef.current) return;
      const target = parseAssetScan(rawText, resolveActiveCompany());
      if (target?.kind === 'complaint' && target.href) {
        navigatedRef.current = true;
        showToast('Opening Common Complaint Portal...', 'success');
        await stopCameraCleanly();
        router.push(target.href);
        return;
      }
      if (!target?.id) {
        showToast('Enter or scan a valid Machine ID or QR code.', 'error');
        return;
      }

      navigatedRef.current = true;
      showToast(`Opening asset ${target.id}...`, 'success');
      await stopCameraCleanly();
      const companyQuery = target.company ? `?company=${encodeURIComponent(target.company)}` : '';
      router.push(`/scan/${encodeURIComponent(target.id)}${companyQuery}`);
    },
    [resolveActiveCompany, router, showToast, stopCameraCleanly]
  );

  // Subscribe to machines for live Quick Machine Lookup
  useEffect(() => {
    const unsub = subscribeMachines((list) => {
      if (Array.isArray(list)) setMachines(list);
    });
    return () => unsub();
  }, []);

  // Initialize & lifecycle-manage live camera QR scanner
  useEffect(() => {
    let cancelled = false;
    let handled = false;
    navigatedRef.current = false;

    async function initCamera() {
      setIsStartingCamera(true);
      setCameraError(null);

      try {
        if (Capacitor.isNativePlatform()) {
          const perm = await CapacitorCamera.requestPermissions({ permissions: ['camera'] });
          if (perm.camera !== 'granted' && perm.camera !== 'limited') {
            if (!cancelled) {
              setCameraError(
                'Camera permission denied. Enable camera access or use image scan / manual lookup below.'
              );
              setIsStartingCamera(false);
            }
            return;
          }
        }

        if (cancelled) return;
        await stopCameraCleanly();
        if (cancelled) return;

        const instance = new Html5Qrcode(SCANNER_REGION_ID);
        scannerRef.current = instance;

        await instance.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 220, height: 220 },
          },
          (decodedText) => {
            if (handled || cancelled) return;
            handled = true;
            void navigateToTarget(decodedText);
          },
          () => {
            // Ignore per-frame decode misses
          }
        );

        if (!cancelled) {
          setIsStartingCamera(false);
        }
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Camera access is unavailable or blocked on this device.';
          setCameraError(message);
          setIsStartingCamera(false);
        }
      }
    }

    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void initCamera();
      }
    }, 50);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void stopCameraCleanly();
    };
  }, [scannerKey, navigateToTarget, stopCameraCleanly]);

  const handleRestartCamera = () => {
    setCameraError(null);
    setScannerKey((k) => k + 1);
  };

  const handleImageScan = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsProcessingFile(true);
    try {
      await stopCameraCleanly();
      const instance = new Html5Qrcode(SCANNER_REGION_ID);
      scannerRef.current = instance;
      const decodedText = await instance.scanFile(file, true);
      await navigateToTarget(decodedText);
    } catch {
      showToast('Could not detect a valid QR code in that image.', 'error');
    } finally {
      setIsProcessingFile(false);
    }
  };

  const handleManualSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void navigateToTarget(manualInput);
  };

  const matchingMachines = useMemo(() => {
    const q = manualInput.trim().toLowerCase();
    const list = !q
      ? machines
      : machines.filter((m) => {
          const haystack = [
            m.id,
            m.name,
            m.model,
            m.brand,
            m.typeName,
            m.stationNo,
            m.currentLine,
            m.area,
            m.department,
            m.zone,
            m.unit,
          ]
            .map((v) => textValue(v).toLowerCase())
            .join(' ');
          return haystack.includes(q);
        });
    return list.slice(0, 6);
  }, [machines, manualInput]);

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-10">
      {/* Card 1: QR Asset Scanner */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-slate-900">QR Asset Scanner</h1>
              <p className="text-xs text-slate-500">
                Scan a machine QR sticker, upload a QR image, or enter a Machine ID
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsComplaintQrOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Common Complaint QR</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageScan}
              className="hidden"
            />
            <button
              type="button"
              disabled={isProcessingFile}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white transition cursor-pointer"
            >
              <ImageUp className="w-3.5 h-3.5 text-emerald-400" />
              <span>{isProcessingFile ? 'Scanning...' : 'Scan Image'}</span>
            </button>

            <button
              type="button"
              onClick={handleRestartCamera}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Restart Camera</span>
            </button>
          </div>
        </div>

        {/* Camera Viewport / Permission Error Card */}
        {cameraError ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center space-y-3 min-h-[260px] flex flex-col items-center justify-center">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-md">
              <h2 className="text-sm font-bold text-slate-900">Camera Permission Required</h2>
              <p className="text-xs text-amber-900 leading-relaxed">{cameraError}</p>
            </div>
            <button
              type="button"
              onClick={handleRestartCamera}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition cursor-pointer shadow-xs"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Enable Camera</span>
            </button>
          </div>
        ) : (
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 min-h-[260px] flex items-center justify-center">
            <div id={SCANNER_REGION_ID} className="w-full min-h-[260px]" />
            {isStartingCamera && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 text-slate-200 text-xs pointer-events-none">
                <QrCode className="w-6 h-6 text-emerald-400 animate-pulse" />
                <span>Starting rear camera...</span>
              </div>
            )}
          </div>
        )}

        {/* Manual Lookup Form */}
        <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-100 space-y-2">
          <label
            htmlFor="manual-qr-machine-id"
            className="block text-xs font-bold text-slate-700 uppercase tracking-wider"
          >
            Or Enter Machine ID / QR Code
          </label>
          <div className="flex gap-2">
            <input
              id="manual-qr-machine-id"
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="e.g. SNL-001 or https://.../scan/SNL-001"
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition cursor-pointer shrink-0 shadow-xs"
            >
              <Search className="w-4 h-4" />
              <span>Open</span>
            </button>
          </div>
        </form>
      </div>

      {/* Card 2: Quick Machine Lookup / Matching Machines */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">Quick Machine Lookup</h2>
            <p className="text-xs text-slate-500">
              {manualInput.trim()
                ? `Matching machines for "${manualInput.trim()}"`
                : 'Select a machine below or type above to filter by ID, name, location, zone, or unit'}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-700">
            {matchingMachines.length} shown
          </span>
        </div>

        {matchingMachines.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            No matching machines found for your search.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {matchingMachines.map((m) => {
              const displayName = m.name || m.model || m.typeName || m.type || 'Plant Asset';
              const displayLoc = m.currentLine || m.area || m.stationNo || m.department || 'Floor';
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => void navigateToTarget(m.id)}
                  className="text-left p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-indigo-50/50 hover:border-indigo-300 transition cursor-pointer flex items-center justify-between gap-3 group"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-extrabold text-slate-900 truncate">
                        {m.id}
                      </span>
                      {m.unit && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold shrink-0">
                          {m.unit}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-slate-700 truncate">
                      {displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 text-indigo-500 shrink-0" />
                      <span className="truncate">
                        {displayLoc}
                        {m.zone ? ` • ${m.zone}` : ''}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 shrink-0" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      <CommonComplaintQrModal
        isOpen={isComplaintQrOpen}
        onClose={() => setIsComplaintQrOpen(false)}
      />
    </div>
  );
}
