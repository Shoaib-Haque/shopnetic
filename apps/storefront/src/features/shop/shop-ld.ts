import 'server-only';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { absoluteUrl } from '@/lib/json-ld';

/** `Store` JSON-LD for a public shop (plan/10 section 4). Ratings join once seller reviews exist. */
export function storeLd(shop: StorefrontSellerProfile, path: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: shop.storeName,
    url: absoluteUrl(path),
    ...(shop.description ? { description: shop.description } : {}),
    ...(shop.logoUrl ? { logo: shop.logoUrl } : {}),
    ...(shop.bannerUrl ? { image: shop.bannerUrl } : {}),
    address: { '@type': 'PostalAddress', addressCountry: shop.country },
  };
}
