import Link from 'next/link';
import { useTranslations } from 'next-intl';

interface AisleTileKickerProps {
  department?: string | null;
  brandName: string | null;
  brandSlug: string | null;
  locale: string;
}

/** Small line above the title: the department, and the brand as a link to its page (L5). */
export function AisleTileKicker({
  department,
  brandName,
  brandSlug,
  locale,
}: AisleTileKickerProps) {
  if (!department && !brandName) return null;
  const brandClass = 'min-w-0 truncate font-medium normal-case tracking-normal';
  return (
    // Above the link that covers the whole tile, but only the brand takes clicks from it.
    <div className="pointer-events-none relative z-[2] mb-1 flex items-center gap-2 text-[0.75rem] font-semibold uppercase tracking-[0.04em] opacity-85">
      {department ? <span className="min-w-0 truncate">{department}</span> : null}
      {department && brandName ? <span aria-hidden="true">&middot;</span> : null}
      {brandName && brandSlug ? (
        // Room above only: a 24 px target (WCAG 2.5.8) that stays clear of the title below.
        <Link
          href={`/${locale}/brands/${brandSlug}`}
          className={`${brandClass} pointer-events-auto -mx-1 -mt-2 px-1 pt-2 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-current`}
        >
          {brandName}
        </Link>
      ) : brandName ? (
        <span className={brandClass}>{brandName}</span>
      ) : null}
    </div>
  );
}

/** "★ 4.8 (42)", read as "4.8 out of 5 stars (42)" (L8). */
export function AisleTileRating({ average, count }: { average: number; count: number }) {
  const t = useTranslations('catalog.card');
  const rating = average.toFixed(1);
  return (
    <span className="block font-semibold">
      <span role="img" aria-label={t('rating', { rating })}>
        &#9733; {rating}
      </span>{' '}
      <span className="font-normal">({count})</span>
    </span>
  );
}
