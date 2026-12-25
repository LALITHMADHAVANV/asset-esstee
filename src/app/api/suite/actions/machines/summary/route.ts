import { NextResponse } from 'next/server';
import { getCompanyDatabase } from '@/lib/mongodb';
import { verifyHubServiceToken } from '@/lib/suite-bridge';

export async function GET(request: Request) {
  try {
    const claims = await verifyHubServiceToken(
      request.headers.get('authorization'),
      'actions:machines:read'
    );
    const companySlug = String(claims.tid || request.headers.get('x-company-slug') || 'esstee');
    const { db } = await getCompanyDatabase(companySlug);
    const [totalMachines, breakdown, openRepairs, ppmDue] = await Promise.all([
      db.collection('machines').countDocuments({}).catch(() => 0),
      db.collection('machines').countDocuments({ status: { $in: ['BREAKDOWN', 'Down', 'breakdown'] } }).catch(() => 0),
      db.collection('repair_tickets').countDocuments({ status: { $nin: ['COMPLETED', 'CLOSED', 'completed', 'closed'] } }).catch(() => 0),
      db.collection('ppm_schedules').countDocuments({ status: { $in: ['PENDING', 'DUE', 'OVERDUE', 'pending', 'due'] } }).catch(() => 0),
    ]);
    return NextResponse.json({
      totalMachines,
      operational: Math.max(0, totalMachines - breakdown),
      breakdown,
      openRepairs,
      ppmDue,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Machines summary failed';
    const status = /token|scope|signature|Audience|RS256|JWT/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
