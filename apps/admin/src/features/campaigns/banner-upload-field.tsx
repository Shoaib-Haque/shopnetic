'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CAMPAIGN_BANNER_MAX_BYTES,
  CAMPAIGN_BANNER_MIME_TYPES,
  SLOT_IMAGE_DIMENSIONS,
  type CampaignBannerUploadUrlRequest,
  type SlotImageKind,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { Button, Field, cn, readImageSize } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { uploadFileToPresignedUrl } from '@/features/catalog/products/api';

const ALLOWED_BANNER_MIMES: readonly string[] = CAMPAIGN_BANNER_MIME_TYPES;

export type BannerUploadFile<K extends SlotImageKind = SlotImageKind> = Omit<
  CampaignBannerUploadUrlRequest,
  'campaignId' | 'slot'
> & { slot: K };

const PREVIEW_CLASS: Record<SlotImageKind, string> = {
  desktop: 'aspect-[16/5] w-full',
  mobile: 'aspect-[3/2] w-48',
  panel: 'aspect-square w-40',
};

/**
 * One banner image with preview, progress, replace and remove. Shared by campaigns (CM-T28) and
 * slots (CM-T50); `requestUpload` asks the API for the upload address.
 */
export function BannerUploadField<K extends SlotImageKind>({
  slot,
  requestUpload,
  previewUrl,
  serverError,
  onUploaded,
  onRemove,
}: {
  slot: K;
  requestUpload: (file: BannerUploadFile<K>) => Promise<UploadUrlResponse>;
  previewUrl: string | null;
  serverError?: string | undefined;
  onUploaded: (fileKey: string, previewUrl: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('campaigns.form');
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const kind: SlotImageKind = slot;
  const label = t(`banners.${kind}Label`);
  const hint = t(`banners.${kind}Hint`);
  const error = uploadError ?? serverError;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploadError(null);

    if (!ALLOWED_BANNER_MIMES.includes(file.type)) {
      setUploadError(t('errors.bannerType'));
      return;
    }
    if (file.size > CAMPAIGN_BANNER_MAX_BYTES) {
      setUploadError(t('errors.bannerSize'));
      return;
    }

    const dims = await readImageSize(file);
    if (dims) {
      if (dims.width === 0 || dims.height === 0) {
        setUploadError(t('errors.bannerUnreadable'));
        return;
      }
      const min = SLOT_IMAGE_DIMENSIONS[slot];
      if (dims.width < min.minWidth || dims.height < min.minHeight) {
        setUploadError(
          t('errors.bannerTooSmall', {
            width: dims.width,
            height: dims.height,
            minWidth: min.minWidth,
            minHeight: min.minHeight,
          }),
        );
        return;
      }
    }

    setProgress(0);
    try {
      const contentType =
        file.type === 'image/png'
          ? 'image/png'
          : file.type === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';
      const presigned = await requestUpload({
        slot,
        fileName: file.name,
        contentType,
        fileSizeBytes: file.size,
      });
      await uploadFileToPresignedUrl(presigned.uploadUrl, file, (pct) => setProgress(pct));
      const nextPreview =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : presigned.publicUrl;
      onUploaded(presigned.fileKey, nextPreview);
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.code === 'MEDIA_FILE_TOO_LARGE') setUploadError(t('errors.bannerSize'));
        else if (err.code === 'MEDIA_TYPE_INVALID') setUploadError(t('errors.bannerType'));
        else if (err.code === 'MEDIA_DIMENSIONS_TOO_SMALL') {
          const min = SLOT_IMAGE_DIMENSIONS[slot];
          setUploadError(
            t('errors.bannerTooSmall', {
              width: 0,
              height: 0,
              minWidth: min.minWidth,
              minHeight: min.minHeight,
            }),
          );
        } else {
          setUploadError(t('errors.bannerUploadFailed'));
        }
      } else {
        setUploadError(t('errors.bannerUploadFailed'));
      }
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <Field label={label} htmlFor={`campaign-banner-${slot}`} error={error} hint={hint}>
      <div className="space-y-2">
        <input
          ref={inputRef}
          id={`campaign-banner-${slot}`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        {previewUrl && (
          <div className={cn('overflow-hidden rounded-md border bg-muted', PREVIEW_CLASS[slot])}>
            <img
              src={previewUrl}
              alt={t('banners.previewAlt', { label })}
              className={cn('h-full w-full', slot === 'panel' ? 'object-contain' : 'object-cover')}
            />
          </div>
        )}
        {progress !== null && (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t('banners.uploading', { percent: progress })}
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={progress !== null}
            onClick={() => inputRef.current?.click()}
          >
            {previewUrl ? t('banners.replace') : t('banners.upload')}
          </Button>
          {previewUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={progress !== null}
              onClick={() => {
                setUploadError(null);
                onRemove();
              }}
            >
              {t('banners.remove')}
            </Button>
          )}
        </div>
      </div>
    </Field>
  );
}
