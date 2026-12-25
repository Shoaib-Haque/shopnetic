import { describe, expect, it } from 'vitest';
import { healthText, lastFullWeek, salesText, tasksText } from './seller-weekly-digest.js';

const none = {
  toConfirm: 0,
  toPack: 0,
  returnsToInspect: 0,
  disputesToAnswer: 0,
  messagesWaiting: 0,
};
const sales = (gross: bigint) => ({
  grossSalesMinor: gross,
  refundsMinor: 500n,
  paidParcels: 3,
  units: 4,
});
const iso = (w: { from: Date; to: Date }) =>
  [w.from, w.to].map((d) => d.toISOString().slice(0, 10));

describe('weekly digest texts (plan/53 SD4)', () => {
  it('takes the last Monday to Sunday, also in the winter and summer send hour and on a late run', () => {
    const week = ['2026-12-21', '2026-12-27'];
    expect(iso(lastFullWeek(new Date('2026-12-28T14:00:00Z')))).toEqual(week);
    expect(iso(lastFullWeek(new Date('2027-01-03T23:59:00Z')))).toEqual(week);
    expect(iso(lastFullWeek(new Date('2027-07-05T13:00:00Z')))).toEqual([
      '2027-06-28',
      '2027-07-04',
    ]);
  });

  it('compares sales with the week before only when there was something', () => {
    expect(salesText(sales(11_200n), sales(10_000n))).toContain(
      '$112.00 (up 12% on the week before)',
    );
    expect(salesText(sales(5_000n), sales(10_000n))).toContain('(down 50% on the week before)');
    expect(salesText(sales(10_000n), sales(10_000n))).toContain('(same as the week before)');
    expect(salesText(sales(123_456n), sales(0n)).split('\n')).toEqual([
      'Sales: $1,234.56',
      'Paid parcels: 3',
      'Units: 4',
      'Refunds: $5.00',
    ]);
  });

  it('lists only open work, with singular and plural', () => {
    expect(tasksText({ ...none, toConfirm: 1, messagesWaiting: 2 })).toBe(
      '- 1 order to confirm\n- 2 buyer messages waiting for a reply',
    );
    expect(tasksText(none)).toBe('Nothing is waiting for you.');
  });

  it('says when there are not enough orders for health', () => {
    expect(healthText(undefined)).toBe('Not enough orders yet');
  });
});
