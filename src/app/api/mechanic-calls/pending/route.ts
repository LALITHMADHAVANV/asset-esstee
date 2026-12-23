import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { getPendingCallForUser } from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/mechanic-calls/pending
 * Polled by the Android Foreground Service (and web fallback) to detect newly
 * assigned breakdown calls and 5-minute repeat calls.
 */
export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const result = await getPendingCallForUser(db, db.sessionUser);
    return NextResponse.json({
      success: true,
      ...result,
      pollIntervalMs: 4000,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    console.error('[API mechanic-calls/pending] error:', err);
    return NextResponse.json({ success: false, error: 'Failed to check pending mechanic calls' }, { status: 500 });
  }
}
