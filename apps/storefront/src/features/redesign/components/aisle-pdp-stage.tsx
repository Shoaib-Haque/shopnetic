'use client';

import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Expand, Play } from 'lucide-react';
import type { StorefrontMediaAsset } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, Modal, ModalTrigger, cn } from '@shopnetic/ui';
import { GalleryViewer } from '@/features/catalog/pdp/pdp-gallery';
import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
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
 * videos, small pictures to choose from, and the full-size viewer (SR-D19 point 14).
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
  const { locale } = usePdpSelection();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());

  const count = items.length;
  const current = items[index];
  const isVideo = current?.kind === 'video';
  const broken = !current || failed.has(current.id);
  const canOpen = !isVideo && !broken;

  const markFailed = (id: string) => setFailed((prev) => new Set(prev).add(id));

  const altOf = (item: StorefrontMediaAsset, i: number) =>
    (item.altI18n ? localized(item.altI18n, locale, '') : '') ||
    t('imageAlt', { title, n: i + 1, total: count });
  const go = (delta: number) => setIndex((i) => (i + delta + count) % count);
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

        {/* A click anywhere on the picture opens the viewer; keyboards use the button below. */}
        <div
          className={cn(
            'grid h-full w-full place-items-center overflow-hidden p-10',
            canOpen && 'cursor-zoom-in',
          )}
          onClick={() => canOpen && setOpen(true)}
          onMouseMove={onMove}
          onMouseLeave={() => setZoom(null)}
        >
          {isVideo && current ? (
            <video
              key={current.id}
              src={current.url}
              poster={current.posterUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              aria-label={altOf(current, index)}
              className="max-h-[70%] max-w-[85%] rounded-2xl bg-black shadow-xl"
            />
          ) : (
            <img
              key={current?.id ?? 'none'}
              src={broken ? DUMMY_MEDIA_PLACEHOLDER : current.url}
              alt={current ? altOf(current, index) : t('noImage')}
              fetchPriority={index === 0 ? 'high' : 'auto'}
              ref={(img) => {
                if (current && !broken && failedToLoad(img)) markFailed(current.id);
              }}
              onError={() => current && markFailed(current.id)}
              className={cn(
                'aisle-hero-img max-h-[68%] max-w-[76%] object-contain transition-transform duration-200 ease-out',
                current?.isCutout === false && !broken && 'photo',
                broken && 'opacity-40',
              )}
              style={zoom ? { transformOrigin: zoom, transform: 'scale(1.6)' } : undefined}
            />
          )}
        </div>

        <div className="pointer-events-none absolute bottom-4 left-[var(--gut)] right-[var(--gut)] flex items-end justify-between gap-3">
          {count > 1 ? (
            <div className="pointer-events-auto flex min-w-0 items-center gap-2 overflow-x-auto p-1">
              {items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setIndex(i)}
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
                    <img src={item.url} alt="" className="h-full w-full object-contain" />
                  )}
                </button>
              ))}
            </div>
          ) : (
            <span className="hidden text-xs font-medium text-[var(--on)] opacity-75 pointer-fine:block">
              {isVideo ? t('productVideo') : canOpen ? t('zoomHint') : null}
            </span>
          )}
          {canOpen ? (
            <ModalTrigger asChild>
              <button
                type="button"
                className="pointer-events-auto ml-auto inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[var(--on)] px-4 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--on)] focus-visible:ring-offset-2"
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
