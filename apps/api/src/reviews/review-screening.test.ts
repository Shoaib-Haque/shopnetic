import { describe, expect, it } from 'vitest';
import { screenReviewText } from './review-screening.js';

describe('screenReviewText', () => {
  it('allows clean product review text', () => {
    expect(screenReviewText('Great quality', 'Fits well and arrived on schedule.')).toEqual({
      flagged: false,
      reason: null,
    });
  });

  it('flags external URLs', () => {
    expect(screenReviewText('Check this out', 'Buy cheaper at https://example.com/deal')).toEqual({
      flagged: true,
      reason: 'external_url',
    });
  });

  it('flags contact details', () => {
    expect(screenReviewText('Contact me', 'Email me at seller@example.com for support')).toEqual({
      flagged: true,
      reason: 'contact_info',
    });
  });

  it('flags prohibited language', () => {
    expect(screenReviewText('Message me', 'Reach out on whatsapp for discount')).toEqual({
      flagged: true,
      reason: 'prohibited_language',
    });
  });
});
