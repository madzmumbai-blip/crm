import crypto from 'crypto';
import type { UserRecord } from '../../../src/types/crm.js';
import { getLeadsApiKeyInfo, getSessionSecretInfo } from './secrets.js';
import { ADMIN_USER } from './store.js';

const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

interface SessionPayload {
  sub: string;
  role: UserRecord['role'];
  name: string;
  email: string;
  iat: number;
  exp: number;
  jti: string;
}

function safeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padLen = (4 - (input.length % 4)) % 4;
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(normalized, 'base64');
}

export function isAdminPasscodeConfigured(): boolean {
  return Boolean((process.env.ADMIN_PASSCODE || '').trim());
}

export function verifyAdminPasscode(candidate: string): { ok: boolean; status: number; error?: string } {
  const expected = (process.env.ADMIN_PASSCODE || '').trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'ADMIN_PASSCODE is not configured on the server. Set it in Netlify Environment Variables to enable sign-in.',
    };
  }
  const provided = typeof candidate === 'string' ? candidate : '';
  if (!provided || !safeEqualString(provided, expected)) {
    return { ok: false, status: 401, error: 'Invalid passcode.' };
  }
  return { ok: true, status: 200 };
}

export async function verifyLeadsApiKey(
  req: Request
): Promise<{ ok: boolean; status: number; error?: string }> {
  const expectedInfo = await getLeadsApiKeyInfo();
  const expected = expectedInfo.value.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'LEADS_API_KEY is unavailable.',
    };
  }
  const provided = (req.headers.get('x-api-key') || '').trim();
  if (!provided || !safeEqualString(provided, expected)) {
    return { ok: false, status: 401, error: 'Missing or invalid x-api-key header.' };
  }
  return { ok: true, status: 200 };
}

export async function createSessionToken(
  user: UserRecord = ADMIN_USER
): Promise<{ token: string; expiresAt: string }> {
  const secretInfo = await getSessionSecretInfo();
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + SESSION_TTL_SECONDS;
  const payload: SessionPayload = {
    sub: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    iat: nowSec,
    exp: expSec,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', secretInfo.value)
    .update(payloadB64)
    .digest();
  const token = `${payloadB64}.${toBase64Url(sig)}`;
  return {
    token,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

export async function verifySessionToken(
  token: string | null | undefined
): Promise<UserRecord | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const secretInfo = await getSessionSecretInfo();
  const expectedSig = crypto
    .createHmac('sha256', secretInfo.value)
    .update(payloadB64)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = fromBase64Url(sigB64);
  } catch {
    return null;
  }
  if (expectedSig.length !== providedSig.length) return null;
  if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as Partial<SessionPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.exp || typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }
    return {
      ...ADMIN_USER,
      id: typeof parsed.sub === 'string' && parsed.sub ? parsed.sub : ADMIN_USER.id,
      name: typeof parsed.name === 'string' && parsed.name ? parsed.name : ADMIN_USER.name,
      email: typeof parsed.email === 'string' && parsed.email ? parsed.email : ADMIN_USER.email,
      role: parsed.role === 'Manager' || parsed.role === 'Sales' ? parsed.role : 'Admin',
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function requireSession(
  req: Request
): Promise<{ user: UserRecord | null; error?: string }> {
  const token = extractBearerToken(req);
  if (!token) {
    return { user: null, error: 'Authentication required. Please sign in.' };
  }
  const user = await verifySessionToken(token);
  if (!user) {
    return { user: null, error: 'Session expired or invalid. Please sign in again.' };
  }
  return { user };
}
