'use client';

import { useTranslations } from 'next-intl';
import { PRODUCT_PHOTO_GOOD_PX } from '@shopnetic/contracts';

export interface PhotoSize {
  width: number;
  height: number;
}

/** plan/54 SR-T18: a small photo may look blurry. A warning only; saving is never blocked. */
export function SmallPhotoNote({
  width,
  height,
}: {
  width?: number | null | undefined;
  height?: number | null | undefined;
}) {
  const t = useTranslations('catalog');
  if (!width || !height || Math.min(width, height) >= PRODUCT_PHOTO_GOOD_PX) return null;
  return (
    <p className="mt-1 text-xs text-warning" data-testid="small-photo">
      {t('products.media.smallPhoto', { width, height, px: PRODUCT_PHOTO_GOOD_PX })}
    </p>
  );
}
