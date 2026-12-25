'use client';

import { useState } from 'react';
import Link from 'next/link';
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
 * Sticky department-coloured PDP stage (plan/54 SR3).
 * Syncs with `usePdpSelection()` so switching colour/size updates the hero image
 * immediately, with hover zoom on desktop and thumbnail switcher below.
 */
export function AislePdpStage({ title, token, crumbs }: AislePdpStageProps) {
  const { gallery } = usePdpSelection();
  const images = gallery.filter((m) => m.kind === 'image');
  const [activeIdx, setActiveIdx] = useState(0);
  const [origin, setOrigin] = useState({ x: 50, y: 50 });
  const [zoomed, setZoomed] = useState(false);

  const safeIdx = activeIdx < images.length ? activeIdx : 0;
  const current = images[safeIdx];

  function onMouseMove(e: React.MouseEvent<HTMLDivElement>) {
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

      {/* Main interactive zoom canvas */}
      <div
        className="grid h-full w-full cursor-zoom-in place-items-center p-10"
        onMouseEnter={() => setZoomed(true)}
        onMouseLeave={() => setZoomed(false)}
        onMouseMove={onMouseMove}
      >
        <img
          src={current?.url ?? DUMMY_MEDIA_PLACEHOLDER}
          alt={title}
          className="aisle-hero-img max-h-[68%] max-w-[76%] object-contain transition-transform duration-200 ease-out"
          style={{
            transformOrigin: `${origin.x}% ${origin.y}%`,
            transform: zoomed ? 'scale(1.6)' : 'scale(1)',
          }}
        />
      </div>

      {/* Thumbnail selector pills */}
      {images.length > 1 ? (
        <div className="absolute bottom-5 left-[var(--gut)] right-[var(--gut)] flex items-center gap-2 overflow-x-auto pb-1">
          {images.slice(0, 7).map((img, idx) => (
            <button
              key={img.url}
              type="button"
              onClick={() => setActiveIdx(idx)}
              aria-label={`View image ${idx + 1}`}
              aria-pressed={idx === safeIdx}
              className={`grid size-14 shrink-0 place-items-center rounded-xl bg-white/75 p-1.5 transition ${
                idx === safeIdx
                  ? 'ring-2 ring-[var(--on)] bg-white'
                  : 'opacity-75 hover:opacity-100'
              }`}
            >
              <img src={img.url} alt="" className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
      ) : (
        <span className="absolute bottom-5 left-[var(--gut)] text-xs font-medium text-[var(--on)] opacity-75">
          Hover image to zoom
        </span>
      )}
    </div>
  );
}
