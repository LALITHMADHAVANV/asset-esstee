'use client';

import React, { useRef, useState } from 'react';
import { Eraser, PenTool, ShieldCheck, Type } from 'lucide-react';

export interface SignatureCaptureValue {
  signatureType: 'DRAWN' | 'TYPED' | 'VERIFIED_STAMP';
  signatureText: string;
  signatureImageData?: string;
}

interface DigitalSignaturePadProps {
  signerName: string;
  value: SignatureCaptureValue;
  onChange: (next: SignatureCaptureValue) => void;
}

export function DigitalSignaturePad({
  signerName,
  value,
  onChange,
}: DigitalSignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const [mode, setMode] = useState<'DRAWN' | 'TYPED'>(
    value.signatureType === 'DRAWN' ? 'DRAWN' : 'TYPED'
  );

  const exportCanvasData = () => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    try {
      return canvas.toDataURL('image/png');
    } catch {
      return undefined;
    }
  };

  const getPointerCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = getPointerCoords(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    isDrawingRef.current = true;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { x, y } = getPointerCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const finishStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const png = exportCanvasData();
    if (png) {
      onChange({
        signatureType: 'DRAWN',
        signatureText: value.signatureText || signerName,
        signatureImageData: png,
      });
    }
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    onChange({
      signatureType: 'TYPED',
      signatureText: value.signatureText || signerName,
      signatureImageData: undefined,
    });
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold text-indigo-950 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Officer Digital Signature *</span>
        </span>
        <div className="inline-flex rounded-lg bg-white border border-indigo-200 p-0.5 text-[10px] font-bold">
          <button
            type="button"
            onClick={() => {
              setMode('TYPED');
              onChange({
                signatureType: 'TYPED',
                signatureText: value.signatureText || signerName,
                signatureImageData: undefined,
              });
            }}
            className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
              mode === 'TYPED'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Type className="w-3 h-3" />
            <span>Type</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('DRAWN')}
            className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
              mode === 'DRAWN'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <PenTool className="w-3 h-3" />
            <span>Draw</span>
          </button>
        </div>
      </div>

      {mode === 'DRAWN' ? (
        <div className="space-y-1.5">
          <canvas
            ref={canvasRef}
            width={420}
            height={110}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerLeave={finishStroke}
            className="w-full h-[90px] bg-white border border-dashed border-indigo-300 rounded-lg touch-none cursor-crosshair"
          />
          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span>Sign above with mouse, touch, or stylus</span>
            <button
              type="button"
              onClick={handleClearCanvas}
              className="inline-flex items-center gap-1 font-bold text-rose-600 hover:underline cursor-pointer"
            >
              <Eraser className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <input
            type="text"
            value={value.signatureText}
            onChange={(e) =>
              onChange({
                signatureType: 'TYPED',
                signatureText: e.target.value,
                signatureImageData: undefined,
              })
            }
            placeholder="Officer signature name"
            className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
          />
          <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2 text-center">
            <span className="font-serif italic text-lg font-bold text-slate-800 tracking-wide">
              {value.signatureText || signerName}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
