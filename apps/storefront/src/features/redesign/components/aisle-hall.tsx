'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@shopnetic/ui';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';
import type { SlideCountdown } from '@/features/slots/slide-countdown';
import { aisleClassName, type AisleColorToken } from '../aisle-palette';
import { AislePrice } from './aisle-price';
import { AisleSafeImage } from './aisle-safe-image';

export interface AisleHallPicture {
  url: string;
  /** A photo with its own background (plan/54 SR-P2). */
  isPhoto: boolean;
  srcSet?: string | null | undefined;
}

export interface AisleHallPanel {
  key: string;
  token: AisleColorToken;
  name: string;
  headline: string;
  tagline?: string;
  href: string;
  ctaLabel: string;
  badge?: string;
  /** Start or end of a banner's campaign (L10). */
  countdown?: SlideCountdown | null;
  heroProduct: {
    slug: string;
    title: string;
    priceMinor: number;
    currency: string;
    picture: AisleHallPicture | null;
  } | null;
  secondaryImages: AisleHallPicture[];
  /** A banner's own picture instead of products (SR-T10). */
  campaignPicture?: AisleHallPicture;
}

interface AisleHallProps {
  panels: AisleHallPanel[];
  locale: string;
}

/**
 * Interactive five-panel opening aisles (plan/54 section 1.5, SR-P5, SR-T7).
 * All department & product links live directly in the rendered HTML for SEO;
 * hover (desktop), click/tap, and keyboard expand panels with CSS transitions.
 */
export function AisleHall({ panels, locale }: AisleHallProps) {
  const t = useTranslations('catalog.redesign.departments');
  const [openIndex, setOpenIndex] = useState(0);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function scheduleOpen(idx: number, pointerType: string) {
    if (pointerType !== 'mouse' || typeof window === 'undefined' || window.innerWidth <= 900) {
      return;
    }
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => setOpenIndex(idx), 130);
  }

  function cancelHover() {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>, idx: number) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      setOpenIndex((idx + 1) % panels.length);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpenIndex((idx - 1 + panels.length) % panels.length);
    }
  }

  return (
    <section className="aisle-hall" aria-label={t('label')}>
      {panels.map((panel, idx) => {
        const isOpen = idx === openIndex;
        return (
          <div
            key={panel.key}
            className={cn(
              'aisle-bay aisle-on',
              aisleClassName(panel.token),
              isOpen && 'open',
              panel.campaignPicture?.isPhoto && 'has-cover',
            )}
            style={{ ['--i' as string]: idx }}
            onPointerEnter={(e) => scheduleOpen(idx, e.pointerType)}
            onPointerLeave={cancelHover}
            onKeyDown={(e) => onKeyDown(e, idx)}
          >
            <button
              type="button"
              className="aisle-bay-trigger"
              aria-expanded={isOpen}
              aria-label={t('show', { name: panel.name })}
              tabIndex={isOpen ? -1 : 0}
              onClick={() => setOpenIndex(idx)}
            />

            {panel.campaignPicture ? (
              <AisleSafeImage
                src={panel.campaignPicture.url}
                alt=""
                ariaHidden
                loading={idx === 0 ? 'eager' : 'lazy'}
                fetchPriority={idx === 0 ? 'high' : 'auto'}
                className={cn('pic', panel.campaignPicture.isPhoto ? 'cover' : 'p1')}
              />
            ) : null}
            {[panel.heroProduct?.picture, ...panel.secondaryImages.slice(0, 2)].map((pic, n) =>
              pic ? (
                <AisleSafeImage
                  key={pic.url}
                  src={pic.url}
                  srcSet={pic.srcSet}
                  sizes={n === 0 ? '(max-width: 767px) 60vw, 480px' : '220px'}
                  alt=""
                  ariaHidden
                  loading={idx === 0 && n === 0 ? 'eager' : 'lazy'}
                  fetchPriority={n > 0 ? 'auto' : idx === 0 ? 'high' : 'low'}
                  className={cn('pic', `p${n + 1}`, pic.isPhoto && 'photo')}
                />
              ) : null,
            )}

            <div className="say">
              {panel.badge ? (
                <span className="mb-3 inline-block rounded-full bg-[var(--on)] px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white">
                  {panel.badge}
                </span>
              ) : null}
              <h2 className="big">{panel.headline}</h2>
              {panel.tagline ? <p>{panel.tagline}</p> : null}
              {panel.countdown ? (
                <p>
                  <CampaignCountdown
                    {...panel.countdown}
                    refreshOnZero
                    locale={locale}
                    className="text-base font-semibold text-current"
                  />
                </p>
              ) : null}
              <div className="foot">
                <Link href={panel.href} className="aisle-btn">
                  {panel.ctaLabel}
                </Link>
                {panel.heroProduct && panel.heroProduct.priceMinor > 0 ? (
                  <Link
                    href={`/${locale}/p/${panel.heroProduct.slug}`}
                    aria-label={panel.heroProduct.title}
                    className="transition hover:opacity-80"
                  >
                    <AislePrice
                      amountMinor={panel.heroProduct.priceMinor}
                      currency={panel.heroProduct.currency}
                      size="lg"
                    />
                  </Link>
                ) : null}
              </div>
            </div>

            <span className="nm">{panel.name}</span>
          </div>
        );
      })}
    </section>
  );
}
