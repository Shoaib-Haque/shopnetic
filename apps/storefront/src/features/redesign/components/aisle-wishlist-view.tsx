'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertCircle, Heart, Trash2, WifiOff } from 'lucide-react';
import { DUMMY_MEDIA_PLACEHOLDER, cn, notify } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';
import {
  clearWishlist,
  refreshWishlist,
  toggleWishlist,
  useWishlist,
  type WishlistEntry,
} from '../wishlist-store';
import { AislePrice } from './aisle-price';

interface AisleWishlistViewProps {
  locale: string;
}

/** Wishlist page (plan/54 SR4): the account's list when signed in, else this device's. */
export function AisleWishlistView({ locale }: AisleWishlistViewProps) {
  const t = useTranslations('catalog.wishlist');
  const tDepartment = useTranslations('catalog.redesign.departments');
  const { items, status, overLimit } = useWishlist();
  const [clearing, setClearing] = useState(false);

  // Prices and stock may be old when the list was read on an earlier page.
  useEffect(() => {
    void refreshWishlist();
  }, []);

  async function removeItem(item: WishlistEntry) {
    const result = await toggleWishlist(item);
    if (result === 'offline' || result === 'error') notify.error(t(result));
  }

  async function clearAll() {
    setClearing(true);
    if (!(await clearWishlist())) notify.error(t('error'));
    setClearing(false);
  }

  if (status === 'error' || status === 'offline') {
    const Icon = status === 'offline' ? WifiOff : AlertCircle;
    return (
      <section role="alert" className="px-[var(--gut)] py-20 text-center">
        <Icon className="mx-auto mb-4 size-8 text-[var(--soft)]" aria-hidden="true" />
        <h1 className="aisle-heading text-3xl text-[var(--ink)]">
          {t(status === 'offline' ? 'offline' : 'loadError')}
        </h1>
        <button type="button" onClick={() => void refreshWishlist()} className="aisle-btn mt-6">
          {t('tryAgain')}
        </button>
      </section>
    );
  }

  if (status === 'loading' && items.length === 0) {
    return (
      <div role="status" className="px-[var(--gut)] py-16 text-sm text-[var(--soft)]">
        {t('loading')}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <section className="px-[var(--gut)] py-20 text-center">
        <div className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-[var(--mist)]">
          <Heart className="size-7 text-[var(--soft)]" aria-hidden="true" />
        </div>
        <h1 className="aisle-heading text-3xl text-[var(--ink)]">{t('emptyTitle')}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--soft)]">{t('emptyBody')}</p>
        <Link href={`/${locale}/search`} className="aisle-btn mt-6">
          {t('explore')}
        </Link>
      </section>
    );
  }

  return (
    <section>
      <div className="aisle-head !pt-10">
        <div>
          <h1 className="aisle-heading text-[clamp(2.2rem,5vw,4rem)] text-[var(--ink)]">
            {t('title', { count: items.length })}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--soft)]">
            {t(status === 'guest' ? 'onDevice' : 'synced')}
          </p>
          {overLimit > 0 ? (
            <p role="status" className="mt-1.5 text-sm font-semibold text-[var(--ink)]">
              {t('overLimit', { count: overLimit })}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          disabled={clearing}
          onClick={() => void clearAll()}
          className="aisle-btn aisle-btn-line"
        >
          {t('clearAll')}
        </button>
      </div>

      <div className="aisle-quilt aisle-quilt-gap px-[var(--gut)]">
        {items.map((item) => {
          const token = resolveAisleColor({ colorToken: item.aisle });
          const isRemoved = item.removed || !item.slug;
          return (
            <article
              key={item.productId}
              className={cn(
                'aisle-tile',
                aisleClassName(token),
                item.imageUrl && item.imageIsCutout === false && 'photo-style',
                isRemoved && 'opacity-75',
              )}
            >
              {isRemoved ? (
                <span className="aisle-off">{t('removed')}</span>
              ) : !item.inStock ? (
                <span className="aisle-off">{t('soldOut')}</span>
              ) : null}
              <button
                type="button"
                onClick={() => void removeItem(item)}
                aria-label={t('remove', { title: item.title })}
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
                  {localized(item.departmentName, locale, tDepartment(token))}
                </span>
                <h2 className="aisle-tile-tt">
                  {item.slug && !isRemoved ? (
                    <Link href={`/${locale}/p/${item.slug}`}>{item.title}</Link>
                  ) : (
                    <span>{item.title}</span>
                  )}
                </h2>
                <div className="aisle-tile-row">
                  {isRemoved ? (
                    <span className="text-sm font-semibold">{t('gone')}</span>
                  ) : item.priceMinor !== null ? (
                    <div>
                      {item.priceFrom ? (
                        <span className="block text-xs font-semibold">{t('from')}</span>
                      ) : null}
                      <AislePrice
                        amountMinor={item.priceMinor}
                        currency={item.currency}
                        size="md"
                      />
                    </div>
                  ) : (
                    <span className="text-sm font-semibold">{t('noPrice')}</span>
                  )}
                  {item.slug && !isRemoved ? (
                    <Link
                      href={`/${locale}/p/${item.slug}`}
                      className="aisle-btn !min-h-[44px] !px-4 text-sm"
                    >
                      {t('view')}
                    </Link>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
