import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { publicCampaignProductsQuerySchema } from '@shopnetic/contracts';
import { fetchPublicCampaignBySlug, fetchPublicCampaignProducts } from '@/features/catalog/api';
import { Pagination } from '@/features/catalog/listing/pagination';
import { CampaignLandingView, campaignHref } from '@/features/campaigns/campaign-landing';
import { JsonLd, absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';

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
    openGraph: {
      title: t('metaTitle', { name }),
      description,
      url: canonical,
      ...(campaign.bannerUrl ? { images: [{ url: campaign.bannerUrl }] } : {}),
    },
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

  const productsResponse =
    campaign.status === 'live' ? await fetchPublicCampaignProducts(slug, parsedQuery) : null;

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

  return (
    <>
      <JsonLd data={jsonLd} />
      <CampaignLandingView
        campaign={campaign}
        productsResponse={productsResponse}
        locale={locale}
        activeCategory={parsedQuery.category}
        activeSort={parsedQuery.sort}
        pagination={
          productsResponse && productsResponse.totalPages > 1 ? (
            <Pagination
              page={productsResponse.page}
              totalPages={productsResponse.totalPages}
              hrefFor={(p) =>
                campaignHref(locale, campaign.slug, {
                  category: parsedQuery.category,
                  sort: parsedQuery.sort,
                  page: p,
                })
              }
            />
          ) : null
        }
      />
    </>
  );
}
