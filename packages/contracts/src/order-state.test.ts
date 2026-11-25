import { describe, expect, it } from 'vitest';
import { type ActorType, type SubOrderStatus } from './orders.js';
import {
  canTransition,
  isLateForBuyer,
  rollupOrderStatus,
  type TransitionErrorCode,
  type TransitionResult,
} from './order-state.js';

describe('order-state rules', () => {
  describe('canTransition', () => {
    const ALL_STATUSES: SubOrderStatus[] = [
      'pending',
      'confirmed',
      'packed',
      'picked_up',
      'delivered',
      'returning',
      'returned',
      'cancelled',
    ];
    const ALL_ACTORS: ActorType[] = ['buyer', 'seller', 'staff', 'system'];
    const ALL_LATE_OPTS: (boolean | undefined)[] = [undefined, false, true];

    // Written by hand from plan/42 section 2 and section 5 as data, not as branches, so a
    // mistake in canTransition cannot be repeated here by copying its structure.
    const EVERYONE: readonly ActorType[] = ALL_ACTORS;
    const EDGES: Record<string, { actors: readonly ActorType[]; buyerOnlyWhenLate?: true }> = {
      'pending->confirmed': { actors: ['seller', 'system'] },
      'pending->cancelled': { actors: EVERYONE },
      'confirmed->packed': { actors: ['seller'] },
      'confirmed->cancelled': { actors: EVERYONE },
      'packed->picked_up': { actors: ['staff'] },
      'packed->cancelled': { actors: EVERYONE, buyerOnlyWhenLate: true },
      'picked_up->delivered': { actors: ['staff'] },
      'picked_up->returning': { actors: ['staff'] },
      'returning->returned': { actors: ['seller'] },
    };
    // Rejections that belong to the pair itself; every other unlisted pair is INVALID_TRANSITION.
    const PAIR_REJECTIONS: Record<string, TransitionErrorCode> = {
      'picked_up->cancelled': 'AFTER_PICKUP',
      'returning->cancelled': 'AFTER_PICKUP',
    };
    for (const status of ALL_STATUSES) {
      for (const end of ['delivered', 'returned', 'cancelled']) {
        PAIR_REJECTIONS[`${end}->${status}`] = 'TERMINAL';
      }
      PAIR_REJECTIONS[`${status}->${status}`] = 'SAME_STATUS';
    }

    function expectedResult(pair: string, actor: ActorType, late?: boolean): TransitionResult {
      const edge = EDGES[pair];
      if (!edge) return { allowed: false, code: PAIR_REJECTIONS[pair] ?? 'INVALID_TRANSITION' };
      if (!edge.actors.includes(actor)) return { allowed: false, code: 'WRONG_ACTOR' };
      if (edge.buyerOnlyWhenLate && actor === 'buyer' && late !== true) {
        return { allowed: false, code: 'NOT_LATE' };
      }
      return { allowed: true };
    }

    it('exhaustively validates all 768 combinations against explicit allow list and expected rejection codes (plan/42 section 2 and section 5)', () => {
      let count = 0;
      for (const from of ALL_STATUSES) {
        for (const to of ALL_STATUSES) {
          for (const actor of ALL_ACTORS) {
            for (const late of ALL_LATE_OPTS) {
              count++;
              const key = `${from}->${to}:${actor}:${String(late)}`;
              const res = canTransition(from, to, actor, late !== undefined ? { late } : undefined);
              const expected = expectedResult(`${from}->${to}`, actor, late);
              expect(res, `Mismatch on combination: ${key}`).toEqual(expected);
            }
          }
        }
      }
      expect(count).toBe(768);
    });

    it('verifies specific error codes for invalid transitions', () => {
      // SAME_STATUS
      expect(canTransition('pending', 'pending', 'buyer')).toEqual({
        allowed: false,
        code: 'SAME_STATUS',
      });

      // TERMINAL
      expect(canTransition('delivered', 'returned', 'staff')).toEqual({
        allowed: false,
        code: 'TERMINAL',
      });
      expect(canTransition('returned', 'pending', 'seller')).toEqual({
        allowed: false,
        code: 'TERMINAL',
      });
      expect(canTransition('cancelled', 'pending', 'buyer')).toEqual({
        allowed: false,
        code: 'TERMINAL',
      });

      // AFTER_PICKUP
      expect(canTransition('picked_up', 'cancelled', 'buyer')).toEqual({
        allowed: false,
        code: 'AFTER_PICKUP',
      });
      expect(canTransition('returning', 'cancelled', 'staff')).toEqual({
        allowed: false,
        code: 'AFTER_PICKUP',
      });

      // NOT_LATE
      expect(canTransition('packed', 'cancelled', 'buyer', { paymentFailed: true })).toEqual({
        allowed: true,
      });
      expect(canTransition('packed', 'cancelled', 'buyer', { late: false })).toEqual({
        allowed: false,
        code: 'NOT_LATE',
      });
      expect(canTransition('packed', 'cancelled', 'buyer')).toEqual({
        allowed: false,
        code: 'NOT_LATE',
      });

      // WRONG_ACTOR
      expect(canTransition('pending', 'confirmed', 'buyer')).toEqual({
        allowed: false,
        code: 'WRONG_ACTOR',
      });
      expect(canTransition('confirmed', 'packed', 'staff')).toEqual({
        allowed: false,
        code: 'WRONG_ACTOR',
      });
      expect(canTransition('packed', 'picked_up', 'seller')).toEqual({
        allowed: false,
        code: 'WRONG_ACTOR',
      });
      expect(canTransition('picked_up', 'delivered', 'buyer')).toEqual({
        allowed: false,
        code: 'WRONG_ACTOR',
      });
      expect(canTransition('returning', 'returned', 'staff')).toEqual({
        allowed: false,
        code: 'WRONG_ACTOR',
      });

      // INVALID_TRANSITION
      expect(canTransition('confirmed', 'delivered', 'staff')).toEqual({
        allowed: false,
        code: 'INVALID_TRANSITION',
      });
      expect(canTransition('packed', 'returned', 'seller')).toEqual({
        allowed: false,
        code: 'INVALID_TRANSITION',
      });
      expect(canTransition('pending', 'packed', 'seller')).toEqual({
        allowed: false,
        code: 'INVALID_TRANSITION',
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

    it('drops cancelled and returned parts when active parts exist (plan/42 section 2)', () => {
      // delivered + cancelled -> active is [delivered] -> delivered
      expect(rollupOrderStatus(['delivered', 'cancelled'])).toBe('delivered');
      // delivered + returned -> active is [delivered] -> delivered
      expect(rollupOrderStatus(['delivered', 'returned'])).toBe('delivered');
      // delivered + cancelled + returned -> active is [delivered] -> delivered
      expect(rollupOrderStatus(['delivered', 'returned', 'cancelled'])).toBe('delivered');
      // returned + pending / confirmed / packed -> active is [pending/confirmed/packed] -> placed
      expect(rollupOrderStatus(['returned', 'pending'])).toBe('placed');
      expect(rollupOrderStatus(['returned', 'confirmed'])).toBe('placed');
      expect(rollupOrderStatus(['returned', 'packed'])).toBe('placed');
      // picked_up + cancelled -> active is [picked_up] -> shipped
      expect(rollupOrderStatus(['picked_up', 'cancelled'])).toBe('shipped');
      // returning + cancelled -> active is [returning] -> shipped
      expect(rollupOrderStatus(['returning', 'cancelled'])).toBe('shipped');
    });

    it('returns shipped when all active sub-orders are picked_up or returning', () => {
      expect(rollupOrderStatus(['picked_up'])).toBe('shipped');
      expect(rollupOrderStatus(['returning'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'picked_up'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'returning'])).toBe('shipped');
      expect(rollupOrderStatus(['picked_up', 'cancelled'])).toBe('shipped');
    });

    it('returns partially_shipped when only some active sub-orders are shipped', () => {
      expect(rollupOrderStatus(['picked_up', 'pending'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['picked_up', 'confirmed'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['picked_up', 'packed'])).toBe('partially_shipped');
      expect(rollupOrderStatus(['returning', 'packed'])).toBe('partially_shipped');
    });

    it('returns partially_delivered when some are delivered while others are active', () => {
      expect(rollupOrderStatus(['delivered', 'pending'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'packed'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'picked_up'])).toBe('partially_delivered');
      expect(rollupOrderStatus(['delivered', 'returning'])).toBe('partially_delivered');
    });

    it('returns delivered when all active sub-orders are delivered', () => {
      expect(rollupOrderStatus(['delivered'])).toBe('delivered');
      expect(rollupOrderStatus(['delivered', 'delivered'])).toBe('delivered');
    });

    it('returns cancelled when all sub-orders are cancelled', () => {
      expect(rollupOrderStatus(['cancelled'])).toBe('cancelled');
      expect(rollupOrderStatus(['cancelled', 'cancelled'])).toBe('cancelled');
    });

    it('returns returned when all sub-orders are returned', () => {
      expect(rollupOrderStatus(['returned'])).toBe('returned');
      expect(rollupOrderStatus(['returned', 'returned'])).toBe('returned');
    });

    it('returns closed when no active sub-orders and mix of cancelled and returned', () => {
      expect(rollupOrderStatus(['returned', 'cancelled'])).toBe('closed');
      expect(rollupOrderStatus(['cancelled', 'returned'])).toBe('closed');
    });
  });
});

describe('isLateForBuyer', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  const past = new Date('2026-11-25T11:59:59Z');

  it('ship-by has passed and it was not picked up', () => {
    for (const s of ['pending', 'confirmed', 'packed'] as const) {
      expect(isLateForBuyer(s, past, now)).toBe(true);
      expect(isLateForBuyer(s, now, now)).toBe(false);
      expect(isLateForBuyer(s, null, now)).toBe(false);
    }
    for (const s of ['picked_up', 'delivered', 'returning', 'returned', 'cancelled'] as const) {
      expect(isLateForBuyer(s, past, now)).toBe(false);
    }
  });
});
