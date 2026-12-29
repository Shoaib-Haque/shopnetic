'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  SHOP_PICTURE_DIMENSIONS,
  SHOP_PICTURE_MAX_BYTES,
  SHOP_PICTURE_MIME_TYPES,
  type ShopPictureKind,
} from '@shopnetic/contracts';
import { Button, Spinner, cn, readImageSize } from '@shopnetic/ui';
import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import {
  PhotoUploadError,
  uploadPhoto,
  type PhotoError,
} from '@/features/common/upload/photo-upload';

/** `key`: a new upload to save, `null` = the picture was removed, left out = nothing changed. */
export interface ShopPictureValue {
  url: string | null;
  key?: string | null;
}

/** The part of a save request for one picture. */
export function pictureKeys(
  logo: ShopPictureValue,
  banner: ShopPictureValue,
): { logoKey?: string | null; bannerKey?: string | null } {
  return {
    ...(logo.key !== undefined ? { logoKey: logo.key } : {}),
    ...(banner.key !== undefined ? { bannerKey: banner.key } : {}),
  };
}

type Problem = { reason: PhotoError | 'small'; file: File; width?: number; height?: number };

const MAX_MB = SHOP_PICTURE_MAX_BYTES / (1024 * 1024);
const CAN_RETRY: readonly Problem['reason'][] = ['offline', 'server'];

/** Logo or banner of the shop: preview, upload, replace, remove (RV-27). */
export function ShopPictureField({
  kind,
  value,
  onChange,
  onBusyChange,
}: {
  kind: ShopPictureKind;
  value: ShopPictureValue;
  onChange: (value: ShopPictureValue) => void;
  /** True while a picture is uploading: the form cannot be saved yet. */
  onBusyChange: (busy: boolean) => void;
}) {
  const t = useTranslations('shopPicture');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const min = SHOP_PICTURE_DIMENSIONS[kind];
  const inputId = `shop-picture-${kind}`;

  async function upload(file: File) {
    setProblem(null);
    const contentType = SHOP_PICTURE_MIME_TYPES.find((type) => type === file.type);
    if (!contentType) return setProblem({ reason: 'type', file });
    if (file.size > SHOP_PICTURE_MAX_BYTES) return setProblem({ reason: 'size', file });

    setBusy(true);
    onBusyChange(true);
    try {
      const size = await readImageSize(file);
      if (size && (size.width === 0 || size.height === 0)) {
        return setProblem({ reason: 'type', file });
      }
      if (size && (size.width < min.minWidth || size.height < min.minHeight)) {
        return setProblem({ reason: 'small', file, ...size });
      }
      const { fileKey, publicUrl } = await uploadPhoto(
        '/api/seller/me/shop-pictures/upload-url',
        { kind, contentType, fileSizeBytes: file.size },
        file,
      );
      onChange({ url: publicUrl, key: fileKey });
    } catch (err) {
      setProblem({ reason: err instanceof PhotoUploadError ? err.reason : 'server', file });
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <fieldset className="space-y-2" data-testid={inputId}>
      <legend className="text-sm font-medium">{t(`${kind}.label`)}</legend>
      <p id={`${inputId}-hint`} className="text-xs text-muted-foreground">
        {t('hint', { mb: MAX_MB, width: min.minWidth, height: min.minHeight })}
      </p>
      <div
        className={cn(
          'relative overflow-hidden rounded-md border bg-muted',
          kind === 'logo' ? 'size-24' : 'aspect-[4/1] w-full',
        )}
      >
        {value.url ? (
          <img
            src={value.url}
            alt={t(`${kind}.preview`)}
            className={cn('size-full object-cover', busy && 'opacity-50')}
          />
        ) : null}
        {busy ? (
          <span className="absolute inset-0 grid place-items-center" role="status">
            <Spinner />
            <span className="sr-only">{t('uploading')}</span>
          </span>
        ) : null}
      </div>
      <input
        ref={input}
        id={inputId}
        type="file"
        accept={SHOP_PICTURE_MIME_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label={t(`${kind}.label`)}
        aria-describedby={`${inputId}-hint`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {t(`errors.${problem.reason}`, {
            name: problem.file.name,
            mb: MAX_MB,
            width: problem.width ?? 0,
            height: problem.height ?? 0,
            minWidth: min.minWidth,
            minHeight: min.minHeight,
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <ImagePlus className="mr-1.5 size-4" aria-hidden="true" />
          {t(value.url ? `${kind}.replace` : `${kind}.upload`)}
        </Button>
        {problem && CAN_RETRY.includes(problem.reason) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void upload(problem.file)}
          >
            <RotateCcw className="mr-1.5 size-4" aria-hidden="true" />
            {t('retry')}
          </Button>
        ) : null}
        {value.url ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              onChange({ url: null, key: null });
            }}
          >
            <Trash2 className="mr-1.5 size-4" aria-hidden="true" />
            {t(`${kind}.remove`)}
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}
