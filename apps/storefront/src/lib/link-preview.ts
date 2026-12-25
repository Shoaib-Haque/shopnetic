import type { Metadata } from 'next';

const DEFAULT_IMAGE = { url: '/og/shopnetic.png', width: 1200, height: 630, alt: 'Shopnetic' };

/**
 * What a shared link shows in chats and social apps (plan/54 SR-P14): the page's own picture, or the
 * shop's when it has none.
 */
export function linkPreview({
  title,
  description,
  imageUrl,
  wide = false,
  url,
}: {
  title: string;
  description?: string | undefined;
  imageUrl?: string | null | undefined;
  /** The picture is a banner, not a logo or a product. */
  wide?: boolean;
  url?: string;
}): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: {
      title,
      ...(description ? { description } : {}),
      type: 'website',
      ...(url ? { url } : {}),
      siteName: 'Shopnetic',
      images: [imageUrl ? { url: imageUrl } : DEFAULT_IMAGE],
    },
    twitter: { card: imageUrl && !wide ? 'summary' : 'summary_large_image' },
  };
}
