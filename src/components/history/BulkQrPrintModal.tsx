'use client';

import { ASSET_CATEGORIES } from '@/lib/machineCatalog';
import type { AssetCategory } from '@/types/cmms';
import { AssetSortOrder, compareNaturalText, sortAssetsNaturally } from '@/lib/assetSort';

import { textValue } from '@/lib/textValue';

import { assetScanUrl } from '@/lib/scanUrl';

import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  QrCode,
  X,
  CheckSquare,
  Square,
  Copy,
  Check,
  Grid3X3,
  Grid2X2,
  Search,
  Hash,
  SlidersHorizontal,
  LayoutGrid,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

export interface BulkQrAsset {
  category?: AssetCategory;
  id: string;
  mcNo?: string;
  serialNo?: string;
  serialNumber?: string;
  name: string;
  brand?: string;
  model?: string;
  type?: string;
  typeName?: string;
  unit?: string;
  currentLine?: string;
  location?: string;
  company?: string;
  status?: string;
  sNo?: number;
}

interface BulkQrPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  assets: BulkQrAsset[];
  companyName?: string;
}

export function BulkQrPrintModal({
  isOpen,
  onClose,
  assets,
  companyName: propCompanyName,
}: BulkQrPrintModalProps) {
  // Client mount flag for ReactDOM.createPortal
  const [mounted, setMounted] = useState<boolean>(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Origin URL for QR codes
  const [origin, setOrigin] = useState('');
  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  // Determine active company
  const effectiveCompanyName = useMemo(() => {
    if (propCompanyName) return propCompanyName;
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('cmms_company_name');
      if (stored) return stored;
      const tenant = localStorage.getItem('cmms_active_tenant');
      if (tenant) return tenant.charAt(0).toUpperCase() + tenant.slice(1);
    }
    const sample = assets.find((a) => a.company);
    return sample?.company || 'Factory Asset Management';
  }, [propCompanyName, assets]);

  // Selection mode: 'COUNT' (chosen number) | 'RANGE' (asset ID range) | 'CUSTOM' (checkboxes)
  const [selectionMode, setSelectionMode] = useState<'COUNT' | 'RANGE' | 'CUSTOM'>('COUNT');

  // Natural ordering (1, 2, 3, ..., 10) by Asset ID or Serial No
  const [sortOrder, setSortOrder] = useState<AssetSortOrder>('ASSET_ID');

  // Chosen number input
  const [chosenCount, setChosenCount] = useState<number>(() => {
    return assets.length > 0 ? Math.min(assets.length, 34) : 10;
  });

  // Range inputs (null until user edits, so defaults track the sorted filteredPool)
  const [rangeStartId, setRangeStartId] = useState<string | null>(null);
  const [rangeEndId, setRangeEndId] = useState<string | null>(null);

  // Filters
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [lineFilter, setLineFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Selected asset IDs (for custom checkbox selection)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Sticker format mode:
  // 'QR_ONLY' (Default: Centered QR code with Machine ID beneath it, clean sticker)
  // 'PURE_QR' (100% QR code only, zero text)
  // 'QR_WITH_DETAILS' (QR code + brand, model, line)
  const [stickerFormat, setStickerFormat] = useState<'QR_ONLY' | 'PURE_QR' | 'QR_WITH_DETAILS'>('QR_ONLY');

  // Grid columns for printable layout: 3-COL (Standard A4), 4-COL (Compact mini), 2-COL (Large)
  const [gridColumns, setGridColumns] = useState<'2-COL' | '3-COL' | '4-COL'>('3-COL');

  // Copied feedback
  const [copied, setCopied] = useState<boolean>(false);

  // Print isolation: activate body class before printing
  useEffect(() => {
    if (!isOpen) return;

    const handleBeforePrint = () => {
      document.body.classList.add('printing-bulk-qr-active');
    };
    const handleAfterPrint = () => {
      document.body.classList.remove('printing-bulk-qr-active');
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      document.body.classList.remove('printing-bulk-qr-active');
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [isOpen]);

  // Extract unique lines for filter
  const availableLines = useMemo(() => {
    const lines = new Set<string>();
    assets.forEach((a) => {
      const line = a.currentLine || (a.location?.includes('Line') ? a.location : '') || (a.unit?.includes('Line') ? a.unit : '');
      if (line) lines.add(line);
    });
    return Array.from(lines).sort(compareNaturalText);
  }, [assets]);

  // Sort assets in natural numeric order (1, 2, 3, ..., 10) before filtering
  const sortedAssets = useMemo(() => {
    return sortAssetsNaturally(assets, sortOrder);
  }, [assets, sortOrder]);

  // Filter pool based on category, line, and search query (preserving sorted order)
  const filteredPool = useMemo(() => {
    return sortedAssets.filter((a) => {
      const category = a.category === 'TABLE' || a.category === 'CHAIR' ? 'FURNITURE'
        : a.category === 'LIGHT' || a.category === 'FAN' ? 'UTILITY' : a.category || 'MACHINE';
      if (categoryFilter !== 'ALL' && category !== categoryFilter) return false;
      if (lineFilter !== 'ALL') {
        const line = a.currentLine || a.location || a.unit || '';
        if (!line.toLowerCase().includes(lineFilter.toLowerCase())) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const idMatch = textValue(a.id)?.toLowerCase().includes(q);
        const mcNoMatch = textValue(a.mcNo)?.toLowerCase().includes(q);
        const serialMatch = textValue(a.serialNo)?.toLowerCase().includes(q) || textValue(a.serialNumber)?.toLowerCase().includes(q);
        const nameMatch = textValue(a.name)?.toLowerCase().includes(q);
        const brandMatch = textValue(a.brand)?.toLowerCase().includes(q);
        const modelMatch = textValue(a.model)?.toLowerCase().includes(q);
        if (!idMatch && !mcNoMatch && !serialMatch && !nameMatch && !brandMatch && !modelMatch) return false;
      }

      return true;
    });
  }, [sortedAssets, categoryFilter, lineFilter, searchQuery]);

  // Sync limits when filtered pool changes
  useEffect(() => {
    if (filteredPool.length > 0 && chosenCount > filteredPool.length) {
      setChosenCount(filteredPool.length);
    }
  }, [filteredPool.length, chosenCount]);

  const effectiveRangeStartId = rangeStartId ?? (filteredPool[0]?.id || '');
  const effectiveRangeEndId =
    rangeEndId ?? (filteredPool[Math.min(filteredPool.length, 34) - 1]?.id || filteredPool[0]?.id || '');

  // Determine final items to print
  const itemsToPrint = useMemo(() => {
    if (selectionMode === 'COUNT') {
      const count = Math.max(1, Math.min(chosenCount || 1, filteredPool.length));
      return filteredPool.slice(0, count);
    }

    if (selectionMode === 'RANGE') {
      const firstIdx = filteredPool.findIndex((asset) => asset.id.toLowerCase() === effectiveRangeStartId.trim().toLowerCase());
      const lastIdx = filteredPool.findIndex((asset) => asset.id.toLowerCase() === effectiveRangeEndId.trim().toLowerCase());
      if (firstIdx < 0 || lastIdx < 0) return [];
      return filteredPool.slice(Math.min(firstIdx, lastIdx), Math.max(firstIdx, lastIdx) + 1);
    }

    // CUSTOM mode
    return filteredPool.filter((a) => selectedIds.has(a.id));
  }, [selectionMode, chosenCount, effectiveRangeStartId, effectiveRangeEndId, filteredPool, selectedIds]);

  const previewAssets = selectionMode === 'CUSTOM' ? filteredPool : itemsToPrint;

  if (!isOpen) return null;

  // Toggle individual asset in CUSTOM mode
  const toggleSelectAsset = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const selectAllPool = () => {
    const next = new Set<string>();
    filteredPool.forEach((a) => next.add(a.id));
    setSelectedIds(next);
  };

  const clearAllPool = () => {
    setSelectedIds(new Set());
  };

  // Trigger print with guaranteed print isolation
  const handlePrint = () => {
    document.body.classList.add('printing-bulk-qr-active');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-bulk-qr-active');
    }, 1000);
  };

  // Copy scan URLs
  const handleCopyUrls = () => {
    if (typeof window === 'undefined') return;
    const urls = itemsToPrint
      .map((item) => `${assetScanUrl(origin, item.id)}`)
      .join('\n');
    navigator.clipboard?.writeText(urls);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Render individual sticker based on selected format
  const renderSticker = (asset: BulkQrAsset, idx: number, isPrintPortal: boolean = false) => {
    const displayId = asset.id;
    const serialLabel = asset.serialNo || asset.serialNumber || '';
    const lineLabel = asset.currentLine || asset.location || asset.unit || '';
    const qrParams = new URLSearchParams({
      id: asset.id,
      category: asset.category || 'MACHINE',
      type: asset.type || '',
      typeName: asset.typeName || '',
      brand: asset.brand || '',
      model: asset.model || '',
      serialNo: serialLabel,
      station: asset.location || asset.unit || '',
      unit: asset.unit || '',
      company: asset.company || effectiveCompanyName,
    });
    const qrValue = `${assetScanUrl(origin, asset.id)}?${qrParams.toString()}`;

    // =========================================================================
    // 1. PURE QR CODE (NO TEXT AT ALL)
    // =========================================================================
    if (stickerFormat === 'PURE_QR') {
      return (
        <div
          key={asset.id}
          className="relative bg-white rounded-xl border-2 border-slate-900 p-2.5 sm:p-3 flex flex-col items-center justify-center text-center shadow-xs print-break-inside-avoid print:border-[1.5pt] print:border-black print:rounded-[2mm] print:p-[2mm] print:bg-white"
        >
          {!isPrintPortal && selectionMode === 'CUSTOM' && (
            <button
              type="button"
              aria-label={`${selectedIds.has(asset.id) ? 'Deselect' : 'Select'} asset ${asset.id}`}
              aria-pressed={selectedIds.has(asset.id)}
              onClick={() => toggleSelectAsset(asset.id)}
              className="absolute top-1.5 right-1.5 no-print p-1 rounded hover:bg-slate-100 text-indigo-600 cursor-pointer"
            >
              {selectedIds.has(asset.id)
                ? <CheckSquare className="w-4 h-4 fill-indigo-600 text-white" />
                : <Square className="w-4 h-4 text-slate-400" />}
            </button>
          )}

          {!isPrintPortal && (
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-slate-400 no-print">
              #{idx + 1}
            </span>
          )}

          <div className="p-1 bg-white flex items-center justify-center">
            <QRCodeSVG
              value={qrValue}
              size={120}
              level="H"
              bgColor="#ffffff"
              fgColor="#000000"
              className="w-24 h-24 sm:w-28 sm:h-28 print:w-[32mm] print:h-[32mm]"
            />
          </div>
        </div>
      );
    }

    // =========================================================================
    // 2. QR CODE ONLY (CLEAN: QR CODE + MACHINE ID & SERIAL NO BENEATH) - DEFAULT & RECOMMENDED
    // =========================================================================
    if (stickerFormat === 'QR_ONLY') {
      return (
        <div
          key={asset.id}
          className="relative bg-white rounded-xl border-2 border-slate-900 p-2.5 sm:p-3 flex flex-col items-center justify-center text-center shadow-xs print-break-inside-avoid print:border-[1.5pt] print:border-black print:rounded-[2mm] print:p-[2mm] print:bg-white text-slate-900"
        >
          {!isPrintPortal && selectionMode === 'CUSTOM' && (
            <button
              type="button"
              aria-label={`${selectedIds.has(asset.id) ? 'Deselect' : 'Select'} asset ${asset.id}`}
              aria-pressed={selectedIds.has(asset.id)}
              onClick={() => toggleSelectAsset(asset.id)}
              className="absolute top-1.5 right-1.5 no-print p-1 rounded hover:bg-slate-100 text-indigo-600 cursor-pointer"
            >
              {selectedIds.has(asset.id)
                ? <CheckSquare className="w-4 h-4 fill-indigo-600 text-white" />
                : <Square className="w-4 h-4 text-slate-400" />}
            </button>
          )}

          {!isPrintPortal && (
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-slate-400 no-print">
              #{idx + 1}
            </span>
          )}

          {/* QR Code */}
          <div className="p-1 bg-white flex items-center justify-center">
            <QRCodeSVG
              value={qrValue}
              size={110}
              level="H"
              bgColor="#ffffff"
              fgColor="#000000"
              className="w-22 h-22 sm:w-24 sm:h-24 print:w-[28mm] print:h-[28mm]"
            />
          </div>

          {/* Asset Identity */}
          <div className="mt-1.5 text-center w-full px-1">
            <div className="font-mono font-black text-xs sm:text-sm print:text-[9.5pt] text-slate-950 tracking-wider truncate">
              {displayId}
            </div>
            {serialLabel ? (
              <div className="text-[9px] print:text-[6.5pt] font-semibold text-slate-500 print:text-black truncate font-mono">
                {serialLabel}
              </div>
            ) : lineLabel ? (
              <div className="text-[9px] print:text-[6.5pt] font-semibold text-slate-500 print:text-black truncate">
                {lineLabel}
              </div>
            ) : null}
          </div>
        </div>
      );
    }

    // =========================================================================
    // 3. QR + ASSET DETAILS CARD
    // =========================================================================
    return (
      <div
        key={asset.id}
        className="relative bg-white rounded-xl border-2 border-slate-900 p-2.5 sm:p-3 flex flex-row items-center gap-3 shadow-xs print-break-inside-avoid print:border-[1.5pt] print:border-black print:rounded-[2.5mm] print:p-[2.5mm] print:gap-[2.5mm] print:bg-white text-slate-900"
      >
        {!isPrintPortal && selectionMode === 'CUSTOM' && (
          <button
            type="button"
            aria-label={`${selectedIds.has(asset.id) ? 'Deselect' : 'Select'} asset ${asset.id}`}
            aria-pressed={selectedIds.has(asset.id)}
            onClick={() => toggleSelectAsset(asset.id)}
            className="absolute top-1.5 right-1.5 no-print p-1 rounded hover:bg-slate-100 text-indigo-600 cursor-pointer"
          >
            {selectedIds.has(asset.id)
              ? <CheckSquare className="w-4 h-4 fill-indigo-600 text-white" />
              : <Square className="w-4 h-4 text-slate-400" />}
          </button>
        )}

        <div className="shrink-0 p-1 bg-white border border-slate-900 rounded-lg flex items-center justify-center print:border-black">
          <QRCodeSVG
            value={qrValue}
            size={80}
            level="H"
            bgColor="#ffffff"
            fgColor="#000000"
            className="w-16 h-16 sm:w-18 sm:h-18 print:w-[22mm] print:h-[22mm]"
          />
        </div>

        <div className="flex-1 min-w-0 flex flex-col justify-center text-left space-y-0.5 print:space-y-[0.5mm]">
          <div className="text-[7.5px] print:text-[5.5pt] font-extrabold uppercase tracking-wider text-slate-400 print:text-black">
            {asset.company || effectiveCompanyName}
          </div>
          <div className="font-mono font-black text-xs sm:text-sm print:text-[9pt] text-slate-950 tracking-tight truncate leading-tight">
            {displayId}
          </div>
          <div className="text-[9.5px] print:text-[6.5pt] font-bold text-slate-800 truncate">
            {asset.brand || 'Equipment'} {asset.model && asset.model !== '-' ? `• ${asset.model}` : ''}
          </div>
          {serialLabel ? (
            <div className="text-[8.5px] print:text-[6pt] font-semibold text-indigo-700 print:text-black truncate font-mono">
              {serialLabel}
            </div>
          ) : lineLabel ? (
            <div className="text-[8.5px] print:text-[6pt] font-semibold text-indigo-700 print:text-black truncate">
              {lineLabel}
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Dynamic CSS rule to guarantee 100% print isolation */}
      <style>{`
        @media print {
          body > *:not(#bulk-qr-print-portal) {
            display: none !important;
            visibility: hidden !important;
          }
          #bulk-qr-print-portal {
            display: block !important;
            visibility: visible !important;
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            z-index: 99999999 !important;
          }
          #bulk-qr-print-portal * {
            visibility: visible !important;
          }
          @page {
            size: auto;
            margin: 6mm;
          }
        }
      `}</style>

      {/* ===================================================================== */}
      {/* 1. ON-SCREEN MODAL (Hidden during print) */}
      {/* ===================================================================== */}
      <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto no-print">
        <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[96vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto">
          
          {/* Top Bar */}
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-900/50 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-inner">
                <QrCode className="w-5 h-5 text-indigo-300" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-extrabold text-sm sm:text-base text-white tracking-tight">
                    Print QR Codes Only
                  </h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 uppercase tracking-wider">
                    {effectiveCompanyName}
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Select chosen number of machines to print pure scannable QR sticker tags
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-center">
              <button
                type="button"
                onClick={handlePrint}
                disabled={itemsToPrint.length === 0}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 disabled:bg-slate-700 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer shadow-lg shadow-indigo-600/30"
              >
                <Printer className="w-4 h-4" />
                <span>Print {itemsToPrint.length} QR Codes Now</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer"
                title="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Interactive Controls Bar */}
          <div className="bg-slate-50 border-b border-slate-200 p-3 sm:p-4 space-y-3 shrink-0">
            
            {/* Row 1: Mode Switcher + Number Inputs */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              
              {/* Mode Tabs */}
              <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-xl text-xs font-semibold text-slate-600">
                <button
                  type="button"
                  onClick={() => setSelectionMode('COUNT')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                    selectionMode === 'COUNT'
                      ? 'bg-white text-indigo-700 shadow-xs font-bold'
                      : 'hover:text-slate-900'
                  }`}
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>By Chosen Number</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectionMode('RANGE')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                    selectionMode === 'RANGE'
                      ? 'bg-white text-indigo-700 shadow-xs font-bold'
                      : 'hover:text-slate-900'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>By Number Range</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectionMode('CUSTOM')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                    selectionMode === 'CUSTOM'
                      ? 'bg-white text-indigo-700 shadow-xs font-bold'
                      : 'hover:text-slate-900'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>Custom Selection</span>
                </button>
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                Asset Category
                <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                  <option value="ALL">All Categories</option>
                  {ASSET_CATEGORIES.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>

              {/* Number Selection Details */}
              {selectionMode === 'COUNT' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                    Number of QR Codes:
                  </span>
                  
                  <div className="inline-flex items-center rounded-xl border border-slate-300 bg-white shadow-2xs overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setChosenCount(Math.max(1, chosenCount - 1))}
                      className="px-2.5 py-1 text-slate-600 hover:bg-slate-100 font-bold text-sm cursor-pointer border-r border-slate-200"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={filteredPool.length || 1}
                      value={chosenCount}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        if (!isNaN(val)) setChosenCount(Math.max(1, Math.min(val, filteredPool.length)));
                      }}
                      className="w-16 py-1 text-center font-mono font-bold text-xs text-indigo-700 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setChosenCount(Math.min(filteredPool.length, chosenCount + 1))}
                      className="px-2.5 py-1 text-slate-600 hover:bg-slate-100 font-bold text-sm cursor-pointer border-l border-slate-200"
                    >
                      +
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    {[5, 10, 20, 34, 43, 77].filter((n) => n <= filteredPool.length || n === 34).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setChosenCount(Math.min(n, filteredPool.length))}
                        className={`px-2 py-1 text-[11px] font-bold rounded-lg border transition cursor-pointer ${
                          chosenCount === n
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setChosenCount(filteredPool.length)}
                      className={`px-2 py-1 text-[11px] font-bold rounded-lg border transition cursor-pointer ${
                        chosenCount === filteredPool.length
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      All ({filteredPool.length})
                    </button>
                  </div>
                </div>
              )}

              {selectionMode === 'RANGE' && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-700">From Asset ID</span>
                  <input
                    type="text"
                    list="bulk-qr-asset-ids"
                    value={effectiveRangeStartId}
                    onChange={(e) => setRangeStartId(e.target.value)}
                    placeholder="Start asset ID"
                    className="w-36 h-8 px-2 text-center font-mono font-bold bg-white border border-slate-300 rounded-lg text-indigo-700 shadow-2xs outline-none"
                  />
                  <span className="font-bold text-slate-700">to Asset ID</span>
                  <input
                    type="text"
                    list="bulk-qr-asset-ids"
                    value={effectiveRangeEndId}
                    onChange={(e) => setRangeEndId(e.target.value)}
                    placeholder="End asset ID"
                    className="w-36 h-8 px-2 text-center font-mono font-bold bg-white border border-slate-300 rounded-lg text-indigo-700 shadow-2xs outline-none"
                  />
                  <datalist id="bulk-qr-asset-ids">
                    {filteredPool.map((asset) => <option key={asset.id} value={asset.id} />)}
                  </datalist>
                  <span className="text-slate-500 font-semibold">
                    ({itemsToPrint.length} assets)
                  </span>
                </div>
              )}

              {selectionMode === 'CUSTOM' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllPool}
                    className="px-2.5 py-1 text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg transition cursor-pointer shadow-2xs flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Select All ({filteredPool.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearAllPool}
                    className="px-2.5 py-1 text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg transition cursor-pointer shadow-2xs flex items-center gap-1"
                  >
                    <Square className="w-3.5 h-3.5 text-slate-400" />
                    <span>Clear</span>
                  </button>
                </div>
              )}

            </div>

            {/* Row 2: Sticker Format Selector + Density + Line Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200/80">
              
              {/* Left: Sticker Format Pill Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex items-center">
                  <Search className="absolute left-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search assets…"
                    aria-label="Search assets by ID, machine number, serial number, name, brand, or model"
                    className="h-8 w-44 pl-8 pr-3 text-[11px] bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </label>
                <span className="text-[11px] font-bold text-slate-700">Print Format:</span>
                
                <div className="inline-flex items-center p-0.5 bg-slate-200 rounded-lg text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setStickerFormat('QR_ONLY')}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      stickerFormat === 'QR_ONLY'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    QR + Asset + Serial
                  </button>

                  <button
                    type="button"
                    onClick={() => setStickerFormat('PURE_QR')}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      stickerFormat === 'PURE_QR'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    Pure QR (No Text)
                  </button>

                  <button
                    type="button"
                    onClick={() => setStickerFormat('QR_WITH_DETAILS')}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      stickerFormat === 'QR_WITH_DETAILS'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    QR + Asset Tag
                  </button>
                </div>

                {/* Order Selector */}
                <label className="flex items-center gap-1 ml-1">
                  <span className="text-[11px] font-bold text-slate-600">Order:</span>
                  <select
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value as AssetSortOrder)}
                    aria-label="Sort QR codes order"
                    className="h-7 px-2 text-[11px] font-bold bg-white border border-slate-300 rounded-lg text-slate-800 shadow-2xs focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                  >
                    <option value="ASSET_ID">Asset ID (1, 2, 3…)</option>
                    <option value="SERIAL_NO">Serial No (1, 2, 3…)</option>
                  </select>
                </label>

                {/* Line Filter */}
                {availableLines.length > 0 && (
                  <div className="flex items-center gap-1 ml-2">
                    <span className="text-[11px] font-bold text-slate-600">Line:</span>
                    <select
                      value={lineFilter}
                      onChange={(e) => setLineFilter(e.target.value)}
                      className="h-7 px-2 text-[11px] font-bold bg-white border border-slate-300 rounded-lg text-slate-800 shadow-2xs focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                    >
                      <option value="ALL">All Lines ({assets.length})</option>
                      {availableLines.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Right: Layout Density (Columns) + Copy URLs */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-300 shadow-2xs text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setGridColumns('3-COL')}
                    className={`px-2 py-1 rounded flex items-center gap-1 transition cursor-pointer ${
                      gridColumns === '3-COL' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600'
                    }`}
                    title="3 columns (Standard A4 sheet)"
                  >
                    <Grid3X3 className="w-3 h-3" />
                    <span>3 Col</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGridColumns('4-COL')}
                    className={`px-2 py-1 rounded flex items-center gap-1 transition cursor-pointer ${
                      gridColumns === '4-COL' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600'
                    }`}
                    title="4 columns (Compact mini QR)"
                  >
                    <LayoutGrid className="w-3 h-3" />
                    <span>4 Col</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGridColumns('2-COL')}
                    className={`px-2 py-1 rounded flex items-center gap-1 transition cursor-pointer ${
                      gridColumns === '2-COL' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600'
                    }`}
                    title="2 columns (Large QR)"
                  >
                    <Grid2X2 className="w-3 h-3" />
                    <span>2 Col</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyUrls}
                  className="h-7 px-2.5 text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg transition cursor-pointer shadow-2xs flex items-center gap-1"
                  title="Copy all QR URLs to clipboard"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-500" />}
                  <span>{copied ? 'Copied' : 'Copy Links'}</span>
                </button>
              </div>

            </div>

          </div>

          {/* Interactive Screen Preview */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/70">
            <div className="mb-3 flex items-center justify-between text-xs text-slate-600 bg-white p-2.5 rounded-xl border border-slate-200">
              <span className="font-bold">
                Previewing <span className="text-indigo-600 font-extrabold">{itemsToPrint.length}</span> QR codes (Page details will be 100% hidden when printing)
              </span>
              <span className="text-slate-400">
                Format: {stickerFormat === 'QR_ONLY' ? 'QR + Asset + Serial' : stickerFormat === 'PURE_QR' ? 'Pure QR Only' : 'QR + Details'}
              </span>
            </div>

            {itemsToPrint.length === 0 && (
              <div className="p-12 text-center text-slate-400 bg-white rounded-3xl border border-dashed border-slate-300">
                <QrCode className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-bold text-slate-700">No assets selected</p>
                <p className="text-xs text-slate-400 mt-1">Adjust your chosen number or filters above.</p>
              </div>
            )}

            <div
              className={`grid gap-3 ${
                gridColumns === '2-COL'
                  ? 'grid-cols-2'
                  : gridColumns === '4-COL'
                  ? 'grid-cols-4'
                  : 'grid-cols-3'
              }`}
            >
              {previewAssets.map((asset, idx) => renderSticker(asset, idx, false))}
            </div>
          </div>

          {/* Modal Footer */}
          <div className="bg-white border-t border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between shrink-0">
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Clean QR Print Ready • Only QR codes will print</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={itemsToPrint.length === 0}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 disabled:bg-slate-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer shadow-md shadow-indigo-600/30"
              >
                <Printer className="w-4 h-4" />
                <span>Print {itemsToPrint.length} QR Codes</span>
              </button>
            </div>
          </div>

        </div>
      </div>

      {/* ===================================================================== */}
      {/* 2. DEDICATED PRINT PORTAL (Active during print, mounted into document.body) */}
      {/* ===================================================================== */}
      {mounted && typeof document !== 'undefined' && createPortal(
        <div id="bulk-qr-print-portal">
          <div
            className={`grid gap-[3mm] p-[3mm] bg-white ${
              gridColumns === '2-COL'
                ? 'grid-cols-2'
                : gridColumns === '4-COL'
                ? 'grid-cols-4'
                : 'grid-cols-3'
            }`}
          >
            {itemsToPrint.map((asset, idx) => renderSticker(asset, idx, true))}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
