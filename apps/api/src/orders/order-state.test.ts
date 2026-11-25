import { describe, expect, it } from 'vitest';
import { commissionMinor, shipBy } from './order-state.js';

describe('order-state rules', () => {
  describe('commissionMinor', () => {
    it('calculates commission with half-up rounding (plan/42 section 4: 200 minor units for $19.99 @ 10%)', () => {
      expect(commissionMinor(1999n, 1000)).toBe(200n);
      expect(commissionMinor(1999n, 500)).toBe(100n);
      expect(commissionMinor(1999n, 0)).toBe(0n);
    });

    it('handles rounding boundaries at half-cent', () => {
      // 104 * 1000 = 104000 + 5000 = 109000 / 10000 = 10
      expect(commissionMinor(104n, 1000)).toBe(10n);
      // 105 * 1000 = 105000 + 5000 = 110000 / 10000 = 11
      expect(commissionMinor(105n, 1000)).toBe(11n);
    });

    it('handles zero items subtotal and zero bps', () => {
      expect(commissionMinor(0n, 1000)).toBe(0n);
      expect(commissionMinor(5000n, 0)).toBe(0n);
    });

    it('handles 100% commission (10000 bps)', () => {
      expect(commissionMinor(2500n, 10000)).toBe(2500n);
      expect(commissionMinor(1n, 10000)).toBe(1n);
    });

    it('throws on invalid rate or negative amounts', () => {
      expect(() => commissionMinor(100n, -1)).toThrow(/Invalid commission rate/);
      expect(() => commissionMinor(100n, 10001)).toThrow(/Invalid commission rate/);
      expect(() => commissionMinor(-10n, 1000)).toThrow(/cannot be negative/);
    });

    it('preserves monotonicity across commission rates 0..10000 bps', () => {
      const amount = 9999n;
      let prev = 0n;
      for (let bps = 0; bps <= 10000; bps += 500) {
        const comm = commissionMinor(amount, bps);
        expect(comm).toBeGreaterThanOrEqual(prev);
        prev = comm;
      }
      expect(prev).toBe(amount);
    });
  });

  describe('shipBy', () => {
    it('adds handlingDays in milliseconds to placedAt', () => {
      const placedAt = new Date('2026-11-24T12:00:00.000Z');
      const due = shipBy(placedAt, 2);
      expect(due.toISOString()).toBe('2026-11-26T12:00:00.000Z');
    });

    it('handles handlingDays = 0', () => {
      const placedAt = new Date('2026-11-24T12:00:00.000Z');
      const due = shipBy(placedAt, 0);
      expect(due.getTime()).toBe(placedAt.getTime());
    });

    it('throws on negative handlingDays', () => {
      const placedAt = new Date('2026-11-24T12:00:00.000Z');
      expect(() => shipBy(placedAt, -1)).toThrow(/cannot be negative/);
    });
  });
});
