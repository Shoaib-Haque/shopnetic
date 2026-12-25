'use client';

import { useTranslations } from 'next-intl';
import { Heart } from 'lucide-react';
import { cn, notify } from '@shopnetic/ui';
import { toggleWishlist, useWishlist, type NewWishlistEntry } from '../wishlist-store';

interface AisleWishlistHeartProps {
  entry: NewWishlistEntry;
  className?: string;
}

/** Wishlist heart on tiles and the product page (plan/54 SR-D11, SR-Q9). */
export function AisleWishlistHeart({ entry, className }: AisleWishlistHeartProps) {
  const t = useTranslations('catalog.wishlist');
  const { items } = useWishlist();
  const saved = items.some((x) => x.productId === entry.productId);

  async function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    const result = await toggleWishlist(entry);
    if (result === 'full' || result === 'offline' || result === 'error') notify.error(t(result));
  }

  return (
    <button
      type="button"
      onClick={(e) => void toggle(e)}
      aria-pressed={saved}
      aria-label={t(saved ? 'remove' : 'save', { title: entry.title })}
      className={cn('aisle-heart', className)}
    >
      <Heart
        className={cn('size-[18px]', saved ? 'fill-[#c81e3a] text-[#c81e3a]' : 'text-[#0d1f2b]')}
        aria-hidden="true"
      />
    </button>
  );
}
