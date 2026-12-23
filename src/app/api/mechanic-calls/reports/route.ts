import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { getMechanicCallReports } from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/mechanic-calls/reports
 * Returns detailed breakdown call logs, attempt timelines, and summary KPIs.
 */
export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const url = new URL(req.url);
    const mechanic = url.searchParams.get('mechanic') || undefined;
    const unit = url.searchParams.get('unit') || undefined;
    const status = url.searchParams.get('status') || undefined;
    const includeTests = url.searchParams.get('includeTests') === 'true';
    const limitParam = Number(url.searchParams.get('limit') || '300');
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 1000) : 300;

    // Non-management technicians only see their own call logs
    const role = String(db.sessionUser.role || '').toUpperCase();
    const isFloorTechOnly =
      role === 'MECHANIC' || role === 'SERVICE_MECHANIC' || role === 'ELECTRICIAN';
    const effectiveMechanic = isFloorTechOnly ? db.sessionUser.name : mechanic;

    const report = await getMechanicCallReports(db, {
      mechanic: effectiveMechanic,
      unit,
      status,
      includeTests,
      limit,
    });

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      ...report,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    console.error('[API mechanic-calls/reports] error:', err);
    return NextResponse.json({ success: false, error: 'Failed to load call alert reports' }, { status: 500 });
  }
}
