import { describe, expect, it } from 'vitest';
import { codStatus } from './cod.js';

const db = (unpaid: number, verified = true) =>
  ({
    account: {
      findUnique: async () => ({ emailVerifiedAt: verified ? new Date() : null }),
    },
    codUnpaid: { count: async () => unpaid },
  }) as never;

describe('codStatus', () => {
  it.each([
    ['available', 0, true, 5000n, undefined],
    ['available', 1, true, 5000n, 5000],
    ['over_limit', 0, true, 5001n, 5000],
    ['email_unverified', 0, false, 100n, undefined],
    ['blocked', 2, true, 100n, undefined],
    // The reason that hides it goes first.
    ['blocked', 2, false, 5001n, 5000],
  ] as const)('%s', async (want, unpaid, verified, total, limit) => {
    expect(await codStatus(db(unpaid, verified), 'a', total, limit, new Map())).toBe(want);
  });

  it('not when a seller sends more than one box (plan/50 SH-P9)', async () => {
    const ask = (boxes: number) =>
      codStatus(
        db(0),
        'a',
        100n,
        undefined,
        new Map([
          ['one', 1],
          ['two', boxes],
        ]),
      );
    expect(await ask(1)).toBe('available');
    expect(await ask(2)).toBe('several_boxes');
  });
});
