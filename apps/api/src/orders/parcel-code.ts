import { randomInt } from 'node:crypto';

/** Without 0/O and 1/I/L: staff read it from a box and type it. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export const PARCEL_CODE_PATTERN = /^P-[2-9A-HJKMNP-Z]{5}$/;

export function generateParcelCode(): string {
  let code = '';
  for (let i = 0; i < 5; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `P-${code}`;
}
