import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { createTestMechanicCall } from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mechanic-calls/test
 * Triggers a one-shot test voice call to verify a mechanic's APK incoming call screen & TTS.
 */
export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const targetMechanic = String(body?.mechanic || db.sessionUser.name || '').trim();
    if (!targetMechanic) {
      return NextResponse.json({ success: false, error: 'Target mechanic is required' }, { status: 400 });
    }

    const role = String(db.sessionUser.role || '').toUpperCase();
    const canCallOthers = [
      'ADMIN',
      'ASSET_MANAGER',
      'HEAD_MECHANIC_MANAGER',
      'SENIOR_MECHANIC',
      'SENIOR_ELECTRICIAN',
      'CEO',
    ].includes(role);

    const assignee = canCallOthers ? targetMechanic : db.sessionUser.name;
    const call = await createTestMechanicCall(db, assignee, db.sessionUser.name || 'Administrator');

    return NextResponse.json({
      success: true,
      message: `Test voice call queued for ${call.assigneeName}`,
      call: {
        id: call.id,
        ticketId: call.ticketId,
        assigneeName: call.assigneeName,
        voiceScript: call.voiceScript,
      },
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || 'Failed to trigger test call' },
      { status: 400 }
    );
  }
}
