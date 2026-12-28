'use client';

import { useState } from 'react';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';

interface AisleSafeImageProps {
  src: string;
  /** Small copies of `src`; `sizes` says how wide the picture is shown (SR-T29). */
  srcSet?: string | null | undefined;
  sizes?: string;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  ariaHidden?: boolean;
}

/** True for a picture that failed before React was running, so its `onError` never came. */
export function failedToLoad(img: HTMLImageElement | null): boolean {
  return img !== null && img.complete && img.naturalWidth === 0 && img.currentSrc !== '';
}

/**
 * Image component that falls back cleanly to the placeholder on load failure
 * instead of showing a broken-image icon on aisle colour tiles (plan/54 E5).
 */
export function AisleSafeImage({
  src,
  srcSet,
  sizes,
  alt,
  className,
  loading = 'lazy',
  fetchPriority = 'auto',
  ariaHidden,
}: AisleSafeImageProps) {
  const [failedCopies, setFailedCopies] = useState(false);
  const [failed, setFailed] = useState(false);
  const copies = failed || failedCopies ? null : srcSet;
  // A missing small copy is no reason to show no picture: the full file comes first.
  const onFailed = (): void => (copies ? setFailedCopies(true) : setFailed(true));

  return (
    <img
      ref={(img) => {
        if (!failed && failedToLoad(img)) onFailed();
      }}
      {...(copies ? { srcSet: copies, sizes } : {})}
      src={failed ? DUMMY_MEDIA_PLACEHOLDER : src}
      alt={alt}
      aria-hidden={ariaHidden}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      onError={onFailed}
      className={failed ? `${className ?? ''} opacity-40` : className}
    />
  );
}
