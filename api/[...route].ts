import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import type { UserRecord } from '../src/types/crm';
import { handleIntegrationRoute } from '../server/integrations';

function verifySessionBearer(req: Request): UserRecord | null {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (!secret) return null;
  const auth = req.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  const normalizedSig = sigB64.replace(/-/g, '+').replace(/_/g, '/');
  let provided: Buffer;
  try {
    provided = Buffer.from(normalizedSig, 'base64');
  } catch {
    return null;
  }
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return null;
  }
  try {
    const normalizedPayload = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(Buffer.from(normalizedPayload, 'base64').toString('utf8')) as {
      sub?: string;
      name?: string;
      email?: string;
      role?: UserRecord['role'];
      exp?: number;
    };
    if (!parsed.exp || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return {
      id: parsed.sub || 'usr_admin',
      ownerId: parsed.sub || 'usr_admin',
      name: parsed.name || 'Workspace Admin',
      email: parsed.email || 'admin@meridian.local',
      role: parsed.role === 'Manager' || parsed.role === 'Sales' ? parsed.role : 'Admin',
      approved: true,
      title: 'Administrator',
      activated: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  } catch {
    return null;
  }
}

async function nodeReqToWebRequest(req: IncomingMessage): Promise<Request> {
  const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || 'localhost';
  const url = `${proto}://${host}${req.url || '/'}`;
  const method = (req.method || 'GET').toUpperCase();

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }

  let body: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    body = Buffer.concat(chunks);
  }

  return new Request(url, { method, headers, body });
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const webReq = await nodeReqToWebRequest(req);
    const sessionUser = verifySessionBearer(webReq);
    const response = await handleIntegrationRoute(webReq, {
      runtime: 'vercel',
      sessionUser,
      legacyApiKeyConfigured: Boolean((process.env.LEADS_API_KEY || '').trim()),
    });

    if (!response) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'API route not found.' }));
      return;
    }

    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('Vercel API error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Internal server error.' }));
  }
}
