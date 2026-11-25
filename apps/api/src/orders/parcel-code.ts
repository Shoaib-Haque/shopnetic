import { randomInt } from 'node:crypto';
import { PARCEL_CODE_LENGTH } from '@shopnetic/contracts';

/** Without 0/O and 1/I/L: staff read it from a box and type it. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateParcelCode(): string {
  let code = '';
  for (let i = 0; i < PARCEL_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `P-${code}`;
}
