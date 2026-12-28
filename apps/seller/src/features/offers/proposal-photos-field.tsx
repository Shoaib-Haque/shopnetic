'use client';

import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
  MEDIA_MAX_FILE_SIZE_BYTES,
  PRODUCT_PHOTO_GOOD_PX,
  SELLER_PHOTO_MIME_TYPES,
  SELLER_PROPOSAL_MAX_PHOTOS,
} from '@shopnetic/contracts';
import { Button, Spinner, cn } from '@shopnetic/ui';
import { ChevronLeft, ChevronRight, ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import { isUploading, type PhotoItem, type ProposalPhotos } from './use-proposal-photos';

const MAX_MB = MEDIA_MAX_FILE_SIZE_BYTES / (1024 * 1024);

function isSmall({ width, height }: PhotoItem): boolean {
  return width !== null && height !== null && Math.min(width, height) < PRODUCT_PHOTO_GOOD_PX;
}

/** Photos of a proposal: add, order, remove (plan/54 SR-T18). The first one is the main photo. */
export function ProposalPhotosField({
  photos,
  disabled,
}: {
  photos: ProposalPhotos;
  disabled: boolean;
}) {
  const t = useTranslations('offers.propose.photos');
  const input = useRef<HTMLInputElement>(null);
  const { items, notice } = photos;
  const full = items.length >= SELLER_PROPOSAL_MAX_PHOTOS;

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">{t('label')}</legend>
      <p id="prop-photos-hint" className="text-xs text-muted-foreground">
        {t('hint', { max: SELLER_PROPOSAL_MAX_PHOTOS, mb: MAX_MB, px: PRODUCT_PHOTO_GOOD_PX })}
      </p>
      <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
        <li>{t('tips.background')}</li>
        <li>{t('tips.frame')}</li>
        <li>{t('tips.light')}</li>
      </ul>

      {items.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {items.map((photo, i) => {
            const n = i + 1;
            const busy = isUploading(photo);
            return (
              <li key={photo.id} className="space-y-1.5" data-testid="proposal-photo">
                <div
                  className={cn(
                    'relative aspect-square overflow-hidden rounded-md border bg-white',
                    photo.error && 'border-destructive',
                  )}
                >
                  <img
                    src={photo.url}
                    alt={t('photo', { n })}
                    className={cn('size-full object-contain', busy && 'opacity-50')}
                  />
                  {i === 0 ? (
                    <span className="absolute left-1.5 top-1.5 rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background">
                      {t('main')}
                    </span>
                  ) : null}
                  {busy ? (
                    <span className="absolute inset-0 grid place-items-center" role="status">
                      <Spinner />
                      <span className="sr-only">{t('uploading', { n })}</span>
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="size-8 p-0"
                    disabled={i === 0}
                    aria-label={t('moveEarlier', { n })}
                    onClick={() => photos.move(photo.id, -1)}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="size-8 p-0"
                    aria-label={t('remove', { n })}
                    onClick={() => photos.remove(photo.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="size-8 p-0"
                    disabled={i === items.length - 1}
                    aria-label={t('moveLater', { n })}
                    onClick={() => photos.move(photo.id, 1)}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
                {photo.error ? (
                  <div className="text-xs text-destructive" role="alert">
                    <p>{t(`errors.${photo.error}`, { mb: MAX_MB })}</p>
                    {photo.error === 'offline' || photo.error === 'server' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-1 gap-1"
                        onClick={() => photos.retry(photo.id)}
                      >
                        <RotateCcw className="size-3.5" />
                        {t('retry')}
                      </Button>
                    ) : null}
                  </div>
                ) : isSmall(photo) ? (
                  <p className="text-xs text-warning" data-testid="small-photo">
                    {t('small', {
                      width: photo.width ?? 0,
                      height: photo.height ?? 0,
                      px: PRODUCT_PHOTO_GOOD_PX,
                    })}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <input
        ref={input}
        type="file"
        multiple
        accept={SELLER_PHOTO_MIME_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label={t('add')}
        data-testid="proposal-photo-input"
        onChange={(e) => {
          photos.add(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={full}
        aria-describedby="prop-photos-hint"
        onClick={() => input.current?.click()}
      >
        <ImagePlus className="size-4" />
        {full ? t('full', { max: SELLER_PROPOSAL_MAX_PHOTOS }) : t('add')}
      </Button>
      {notice ? (
        <p className="text-xs text-destructive" role="alert">
          {notice.kind === 'tooMany'
            ? t('tooMany', { max: SELLER_PROPOSAL_MAX_PHOTOS })
            : t(notice.kind === 'type' ? 'wrongType' : 'tooLarge', {
                name: notice.name,
                mb: MAX_MB,
              })}
        </p>
      ) : null}
    </fieldset>
  );
}
