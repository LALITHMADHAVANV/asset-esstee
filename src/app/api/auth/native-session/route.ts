import { NextResponse } from 'next/server';
import { extractSessionToken, verifySessionToken } from '@/lib/auth';
import { getDatabase, TenantError } from '@/lib/mongodb';

export const dynamic = 'force-dynamic';

/**
 * GET /api/auth/native-session
 * Returns the authenticated user's session token and company metadata so the
 * Android Capacitor Foreground Service can poll /api/mechanic-calls/pending
 * while the app is backgrounded or the device screen is locked.
 */
export async function GET(req: Request) {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }
    const session = verifySessionToken(token);
    if (!session || !session.companySlug) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    return NextResponse.json({
      authenticated: true,
      token,
      companySlug: db.tenant,
      companyName: db.companyName,
      user: {
        uid: db.sessionUser.uid,
        name: db.sessionUser.name,
        email: db.sessionUser.email,
        role: db.sessionUser.role,
      },
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ authenticated: false, error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ authenticated: false, error: 'Unable to fetch native session' }, { status: 500 });
  }
}
