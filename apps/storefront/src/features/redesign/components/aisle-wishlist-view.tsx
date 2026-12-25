'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Heart, Trash2 } from 'lucide-react';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';
import { aisleClassName, aisleShortLabel, resolveAisleColor } from '../aisle-palette';
import { AislePrice } from './aisle-price';
import {
  readWishlist,
  WISHLIST_EVENT,
  writeWishlist,
  type WishlistEntry,
} from './aisle-wishlist-heart';

interface AisleWishlistViewProps {
  locale: string;
}

/**
 * Wishlist page view (plan/54 SR4, SR-D11, SR-Q9).
 * Works immediately for guests and signed-in buyers; removes stale/unwanted items
 * with clear sold-out badges (Group D tests D1–D3).
 */
export function AisleWishlistView({ locale }: AisleWishlistViewProps) {
  const [items, setItems] = useState<WishlistEntry[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const sync = () => setItems(readWishlist());
    sync();
    setHydrated(true);
    window.addEventListener(WISHLIST_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(WISHLIST_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  function removeItem(slug: string) {
    const next = readWishlist().filter((x) => x.slug !== slug);
    writeWishlist(next);
    setItems(next);
  }

  function clearAll() {
    writeWishlist([]);
    setItems([]);
  }

  if (!hydrated) {
    return (
      <div className="px-[var(--gut)] py-16 text-sm text-[var(--soft)]">Loading wishlist…</div>
    );
  }

  if (items.length === 0) {
    return (
      <section className="px-[var(--gut)] py-20 text-center">
        <div className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-[var(--mist)]">
          <Heart className="size-7 text-[var(--soft)]" aria-hidden="true" />
        </div>
        <h1 className="aisle-heading text-3xl text-[var(--ink)]">Your wishlist is empty</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--soft)]">
          Tap the heart on any product tile or product page to save favourites here.
        </p>
        <Link href={`/${locale}/search`} className="aisle-btn mt-6">
          Explore products
        </Link>
      </section>
    );
  }

  return (
    <section>
      <div className="aisle-head !pt-10">
        <div>
          <h1 className="aisle-heading text-[clamp(2.2rem,5vw,4rem)] text-[var(--ink)]">
            Saved items ({items.length})
          </h1>
          <p className="mt-1.5 text-sm text-[var(--soft)]">
            Saved on this device so you can keep browsing without signing in.
          </p>
        </div>
        <button type="button" onClick={clearAll} className="aisle-btn aisle-btn-line">
          Clear all
        </button>
      </div>

      <div className="aisle-quilt">
        {items.map((item) => {
          const token = resolveAisleColor({ colorToken: item.aisle });
          return (
            <article key={item.slug} className={`aisle-tile ${aisleClassName(token)}`}>
              {!item.inStock ? <span className="aisle-off">Sold out</span> : null}
              <button
                type="button"
                onClick={() => removeItem(item.slug)}
                aria-label={`Remove ${item.title} from wishlist`}
                className="aisle-heart"
              >
                <Trash2 className="size-4 text-[#0d1f2b]" aria-hidden="true" />
              </button>
              <div className="aisle-tile-im">
                <img
                  src={item.imageUrl ?? DUMMY_MEDIA_PLACEHOLDER}
                  alt={item.title}
                  className="main-img"
                  loading="lazy"
                />
              </div>
              <div className="aisle-tile-body flex flex-1 flex-col">
                <span className="mb-1 text-[0.75rem] font-semibold uppercase tracking-[0.04em] opacity-85">
                  {aisleShortLabel(token)}
                </span>
                <h2 className="aisle-tile-tt">
                  <Link href={`/${locale}/p/${item.slug}`}>{item.title}</Link>
                </h2>
                <div className="aisle-tile-row">
                  {item.priceMinor !== null ? (
                    <AislePrice amountMinor={item.priceMinor} currency={item.currency} size="md" />
                  ) : (
                    <span className="text-sm font-semibold">Unavailable</span>
                  )}
                  <Link
                    href={`/${locale}/p/${item.slug}`}
                    className="aisle-btn !min-h-[44px] !px-4 text-sm"
                  >
                    View
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
