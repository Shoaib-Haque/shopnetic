'use client';

import { useState } from 'react';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';

interface AisleSafeImageProps {
  src: string;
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
  alt,
  className,
  loading = 'lazy',
  fetchPriority = 'auto',
  ariaHidden,
}: AisleSafeImageProps) {
  const [failed, setFailed] = useState(false);

  return (
    <img
      ref={(img) => {
        if (!failed && failedToLoad(img)) setFailed(true);
      }}
      src={failed ? DUMMY_MEDIA_PLACEHOLDER : src}
      alt={alt}
      aria-hidden={ariaHidden}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      onError={() => setFailed(true)}
      className={failed ? `${className ?? ''} opacity-40` : className}
    />
  );
}
