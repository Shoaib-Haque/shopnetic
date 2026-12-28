import { isIP } from 'node:net';

/**
 * plan/55 FR-T16: the buyer's internet address, or null when it says nothing about the buyer
 * (loopback, private and link-local: the app itself or a proxy in front of it). Without this, one
 * wrong proxy setting would put every buyer on the same address and close card payment for all.
 */
export function publicAddress(ip: string | undefined): string | null {
  if (!ip) return null;
  const plain = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  if (isIP(plain) === 4) {
    const [a = 0, b = 0] = plain.split('.').map(Number);
    const own =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168);
    return own ? null : plain;
  }
  if (isIP(plain) === 6) {
    if (plain === '::1' || plain === '::' || /^f[cd]|^fe[89ab]/.test(plain)) return null;
    return network64(plain);
  }
  return null;
}

/** One IPv6 customer owns a whole /64 and can change the rest freely, so only that part counts. */
function network64(ip: string): string {
  const [head = '', tail] = ip.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array.from({ length: gap }, () => '0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
