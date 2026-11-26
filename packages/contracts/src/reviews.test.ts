import { describe, expect, it } from 'vitest';
import {
  MAX_REVIEW_MEDIA,
  createDisputeInputSchema,
  createMisinformationReportInputSchema,
  createReviewInputSchema,
  moderateReviewInputSchema,
} from './reviews.js';

const UUID = '01936a1e-7c00-7000-8000-000000000001';

describe('reviews contracts', () => {
  it('validates createReviewInputSchema bounds and media cap', () => {
    const ok = createReviewInputSchema.safeParse({
      productId: UUID,
      rating: 5,
      title: 'Solid build',
      body: 'Arrived on time and matches the description.',
      mediaKeys: ['reviews/a.jpg', 'reviews/b.jpg'],
    });
    expect(ok.success).toBe(true);

    const tooManyMedia = createReviewInputSchema.safeParse({
      productId: UUID,
      rating: 5,
      title: 'Solid build',
      body: 'Arrived on time and matches the description.',
      mediaKeys: Array.from({ length: MAX_REVIEW_MEDIA + 1 }, (_, i) => `k-${i}.jpg`),
    });
    expect(tooManyMedia.success).toBe(false);

    const badRating = createReviewInputSchema.safeParse({
      productId: UUID,
      rating: 6,
      title: 'Solid build',
      body: 'Arrived on time and matches the description.',
    });
    expect(badRating.success).toBe(false);
  });

  it('validates moderation, report, and dispute inputs', () => {
    expect(moderateReviewInputSchema.safeParse({ action: 'publish' }).success).toBe(true);
    expect(
      createMisinformationReportInputSchema.safeParse({
        targetType: 'product',
        targetId: UUID,
        reasonCategory: 'counterfeit',
        evidenceText: 'Serial number does not match brand packaging.',
      }).success,
    ).toBe(true);
    expect(
      createDisputeInputSchema.safeParse({
        subOrderId: UUID,
        claimReason: 'not_received',
        message: 'Courier marked delivered but nothing arrived at my door.',
      }).success,
    ).toBe(true);
  });
});
