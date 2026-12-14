'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { LoadingWaveMark } from './PageLoadingIndicator';

export function AppDataLoadingSkeleton() {
  return (
    <div className="min-h-screen w-full bg-slate-100 text-slate-800 flex items-center justify-center p-6">
      <LoadingWaveMark size="xl" />
    </div>
  );
}

export function AppDataLoading({ children }: { children: React.ReactNode }) {
  const { isLoading } = useAuth();
  const pathname = usePathname() || '';

  const isDashboardRoute =
    pathname === '/dashboard' ||
    pathname.startsWith('/dashboard/') ||
    /^\/[^/]+\/dashboard(?:\/|$)/.test(pathname) ||
    /^\/[^/]+\/assigned-repair(?:\/|$)/.test(pathname);

  if (isLoading && isDashboardRoute) {
    return <AppDataLoadingSkeleton />;
  }

  return <>{children}</>;
}
