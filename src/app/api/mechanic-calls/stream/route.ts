import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { getPendingCallForUser } from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/mechanic-calls/stream
 * Real-time Server-Sent Events (SSE) push channel for instant breakdown call delivery.
 * Works cleanly on both local Next.js and Vercel Serverless (auto-reconnects every ~24s).
 */
export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const sessionUser = db.sessionUser;

    const encoder = new TextEncoder();
    let closed = false;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            closed = true;
          }
        };

        const startedAt = Date.now();
        const maxDurationMs = 24000;
        let lastDispatchedAttemptId = '';
        let lastActiveKey = '';

        send('connected', { ok: true, serverTime: new Date().toISOString() });

        const tick = async () => {
          while (!closed && Date.now() - startedAt < maxDurationMs) {
            if (req.signal.aborted) {
              closed = true;
              break;
            }
            try {
              const state = await getPendingCallForUser(db, sessionUser);
              const activeKey = state.activeLoopTicketIds.slice().sort().join(',');

              if (state.dueCall && state.dueCall.attemptId !== lastDispatchedAttemptId) {
                lastDispatchedAttemptId = state.dueCall.attemptId;
                send('incoming_call', state.dueCall);
              }

              if (activeKey !== lastActiveKey) {
                lastActiveKey = activeKey;
                send('active_loops', {
                  activeLoopTicketIds: state.activeLoopTicketIds,
                  activeCallIds: state.activeCallIds,
                  serverTime: state.serverTime,
                });
              } else {
                send('ping', { t: Date.now() });
              }
            } catch (err) {
              send('error', { message: (err as Error)?.message || 'stream poll error' });
            }

            await new Promise((resolve) => setTimeout(resolve, 2500));
          }

          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {}
          }
        };

        tick().catch(() => {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {}
          }
        });
      },
      cancel() {
        closed = true;
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: 'Unable to open call alert stream' }, { status: 500 });
  }
}
