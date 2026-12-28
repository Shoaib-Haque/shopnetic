'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { isInternalStorageKey, type MediaAsset } from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { chooseMediaBackground, getMedia } from './api';

const CHECK_EVERY_MS = 5_000;

/** plan/54 SR9: whether a photo's background was removed, and the way back to the original. */
export function MediaBackgroundControl({
  asset,
  disabled,
  onChanged,
}: {
  asset: MediaAsset;
  disabled: boolean;
  onChanged: (asset: MediaAsset) => void;
}) {
  const t = useTranslations('catalog');
  const [saving, setSaving] = useState(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const state = asset.background?.state ?? null;

  // The work takes about fifteen seconds, longer when other photos are first.
  useEffect(() => {
    if (state !== 'waiting') return;
    const timer = setInterval(() => {
      getMedia(asset.id)
        .then((next) => {
          if (next.background?.state !== 'waiting') changed.current(next);
        })
        .catch(() => undefined);
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [asset.id, state]);

  if (asset.kind !== 'image' || !isInternalStorageKey(asset.fileKey)) return null;
  // Nothing to take away, and nothing was: a product on white or on nothing.
  if (state === null && asset.isCutout !== false) return null;

  const choose = async (show: 'original' | 'cutout'): Promise<void> => {
    setSaving(true);
    try {
      onChanged(await chooseMediaBackground(asset.id, show));
      notify.saved(t('products.media.background.changed'));
    } catch (err) {
      notify.error(t(catalogErrorKey(err instanceof AdminApiError ? err.code : undefined)));
    } finally {
      setSaving(false);
    }
  };
  const toOriginal = state === 'removed' || state === 'waiting';
  const label = toOriginal ? 'useOriginal' : asset.background?.cutoutUrl ? 'useCutout' : 'remove';

  return (
    <div className="mt-1 space-y-1" data-testid="media-background">
      {state ? (
        <p className="text-muted-foreground" role="status">
          {t(`products.media.background.${state}`)}
        </p>
      ) : null}
      {disabled ? null : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          loading={saving}
          onClick={() => void choose(toOriginal ? 'original' : 'cutout')}
        >
          {t(`products.media.background.${label}`)}
        </Button>
      )}
    </div>
  );
}
