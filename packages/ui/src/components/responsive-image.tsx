'use client';

// Client component: load/error state, blurhash decode via <canvas>. Server
// components (product cards, rails) render it as a client leaf.
import * as React from 'react';
import { decode, isBlurhashValid } from 'blurhash';
import { getResponsiveImageSources, type MediaVariants } from '@shopnetic/contracts';
import { cn } from '../lib/cn';

export const DUMMY_MEDIA_PLACEHOLDER =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" fill="%23f1f5f9"><rect width="400" height="300" fill="%23f8fafc"/><rect x="1" y="1" width="398" height="298" fill="none" stroke="%23e2e8f0" stroke-width="2"/><g fill="%2394a3b8"><path d="M160 130a20 20 0 1 0 0-40 20 20 0 0 0 0 40zm120 70H120l45-60 35 45 25-30 55 45z"/></g><text x="50%" y="240" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="13" font-weight="500" fill="%2394a3b8" text-anchor="middle">Image unavailable</text></svg>';

const blurhashCache = new Map<string, string>();

/**
 * Decodes a blurhash string into a base64 data-URL using an offscreen canvas.
 * Caches results to avoid duplicate decoding overhead across renders.
 */
export function decodeBlurhashToDataUrl(
  blurhash: string | null | undefined,
  width = 32,
  height = 32,
): string | null {
  if (!blurhash || typeof document === 'undefined') {
    return null;
  }
  const cached = blurhashCache.get(blurhash);
  if (cached) {
    return cached;
  }
  try {
    const valid = isBlurhashValid(blurhash);
    if (!valid.result) {
      return null;
    }
    const pixels = decode(blurhash, width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(pixels);
    ctx.putImageData(imageData, 0, 0);
    const dataUrl = canvas.toDataURL();
    if (blurhashCache.size > 200) {
      blurhashCache.clear();
    }
    blurhashCache.set(blurhash, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

export interface ResponsiveImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> {
  src?: string | null | undefined;
  fileKey?: string | null | undefined;
  variants?: MediaVariants | null | undefined;
  blurhash?: string | null | undefined;
  publicBaseUrl?: string | undefined;
  sizes?: string | undefined;
  alt: string;
  pictureClassName?: string | undefined;
  ref?: React.Ref<HTMLImageElement> | undefined;
}

export function ResponsiveImage({
  src,
  fileKey,
  variants,
  blurhash,
  publicBaseUrl,
  sizes = '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw',
  alt,
  className,
  pictureClassName,
  style,
  onLoad,
  onError,
  ref,
  ...props
}: ResponsiveImageProps) {
  const [hasError, setHasError] = React.useState(false);
  // The blurred stand-in is drawn in the browser, so it waits for the first effect: the server's
  // page has none, and a picture that arrived before that needs none.
  const [isLoaded, setIsLoaded] = React.useState(true);
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  React.useImperativeHandle<HTMLImageElement | null, HTMLImageElement | null>(
    ref,
    () => imgRef.current,
  );

  React.useEffect(() => {
    const img = imgRef.current;
    setHasError(false);
    setIsLoaded(Boolean(img?.complete && img.naturalWidth > 0));
  }, [src, fileKey]);

  const blurDataUrl = React.useMemo(() => {
    return decodeBlurhashToDataUrl(blurhash);
  }, [blurhash]);

  const sources = React.useMemo(() => {
    return getResponsiveImageSources(
      { fileKey: fileKey ?? '', url: src ?? '', variants: variants ?? null },
      publicBaseUrl,
    );
  }, [src, fileKey, variants, publicBaseUrl]);

  const handleLoad = React.useCallback(
    (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
      setIsLoaded(true);
      onLoad?.(e);
    },
    [onLoad],
  );

  const handleError = React.useCallback(
    (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
      setHasError(true);
      onError?.(e);
    },
    [onError],
  );

  const finalSrc = hasError || !sources.fallbackSrc ? DUMMY_MEDIA_PLACEHOLDER : sources.fallbackSrc;
  const showResponsiveSources = !hasError && Boolean(sources.fallbackSrc);
  const showBlurhash = Boolean(blurDataUrl && !isLoaded && !hasError);

  const combinedStyle: React.CSSProperties = {
    ...style,
    ...(showBlurhash
      ? {
          backgroundImage: `url("${blurDataUrl}")`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }
      : {}),
  };

  return (
    <picture className={pictureClassName}>
      {showResponsiveSources && sources.avifSrcSet && (
        <source type="image/avif" srcSet={sources.avifSrcSet} sizes={sizes} />
      )}
      {showResponsiveSources && sources.webpSrcSet && (
        <source type="image/webp" srcSet={sources.webpSrcSet} sizes={sizes} />
      )}
      <img
        ref={imgRef}
        src={finalSrc}
        {...(showResponsiveSources && sources.jpegSrcSet
          ? { srcSet: sources.jpegSrcSet, sizes }
          : {})}
        alt={alt}
        className={cn(className)}
        style={combinedStyle}
        loading="lazy"
        decoding="async"
        onLoad={handleLoad}
        onError={handleError}
        data-blurhash-active={showBlurhash ? 'true' : undefined}
        {...props}
      />
    </picture>
  );
}
