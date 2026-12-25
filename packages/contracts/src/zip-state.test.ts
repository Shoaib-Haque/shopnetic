import { describe, expect, it } from 'vitest';
import { US_STATES } from './address.js';
import { zipEstimateQuerySchema } from './shipping.js';
import { stateForZip } from './zip-state.js';

describe('stateForZip', () => {
  it.each([
    ['10001', 'NY'],
    ['99501', 'AK'],
    ['90210-1234', 'CA'],
    ['96813', 'HI'],
    ['02108', 'MA'],
    ['05401', 'VT'],
    ['05501', 'MA'],
    ['20001', 'DC'],
    ['20101', 'VA'],
    ['73301', 'TX'],
    ['73102', 'OK'],
    ['79901', 'TX'],
    ['83001', 'WY'],
  ])('%s is in %s', (zip, state) => {
    expect(stateForZip(zip)).toBe(state);
  });

  it.each(['00901', '00801', '09012', '34001', '96201', '96910', '00000', 'abc12', ''])(
    'knows no state for %s (territory, military, unused or not a ZIP code)',
    (zip) => {
      expect(stateForZip(zip)).toBeNull();
    },
  );

  it('can reach every state we deliver to', () => {
    const reached = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const state = stateForZip(String(i).padStart(3, '0'));
      if (state) reached.add(state);
    }
    expect([...reached].sort()).toEqual([...US_STATES].sort());
  });
});

describe('zipEstimateQuerySchema', () => {
  it('takes five digits or ZIP+4 and refuses the rest', () => {
    expect(zipEstimateQuerySchema.safeParse({ postalCode: ' 10001 ' }).success).toBe(true);
    expect(zipEstimateQuerySchema.safeParse({ postalCode: '10001-1234' }).success).toBe(true);
    for (const postalCode of ['00000', 'abc12', '1000', '', '100012'])
      expect(zipEstimateQuerySchema.safeParse({ postalCode }).success).toBe(false);
  });
});
