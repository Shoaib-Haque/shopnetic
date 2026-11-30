import { describe, expect, it } from 'vitest';
import { toDatetimeLocal, toIsoFromLocal } from './datetime-local';

describe('datetime-local helpers', () => {
  it('formats in local time and round-trips ISO -> input -> ISO to the same instant', () => {
    const original = '2026-11-30T03:41:00.000Z';
    const d = new Date(original);
    const pad = (n: number) => String(n).padStart(2, '0');
    const expectedLocal = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

    const local = toDatetimeLocal(original);
    expect(local).toBe(expectedLocal);

    const roundTripped = toIsoFromLocal(local);
    expect(roundTripped).toBe(original);
    // Second save must not drift
    expect(toIsoFromLocal(toDatetimeLocal(roundTripped))).toBe(original);
  });
});
