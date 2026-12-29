'use client';

import { useCallback, useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Expand, Play } from 'lucide-react';
import type { StorefrontMediaAsset } from '@shopnetic/contracts';
import {
  DUMMY_MEDIA_PLACEHOLDER,
  Modal,
  ModalTrigger,
  ResponsiveImage,
  cn,
  useEmblaCarousel,
} from '@shopnetic/ui';
import { GalleryViewer, touchOnly } from '@/features/catalog/pdp/pdp-gallery';
import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
import { ProductMorph } from '@/features/catalog/view-transition/product-morph';
import { localized } from '@/lib/localized';
import { aisleClassName, type AisleColorToken } from '../aisle-palette';
import { failedToLoad } from './aisle-safe-image';

interface Crumb {
  label: string;
  href: string;
}

interface AislePdpStageProps {
  title: string;
  token: AisleColorToken;
  crumbs: Crumb[];
}

/**
 * Sticky department-coloured stage of the product page (plan/54 SR3): pictures with a magnifier,
 * videos, swipe and arrows, small pictures to choose from, and the full-size viewer (SR-D19 point
 * 14, L2).
 */
export function AislePdpStage(props: AislePdpStageProps) {
  const { gallery } = usePdpSelection();
  // Another set of pictures (a new colour) starts at its first one; a new size keeps the current.
  return <Stage key={gallery.map((m) => m.id).join('|')} items={gallery} {...props} />;
}

