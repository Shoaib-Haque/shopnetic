'use client';

import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { cn } from '@shopnetic/ui';

export const WISHLIST_STORAGE_KEY = 'sn-wishlist';
export const WISHLIST_EVENT = 'sn-wishlist-change';

export interface WishlistEntry {
  slug: string;
  title: string;
  imageUrl: string | null;
  priceMinor: number | null;
  currency: string;
  aisle: string;
  inStock: boolean;
  addedAt: string;
}

export function readWishlist(): WishlistEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WishlistEntry[]) : [];
  } catch {
    return [];
  }
}

export function writeWishlist(entries: WishlistEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(entries));
    window.dispatchEvent(new CustomEvent(WISHLIST_EVENT, { detail: { count: entries.length } }));
  } catch {
    // Storage quota or private mode
  }
}

interface AisleWishlistHeartProps {
  entry: Omit<WishlistEntry, 'addedAt'>;
  className?: string;
}

/**
 * Guest-capable wishlist heart toggle (plan/54 SR-D11, SR-Q9).
 * Syncs across tiles, PDP, header badge, and /wishlist via custom DOM events.
 */
export function AisleWishlistHeart({ entry, className }: AisleWishlistHeartProps) {
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const sync = () => {
      const list = readWishlist();
      setSaved(list.some((x) => x.slug === entry.slug));
    };
    sync();
    window.addEventListener(WISHLIST_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(WISHLIST_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [entry.slug]);

  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    const list = readWishlist();
    const exists = list.some((x) => x.slug === entry.slug);
    const next = exists
      ? list.filter((x) => x.slug !== entry.slug)
      : [{ ...entry, addedAt: new Date().toISOString() }, ...list];
    setSaved(!exists);
    writeWishlist(next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${entry.title} from wishlist` : `Save ${entry.title} to wishlist`}
      className={cn('aisle-heart', className)}
    >
      <Heart
        className={cn('size-[18px]', saved ? 'fill-[#c81e3a] text-[#c81e3a]' : 'text-[#0d1f2b]')}
        aria-hidden="true"
      />
    </button>
  );
}
