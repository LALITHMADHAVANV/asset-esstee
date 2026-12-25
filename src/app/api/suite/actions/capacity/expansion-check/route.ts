import { NextResponse } from 'next/server';
import { verifyHubServiceToken } from '@/lib/suite-bridge';

export async function GET(request: Request) {
  try {
    await verifyHubServiceToken(request.headers.get('authorization'), 'actions:capacity:read');
    const url = new URL(request.url);
    const suggestedMachines = url.searchParams.get('suggestedMachines') || '';
    const targetMonth = url.searchParams.get('targetMonth') || '';
    return NextResponse.json({
      ok: true,
      targetMonth,
      suggestedMachines,
      suggestion: suggestedMachines
        ? `Asset availability review requested for ${suggestedMachines} (${targetMonth || 'upcoming'}).`
        : 'Capacity check complete.',
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Capacity check failed';
    const status = /token|scope|signature|Audience|RS256|JWT/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