function Stage({
  items,
  title,
  token,
  crumbs,
}: AislePdpStageProps & { items: StorefrontMediaAsset[] }) {
  const t = useTranslations('catalog.pdp');
  const tc = useTranslations('common');
  const { locale, product } = usePdpSelection();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());

  const count = items.length;
  const current = items[index];
  const isVideo = current?.kind === 'video';
  const broken = !current || failed.has(current.id);
  const canOpen = !isVideo && !broken;

  const [viewportRef, api] = useEmblaCarousel({ loop: false, watchDrag: touchOnly });
  useEffect(() => {
    if (!api) return;
    const onSelect = () => {
      setIndex(api.selectedScrollSnap());
      setZoom(null);
      // A video that is swiped away stops.
      for (const slide of api.slideNodes()) slide.querySelector('video')?.pause();
    };
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api]);

  /** `jump` = no slide animation: a small picture should answer at once. */
  const show = useCallback(
    (i: number, jump = false) => {
      setIndex(i);
      api?.scrollTo(i, jump);
    },
    [api],
  );

  const markFailed = (id: string) => setFailed((prev) => new Set(prev).add(id));

  const altOf = (item: StorefrontMediaAsset, i: number) =>
    (item.altI18n ? localized(item.altI18n, locale, '') : '') ||
    t('imageAlt', { title, n: i + 1, total: count });
  const go = (delta: number) => show((index + delta + count) % count);
  const onKey = (e: KeyboardEvent) => {
    if (count < 2 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    // A video uses the arrow keys itself, and events from the viewer also bubble to the stage.
    if (e.target instanceof HTMLVideoElement) return;
    e.stopPropagation();
    go(e.key === 'ArrowRight' ? 1 : -1);
  };
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!canOpen) return;
    const r = e.currentTarget.getBoundingClientRect();
    setZoom(
      `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`,
    );
  };

  return (
    // The button is the Modal's trigger, so focus returns to it when the viewer closes.
    <Modal open={open} onOpenChange={setOpen}>
      <section
        aria-label={t('gallery')}
        // The fly-to-cart picture starts here (plan/40 section 6.4).
        data-pdp-stage-slug={product.slug}
        className={cn('aisle-stage', aisleClassName(token))}
        onKeyDown={onKey}
      >
        <nav
          aria-label={tc('breadcrumb')}
          className="absolute left-[var(--gut)] right-[var(--gut)] top-5 z-10 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--on)] opacity-85"
        >
          {crumbs.slice(0, -1).map((c, i) => (
            <span key={c.href} className="inline-flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              <Link href={c.href} className="hover:underline">
                {c.label}
              </Link>
            </span>
          ))}
        </nav>

        <div ref={viewportRef} className="h-full w-full overflow-hidden">
          <div className="flex h-full touch-pan-y">
            {count === 0 ? (
              <div className="grid h-full min-w-0 basis-full place-items-center p-10">
                <img
                  src={DUMMY_MEDIA_PLACEHOLDER}
                  alt={t('noImage')}
                  className="aisle-hero-img max-h-[68%] max-w-[76%] object-contain opacity-40"
                />
              </div>
            ) : null}
            {items.map((item, i) => {
              const active = i === index;
              const itemBroken = failed.has(item.id);
              return (
                <div
                  key={item.id}
                  role="group"
                  aria-roledescription="slide"
                  aria-hidden={!active}
                  inert={!active}
                  // A click on the picture opens the viewer; keyboards use the button below.
                  className={cn(
                    // The tint again: the moving row is a layer of its own, a photo only blends with what is in it.
                    'aisle-tint grid h-full min-w-0 shrink-0 grow-0 basis-full place-items-center overflow-hidden p-10',
                    active && canOpen && 'cursor-zoom-in',
                  )}
                  onClick={() => active && canOpen && setOpen(true)}
                  onMouseMove={onMove}
                  onMouseLeave={() => setZoom(null)}
                >
                  {item.kind === 'video' ? (
                    <video
                      src={item.url}
                      poster={item.posterUrl ?? undefined}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={altOf(item, i)}
                      className="max-h-[70%] max-w-[85%] rounded-2xl bg-black shadow-xl"
                    />
                  ) : (
                    // Only the first picture pairs with the tile it came from (plan/40 section 6.1).
                    <ProductMorph slug={product.slug} enabled={i === 0}>
                      <ResponsiveImage
                        src={itemBroken ? DUMMY_MEDIA_PLACEHOLDER : item.url}
                        variants={itemBroken ? null : item.variants}
                        // Behind a cutout the blur would show as a box on the colour.
                        blurhash={itemBroken || item.isCutout ? null : item.blurhash}
                        sizes="(max-width: 1000px) 76vw, 42vw"
                        alt={altOf(item, i)}
                        loading={i === 0 ? 'eager' : 'lazy'}
                        fetchPriority={i === 0 ? 'high' : 'auto'}
                        ref={(img) => {
                          if (!itemBroken && failedToLoad(img)) markFailed(item.id);
                        }}
                        onError={() => markFailed(item.id)}
                        pictureClassName="grid h-full w-full place-items-center"
                        className={cn(
                          'aisle-hero-img max-h-[68%] max-w-[76%] object-contain transition-transform duration-200 ease-out',
                          item.isCutout === false && !itemBroken && 'photo',
                          itemBroken && 'opacity-40',
                        )}
                        style={
                          active && zoom
                            ? { transformOrigin: zoom, transform: 'scale(2)' }
                            : undefined
                        }
                      />
                    </ProductMorph>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {count > 1
          ? [
              { d: -1, label: t('previousImage'), Icon: ChevronLeft, side: 'left-4' },
              { d: 1, label: t('nextImage'), Icon: ChevronRight, side: 'right-4' },
            ].map(({ d, label, Icon, side }) => (
              <button
                key={d}
                type="button"
                aria-label={label}
                onClick={() => go(d)}
                // Mouse only: fingers swipe.
                className={cn(
                  'absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-[#0d1f2b] hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--on)] pointer-fine:flex',
                  side,
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
              </button>
            ))
          : null}

        <div className="pointer-events-none absolute bottom-4 left-[var(--gut)] right-[var(--gut)] flex items-end justify-between gap-3">
          {count > 1 ? (
            <div className="pointer-events-auto flex min-w-0 items-center gap-2 overflow-x-auto p-1">
              {items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => show(i, true)}
                  // Preview on hover with a mouse; a tap only goes through onClick.
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') show(i, true);
                  }}
                  aria-label={t(item.kind === 'video' ? 'showVideo' : 'showImage', {
                    n: i + 1,
                    total: count,
                  })}
                  aria-current={i === index ? 'true' : undefined}
                  className={cn(
                    'relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/75 p-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--on)]',
                    i === index
                      ? 'bg-white ring-2 ring-[var(--on)]'
                      : 'opacity-75 hover:opacity-100',
                  )}
                >
                  {item.kind === 'video' ? (
                    <>
                      {item.posterUrl ? (
                        <img src={item.posterUrl} alt="" className="h-full w-full object-cover" />
                      ) : null}
                      <span className="absolute inset-0 grid place-items-center bg-black/35 text-white">
                        <Play className="size-4 fill-white" aria-hidden="true" />
                      </span>
                    </>
                  ) : (
                    <ResponsiveImage
                      src={item.url}
                      variants={item.variants}
                      sizes="56px"
                      alt=""
                      pictureClassName="block h-full w-full"
                      className="h-full w-full object-contain"
                    />
                  )}
                </button>
              ))}
            </div>
          ) : (
            <span className="hidden text-xs font-medium text-[var(--on)] opacity-75 pointer-fine:block">
              {isVideo ? t('productVideo') : canOpen ? t('zoomHint') : null}
            </span>
          )}
          {count > 1 ? (
            <span
              aria-hidden="true"
              className="ml-auto flex h-11 shrink-0 items-center text-sm font-semibold tabular-nums text-[var(--on)]"
            >
              {index + 1} / {count}
            </span>
          ) : null}
          {canOpen ? (
            <ModalTrigger asChild>
              <button
                type="button"
                className="pointer-events-auto inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[var(--on)] px-4 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--on)] focus-visible:ring-offset-2"
              >
                <Expand className="size-4" aria-hidden="true" />
                <span className="max-sm:sr-only">{t('viewFullSize')}</span>
              </button>
            </ModalTrigger>
          ) : null}
        </div>
      </section>

      {current ? (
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
      ) : null}
    </Modal>
  );
}
