import crypto from 'crypto';

export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300; // 5 minutes replay protection window

export function isEncryptionKeyConfigured(): boolean {
  return Boolean(deriveEncryptionKey());
}

function deriveEncryptionKey(): Buffer | null {
  const raw = (process.env.APP_ENCRYPTION_KEY || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  try {
    const b64 = Buffer.from(raw, 'base64');
    if (b64.length === 32) return b64;
  } catch {
    // Fall through to length check below
  }
  if (raw.length >= 32) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  return null;
}

export function encryptSecret(plaintext: string): {
  encrypted: string;
  iv: string;
  tag: string;
} {
  const key = deriveEncryptionKey();
  if (!key) {
    throw new Error('APP_ENCRYPTION_KEY is not configured on the server.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

export function decryptSecret(payload: {
  encrypted: string;
  iv: string;
  tag: string;
}): string {
  const key = deriveEncryptionKey();
  if (!key) {
    throw new Error('APP_ENCRYPTION_KEY is not configured on the server.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encrypted, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function generateApiKey(): {
  plaintext: string;
  prefix: string;
  last4: string;
  hash: string;
} {
  const random = crypto.randomBytes(32).toString('base64url');
  const plaintext = `mrd_${random}`;
  const prefix = plaintext.slice(0, 10);
  const last4 = plaintext.slice(-4);
  return {
    plaintext,
    prefix,
    last4,
    hash: hashApiKey(plaintext),
  };
}

export function hashApiKey(plaintext: string): string {
  return crypto.createHash('sha256').update(plaintext.trim(), 'utf8').digest('hex');
}

export function generateWebhookSigningSecret(): {
  plaintext: string;
  hint: string;
} {
  const plaintext = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
  return {
    plaintext,
    hint: `••••${plaintext.slice(-4)}`,
  };
}

export function constantTimeEqualHexOrUtf8(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Verifies an HMAC-SHA256 webhook signature over `${timestamp}.${rawBody}` (or `rawBody`).
 * Rejects missing/expired timestamps outside the 5-minute replay window.
 */
export function verifyWebhookSignature(params: {
  secret: string;
  rawBody: string;
  signatureHeader: string;
  timestampHeader: string;
  nowMs?: number;
}): { ok: boolean; error?: string } {
  const { secret, rawBody, signatureHeader, timestampHeader } = params;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);

  const tsRaw = timestampHeader.trim();
  if (!tsRaw) {
    return { ok: false, error: 'Missing x-webhook-timestamp header.' };
  }
  const tsSec = Number(tsRaw);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return { ok: false, error: 'Invalid x-webhook-timestamp header.' };
  }
  if (Math.abs(nowSec - tsSec) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) {
    return { ok: false, error: 'Webhook timestamp expired or outside replay window.' };
  }

  const provided = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!provided) {
    return { ok: false, error: 'Missing x-webhook-signature header.' };
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${tsRaw}.${rawBody}`, 'utf8')
    .digest('hex');

  if (!constantTimeEqualHexOrUtf8(provided.toLowerCase(), expected.toLowerCase())) {
    return { ok: false, error: 'Invalid webhook signature.' };
  }
  return { ok: true };
}
