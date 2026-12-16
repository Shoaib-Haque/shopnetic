import Link from 'next/link';
import type { PublicCategoryBanner } from '@shopnetic/contracts';
import { localized } from '@/lib/localized';
import { SlotPicture, slotHref } from './slot-picture';

/** plan/49 CM-T47. A banner that points to the page it stands on is a picture without a link. */
export function CategoryBanner({
  banner,
  locale,
}: {
  banner: PublicCategoryBanner;
  locale: string;
}) {
  const picture = (
    <SlotPicture
      imageUrl={banner.imageUrl}
      imageMobileUrl={banner.imageMobileUrl}
      alt={localized(banner.title, locale, '')}
      priority
      className="rounded-card shadow-1"
    />
  );
  if (banner.isSelfTarget) return picture;
  return (
    <Link
      href={slotHref(locale, banner.href)}
      className="block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {picture}
    </Link>
  );
}
