import { createHmac, timingSafeEqual } from 'node:crypto';

/** Constant-time string comparison (SH-T60). Length mismatch still runs a dummy compare. */
export function constantTimeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Signs a raw webhook payload using Shippo's `Shippo-Signature` header format:
 * `t=<unix_seconds>,v1=<hmac_sha256_hex_of_t.rawBody>`.
 */
export function signCarrierWebhookHmac(
  rawBody: Buffer | string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const sig = createHmac('sha256', secret).update(`${timestampSec}.${bodyStr}`).digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | null {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lower) continue;
    if (typeof v === 'string') return v;
    if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  }
  return null;
}

/**
 * Verifies the `Shippo-Signature` header (`t=<sec>,v1=<hex>`) against `rawBody` using
 * `CARRIER_WEBHOOK_HMAC_SECRET` in constant time (plan/50 SH-T60).
 */
export function verifyCarrierWebhookHmac(
  rawBody: Buffer | string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  secret: string,
): boolean {
  const header = headerValue(headers, 'shippo-signature');
  if (!header) return false;
  let timestamp: string | null = null;
  let v1: string | null = null;
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') timestamp = v;
    if (k === 'v1') v1 = v;
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) {
    return false;
  }
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${bodyStr}`).digest();
  const actual = Buffer.from(v1, 'hex');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
