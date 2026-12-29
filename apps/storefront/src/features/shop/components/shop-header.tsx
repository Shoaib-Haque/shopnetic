import Form from 'next/form';
import { getTranslations } from 'next-intl/server';
import { BadgeCheck, CalendarDays, MapPin, Search } from 'lucide-react';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { Monogram, cn } from '@shopnetic/ui';
import { SellerRating, formatSellerRatingAvg } from './seller-rating';
import { MessageSellerButton } from '@/features/messaging/message-seller-button';

interface ShopHeaderProps {
  shop: StorefrontSellerProfile;
  locale: string;
  basePath: string;
  /** Current in-store query, kept in the box after searching. */
  q: string | undefined;
  /** The redesign (plan/54): colour band and large name. */
  aisles?: boolean;
}

function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Store header band (plan/40 section 5.8): banner, identity, trust facts and
 * an in-store search box (GET form, works without JS).
 */
export async function ShopHeader({ shop, locale, basePath, q, aisles = false }: ShopHeaderProps) {
  const t = await getTranslations('catalog.seller');
  const since = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
    new Date(shop.createdAt),
  );
  const avg = formatSellerRatingAvg(shop.ratingAvg, locale);

  return (
    <header className="overflow-hidden rounded-card bg-surface shadow-1">
      <div
        aria-hidden="true"
        className={cn('h-24 overflow-hidden sm:h-32', aisles ? 'a-tech bg-[var(--a)]' : 'bg-band')}
      >
        {/* A picture, not a CSS background: the address comes from the seller (RV-27). */}
        {shop.bannerUrl ? (
          <img src={shop.bannerUrl} alt="" className="h-full w-full object-cover" />
        ) : null}
      </div>
      <div className="flex flex-col gap-4 px-4 pb-4 sm:flex-row sm:items-end sm:justify-between sm:px-6 sm:pb-5">
        <div className="flex items-end gap-4">
          <div className="-mt-10 flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-card border-4 border-surface bg-surface shadow-1">
            {shop.logoUrl ? (
              <img
                src={shop.logoUrl}
                alt={t('logoAlt', { name: shop.storeName })}
                className="h-full w-full object-cover"
              />
            ) : (
              <Monogram name={shop.storeName} size="lg" decorative className="size-full" />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1 pt-2">
            <h1
              className={cn(
                'flex flex-wrap items-center gap-2 text-foreground',
                aisles ? 'aisle-heading text-[clamp(1.8rem,4vw,3.2rem)]' : 'text-h1',
              )}
            >
              {shop.storeName}
              {shop.isVerified && (
                <span className="inline-flex items-center gap-1 rounded-full bg-success-muted px-2 py-0.5 text-caption text-success">
                  <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('verified')}
                </span>
              )}
            </h1>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-muted-foreground">
              <li>
                <SellerRating
                  count={shop.ratingCount}
                  avgText={avg}
                  countText={t('ratingCount', { count: shop.ratingCount })}
                  label={t('ratingLabel', { avg, count: shop.ratingCount })}
                  newSellerText={t('newSeller')}
                />
              </li>
              <li>{t('productCount', { count: shop.productCount })}</li>
              <li className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                {t('basedIn', { country: countryName(shop.country, locale) })}
              </li>
              <li className="inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                {t('sellingSince', { date: since })}
              </li>
              {shop.replyBucket ? (
                <li data-testid="shop-reply-bucket">{t(`replyBuckets.${shop.replyBucket}`)}</li>
              ) : null}
            </ul>
            <div className="pt-2">
              <MessageSellerButton sellerId={shop.id} locale={locale} />
            </div>
          </div>
        </div>

        <Form
          action={basePath}
          role="search"
          aria-label={t('searchLabel')}
          className="flex w-full sm:w-72"
        >
          <label htmlFor="shop-search" className="sr-only">
            {t('searchLabel')}
          </label>
          <input
            id="shop-search"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={200}
            placeholder={t('searchPlaceholder', { name: shop.storeName })}
            className="h-11 min-w-0 flex-1 rounded-l-control border border-r-0 border-input bg-surface px-3 text-body-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="submit"
            aria-label={t('searchSubmit')}
            className="flex h-11 w-11 items-center justify-center rounded-r-control bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        </Form>
      </div>
      {shop.description && (
        <p className="border-t border-border px-4 py-3 text-body-sm text-muted-foreground sm:px-6">
          {shop.description}
        </p>
      )}
    </header>
  );
}
