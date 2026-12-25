import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linkPreview } from './link-preview';

describe('linkPreview (plan/54 SR-P14)', () => {
  it('uses the picture of the page', () => {
    const preview = linkPreview({ title: 'Skillet', imageUrl: 'https://cdn.example.test/a.webp' });
    expect(preview.openGraph?.images).toEqual([{ url: 'https://cdn.example.test/a.webp' }]);
    expect(preview.twitter).toEqual({ card: 'summary' });
  });

  it('falls back to a picture of the shop that exists', () => {
    const preview = linkPreview({ title: 'Fashion', imageUrl: null });
    expect(preview.openGraph?.images).toMatchObject([{ url: '/og/shopnetic.png' }]);
    expect(existsSync(new URL('../../public/og/shopnetic.png', import.meta.url))).toBe(true);
  });
});
