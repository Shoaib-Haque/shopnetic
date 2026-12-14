import { describe, expect, it } from 'vitest';
import { WalletError, allocateWallet, walletShareUpTo } from './wallet.js';

describe('allocateWallet (plan/47 RT4, RT-P5)', () => {
  it('splits by parcel totals and the shares add up exactly (no lost cent)', () => {
    const parcels = [
      { key: 'a', totalMinor: 1001n },
      { key: 'b', totalMinor: 2003n },
      { key: 'c', totalMinor: 997n },
    ];
    for (const wallet of [0n, 1n, 333n, 1000n, 2999n, 4000n, 4001n]) {
      const out = allocateWallet(wallet, parcels);
      const sum = [...out.values()].reduce((s, v) => s + v, 0n);
      expect(sum).toBe(wallet);
      for (const p of parcels) {
        const share = out.get(p.key) ?? -1n;
        expect(share).toBeGreaterThanOrEqual(0n);
        expect(share).toBeLessThanOrEqual(p.totalMinor);
      }
    }
  });

  it('a wallet covering the order pays every parcel in full', () => {
    const out = allocateWallet(3000n, [
      { key: 1, totalMinor: 1000n },
      { key: 2, totalMinor: 2000n },
    ]);
    expect([...out.entries()]).toEqual([
      [1, 1000n],
      [2, 2000n],
    ]);
  });

  it('refuses more than the order total or a negative amount', () => {
    expect(() => allocateWallet(3001n, [{ key: 1, totalMinor: 3000n }])).toThrow(WalletError);
    expect(() => allocateWallet(-1n, [{ key: 1, totalMinor: 3000n }])).toThrow(WalletError);
  });
});

describe('walletShareUpTo: pro-rata refunds (RT-P5)', () => {
  it('wallet and card parts add up to each refund; the card never passes what was captured', () => {
    const total = 2699n;
    const wallet = 999n;
    const refunds = [581n, 700n, 13n, 1405n];
    let cumulative = 0n;
    let walletGiven = 0n;
    let cardGiven = 0n;
    for (const r of refunds) {
      cumulative += r;
      const walletPart = walletShareUpTo(cumulative, wallet, total) - walletGiven;
      const cardPart = r - walletPart;
      expect(walletPart + cardPart).toBe(r);
      walletGiven += walletPart;
      cardGiven += cardPart;
      expect(cardGiven).toBeLessThanOrEqual(total - wallet);
    }
    // Everything refunded: exactly what each paid.
    expect(walletGiven).toBe(wallet);
    expect(cardGiven).toBe(total - wallet);
  });

  it('no wallet part when nothing was paid with the wallet', () => {
    expect(walletShareUpTo(500n, 0n, 2699n)).toBe(0n);
  });
});
