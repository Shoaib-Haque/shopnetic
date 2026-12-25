'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ShoppingCart, Trash2, X } from 'lucide-react';
import { AISLE_CART_UPDATED_EVENT } from './aisle-quick-add';
import { AislePrice } from './aisle-price';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';

interface CartLine {
  id: string;
  offerId: string;
  quantity: number;
  unitPriceMinor?: number | undefined;
  priceMinor?: number | undefined;
  currency?: string | undefined;
  productSlug?: string | undefined;
  productTitle?: string | undefined;
  imageUrl?: string | null | undefined;
  categoryPath?: string[] | undefined;
  shopName?: string | undefined;
}

interface CartPayload {
  items?: CartLine[];
  groups?: Array<{
    sellerName?: string;
    items?: CartLine[];
  }>;
  itemCount?: number;
  subtotalMinor?: number;
  currency?: string;
}

interface AisleCartDrawerProps {
  locale: string;
}

/**
 * Header cart pill + slide-over drawer (`#bag`) with aisle-coloured thumbnails,
 * qty steppers, and live cart sync across quick-add buttons.
 */
export function AisleCartDrawer({ locale }: AisleCartDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [count, setCount] = useState(0);
  const [bump, setBump] = useState(false);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [subtotal, setSubtotal] = useState(0);
  const [currency, setCurrency] = useState('USD');
  const [loading, setLoading] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/cart/summary', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { itemCount?: number } };
      if (typeof json.data?.itemCount === 'number') setCount(json.data.itemCount);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const loadCart = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: CartPayload };
      const data = json.data;
      if (!data) return;
      const flat: CartLine[] = data.items
        ? data.items
        : (data.groups ?? []).flatMap((g) =>
            (g.items ?? []).map((it) => ({ ...it, shopName: it.shopName ?? g.sellerName })),
          );
      setLines(flat);
      setCount(
        typeof data.itemCount === 'number'
          ? data.itemCount
          : flat.reduce((acc, it) => acc + it.quantity, 0),
      );
      setSubtotal(
        typeof data.subtotalMinor === 'number'
          ? data.subtotalMinor
          : flat.reduce(
              (acc, it) => acc + (it.unitPriceMinor ?? it.priceMinor ?? 0) * it.quantity,
              0,
            ),
      );
      if (data.currency) setCurrency(data.currency);
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
    const onUpdated = () => {
      setBump(true);
      setTimeout(() => setBump(false), 500);
      void loadSummary();
      if (dialogRef.current?.open) void loadCart();
    };
    window.addEventListener(AISLE_CART_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(AISLE_CART_UPDATED_EVENT, onUpdated);
  }, [loadCart, loadSummary]);

  function openDrawer() {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
    void loadCart();
  }

  function closeDrawer() {
    dialogRef.current?.close();
  }

  async function updateQty(itemId: string, nextQty: number) {
    try {
      if (nextQty <= 0) {
        await fetch(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      } else {
        await fetch(`/api/cart/items/${encodeURIComponent(itemId)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ quantity: nextQty }),
        });
      }
      window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
      void loadCart();
    } catch {
      // Ignore
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDrawer}
        className={`aisle-cartb${bump ? ' bump' : ''}`}
        aria-label={`Open cart, ${count} items`}
      >
        <ShoppingCart className="size-5" aria-hidden="true" />
        <span>{count}</span>
      </button>

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeDrawer();
        }}
        className="m-0 ml-auto h-dvh max-h-none w-[min(460px,100vw)] max-w-none border-0 bg-[var(--paper)] p-0 text-[var(--ink)] backdrop:bg-[rgb(9_22_31/0.55)]"
      >
        <div className="flex h-full flex-col">
          <header className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
            <h2 className="aisle-heading text-2xl">Cart ({count})</h2>
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close cart"
              className="aisle-ic"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 overflow-auto">
            {loading ? (
              <div className="p-6 text-sm text-[var(--soft)]">Loading cart…</div>
            ) : lines.length === 0 ? (
              <div className="grid place-items-center gap-4 px-6 py-16 text-center">
                <p className="text-base text-[var(--soft)]">Your cart is empty.</p>
                <button type="button" onClick={closeDrawer} className="aisle-btn">
                  Continue shopping
                </button>
              </div>
            ) : (
              lines.map((line) => {
                const token = resolveAisleColor({ categoryPath: line.categoryPath ?? [] });
                const unitPrice = line.unitPriceMinor ?? line.priceMinor ?? 0;
                return (
                  <div key={line.id} className="grid grid-cols-[104px_1fr] items-stretch">
                    <div
                      className={`${aisleClassName(token)} grid min-h-[112px] place-items-center bg-[var(--a)] p-3`}
                    >
                      {line.imageUrl ? (
                        <img src={line.imageUrl} alt="" className="h-20 w-20 object-contain" />
                      ) : null}
                    </div>
                    <div className="flex min-w-0 flex-col border-b border-[var(--line)] px-5 py-3.5">
                      <Link
                        href={
                          line.productSlug ? `/${locale}/p/${line.productSlug}` : `/${locale}/cart`
                        }
                        onClick={closeDrawer}
                        className="line-clamp-2 font-semibold leading-snug hover:underline"
                      >
                        {line.productTitle ?? 'Item'}
                      </Link>
                      {line.shopName ? (
                        <span className="mt-0.5 text-xs text-[var(--soft)]">{line.shopName}</span>
                      ) : null}
                      <div className="mt-auto flex items-center justify-between gap-3 pt-2.5">
                        <div className="inline-flex items-center rounded-full shadow-[inset_0_0_0_1.5px_var(--line)]">
                          <button
                            type="button"
                            onClick={() => void updateQty(line.id, line.quantity - 1)}
                            aria-label="Decrease quantity"
                            className="grid size-9 place-items-center rounded-full hover:bg-[var(--mist)]"
                          >
                            {line.quantity <= 1 ? (
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            ) : (
                              '−'
                            )}
                          </button>
                          <span className="min-w-6 text-center text-sm font-semibold tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => void updateQty(line.id, line.quantity + 1)}
                            aria-label="Increase quantity"
                            className="grid size-9 place-items-center rounded-full hover:bg-[var(--mist)]"
                          >
                            +
                          </button>
                        </div>
                        <AislePrice
                          amountMinor={unitPrice * line.quantity}
                          currency={line.currency ?? currency}
                          size="sm"
                        />
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {lines.length > 0 ? (
            <div className="grid gap-3 border-t border-[var(--line)] px-6 py-5">
              <div className="flex items-baseline justify-between">
                <span className="text-sm font-semibold text-[var(--soft)]">Subtotal</span>
                <AislePrice amountMinor={subtotal} currency={currency} size="md" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  href={`/${locale}/cart`}
                  onClick={closeDrawer}
                  className="aisle-btn aisle-btn-line"
                >
                  View cart
                </Link>
                <Link href={`/${locale}/checkout`} onClick={closeDrawer} className="aisle-btn">
                  Checkout
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
