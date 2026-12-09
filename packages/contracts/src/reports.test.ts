import { describe, expect, it } from 'vitest';
import { REPORT_CSV_COLUMNS, reportRangeQuerySchema, reportTileSchema } from './reports.js';

describe('report contracts (plan/30 RP-T5)', () => {
  it('validates date range bounds, valid calendar dates, and default granularity', () => {
    const ok = reportRangeQuerySchema.parse({ from: '2026-01-01', to: '2026-12-31' });
    expect(ok.granularity).toBe('day');

    // Leap-year 366 inclusive days passes
    expect(reportRangeQuerySchema.safeParse({ from: '2024-01-01', to: '2024-12-31' }).success).toBe(
      true,
    );

    // 367 days fails with field-level issue on `to`
    const overMax = reportRangeQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-02' });
    expect(overMax.success).toBe(false);
    if (!overMax.success) {
      expect(overMax.error.issues[0]?.path).toEqual(['to']);
      expect(overMax.error.issues[0]?.message).toContain('366');
    }

    // to < from fails on `to`
    const reversed = reportRangeQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-09' });
    expect(reversed.success).toBe(false);
    if (!reversed.success) {
      expect(reversed.error.issues[0]?.path).toEqual(['to']);
    }

    // Bad calendar date fails on `from`
    const badDate = reportRangeQuerySchema.safeParse({ from: '2026-02-30', to: '2026-03-01' });
    expect(badDate.success).toBe(false);
    if (!badDate.success) {
      expect(badDate.error.issues[0]?.path).toEqual(['from']);
    }
  });

  it('parses tiles with nullable comparisons and non-empty CSV column lists', () => {
    const tile = reportTileSchema.parse({
      key: 'grossSales',
      unit: 'money',
      value: '4500',
      previous: null,
      lastYear: null,
      deltaPreviousBps: null,
      deltaLastYearBps: null,
    });
    expect(tile.previous).toBeNull();
    expect(tile.lastYear).toBeNull();

    for (const cols of Object.values(REPORT_CSV_COLUMNS)) {
      expect(cols.length).toBeGreaterThan(0);
    }
  });
});
