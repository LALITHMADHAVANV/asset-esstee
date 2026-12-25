import crypto from 'node:crypto';

let cachedJwks: { keys?: Array<Record<string, unknown>> } | null = null;
let cachedJwksAt = 0;

export async function emitSuiteHubEvent(input: {
  type: string;
  tenantId: string;
  subject: string;
  data: Record<string, unknown>;
  unitId?: string;
  actor?: { type: 'user' | 'system'; id: string; name?: string };
}) {
  const hubUrl = (process.env.SUITE_HUB_URL || '').replace(/\/$/, '');
  const webhookSecret = process.env.SUITE_WEBHOOK_SECRET || '';
  if (!hubUrl || !webhookSecret || process.env.SUITE_EVENTS_ENABLED === 'false') {
    return { skipped: true };
  }

  const id = crypto.randomUUID();
  const envelope = {
    specversion: '1.0',
    id,
    type: input.type,
    source: 'asset',
    tenantId: input.tenantId,
    unitId: input.unitId || 'unit1',
    subject: input.subject,
    time: new Date().toISOString(),
    traceId: `trc_${id.slice(0, 12)}`,
    depth: 0,
    schemaVersion: '1.0',
    actor: input.actor,
    data: input.data,
  };

  const rawBody = JSON.stringify(envelope);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');

  const resp = await fetch(`${hubUrl}/api/gateway/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/cloudevents+json',
      'X-Suite-App-Id': 'asset',
      'X-Suite-Timestamp': ts,
      'X-Suite-Signature': `sha256=${sig}`,
    },
    body: rawBody,
    signal: AbortSignal.timeout(4000),
  });
  return { ok: resp.ok, status: resp.status, eventId: id };
}

export async function verifyHubServiceToken(authHeader: string | null, requiredScope: string) {
  if (!authHeader?.startsWith('Bearer ')) throw new Error('Missing Service Bearer token');
  const token = authHeader.slice(7);
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (header.alg !== 'RS256') throw new Error('RS256 required');

  const hubUrl = (process.env.SUITE_HUB_URL || '').replace(/\/$/, '');
  if (!hubUrl) throw new Error('SUITE_HUB_URL not configured');
  if (!cachedJwks || Date.now() - cachedJwksAt > 10 * 60 * 1000) {
    const res = await fetch(`${hubUrl}/oidc/jwks`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`JWKS fetch failed (${res.status})`);
    cachedJwks = await res.json();
    cachedJwksAt = Date.now();
  }
  const jwk = (cachedJwks?.keys || []).find((k) => !header.kid || k.kid === header.kid);
  if (!jwk) throw new Error('JWKS key not found');

  const pubKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
  const ok = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    pubKey,
    Buffer.from(parts[2], 'base64url')
  );
  if (!ok) throw new Error('Invalid RS256 signature');
  if (payload.token_type !== 'service') throw new Error('Service token required');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes('asset')) throw new Error('Audience mismatch');
  const scopes: string[] = payload.scopes || [];
  if (!scopes.includes(requiredScope) && !scopes.includes('actions:*')) {
    throw new Error(`Missing scope ${requiredScope}`);
  }
  return payload;
}
