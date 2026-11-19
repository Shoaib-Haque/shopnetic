'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Expand, Play } from 'lucide-react';
import type { StorefrontMediaAsset } from '@shopnetic/contracts';
import {
  DUMMY_MEDIA_PLACEHOLDER,
  Modal,
  ModalContent,
  ModalTitle,
  ResponsiveImage,
  cn,
} from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { usePdpSelection } from './pdp-selection';

const STAGE_SIZES = '(max-width: 1024px) 100vw, 640px';

function Stage({
  item,
  alt,
  priority,
  zoomable,
}: {
  item: StorefrontMediaAsset;
  alt: string;
  priority: boolean;
  zoomable: boolean;
}) {
  // Hover magnifier (mouse only): scale the image around the pointer.
  const [origin, setOrigin] = useState<string | null>(null);

  if (item.kind === 'video') {
    return (
      <video
        key={item.id}
        src={item.url}
        poster={item.posterUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        aria-label={alt}
        className="h-full w-full bg-black object-contain"
      />
    );
  }

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!zoomable || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    setOrigin(
      `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`,
    );
  };

  return (
    <div
      className="h-full w-full overflow-hidden"
      onPointerMove={onMove}
      onPointerLeave={() => setOrigin(null)}
    >
      <ResponsiveImage
        key={item.id}
        src={item.url}
        variants={item.variants}
        blurhash={item.blurhash}
        sizes={STAGE_SIZES}
        alt={alt}
        // First image is the LCP element (plan/28 section 7).
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        pictureClassName="block h-full w-full"
        className="h-full w-full object-contain transition-all duration-200 ease-out motion-reduce:transition-none"
        style={origin ? { transform: 'scale(2)', transformOrigin: origin } : undefined}
      />
    </div>
  );
}

function Thumb({
  item,
  label,
  active,
  onSelect,
}: {
  item: StorefrontMediaAsset;
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  const src = item.kind === 'video' ? (item.posterUrl ?? DUMMY_MEDIA_PLACEHOLDER) : item.url;
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      // Desktop hover-to-preview; touch taps go through onClick only.
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') onSelect();
      }}
      className={cn(
        'relative h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-16 sm:w-16',
        active ? 'border-primary' : 'border-border hover:border-foreground/40',
      )}
    >
      <ResponsiveImage
        src={src}
        variants={item.kind === 'image' ? item.variants : null}
        sizes="64px"
        alt=""
        className="h-full w-full object-contain p-0.5"
      />
      {item.kind === 'video' && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/30">
          <Play className="h-5 w-5 fill-white text-white" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

/** Resets to the first item whenever the resolved gallery changes (see `key` below). */
function GalleryView({ items, title }: { items: StorefrontMediaAsset[]; title: string }) {
  const t = useTranslations('catalog.pdp');
  const { locale } = usePdpSelection();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const count = items.length;
  const current = items[index] ?? items[0];

  const altOf = (item: StorefrontMediaAsset, i: number) =>
    (item.altI18n ? localized(item.altI18n, locale, '') : '') ||
    t('imageAlt', { title, n: i + 1, total: count });

  if (!current) {
    return (
      <div className="flex aspect-square w-full items-center justify-center rounded-lg border bg-card">
        <img src={DUMMY_MEDIA_PLACEHOLDER} alt={t('noImage')} className="w-2/3 opacity-70" />
      </div>
    );
  }

  const go = (delta: number) => setIndex((i) => (i + delta + count) % count);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    // The viewer is portaled, but React still bubbles its events to the gallery
    // <section> — without this one key press would move two images.
    e.stopPropagation();
    go(e.key === 'ArrowRight' ? 1 : -1);
  };

  const arrows = (big: boolean) =>
    count > 1 && (
      <>
        {[
          { d: -1, label: t('previousImage'), Icon: ChevronLeft, side: 'left-2' },
          { d: 1, label: t('nextImage'), Icon: ChevronRight, side: 'right-2' },
        ].map(({ d, label, Icon, side }) => (
          <button
            key={d}
            type="button"
            aria-label={label}
            onClick={() => go(d)}
            className={cn(
              'absolute top-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-background/90 shadow-sm hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              big ? 'flex h-11 w-11' : 'flex h-9 w-9 lg:hidden',
              side,
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </button>
        ))}
      </>
    );

  return (
    <section
      aria-label={t('gallery')}
      className="flex flex-col-reverse gap-3 sm:flex-row"
      onKeyDown={onKey}
    >
      {count > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 sm:max-h-[560px] sm:flex-col sm:overflow-y-auto sm:overflow-x-visible sm:pb-0">
          {items.map((item, i) => (
            <Thumb
              key={item.id}
              item={item}
              active={i === index}
              onSelect={() => setIndex(i)}
              label={
                item.kind === 'video'
                  ? t('showVideo', { n: i + 1, total: count })
                  : t('showImage', { n: i + 1, total: count })
              }
            />
          ))}
        </div>
      )}

      <div className="relative aspect-square w-full flex-1 overflow-hidden rounded-lg border bg-card">
        <Stage item={current} alt={altOf(current, index)} priority={index === 0} zoomable />
        {arrows(false)}
        {current.kind === 'image' && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={t('openViewer')}
            className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full border bg-background/90 shadow-sm hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Expand className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {count > 1 && (
          <span
            className="absolute bottom-2 left-2 rounded bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground"
            aria-hidden="true"
          >
            {index + 1} / {count}
          </span>
        )}
      </div>

      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent size="xl" closeLabel={t('closeViewer')} onKeyDown={onKey}>
          <ModalTitle className="sr-only">{title}</ModalTitle>
          <div className="relative aspect-square max-h-[80dvh] w-full p-4">
            <Stage item={current} alt={altOf(current, index)} priority={false} zoomable={false} />
            {arrows(true)}
          </div>
          <p
            className="pb-3 text-center text-sm tabular-nums text-muted-foreground"
            aria-live="polite"
          >
            {t('imageCounter', { n: index + 1, total: count })}
          </p>
        </ModalContent>
      </Modal>
    </section>
  );
}

/** Media for the selected variant (plan/26 section 5); swaps instantly on a new pick. */
export function PdpGallery({ title }: { title: string }) {
  const { gallery } = usePdpSelection();
  // Keyed by the resolved media, not the variant: a size change that keeps the
  // same photos keeps the shopper's current image.
  return <GalleryView key={gallery.map((m) => m.id).join('|')} items={gallery} title={title} />;
}
