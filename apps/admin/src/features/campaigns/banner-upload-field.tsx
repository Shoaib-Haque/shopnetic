'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CAMPAIGN_BANNER_DIMENSIONS,
  CAMPAIGN_BANNER_MAX_BYTES,
  CAMPAIGN_BANNER_MIME_TYPES,
  type CampaignBannerSlot,
  type CampaignBannerUploadUrlRequest,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { Button, Field } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { uploadFileToPresignedUrl } from '@/features/catalog/products/api';

const ALLOWED_BANNER_MIMES: readonly string[] = CAMPAIGN_BANNER_MIME_TYPES;

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  if (typeof URL === 'undefined' || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 0, height: 0 });
    };
    img.src = objectUrl;
  });
}

export type BannerUploadFile = Omit<CampaignBannerUploadUrlRequest, 'campaignId'>;

/**
 * One banner image with preview, progress, replace and remove. Shared by campaigns (CM-T28) and
 * slots (CM-T50); `requestUpload` asks the API for the upload address.
 */
export function BannerUploadField({
  slot,
  requestUpload,
  previewUrl,
  serverError,
  onUploaded,
  onRemove,
}: {
  slot: CampaignBannerSlot;
  requestUpload: (file: BannerUploadFile) => Promise<UploadUrlResponse>;
  previewUrl: string | null;
  serverError?: string | undefined;
  onUploaded: (fileKey: string, previewUrl: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('campaigns.form');
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const label = t(slot === 'desktop' ? 'banners.desktopLabel' : 'banners.mobileLabel');
  const hint = t(slot === 'desktop' ? 'banners.desktopHint' : 'banners.mobileHint');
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

    const dims = await readImageDimensions(file);
    if (dims) {
      if (dims.width === 0 || dims.height === 0) {
        setUploadError(t('errors.bannerUnreadable'));
        return;
      }
      const min = CAMPAIGN_BANNER_DIMENSIONS[slot];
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
          const min = CAMPAIGN_BANNER_DIMENSIONS[slot];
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
          <div
            className={
              slot === 'desktop'
                ? 'aspect-[16/5] w-full overflow-hidden rounded-md border bg-muted'
                : 'aspect-[3/2] w-48 overflow-hidden rounded-md border bg-muted'
            }
          >
            <img
              src={previewUrl}
              alt={t('banners.previewAlt', { label })}
              className="h-full w-full object-cover"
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
