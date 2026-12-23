import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import {
  recordMechanicCallEvent,
  type MechanicCallEventInput,
} from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mechanic-calls/events
 * Records RING_STARTED, ANSWERED, and ENDED events from Android APK or Web UI.
 * Computes exact attendSeconds, listenSeconds, and schedules the next 5-minute retry.
 */
export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const body = (await req.json()) as Partial<MechanicCallEventInput>;
    if (!body?.callId || !body?.attemptId || !body?.event) {
      return NextResponse.json(
        { success: false, error: 'callId, attemptId, and event are required' },
        { status: 400 }
      );
    }

    if (!['RING_STARTED', 'ANSWERED', 'ENDED'].includes(body.event)) {
      return NextResponse.json(
        { success: false, error: 'Unsupported event type' },
        { status: 400 }
      );
    }

    const updated = await recordMechanicCallEvent(db, db.sessionUser, {
      callId: String(body.callId),
      attemptId: String(body.attemptId),
      attemptNumber: typeof body.attemptNumber === 'number' ? body.attemptNumber : undefined,
      event: body.event,
      outcome: body.outcome,
      attendSeconds: body.attendSeconds,
      listenSeconds: body.listenSeconds,
      clientPlatform: body.clientPlatform,
      timestamp: body.timestamp,
    });

    if (!updated) {
      return NextResponse.json(
        { success: false, error: 'Call record not found or not assigned to current user' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      call: {
        id: updated.id,
        ticketId: updated.ticketId,
        loopStatus: updated.loopStatus,
        nextCallAt: updated.nextCallAt,
        totalAttempts: updated.totalAttempts,
        answeredAttempts: updated.answeredAttempts,
        missedAttempts: updated.missedAttempts,
        declinedAttempts: updated.declinedAttempts,
        firstAttendSeconds: updated.firstAttendSeconds,
        totalListenSeconds: updated.totalListenSeconds,
      },
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    console.error('[API mechanic-calls/events] error:', err);
    return NextResponse.json({ success: false, error: 'Failed to record call event' }, { status: 500 });
  }
}
