import { describe, expect, it } from 'vitest';
import { csvEscape, formatMinorUsd } from './report-buckets.js';

describe('report-buckets CSV escaping & formula guard', () => {
  it('prefixes leading =, +, -, @, tab, and CR on text cells', () => {
    expect(csvEscape('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(csvEscape('+1+1')).toBe("'+1+1");
    expect(csvEscape('-cmd')).toBe("'-cmd");
    expect(csvEscape('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(csvEscape('\tcmd')).toBe("'\tcmd");
    expect(csvEscape('\rcmd')).toBe('"\'\rcmd"');
    expect(csvEscape('Normal Product, Pro')).toBe('"Normal Product, Pro"');
  });

  it('never prefixes negative money strings when numeric is true', () => {
    const neg = formatMinorUsd(-4100n);
    expect(neg).toBe('-41.00');
    expect(csvEscape(neg, { numeric: true })).toBe('-41.00');
  });
});
