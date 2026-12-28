import type { Metadata } from 'next';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import {
  publicCampaignProductsQuerySchema,
  type PublicCampaignDetail,
  type PublicCampaignProductsQuery,
} from '@shopnetic/contracts';
import { fetchPublicCampaignBySlug, fetchPublicCampaignProducts } from '@/features/catalog/api';
import { Pagination } from '@/features/catalog/listing/pagination';
import {
  CampaignLandingView,
  CampaignProducts,
  CampaignProductsSkeleton,
  campaignHref,
} from '@/features/campaigns/campaign-landing';
import { JsonLd, absoluteUrl } from '@/lib/json-ld';
import { linkPreview } from '@/lib/link-preview';
import { localized } from '@/lib/localized';
import { isAislesEnabled } from '@/features/redesign/switch';
import { SlotPicture } from '@/features/slots/slot-picture';
import { AisleClock } from '@/features/redesign/components/aisle-clock';

export const revalidate = 60;

interface Props {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'catalog.campaigns' });

  let campaign = null;
  try {
    campaign = await fetchPublicCampaignBySlug(slug);
  } catch {
    return {
      title: t('errorTitle'),
      robots: { index: false, follow: false },
    };
  }

  if (!campaign) {
    return {
      robots: { index: false, follow: false },
    };
  }

  const name = localized(campaign.name, locale, campaign.slug);
  const description = campaign.description
    ? localized(campaign.description, locale, '')
    : t('metaDescriptionFallback', { name });
  const canonical = absoluteUrl(`/${locale}/campaigns/${campaign.slug}`);

  return {
    title: t('metaTitle', { name }),
    description,
    alternates: { canonical },
    ...linkPreview({
      title: t('metaTitle', { name }),
      description,
      imageUrl: campaign.bannerUrl,
      wide: true,
      url: canonical,
    }),
    ...(campaign.status === 'ended' ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function CampaignLandingPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const raw = await searchParams;

  const parsedQuery = publicCampaignProductsQuerySchema.parse({
    category: firstParam(raw['category']),
    sort: firstParam(raw['sort']),
    page: firstParam(raw['page']),
  });

  const campaign = await fetchPublicCampaignBySlug(slug);
  if (!campaign) {
    notFound();
  }

  const title = localized(campaign.name, locale, campaign.slug);
  const description = campaign.description ? localized(campaign.description, locale, '') : '';
  const pageUrl = absoluteUrl(`/${locale}/campaigns/${campaign.slug}`);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SaleEvent',
    name: title,
    ...(description ? { description } : {}),
    startDate: campaign.startsAt,
    endDate: campaign.endsAt,
    url: pageUrl,
    ...(campaign.bannerUrl ? { image: campaign.bannerUrl } : {}),
  };

  const [aisles, t] = await Promise.all([isAislesEnabled(), getTranslations('catalog.campaigns')]);
  // Only replace the live hero banner; scheduled/ended campaigns keep CampaignLandingView
  // (RemindMeButton, start/end dates, and explanations — REPORT Must-fix 7).
  if (aisles && campaign.status === 'live') {
    return (
      <main>
        <JsonLd data={jsonLd} />
        <section className="aisle-night px-[var(--gut)] py-14">
          <div className="flex flex-wrap items-end justify-between gap-8">
            <div>
              <span className="inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-[0.06em] text-white">
                {t(campaign.type === 'flash' ? 'liveFlash' : 'liveEvent')}
              </span>
              <h1 className="aisle-heading mt-4 text-[clamp(2.6rem,6vw,5.2rem)] text-white">
                {title}
              </h1>
              {description ? (
                <p className="mt-3 max-w-[52ch] text-base text-white/80">{description}</p>
              ) : null}
            </div>
            <AisleClock
              targetAt={campaign.endsAt}
              retryRefresh
              className="text-[clamp(2.6rem,5.5vw,4.8rem)] text-white"
            />
          </div>
        </section>

        <div className="px-[var(--gut)] py-8">
          {campaign.bannerUrl ? (
            <SlotPicture
              imageUrl={campaign.bannerUrl}
              imageMobileUrl={campaign.bannerMobileUrl}
              alt=""
              priority
              className="mb-8 rounded-2xl"
            />
          ) : null}
          <Suspense
            key={JSON.stringify(parsedQuery)}
            fallback={<CampaignProductsSkeleton aisles />}
          >
            <LiveProducts campaign={campaign} locale={locale} query={parsedQuery} aisles />
          </Suspense>
        </div>
      </main>
    );
  }

  return (
    <>
      <JsonLd data={jsonLd} />
      <CampaignLandingView campaign={campaign} locale={locale}>
        {campaign.status === 'live' && (
          // Only here, after `notFound()`: a `loading.tsx` would send a 200 first (plan/28 section 4).
          <Suspense key={JSON.stringify(parsedQuery)} fallback={<CampaignProductsSkeleton />}>
            <LiveProducts campaign={campaign} locale={locale} query={parsedQuery} />
          </Suspense>
        )}
      </CampaignLandingView>
    </>
  );
}

async function LiveProducts({
  campaign,
  locale,
  query,
  aisles = false,
}: {
  campaign: PublicCampaignDetail;
  locale: string;
  query: PublicCampaignProductsQuery;
  aisles?: boolean;
}) {
  const { category, sort } = query;
  const response = await fetchPublicCampaignProducts(campaign.slug, query);
  if (!response) return null;
  return (
    <CampaignProducts
      campaign={campaign}
      productsResponse={response}
      locale={locale}
      activeCategory={category}
      activeSort={sort}
      aisles={aisles}
      pagination={
        response.totalPages > 1 ? (
          <Pagination
            page={response.page}
            totalPages={response.totalPages}
            hrefFor={(page) => campaignHref(locale, campaign.slug, { category, sort, page })}
          />
        ) : null
      }
    />
  );
}
