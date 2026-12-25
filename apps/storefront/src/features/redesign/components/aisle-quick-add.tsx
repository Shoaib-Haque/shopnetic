'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Plus } from 'lucide-react';
import { toast, cn } from '@shopnetic/ui';
import { AisleQuickPickSheet } from './aisle-quick-pick-sheet';

export const AISLE_CART_UPDATED_EVENT = 'sn-aisle-cart-updated';

interface AisleQuickAddProps {
  slug: string;
  locale: string;
  title: string;
  inStock: boolean;
  offerId?: string | null | undefined;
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
  variantCount,
  className,
}: AisleQuickAddProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const canDirectAdd = inStock && Boolean(offerId) && variantCount === 1;

  async function handleClick(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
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
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId, quantity: 1 }),
      });
      if (!res.ok) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          toast.error('You appear to be offline. Check your connection and try again.');
        } else {
          setSheetOpen(true);
        }
        return;
      }
      setDone(true);
      window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
      toast.success(`Added ${title} to cart`);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast.error('Could not add item right now. Please try again.');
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
        aria-label={canDirectAdd ? `Add ${title} to cart` : `Choose options for ${title}`}
        title={canDirectAdd ? 'Add to cart' : 'Choose options'}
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
          onAdded={() => {
            window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
          }}
        />
      ) : null}
    </>
  );
}
