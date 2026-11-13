'use client';

import { useState } from 'react';
import type { StorefrontMediaAsset } from '@shopnetic/contracts';
import { ResponsiveImage, DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';

interface PdpMediaGalleryProps {
  media: StorefrontMediaAsset[];
  title: string;
}

export function PdpMediaGallery({ media, title }: PdpMediaGalleryProps) {
  const images = media.filter((m) => m.kind === 'image');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const activeImage = images[selectedIndex] || images[0];

  return (
    <div className="flex flex-col-reverse gap-4 sm:flex-row items-start">
      {/* Thumbnails Column */}
      {images.length > 1 && (
        <div className="flex sm:flex-col gap-2 overflow-x-auto sm:overflow-y-auto max-h-[460px] pb-2 sm:pb-0 scrollbar-thin">
          {images.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-muted/30 transition-all ${
                  isSelected
                    ? 'border-primary ring-1 ring-primary'
                    : 'border-border/60 hover:border-border'
                }`}
              >
                <img
                  src={item.url}
                  alt={`${title} - view ${idx + 1}`}
                  className="h-full w-full object-contain p-1"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Main Large Image Display */}
      <div className="relative aspect-square w-full flex-1 overflow-hidden rounded-2xl border bg-card p-4 shadow-sm flex items-center justify-center">
        {activeImage ? (
          <ResponsiveImage
            src={activeImage.url}
            alt={title}
            className="h-full w-full object-contain transition-transform duration-300 hover:scale-105 cursor-zoom-in"
          />
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt={title}
            className="h-full w-full object-contain opacity-50 p-8"
          />
        )}
      </div>
    </div>
  );
}
