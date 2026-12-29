'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Plus } from 'lucide-react';
import { toast, cn } from '@shopnetic/ui';
import { flyToCart } from '@/features/cart/fly-to-cart';
import { AisleQuickPickSheet } from './aisle-quick-pick-sheet';

export const AISLE_CART_UPDATED_EVENT = 'sn-aisle-cart-updated';

interface AisleQuickAddProps {
  slug: string;
  locale: string;
  title: string;
  inStock: boolean;
  offerId?: string | null | undefined;
  /** The variant the tile shows. */
  variantId?: string | undefined;
  variantCount?: number | undefined;
  className?: string | undefined;
}

/**
 * Tile quick-add button (plan/54 SR-T4, SR-P17).
 * - Single known variant with offerId: posts directly to `/api/cart/items` with spinner & bump.
 * - Multiple variants: opens the lightweight Quick-Pick sheet in place so the buyer keeps
 *   their scroll position (`SR-P17`, `SR-T16`).
 */
export function AisleQuickAdd({
  slug,
  locale,
  title,
  inStock,
  offerId,
  variantId,
  variantCount,
  className,
}: AisleQuickAddProps) {
  const t = useTranslations('catalog.redesign.add');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [pop, setPop] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
    },
    [],
  );

  const canDirectAdd = inStock && Boolean(offerId) && variantCount === 1;

  function triggerPop() {
    setPop(false);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    requestAnimationFrame(() => {
      setPop(true);
      popTimerRef.current = setTimeout(() => setPop(false), 240);
    });
  }

  async function handleClick(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    triggerPop();
    if (!inStock) {
      router.push(`/${locale}/p/${slug}`);
      return;
    }
    if (!canDirectAdd || !offerId) {
      setSheetOpen(true);
      return;
    }
    if (busy) return;
    setBusy(true);
    // Off at once; the count goes up when both the picture and the answer are there (plan/54 B1).
    const flight = flyToCart(
      e.currentTarget.closest('.aisle-tile')?.querySelector<HTMLImageElement>('img.main-img') ??
        null,
    );
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId, qty: 1 }),
      });
      if (!res.ok) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          toast.error(t('offline'));
        } else {
          setSheetOpen(true);
        }
        return;
      }
      setDone(true);
      await flight;
      window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
      toast.success(t('addedNamed', { title }));
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast.error(t(navigator.onLine ? 'failed' : 'offline'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        aria-label={t(canDirectAdd ? 'addNamed' : 'chooseNamed', { title })}
        title={t(canDirectAdd ? 'addToCart' : 'chooseOptions')}
        data-pop={pop ? 'true' : undefined}
        className={cn('aisle-add', className)}
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        ) : done ? (
          <Check className="size-5" aria-hidden="true" />
        ) : (
          <Plus className="size-5" aria-hidden="true" />
        )}
      </button>

      {sheetOpen ? (
        <AisleQuickPickSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          slug={slug}
          locale={locale}
          title={title}
          variantId={variantId}
          onAdded={() => {
            window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
          }}
        />
      ) : null}
    </>
  );
}
