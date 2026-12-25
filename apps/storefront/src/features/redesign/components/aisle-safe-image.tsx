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
