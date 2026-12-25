'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Play } from 'lucide-react';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';
import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
import { aisleClassName, type AisleColorToken } from '../aisle-palette';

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
 * Sticky department-coloured PDP stage supporting BOTH images and videos
 * (plan/54 SR3, REPORT Must-fix 7). Syncs with `usePdpSelection()`.
 */
export function AislePdpStage({ title, token, crumbs }: AislePdpStageProps) {
  const { gallery } = usePdpSelection();
  const [activeIdx, setActiveIdx] = useState(0);
  const [origin, setOrigin] = useState({ x: 50, y: 50 });
  const [zoomed, setZoomed] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const safeIdx = activeIdx < gallery.length ? activeIdx : 0;
  const current = gallery[safeIdx];
  const isVideo = current?.kind === 'video';

  function onMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (isVideo) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setOrigin({ x, y });
  }

  return (
    <div className={`aisle-stage ${aisleClassName(token)}`}>
      {/* Breadcrumb anchored top-left in ink (SR-T9 AA contrast) */}
      <nav
        aria-label="Breadcrumb"
        className="absolute left-[var(--gut)] right-[var(--gut)] top-5 z-10 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--on)] opacity-85"
      >
        {crumbs.slice(0, -1).map((c, idx) => (
          <span key={c.href} className="inline-flex items-center gap-1.5">
            {idx > 0 ? <span aria-hidden="true">/</span> : null}
            <Link href={c.href} className="hover:underline">
              {c.label}
            </Link>
          </span>
        ))}
      </nav>

      {/* Main interactive stage: image zoom OR video player */}
      <div
        className={`grid h-full w-full place-items-center p-10 ${isVideo ? '' : 'cursor-zoom-in'}`}
        onMouseEnter={() => !isVideo && setZoomed(true)}
        onMouseLeave={() => setZoomed(false)}
        onMouseMove={onMouseMove}
      >
        {isVideo && current ? (
          <video
            key={current.url}
            src={current.url}
            poster={current.posterUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={title}
            className="max-h-[70%] max-w-[85%] rounded-2xl bg-black shadow-xl"
          />
        ) : (
          <img
            src={imgFailed ? DUMMY_MEDIA_PLACEHOLDER : (current?.url ?? DUMMY_MEDIA_PLACEHOLDER)}
            alt={title}
            onError={() => setImgFailed(true)}
            className={`aisle-hero-img max-h-[68%] max-w-[76%] object-contain transition-transform duration-200 ease-out ${imgFailed ? 'opacity-40' : ''}`}
            style={{
              transformOrigin: `${origin.x}% ${origin.y}%`,
              transform: zoomed ? 'scale(1.6)' : 'scale(1)',
            }}
          />
        )}
      </div>

      {/* Thumbnail selector strip (images + video indicator) */}
      {gallery.length > 1 ? (
        <div className="absolute bottom-5 left-[var(--gut)] right-[var(--gut)] flex items-center gap-2 overflow-x-auto pb-1">
          {gallery.slice(0, 8).map((item, idx) => (
            <button
              key={`${item.kind}-${item.url}`}
              type="button"
              onClick={() => {
                setImgFailed(false);
                setActiveIdx(idx);
              }}
              aria-label={item.kind === 'video' ? `Play video ${idx + 1}` : `View image ${idx + 1}`}
              aria-pressed={idx === safeIdx}
              className={`relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/75 p-1.5 transition ${
                idx === safeIdx
                  ? 'bg-white ring-2 ring-[var(--on)]'
                  : 'opacity-75 hover:opacity-100'
              }`}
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
        <span className="absolute bottom-5 left-[var(--gut)] text-xs font-medium text-[var(--on)] opacity-75">
          {isVideo ? 'Product video' : 'Hover image to zoom'}
        </span>
      )}
    </div>
  );
}
