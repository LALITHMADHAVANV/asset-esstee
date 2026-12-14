'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ShieldAlert, ArrowLeft } from 'lucide-react';

function WorkspaceNotFoundContent() {
  const searchParams = useSearchParams();
  const slug = searchParams.get('slug') || searchParams.get('company') || '';

  return (
    <div className="workspace-unavailable min-h-screen bg-slate-100 text-slate-800 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-3xl p-8 sm:p-10 shadow-2xl text-center space-y-6">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
          <ShieldAlert className="w-9 h-9" />
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Workspace Not Found
          </h1>
          <p className="text-sm text-slate-500 leading-relaxed max-w-sm mx-auto">
            {slug ? (
              <>
                The organization workspace{' '}
                <span className="font-mono text-rose-600 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                  /{slug}
                </span>{' '}
                does not exist or has been deactivated in the central registry.
              </>
            ) : (
              'The requested organization workspace does not exist or has been deactivated.'
            )}
          </p>
        </div>

        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-left space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-800 uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>Workspace Notice</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Please sign in with your work email or assigned username to be directed to your company workspace.
          </p>
        </div>

        <div className="pt-2">
          <Link
            href="/login"
            className="flex items-center justify-center gap-2 w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition duration-150 shadow-xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Sign In</span>
          </Link>
        </div>

        <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-200">
          Plant Command &bull; Central Registry Guard
        </div>
      </div>
    </div>
  );
}

export default function WorkspaceNotFoundPage() {
  return (
    <Suspense fallback={<div className="workspace-unavailable min-h-screen bg-slate-100" />}>
      <WorkspaceNotFoundContent />
    </Suspense>
  );
}
