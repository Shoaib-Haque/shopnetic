import { describe, expect, it } from 'vitest';
import { type ActorType, type SubOrderStatus } from '@shopnetic/contracts';
import { canTransition, commissionMinor, rollupOrderStatus, shipBy } from './order-state.js';

describe('order-state rules', () => {
  describe('canTransition', () => {
    const allStatuses: SubOrderStatus[] = [
      'pending',
      'confirmed',
      'packed',
      'picked_up',
      'delivered',
      'returning',
      'returned',
      'cancelled',
    ];
    const allActors: ActorType[] = ['buyer', 'seller', 'staff', 'system'];

    it('rejects transition from any status to itself', () => {
      for (const status of allStatuses) {
        for (const actor of allActors) {
          const res = canTransition(status, status, actor);
          expect(res.allowed).toBe(false);
          if (!res.allowed) {
            expect(res.reason).toContain('already in status');
          }
        }
      }
    });

    it('rejects any transition out of terminal statuses (delivered, returned, cancelled)', () => {
      const terminalStatuses: SubOrderStatus[] = ['delivered', 'returned', 'cancelled'];
      for (const from of terminalStatuses) {
        for (const to of allStatuses) {
          if (from === to) continue;
          for (const actor of allActors) {
            const res = canTransition(from, to, actor);
            expect(res.allowed).toBe(false);
            if (!res.allowed) {
              expect(res.reason).toContain('terminal status');
            }
          }
        }
      }
    });

    describe('cancellations (-> cancelled)', () => {
      it('allows cancellation from pending for all actors', () => {
        for (const actor of allActors) {
          expect(canTransition('pending', 'cancelled', actor)).toEqual({ allowed: true });
        }
      });

      it('allows cancellation from confirmed for all actors', () => {
        for (const actor of allActors) {
          expect(canTransition('confirmed', 'cancelled', actor)).toEqual({ allowed: true });
        }
      });

      it('handles cancellation from packed: seller, staff, system allowed; buyer allowed only if late', () => {
        // seller, staff, system
        expect(canTransition('packed', 'cancelled', 'seller')).toEqual({ allowed: true });
        expect(canTransition('packed', 'cancelled', 'staff')).toEqual({ allowed: true });
        expect(canTransition('packed', 'cancelled', 'system')).toEqual({ allowed: true });

        // buyer when not late
        const notLateRes = canTransition('packed', 'cancelled', 'buyer', { late: false });
        expect(notLateRes.allowed).toBe(false);
        if (!notLateRes.allowed) {
          expect(notLateRes.reason).toContain('unless it is late');
        }

        const defaultRes = canTransition('packed', 'cancelled', 'buyer');
        expect(defaultRes.allowed).toBe(false);

        // buyer when late
        const lateRes = canTransition('packed', 'cancelled', 'buyer', { late: true });
        expect(lateRes.allowed).toBe(true);
      });

      it('strictly forbids cancellation after pickup (picked_up, returning)', () => {
        const postPickupStatuses: SubOrderStatus[] = ['picked_up', 'returning'];
        for (const from of postPickupStatuses) {
          for (const actor of allActors) {
            const res = canTransition(from, 'cancelled', actor);
            expect(res.allowed).toBe(false);
            if (!res.allowed) {
              expect(res.reason).toContain('after pickup');
            }
          }
        }
      });
    });

    describe('forward transitions', () => {
      it('pending -> confirmed: only seller and system (auto-accept)', () => {
        expect(canTransition('pending', 'confirmed', 'seller')).toEqual({ allowed: true });
        expect(canTransition('pending', 'confirmed', 'system')).toEqual({ allowed: true });
        expect(canTransition('pending', 'confirmed', 'buyer').allowed).toBe(false);
        expect(canTransition('pending', 'confirmed', 'staff').allowed).toBe(false);
      });

      it('confirmed -> packed: only seller', () => {
        expect(canTransition('confirmed', 'packed', 'seller')).toEqual({ allowed: true });
        expect(canTransition('confirmed', 'packed', 'buyer').allowed).toBe(false);
        expect(canTransition('confirmed', 'packed', 'staff').allowed).toBe(false);
        expect(canTransition('confirmed', 'packed', 'system').allowed).toBe(false);
      });

      it('packed -> picked_up: only staff', () => {
        expect(canTransition('packed', 'picked_up', 'staff')).toEqual({ allowed: true });
        expect(canTransition('packed', 'picked_up', 'seller').allowed).toBe(false);
        expect(canTransition('packed', 'picked_up', 'buyer').allowed).toBe(false);
        expect(canTransition('packed', 'picked_up', 'system').allowed).toBe(false);
      });

      it('picked_up -> delivered: only staff', () => {
        expect(canTransition('picked_up', 'delivered', 'staff')).toEqual({ allowed: true });
        expect(canTransition('picked_up', 'delivered', 'seller').allowed).toBe(false);
        expect(canTransition('picked_up', 'delivered', 'buyer').allowed).toBe(false);
        expect(canTransition('picked_up', 'delivered', 'system').allowed).toBe(false);
      });

      it('picked_up -> returning: only staff', () => {
        expect(canTransition('picked_up', 'returning', 'staff')).toEqual({ allowed: true });
        expect(canTransition('picked_up', 'returning', 'seller').allowed).toBe(false);
        expect(canTransition('picked_up', 'returning', 'buyer').allowed).toBe(false);
        expect(canTransition('picked_up', 'returning', 'system').allowed).toBe(false);
      });

      it('returning -> returned: only seller', () => {
        expect(canTransition('returning', 'returned', 'seller')).toEqual({ allowed: true });
        expect(canTransition('returning', 'returned', 'staff').allowed).toBe(false);
        expect(canTransition('returning', 'returned', 'buyer').allowed).toBe(false);
        expect(canTransition('returning', 'returned', 'system').allowed).toBe(false);
      });

      it('rejects invalid skips and backwards transitions', () => {
        expect(canTransition('pending', 'packed', 'seller').allowed).toBe(false);
        expect(canTransition('pending', 'picked_up', 'staff').allowed).toBe(false);
        expect(canTransition('confirmed', 'picked_up', 'staff').allowed).toBe(false);
        expect(canTransition('packed', 'delivered', 'staff').allowed).toBe(false);
        expect(canTransition('packed', 'returning', 'staff').allowed).toBe(false);
        expect(canTransition('packed', 'confirmed', 'seller').allowed).toBe(false);
        expect(canTransition('picked_up', 'packed', 'seller').allowed).toBe(false);
      });
    });
  });

  describe('rollupOrderStatus', () => {
    it('returns placed for empty array', () => {
      expect(rollupOrderStatus([])).toBe('placed');
    });

    it('returns placed for single pending, confirmed, or packed sub-orders', () => {
      expect(rollupOrderStatus(['pending'])).toBe('placed');
      expect(rollupOrderStatus(['confirmed'])).toBe('placed');
      expect(rollupOrderStatus(['packed'])).toBe('placed');
      expect(rollupOrderStatus(['pending', 'confirmed', 'packed'])).toBe('placed');
    });

    it('returns shipped when all non-cancelled sub-orders are picked_up or returning', () => {
      expect(rollupOrderStatus(['picked_up'])).toBe('shipped');
      expect(rollupOrderStatus(['returning'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'picked_up'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'returning'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'cancelled'])).toBe('shipped');
    });

    it('returns partially_shipped when only some sub-orders are shipped', () => {
      expect(rollupOrderStatus(['picked_up', 'pending'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['picked_up', 'confirmed'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['picked_up', 'packed'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['returning', 'packed'])).toBe('partially_shipped');
    });

    it('returns partially_delivered when some are delivered while others are in transit or pending', () => {
      expect(rollupOrderStatus(['delivered', 'pending'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'packed'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'picked_up'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'returning'])).toBe('partially_delivered');
    });

    it('returns delivered when all sub-orders are delivered', () => {
      expect(rollupOrderStatus(['delivered'])).toBe('delivered');
      expect(rollupOrderStatus(['delivered', 'delivered'])).toBe('delivered');
    });

    it('returns returned when all sub-orders are returned', () => {
      expect(rollupOrderStatus(['returned'])).toBe('returned');
      expect(rollupOrderStatus(['returned', 'returned'])).toBe('returned');
    });

    it('returns cancelled when all sub-orders are cancelled', () => {
      expect(rollupOrderStatus(['cancelled'])).toBe('cancelled');
      expect(rollupOrderStatus(['cancelled', 'cancelled'])).toBe('cancelled');
    });

    it('returns closed when all sub-orders are terminal in mixed states', () => {
      expect(rollupOrderStatus(['delivered', 'cancelled'])).toBe('closed');
      expect(rollupOrderStatus(['delivered', 'returned'])).toBe('closed');
      expect(rollupOrderStatus(['returned', 'cancelled'])).toBe('closed');
      expect(rollupOrderStatus(['delivered', 'returned', 'cancelled'])).toBe('closed');
    });
  });

  describe('commissionMinor', () => {
    it('calculates 10% commission on $19.99 with half-up rounding (plan/42 §4: 200 minor units)', () => {
      expect(commissionMinor(1999n, 1000)).toBe(200n);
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
  });
});
