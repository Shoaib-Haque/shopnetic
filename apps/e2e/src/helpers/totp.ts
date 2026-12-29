import { createHmac } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in E2E_STAFF_TOTP_SECRET');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates a 6-digit RFC 6238 TOTP code (SHA-1, 30s period) from a Base32 secret.
 * Keeps `apps/e2e` free of extra dependencies such as `otplib`.
 */
export function generateTotpCode(secret: string, nowMs: number = Date.now()): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(nowMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const digest = createHmac('sha1', key).update(counterBuf).digest();
  const lastByte = digest.at(digest.length - 1);
  if (lastByte === undefined) {
    throw new Error('Unexpected empty HMAC digest');
  }
  const offset = lastByte & 0x0f;

  const b0 = digest.at(offset);
  const b1 = digest.at(offset + 1);
  const b2 = digest.at(offset + 2);
  const b3 = digest.at(offset + 3);
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) {
    throw new Error('Unexpected truncated HMAC digest');
  }

  const binary = ((b0 & 0x7f) << 24) | (b1 << 16) | (b2 << 8) | b3;
  return String(binary % 1_000_000).padStart(6, '0');
}
