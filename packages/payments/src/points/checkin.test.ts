import { describe, expect, it } from 'vitest';
import { addDays, checkinPoints, localDay, nextStreakDay } from './checkin.js';

describe('C6b daily check-in rules (plan/34 CI1, CP-D46, CP-D52)', () => {
  it('uses the buyer’s own date', () => {
    const now = new Date('2026-12-01T22:30:00.000Z');
    expect(localDay(now, 'UTC')).toBe('2026-12-01');
    expect(localDay(now, 'Asia/Dubai')).toBe('2026-12-02');
    expect(localDay(now, 'America/Los_Angeles')).toBe('2026-12-01');
    expect(localDay(now, 'Not/AZone')).toBe('2026-12-01');
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('continues the streak only from yesterday, and restarts after day 7', () => {
    expect(nextStreakDay(null, '2026-12-02')).toBe(1);
    expect(nextStreakDay({ day: '2026-12-01', streakDay: 3 }, '2026-12-02')).toBe(4);
    expect(nextStreakDay({ day: '2026-11-30', streakDay: 3 }, '2026-12-02')).toBe(1);
    expect(nextStreakDay({ day: '2026-12-01', streakDay: 7 }, '2026-12-02')).toBe(1);
  });

  it('gives 5 points, and 55 on the 7th day', () => {
    expect(checkinPoints(1)).toBe(5);
    expect(checkinPoints(6)).toBe(5);
    expect(checkinPoints(7)).toBe(55);
  });
});
