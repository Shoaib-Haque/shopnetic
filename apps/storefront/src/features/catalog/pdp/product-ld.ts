import 'server-only';
import {
  minorToDecimal,
  type StorefrontProductDetail,
  type StorefrontProductOffer,
  type StorefrontVariant,
} from '@shopnetic/contracts';
import { absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';
import { activeCampaign, buyBoxOffer, effectivePriceMinor, resolveGallery } from './variant-model';

const MAX_LD_IMAGES = 6;

function itemCondition(condition: string): string {
  if (condition.startsWith('refurbished')) return 'https://schema.org/RefurbishedCondition';
  if (condition.startsWith('used')) return 'https://schema.org/UsedCondition';
  return 'https://schema.org/NewCondition';
}

function offerLd(offer: StorefrontProductOffer, url: string) {
  const priceEndsAt = activeCampaign(offer)?.endsAt ?? offer.saleEndsAt;
  return {
    '@type': 'Offer',
    url,
    price: minorToDecimal(effectivePriceMinor(offer), offer.currency),
    priceCurrency: offer.currency,
    ...(priceEndsAt ? { priceValidUntil: priceEndsAt.slice(0, 10) } : {}),
    availability: offer.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    itemCondition: itemCondition(offer.condition),
    seller: { '@type': 'Organization', name: offer.sellerName },
  };
}

/**
 * `Product` JSON-LD for the variant on screen (plan/10 section 4, plan/26
 * section 4.7): its SKU, its images and every seller's offer for it — so a
 * `?v=` deep link is variant-accurate. Buy-box offer first.
 */
export interface ProductLdReview {
  authorLabel: string;
  rating: number;
  title: string;
  body: string;
  createdAt: string;
}

export function productLd({
  product,
  variant,
  locale,
  title,
  description,
  reviews = [],
}: {
  product: StorefrontProductDetail;
  variant: StorefrontVariant | undefined;
  locale: string;
  title: string;
  description: string;
  reviews?: readonly ProductLdReview[];
}) {
  const url = absoluteUrl(
    variant && product.variants.length > 1
      ? `/${locale}/p/${product.slug}?v=${variant.id}`
      : `/${locale}/p/${product.slug}`,
  );
  const images = resolveGallery(product.media, variant)
    .filter((m) => m.kind === 'image')
    .slice(0, MAX_LD_IMAGES)
    .map((m) => m.url);
  const winner = buyBoxOffer(variant);
  const offers = variant
    ? [...(winner ? [winner] : []), ...variant.offers.filter((o) => o.id !== winner?.id)]
    : [];

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    url,
    ...(description ? { description } : {}),
    ...(images.length ? { image: images } : {}),
    ...(variant ? { sku: variant.sku } : {}),
    ...(product.brandName ? { brand: { '@type': 'Brand', name: product.brandName } } : {}),
    category: localized(product.categoryName, locale, product.categorySlug),
    ...(offers.length ? { offers: offers.map((o) => offerLd(o, url)) } : {}),
    ...(product.ratingCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: product.ratingAvg,
            reviewCount: product.ratingCount,
          },
        }
      : {}),
    ...(reviews.length > 0
      ? {
          review: reviews.map((r) => ({
            '@type': 'Review',
            author: { '@type': 'Person', name: r.authorLabel },
            datePublished: r.createdAt,
            name: r.title,
            reviewBody: r.body,
            reviewRating: {
              '@type': 'Rating',
              ratingValue: r.rating,
              bestRating: 5,
              worstRating: 1,
            },
          })),
        }
      : {}),
  };
}
