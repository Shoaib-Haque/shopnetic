'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';
import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
import {
  buyBoxOffer,
  compareAtPriceMinor,
  effectivePriceMinor,
} from '@/features/catalog/pdp/variant-model';
import { AislePrice } from './aisle-price';

interface AislePdpDockProps {
  title: string;
  targetId?: string;
}

/**
 * Sticky bottom buy bar (`dock`, plan/54 section 2 / SR3).
 * Slides in smoothly once the main buy box scrolls out of view. Not on phones: there the buy box's
 * own bar has "Add to cart", and two bars covered each other (L1).
 */
export function AislePdpDock({ title, targetId = 'aisle-buy-anchor' }: AislePdpDockProps) {
  const t = useTranslations('catalog.redesign.add');
  const { variant, gallery, locale } = usePdpSelection();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [targetId]);

  const offer = variant ? buyBoxOffer(variant) : undefined;
  const thumb = gallery.find((m) => m.kind === 'image')?.url ?? DUMMY_MEDIA_PLACEHOLDER;

  function scrollToBuy() {
    const el = document.getElementById(targetId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  if (!offer) return null;

  return (
    <div
      aria-hidden={!visible}
      className={`fixed inset-x-0 bottom-0 z-30 hidden items-center md:flex gap-4 border-t border-[var(--line)] bg-[var(--paper)] px-[var(--gut)] py-3 shadow-lg transition-transform duration-300 ${
        visible ? 'visible translate-y-0' : 'invisible translate-y-full pointer-events-none'
      }`}
    >
      <img src={thumb} alt="" className="size-12 rounded-lg object-contain" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[var(--ink)]">{title}</p>
        <p className="text-xs text-[var(--soft)]">{t(offer.inStock ? 'inStock' : 'outOfStock')}</p>
      </div>
      <AislePrice
        amountMinor={effectivePriceMinor(offer)}
        currency={offer.currency}
        compareAtMinor={compareAtPriceMinor(offer)}
        locale={locale}
        size="sm"
      />
      <button type="button" onClick={scrollToBuy} className="aisle-btn !min-h-[44px] !px-5 text-sm">
        {t(offer.inStock ? 'buyOptions' : 'checkAvailability')}
      </button>
    </div>
  );
}
