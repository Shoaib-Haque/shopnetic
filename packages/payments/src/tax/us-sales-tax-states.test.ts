import { describe, expect, it } from 'vitest';
import { US_NO_SALES_TAX_STATES, US_SALES_TAX_STATES } from './us-sales-tax-states.js';

describe('US sales tax states (plan/33 TX-D2)', () => {
  it('lists 45 states plus DC, no duplicates, none of the no-sales-tax states', () => {
    expect(US_SALES_TAX_STATES).toHaveLength(46);
    expect(new Set(US_SALES_TAX_STATES).size).toBe(46);
    expect(US_SALES_TAX_STATES).toContain('DC');
    for (const s of US_NO_SALES_TAX_STATES) expect(US_SALES_TAX_STATES).not.toContain(s);
    expect(US_SALES_TAX_STATES.length + US_NO_SALES_TAX_STATES.length).toBe(51);
  });
});
