'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AISLE_COLOR_HEX, resolveAisleColor } from '@shopnetic/contracts';
import { cn } from '@shopnetic/ui';
import type { CatalogCategoryOption } from './api';
import { readPhotoIsCutout } from './photo-background';

/** The top-level department of a category; the category itself when a parent is missing. */
function departmentOf(
  id: string,
  categories: ReadonlyMap<string, CatalogCategoryOption>,
): CatalogCategoryOption | undefined {
  let category = categories.get(id);
  for (let depth = 0; category?.parentId && depth < 20; depth += 1) {
    const parent = categories.get(category.parentId);
    if (!parent) break;
    category = parent;
  }
  return category;
}

function priceText(price: string, currency: string, locale: string): string | null {
  const amount = Number(price);
  if (!price.trim() || !Number.isFinite(amount) || amount <= 0) return null;
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
}

/** The main photo on a storefront tile, in both looks, before it is sent (plan/54 SR-P12). */
export function TilePreview({
  photoUrl,
  title,
  price,
  currency,
  categoryId,
  categories,
}: {
  photoUrl: string;
  title: string;
  price: string;
  currency: string;
  categoryId: string;
  categories: ReadonlyMap<string, CatalogCategoryOption>;
}) {
  const t = useTranslations('offers.propose.tile');
  const locale = useLocale();
  const [look, setLook] = useState<{ url: string; isCutout: boolean | null } | null>(null);

  useEffect(() => {
    let current = true;
    void readPhotoIsCutout(photoUrl).then((isCutout) => {
      if (current) setLook({ url: photoUrl, isCutout });
    });
    return () => {
      current = false;
    };
  }, [photoUrl]);

  // The answer for the photo before this one does not count.
  const known = look?.url === photoUrl ? look : null;
  const department = departmentOf(categoryId, categories);
  const color = department
    ? AISLE_COLOR_HEX[
        resolveAisleColor({ colorToken: department.colorToken, slug: department.slug })
      ]
    : '#edf1f3';
  const shownPrice = priceText(price, currency, locale);

  return (
    <section aria-label={t('title')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('title')}</h3>
      <div className="grid grid-cols-2 gap-3">
        {([true, false] as const).map((isCutout) => {
          const isYours = known?.isCutout === isCutout;
          return (
            <figure
              key={String(isCutout)}
              data-testid={isCutout ? 'tile-cutout' : 'tile-photo'}
              className="space-y-1.5"
            >
              {/* Drawn like the storefront's tile (`aisles.css`), with its colours in both themes. */}
              <div
                className={cn(
                  'overflow-hidden rounded-2xl text-[#0d1f2b]',
                  known && known.isCutout !== null && !isYours && 'opacity-60',
                )}
                style={{ backgroundColor: color }}
              >
                <div className={cn('h-36', isCutout ? 'px-[8%] pt-[6%]' : 'bg-[#edf1f3]')}>
                  <img
                    src={photoUrl}
                    alt=""
                    className={cn(
                      'size-full mix-blend-multiply',
                      isCutout ? 'object-contain' : 'object-cover',
                    )}
                  />
                </div>
                <div className="p-3">
                  <p className="truncate text-[0.65rem] font-semibold uppercase tracking-wide opacity-85">
                    {department ? (department.name['en'] ?? department.slug) : t('department')}
                  </p>
                  <p className="line-clamp-2 min-h-[2.5em] text-sm font-semibold leading-tight">
                    {title.trim() || t('noTitle')}
                  </p>
                  <p className="min-h-7 text-lg font-extrabold">{shownPrice}</p>
                </div>
              </div>
              <figcaption className="text-xs text-muted-foreground">
                {isYours ? <strong className="mr-1 text-foreground">{t('yours')}:</strong> : null}
                {t(isCutout ? 'cutout' : 'photo')}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {!known ? t('checking') : known.isCutout === null ? t('unknown') : null}
      </p>
    </section>
  );
}
