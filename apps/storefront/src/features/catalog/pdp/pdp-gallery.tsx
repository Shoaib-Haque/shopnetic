'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Expand, Play } from 'lucide-react';
import type { StorefrontMediaAsset } from '@shopnetic/contracts';
import {
  DUMMY_MEDIA_PLACEHOLDER,
  Modal,
  ModalContent,
  ModalTitle,
  ModalTrigger,
  ResponsiveImage,
  cn,
  shouldCloseSheet,
  useEmblaCarousel,
} from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { ProductMorph } from '../view-transition/product-morph';
import { usePdpSelection } from './pdp-selection';

const STAGE_SIZES = '(max-width: 1024px) 100vw, 720px';

/** Mouse drags never move the stage (the hover magnifier owns the mouse); touch swipes do. */
export const touchOnly = (_: unknown, evt: MouseEvent | TouchEvent) => 'touches' in evt;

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
        src={item.url}
        variants={item.variants}
        blurhash={item.blurhash}
        sizes={STAGE_SIZES}
        alt={alt}
        // First image is the LCP element (plan/28 section 7).
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        pictureClassName="block h-full w-full"
        className="h-full w-full object-contain p-4 transition-transform duration-base ease-out-soft motion-reduce:transition-none"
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
        'relative size-16 shrink-0 overflow-hidden rounded-control bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        active ? 'ring-2 ring-primary' : 'ring-1 ring-border hover:ring-foreground/40',
      )}
    >
      <ResponsiveImage
        src={src}
        variants={item.kind === 'image' ? item.variants : null}
        sizes="64px"
        alt=""
        className="h-full w-full object-contain p-1"
      />
      {item.kind === 'video' && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/30">
          <Play className="size-5 fill-white text-white" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

/**
 * Full-screen image viewer (plan/40 section 6.6): native pinch-zoom
 * (`touch-action: pinch-zoom`), double-tap / double-click toggles 2×, and a
 * single-finger swipe down closes it with the bottom-sheet rule (25% of the
 * height or > 500 px/s). Focus trap, Escape and focus return come from Modal.
 */
function ViewerImage({
  item,
  alt,
  onClose,
}: {
  item: StorefrontMediaAsset;
  alt: string;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  const pointers = useRef(new Set<number>());
  const start = useRef<{ y: number; t: number } | null>(null);

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (zoom) return setZoom(null);
    const r = e.currentTarget.getBoundingClientRect();
    setZoom(
      `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`,
    );
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.add(e.pointerId);
    // A second finger means pinch: hand the gesture to the browser.
    start.current =
      pointers.current.size === 1 && !zoom && e.pointerType !== 'mouse'
        ? { y: e.clientY, t: e.timeStamp }
        : null;
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current || pointers.current.size > 1) return;
    setDragY(Math.max(0, e.clientY - start.current.y));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dy = Math.max(0, e.clientY - s.y);
    const dt = Math.max(1, e.timeStamp - s.t);
    setDragY(0);
    if (shouldCloseSheet(dy, (dy / dt) * 1000, e.currentTarget.offsetHeight)) onClose();
  };

  if (item.kind === 'video') {
    return (
      <video
        src={item.url}
        poster={item.posterUrl ?? undefined}
        controls
        playsInline
        aria-label={alt}
        className="h-full w-full bg-black object-contain"
      />
    );
  }

  return (
    <div
      className="h-full w-full overflow-hidden"
      style={{ touchAction: 'pinch-zoom' }}
      onDoubleClick={onDoubleClick}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      data-viewer-image=""
    >
      <ResponsiveImage
        src={item.url}
        variants={item.variants}
        sizes="100vw"
        alt={alt}
        pictureClassName="block h-full w-full"
        className="h-full w-full object-contain transition-transform duration-base ease-out-soft motion-reduce:transition-none"
        style={{
          ...(zoom ? { transform: 'scale(2)', transformOrigin: zoom } : {}),
          ...(dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : {}),
        }}
      />
    </div>
  );
}

