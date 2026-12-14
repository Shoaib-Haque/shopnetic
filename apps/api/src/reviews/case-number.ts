import { randomBytes } from 'node:crypto';

/** `DISP-<year>-<6 hex>`: the number of a dispute case (plan/35), also for escalated returns. */
export function makeCaseNumber(): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `DISP-${year}-${suffix}`;
}
