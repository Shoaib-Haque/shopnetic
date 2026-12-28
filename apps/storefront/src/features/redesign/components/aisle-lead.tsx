import type { ReactNode } from 'react';
import { cn } from '@shopnetic/ui';
import { Breadcrumbs, type Crumb } from '@/features/catalog/components/breadcrumbs';
import { searchProducts } from '@/features/catalog/api';
import { aisleClassName, type AisleColorToken } from '../aisle-palette';
import { AisleSafeImage } from './aisle-safe-image';

interface AisleLeadProps {
  title: string;
  crumbs: Crumb[];
  /** Department colour; without one the band is quiet grey (search, brand). */
  token?: AisleColorToken | undefined;
  /** Small line above the title. */
  kicker?: string | undefined;
  /** Small line below the title. */
  note?: string | undefined;
  /** Smaller title: search words, subcategories and brands. */
  slim?: boolean;
  /** Before the title (a brand logo). */
  logo?: ReactNode;
  /** Right side, large screens only. */
  pictures?: ReactNode;
}

/** The full-width colour band on top of category, search and brand pages (plan/54 SR-D18). */
export function AisleLead({
  title,
  crumbs,
  token,
  kicker,
  note,
  slim = false,
  logo,
  pictures,
}: AisleLeadProps) {
  return (
    <section className={cn('aisle-lead', token ? aisleClassName(token) : 'quiet', slim && 'slim')}>
      <div className="min-w-0">
        <div className="aisle-crumbs">
          <Breadcrumbs items={crumbs} />
        </div>
        <div className="flex items-center gap-5">
          {logo}
          <div className="min-w-0">
            {kicker ? <p className="mb-1.5">{kicker}</p> : null}
            <h1>{title}</h1>
            {note ? <p className="mt-2 text-sm opacity-85">{note}</p> : null}
          </div>
        </div>
      </div>
      {pictures}
    </section>
  );
}

/** Three best sellers of the department as pictures; decoration only, so a failure shows nothing. */
export async function AisleLeadPictures({ categorySlug }: { categorySlug: string }) {
  const result = await searchProducts({
    categoryPath: categorySlug,
    sortBy: 'best_selling',
    inStockOnly: true,
    page: 1,
    limit: 8,
  });
  const pictures = (result?.hits ?? [])
    .flatMap((p) =>
      p.primaryImageUrl
        ? [
            {
              url: p.primaryImageUrl,
              srcSet: p.primaryImageSrcSet,
              isPhoto: p.primaryImageIsCutout === false,
            },
          ]
        : [],
    )
    // Products on white first: they stand on the band's colour (SR-P2).
    .sort((a, b) => Number(a.isPhoto) - Number(b.isPhoto))
    .slice(0, 3);
  if (pictures.length === 0) return null;
  return (
    <div className="stack" aria-hidden="true">
      {pictures.map(({ url, srcSet, isPhoto }) => (
        <AisleSafeImage
          key={url}
          src={url}
          srcSet={srcSet}
          sizes="190px"
          alt=""
          // Lazy, because phones hide them: eager pictures load even when hidden, before the products.
          loading="lazy"
          {...(isPhoto ? { className: 'photo' } : {})}
        />
      ))}
    </div>
  );
}