/** Previous / next buttons. On the page only with a mouse (touch swipes); in the viewer always. */
function GalleryArrows({
  count,
  onGo,
  always = false,
}: {
  count: number;
  onGo: (delta: number) => void;
  always?: boolean;
}) {
  const t = useTranslations('catalog.pdp');
  if (count <= 1) return null;
  return (
    <>
      {[
        { d: -1, label: t('previousImage'), Icon: ChevronLeft, side: 'left-2' },
        { d: 1, label: t('nextImage'), Icon: ChevronRight, side: 'right-2' },
      ].map(({ d, label, Icon, side }) => (
        <button
          key={d}
          type="button"
          aria-label={label}
          onClick={() => onGo(d)}
          className={cn(
            'absolute top-1/2 z-10 size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 shadow-1 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            always ? 'flex' : 'hidden pointer-fine:flex',
            side,
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </button>
      ))}
    </>
  );
}

interface GalleryViewerProps {
  item: StorefrontMediaAsset;
  index: number;
  count: number;
  title: string;
  alt: string;
  onGo: (delta: number) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onClose: () => void;
}

/** The full-size viewer; put it inside a `Modal` (also used by the redesign's stage, plan/54). */
export function GalleryViewer({
  item,
  index,
  count,
  title,
  alt,
  onGo,
  onKeyDown,
  onClose,
}: GalleryViewerProps) {
  const t = useTranslations('catalog.pdp');
  return (
    <ModalContent
      size="screen"
      closeLabel={t('closeViewer')}
      onKeyDown={onKeyDown}
      aria-describedby={undefined}
    >
      <ModalTitle className="sr-only">{title}</ModalTitle>
      <div className="relative min-h-0 w-full flex-1 p-4">
        <ViewerImage key={item.id} item={item} alt={alt} onClose={onClose} />
        <GalleryArrows count={count} onGo={onGo} always />
      </div>
      <p
        className="pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-body-sm tabular-nums text-muted-foreground"
        aria-live="polite"
      >
        {t('imageCounter', { n: index + 1, total: count })}
      </p>
    </ModalContent>
  );
}

/** Resets to the first item whenever the resolved gallery changes (see `key` below). */
function GalleryView({ items, title }: { items: StorefrontMediaAsset[]; title: string }) {
  const t = useTranslations('catalog.pdp');
  const { locale, product } = usePdpSelection();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const count = items.length;
  const current = items[index] ?? items[0];
  const [viewportRef, api] = useEmblaCarousel({ loop: false, watchDrag: touchOnly });

  useEffect(() => {
    if (!api) return;
    const onSelect = () => setIndex(api.selectedScrollSnap());
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api]);

  /** `jump` = no slide animation (thumb hover/click should feel instant). */
  const show = useCallback(
    (i: number, jump = false) => {
      setIndex(i);
      api?.scrollTo(i, jump);
    },
    [api],
  );

  const altOf = (item: StorefrontMediaAsset, i: number) =>
    (item.altI18n ? localized(item.altI18n, locale, '') : '') ||
    t('imageAlt', { title, n: i + 1, total: count });

  if (!current) {
    return (
      <div className="flex aspect-square w-full items-center justify-center rounded-card bg-surface-sunken">
        <img src={DUMMY_MEDIA_PLACEHOLDER} alt={t('noImage')} className="w-2/3 opacity-70" />
      </div>
    );
  }

  const go = (delta: number) => show((index + delta + count) % count);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    // The viewer is portaled, but React still bubbles its events to the gallery
    // <section> — without this one key press would move two images.
    e.stopPropagation();
    go(e.key === 'ArrowRight' ? 1 : -1);
  };

  return (
    // Modal wraps the gallery so the expand button can be its Trigger: Radix
    // returns focus to the Trigger on close (Escape, ×, swipe down).
    <Modal open={open} onOpenChange={setOpen}>
      <section
        aria-label={t('gallery')}
        className="flex flex-col gap-3 lg:flex-row-reverse"
        onKeyDown={onKey}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div
            className="relative aspect-square w-full overflow-hidden rounded-card bg-surface-sunken"
            data-pdp-stage-slug={product.slug}
          >
            <div ref={viewportRef} className="h-full overflow-hidden">
              <div className="flex h-full touch-pan-y">
                {items.map((item, i) => (
                  <div
                    key={item.id}
                    role="group"
                    aria-roledescription="slide"
                    aria-hidden={i !== index}
                    className="h-full min-w-0 shrink-0 grow-0 basis-full"
                  >
                    {/* Only the first image pairs with the card (plan/40 section 6.1). */}
                    <ProductMorph slug={product.slug} enabled={i === 0}>
                      <Stage item={item} alt={altOf(item, i)} priority={i === 0} zoomable />
                    </ProductMorph>
                  </div>
                ))}
              </div>
            </div>
            <GalleryArrows count={count} onGo={go} />
            {current.kind === 'image' && (
              <ModalTrigger asChild>
                <button
                  type="button"
                  aria-label={t('openViewer')}
                  className="absolute bottom-2 right-2 z-10 flex size-11 items-center justify-center rounded-full bg-surface/90 shadow-1 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Expand className="size-4" aria-hidden="true" />
                </button>
              </ModalTrigger>
            )}
            {count > 1 && (
              <span
                className="absolute left-2 top-2 z-10 rounded-full bg-surface/90 px-2 py-0.5 text-caption tabular-nums text-muted-foreground"
                aria-hidden="true"
              >
                {index + 1} / {count}
              </span>
            )}
          </div>

          {count > 1 && (
            // Dots below lg (swipe is the main gesture there); thumbnails on lg+.
            <div className="flex justify-center lg:hidden">
              {items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  aria-label={t('showImage', { n: i + 1, total: count })}
                  aria-current={i === index ? 'true' : undefined}
                  onClick={() => show(i)}
                  className="flex size-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'block h-2 rounded-full transition-all duration-base ease-out-soft motion-reduce:transition-none',
                      i === index ? 'w-4 bg-primary' : 'w-2 bg-muted-foreground/40',
                    )}
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {count > 1 && (
          <div className="hidden max-h-[40rem] shrink-0 flex-col gap-2 overflow-y-auto p-0.5 lg:flex">
            {items.map((item, i) => (
              <Thumb
                key={item.id}
                item={item}
                active={i === index}
                onSelect={() => show(i, true)}
                label={
                  item.kind === 'video'
                    ? t('showVideo', { n: i + 1, total: count })
                    : t('showImage', { n: i + 1, total: count })
                }
              />
            ))}
          </div>
        )}

        <GalleryViewer
          item={current}
          index={index}
          count={count}
          title={title}
          alt={altOf(current, index)}
          onGo={go}
          onKeyDown={onKey}
          onClose={() => setOpen(false)}
        />
      </section>
    </Modal>
  );
}

/** Media for the selected variant (plan/26 section 5); swaps instantly on a new pick. */
export function PdpGallery({ title }: { title: string }) {
  const { gallery } = usePdpSelection();
  // Keyed by the resolved media, not the variant: a size change that keeps the
  // same photos keeps the shopper's current image.
  return <GalleryView key={gallery.map((m) => m.id).join('|')} items={gallery} title={title} />;
}
