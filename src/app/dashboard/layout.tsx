'use client';

import React from 'react';
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader';
import { Sidebar } from '@/components/layout/Sidebar';
import { RouteGuard } from '@/components/layout/RouteGuard';
import { useNav } from '@/context/NavContext';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isNavHidden } = useNav();

  return (
    <div className="workspace-shell min-h-screen bg-slate-100 text-slate-800 flex flex-col md:flex-row antialiased selection:bg-emerald-600 selection:text-white">
      <a href="#main-content" className="skip-navigation">Skip to content</a>
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        <RouteGuard>
          <WorkspaceHeader />
          <main
            id="main-content"
            className={`flex-grow w-full mx-auto px-3 sm:px-5 pt-1.5 pb-6 space-y-4 transition-all duration-200 pb-safe ${
              isNavHidden ? 'max-w-none' : 'max-w-7xl'
            }`}
          >
            {children}
          </main>
        </RouteGuard>
        <footer className="bg-white border-t border-slate-200 text-slate-400 text-xs pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center no-print mt-auto">
          <p>GEAR TRACK &bull; Garment Factory Maintenance &amp; Asset Management Suite</p>
        </footer>
      </div>
    </div>
  );
}
