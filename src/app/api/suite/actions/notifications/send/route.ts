import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyHubServiceToken } from '@/lib/suite-bridge';

export async function POST(request: Request) {
  try {
    const claims = await verifyHubServiceToken(
      request.headers.get('authorization'),
      'actions:notifications:send'
    );
    const body = await request.json();
    const id = `asset-ntf-${crypto.randomUUID().slice(0, 10)}`;
    return NextResponse.json(
      {
        ok: true,
        notificationId: id,
        tenantId: String(claims.tid || request.headers.get('x-company-slug') || 'esstee'),
        title: String(body.title || 'Asset Alert'),
        message: String(body.message || ''),
        sourceApp: body.sourceApp ? String(body.sourceApp) : 'suite-hub',
        priority: body.priority ? String(body.priority) : 'high',
        createdAt: new Date().toISOString(),
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Notification failed';
    const status = /token|scope|signature|Audience|RS256|JWT/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
