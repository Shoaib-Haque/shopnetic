import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type {
  PublicCampaignDetail,
  PublicCampaignProductsResponse,
  PublicCampaignSort,
} from '@shopnetic/contracts';
import { EmptyState, Skeleton, Surface, buttonVariants, cn } from '@shopnetic/ui';
import { ProductTile } from '@/features/catalog/components/product-card';
import { LISTING_GRID_CLASS } from '@/features/catalog/listing/grid';
import {
  AisleTileSkeleton,
  ProductCardSkeleton,
} from '@/features/catalog/listing/listing-skeleton';
import { SortSelect } from '@/features/catalog/listing/sort-select';
import { AisleCampaignTile } from '@/features/redesign/components/aisle-campaign-tile';
import { localized } from '@/lib/localized';
import { CampaignCountdown } from './campaign-countdown';
import { RemindMeButton } from './remind-me-button';

export function campaignHref(
  locale: string,
  slug: string,
  params: { category?: string; sort?: PublicCampaignSort; page?: number },
): string {
  const qs = new URLSearchParams();
  if (params.category) qs.set('category', params.category);
  if (params.sort && params.sort !== 'discount_desc') qs.set('sort', params.sort);
  if (params.page && params.page > 1) qs.set('page', String(params.page));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return `/${locale}/campaigns/${slug}${suffix}`;
}

export interface CampaignLandingViewProps {
  campaign: PublicCampaignDetail;
  locale: string;
  /** The products while the campaign is live. */
  children?: ReactNode;
}

