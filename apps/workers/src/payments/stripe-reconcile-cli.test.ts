import { describe, expect, it } from 'vitest';
import { resolveCliReconcileDay } from '../scripts/stripe-reconcile.js';

describe('stripe-reconcile CLI day validation (S5-fix3 M1)', () => {
  const now = new Date('2026-12-04T10:00:00.000Z');

  it('refuses today and future days, and accepts yesterday', () => {
    expect(() => resolveCliReconcileDay(['--day=2026-12-04'], now)).toThrow(
      'Day 2026-12-04 is not over yet (UTC); pick a past day.',
    );
    expect(() => resolveCliReconcileDay(['--day=2026-12-05'], now)).toThrow(
      'Day 2026-12-05 is not over yet (UTC); pick a past day.',
    );
    expect(resolveCliReconcileDay(['--day=2026-12-03'], now)).toBe('2026-12-03');
    expect(resolveCliReconcileDay([], now)).toBe('2026-12-03');
  });
});
