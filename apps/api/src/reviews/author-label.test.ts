import { describe, expect, it } from 'vitest';
import { anonymizedEmail } from '@shopnetic/contracts';
import { FORMER_CUSTOMER, maskEmail } from './author-label.js';

describe('maskEmail', () => {
  it('shows the first letter and stars, or the fallback', () => {
    expect(maskEmail('ana@example.test', 'Customer')).toBe('a***');
    expect(maskEmail(null, 'Customer')).toBe('Customer');
    expect(maskEmail('', 'Verified Buyer')).toBe('Verified Buyer');
  });

  it('an anonymized author is a "Former customer" (plan/43 BM-D3)', () => {
    expect(maskEmail(anonymizedEmail('01a1f20b-c2f3-7481-ba1d-ced8f58258bd'), 'Customer')).toBe(
      FORMER_CUSTOMER,
    );
  });
});