export function CampaignLandingView({ campaign, locale, children }: CampaignLandingViewProps) {
  const t = useTranslations('catalog.campaigns');
  const title = localized(campaign.name, locale, campaign.slug);
  const description = campaign.description ? localized(campaign.description, locale, '') : '';
  const hasBanner = Boolean(campaign.bannerUrl || campaign.bannerMobileUrl);
  const desktopSrc = campaign.bannerUrl ?? campaign.bannerMobileUrl;
  const mobileSrc = campaign.bannerMobileUrl ?? campaign.bannerUrl;

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-6">
      <header className="overflow-hidden rounded-card bg-surface shadow-1">
        {hasBanner && desktopSrc && (
          <picture className="block w-full bg-surface-sunken">
            {mobileSrc && <source media="(max-width: 767px)" srcSet={mobileSrc} />}
            <img
              src={desktopSrc}
              alt={title}
              className="aspect-[3/2] w-full object-cover md:aspect-[16/5]"
            />
          </picture>
        )}
        <div className="flex flex-col gap-2 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-h1 font-bold text-foreground">{title}</h1>
            {campaign.status === 'scheduled' && (
              <div className="flex flex-wrap items-center gap-3">
                <CampaignCountdown
                  targetAt={campaign.startsAt}
                  type={campaign.type}
                  mode="starts"
                  refreshOnZero
                  retryRefresh
                  locale={locale}
                  className="text-body-sm"
                />
                <RemindMeButton slug={campaign.slug} locale={locale} />
              </div>
            )}
            {campaign.status === 'live' && (
              <CampaignCountdown
                targetAt={campaign.endsAt}
                type={campaign.type}
                mode="ends"
                refreshOnZero
                retryRefresh
                locale={locale}
                className="text-body-sm"
              />
            )}
          </div>
          {description && (
            <p className="max-w-3xl text-body text-muted-foreground">{description}</p>
          )}
        </div>
      </header>

      {campaign.status === 'scheduled' && (
        <Surface padding="md" className="text-center">
          <p className="text-body text-muted-foreground">{t('scheduledNotice')}</p>
        </Surface>
      )}

      {campaign.status === 'ended' && (
        <Surface padding="md" className="flex flex-col items-center gap-4 text-center">
          <div className="space-y-1">
            <h2 className="text-h2 font-semibold text-foreground">{t('endedTitle')}</h2>
            <p className="text-body text-muted-foreground">{t('endedBody', { name: title })}</p>
          </div>
          <Link href={`/${locale}`} className={buttonVariants()}>
            {t('backHome')}
          </Link>
          {campaign.runningCampaigns.length > 0 && (
            <div className="mt-2 flex flex-col items-center gap-2">
              <p className="text-body-sm font-medium text-foreground">
                {t('runningCampaignsTitle')}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {campaign.runningCampaigns.map((rc) => (
                  <Link
                    key={rc.id}
                    href={`/${locale}/campaigns/${rc.slug}`}
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')}
                  >
                    {localized(rc.name, locale, rc.slug)}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </Surface>
      )}

      {children}
    </main>
  );
}

export interface CampaignProductsProps {
  campaign: PublicCampaignDetail;
  productsResponse: PublicCampaignProductsResponse;
  locale: string;
  activeCategory: string;
  activeSort: PublicCampaignSort;
  pagination?: ReactNode;
  /** Colour tiles of the redesign (plan/54). */
  aisles?: boolean;
}

/** Category filter, sort and product grid of a live campaign. */
export function CampaignProducts({
  campaign,
  productsResponse,
  locale,
  activeCategory,
  activeSort,
  pagination,
  aisles = false,
}: CampaignProductsProps) {
  const t = useTranslations('catalog.campaigns');
  const title = localized(campaign.name, locale, campaign.slug);
  const description = campaign.description ? localized(campaign.description, locale, '') : '';

  const sortOptions: { value: PublicCampaignSort; label: string; href: string }[] = [
    {
      value: 'discount_desc',
      label: t('sortOptions.discount_desc'),
      href: campaignHref(locale, campaign.slug, {
        category: activeCategory,
        sort: 'discount_desc',
      }),
    },
    {
      value: 'price_asc',
      label: t('sortOptions.price_asc'),
      href: campaignHref(locale, campaign.slug, { category: activeCategory, sort: 'price_asc' }),
    },
    {
      value: 'price_desc',
      label: t('sortOptions.price_desc'),
      href: campaignHref(locale, campaign.slug, { category: activeCategory, sort: 'price_desc' }),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      {productsResponse.categories.length > 0 && (
        <nav aria-label={t('categoryFilterLabel')} className="flex flex-wrap items-center gap-2">
          <Link
            href={campaignHref(locale, campaign.slug, { sort: activeSort })}
            className={cn(
              'inline-flex min-h-11 items-center rounded-full border px-3.5 py-2 text-body-sm transition-colors',
              !activeCategory
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface text-foreground hover:bg-muted',
            )}
          >
            {t('allCategories')}
          </Link>
          {productsResponse.categories.map((cat) => {
            const isSelected = activeCategory === cat.slug;
            return (
              <Link
                key={cat.id}
                href={campaignHref(locale, campaign.slug, {
                  category: cat.slug,
                  sort: activeSort,
                })}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-full border px-3.5 py-2 text-body-sm transition-colors',
                  isSelected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-surface text-foreground hover:bg-muted',
                )}
              >
                {localized(cat.nameI18n, locale, cat.slug)} ({cat.count})
              </Link>
            );
          })}
        </nav>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-muted-foreground">
          {t('resultCount', { total: productsResponse.totalCount })}
        </p>
        <SortSelect value={activeSort} label={t('sortLabel')} options={sortOptions} />
      </div>

      {productsResponse.products.length > 0 ? (
        <>
          <ul className={aisles ? 'aisle-quilt aisle-quilt-gap' : LISTING_GRID_CLASS}>
            {productsResponse.products.map((p, i) => (
              <li key={p.productId}>
                {aisles ? (
                  <AisleCampaignTile product={p} locale={locale} priority={i < 4} showClaimed />
                ) : (
                  <ProductTile
                    locale={locale}
                    priority={i < 4}
                    data={{
                      slug: p.slug,
                      title: localized(p.titleI18n, locale, p.slug),
                      brandName: p.brandName,
                      brandSlug: p.brandSlug,
                      imageUrl: p.primaryImageUrl,
                      priceMinor: p.priceMinor,
                      listPriceMinor: p.listPriceMinor,
                      currency: p.currency,
                      inStock: p.inStock,
                      ratingAvg: p.ratingAvg,
                      ratingCount: p.ratingCount,
                      sellerLine: null,
                      campaign: {
                        name: p.campaignName,
                        soldOut: p.campaignSoldOut,
                        type: p.campaignType,
                        endsAt: p.campaignEndsAt,
                        dealClaimedPct: p.dealClaimedPct,
                        showClaimedPct: true,
                      },
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
          {pagination}
        </>
      ) : (
        <EmptyState
          illustration="search"
          title={activeCategory ? t('emptyCategory') : t('empty')}
          description={description || title}
          {...(activeCategory
            ? {
                action: {
                  label: t('showAllProducts'),
                  href: campaignHref(locale, campaign.slug, { sort: activeSort }),
                },
              }
            : {})}
        />
      )}
    </section>
  );
}

/** Same boxes as `CampaignProducts`, while it loads. */
export function CampaignProductsSkeleton({ aisles = false }: { aisles?: boolean }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton variant="shimmer" className="h-11 w-64 max-w-full rounded-full" />
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Skeleton variant="shimmer" className="h-5 w-32" />
        <Skeleton variant="shimmer" className="h-11 w-40 rounded-control" />
      </div>
      <ul className={aisles ? 'aisle-quilt aisle-quilt-gap' : LISTING_GRID_CLASS}>
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i}>{aisles ? <AisleTileSkeleton /> : <ProductCardSkeleton />}</li>
        ))}
      </ul>
    </div>
  );
}
