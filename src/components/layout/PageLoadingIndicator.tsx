'use client';

import React from 'react';
import { GearTrackLogo } from './GearTrackLogo';

export type LoadingMarkSize = 'sm' | 'md' | 'lg' | 'xl';

const CONTAINER_CLASSES: Record<LoadingMarkSize, string> = {
  sm: 'w-[34px] h-[34px] rounded-xl',
  md: 'w-[48px] h-[48px] rounded-2xl',
  lg: 'w-[64px] h-[64px] rounded-2xl',
  xl: 'w-[116px] h-[116px] rounded-3xl',
};

const LOGO_SIZES: Record<LoadingMarkSize, number> = {
  sm: 26,
  md: 36,
  lg: 48,
  xl: 82,
};

export function LoadingWaveMark({
  size = 'md',
  label,
}: {
  size?: LoadingMarkSize;
  label?: string;
}) {
  return (
    <div className="inline-flex flex-col items-center justify-center gap-3" role="status" aria-live="polite">
      <div
        className={`loading-wave-cube relative flex items-center justify-center bg-white border border-slate-200/90 shadow-sm ${CONTAINER_CLASSES[size]}`}
      >
        <GearTrackLogo size={LOGO_SIZES[size]} spinning />
      </div>
      {label && (
        <span className="text-xs font-semibold text-slate-500 font-mono">
          {label}
        </span>
      )}
    </div>
  );
}

export function LoadingWaveIcon() {
  return <GearTrackLogo size={22} spinning className="shrink-0" />;
}

export function PageLoadingIndicator() {
  return (
    <div className="flex min-h-[70dvh] w-full items-center justify-center p-6">
      <LoadingWaveMark size="xl" />
    </div>
  );
}
