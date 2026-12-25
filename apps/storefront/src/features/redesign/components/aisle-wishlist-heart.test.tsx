import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AisleWishlistHeart, WISHLIST_STORAGE_KEY } from './aisle-wishlist-heart';

describe('AisleWishlistHeart (plan/54 SR-D11, D1)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('saves and removes an item in localStorage and toggles aria-pressed', () => {
    render(
      <AisleWishlistHeart
        entry={{
          slug: 'classic-cotton-tee',
          title: 'Classic Cotton Tee',
          imageUrl: null,
          priceMinor: 1999,
          currency: 'USD',
          aisle: 'style',
          inStock: true,
        }}
      />,
    );

    const btn = screen.getByRole('button', { name: /save classic cotton tee to wishlist/i });
    expect(btn.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    const saved = JSON.parse(window.localStorage.getItem(WISHLIST_STORAGE_KEY) ?? '[]') as Array<{
      slug: string;
    }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]?.slug).toBe('classic-cotton-tee');

    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(window.localStorage.getItem(WISHLIST_STORAGE_KEY) ?? '[]')).toHaveLength(0);
  });
});
