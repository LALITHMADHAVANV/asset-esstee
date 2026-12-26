import { NextResponse } from 'next/server';
import {
  extractSessionToken,
  verifySessionToken,
  createSessionToken,
  sanitizeUserProfile,
  SESSION_COOKIE_NAME,
  ACTIVE_COMPANY_COOKIE,
  getSessionCookieOptions,
} from '@/lib/auth';
import { ObjectId } from 'mongodb';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { UserRole } from '@/types/cmms';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
    }

    const session = verifySessionToken(token);
    if (!session || !session.companySlug) {
      return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
    }

    const db = await getDatabase(req);
    const company = db.company;
    const user = await db.collection('users').findOne(ObjectId.isValid(session.uid)
      ? { $or: [{ uid: session.uid }, { _id: new ObjectId(session.uid) }] }
      : { uid: session.uid });
    if (!user || String(user.status || 'ACTIVE').toUpperCase() === 'INACTIVE') {
      return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
    }
    const profile = sanitizeUserProfile(user, company.slug, company.name);

    // Rolling session renewal so signed-in users stay logged in until they sign out
    const refreshedToken = createSessionToken({
      uid: profile.uid,
      email: (profile.email || '').toLowerCase().trim(),
      role: profile.role as UserRole,
      name: profile.name,
      companySlug: company.slug,
      companyName: company.name,
    });

    const res = NextResponse.json({
      authenticated: true,
      token: refreshedToken,
      user: profile,
      company: {
        slug: company.slug,
        name: company.name,
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, refreshedToken, getSessionCookieOptions(true));
    res.cookies.set(ACTIVE_COMPANY_COOKIE, company.slug, getSessionCookieOptions(false));
    res.cookies.set('cmms_tenant', company.slug, getSessionCookieOptions(false));
    return res;
  } catch (err: unknown) {
    if (err instanceof TenantError) return NextResponse.json({ authenticated: false, user: null }, { status: err.statusCode });
    return NextResponse.json(
      { authenticated: false, error: err instanceof Error ? err.message : 'Session validation error' },
      { status: 500 }
    );
  }
}
