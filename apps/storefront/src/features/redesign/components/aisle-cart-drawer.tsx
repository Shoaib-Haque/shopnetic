'use client';

import { Fragment, useCallback, useEffect, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingCart, Trash2, AlertCircle, WifiOff } from 'lucide-react';
import {
  cartEnvelopeSchema,
  resolveMediaUrl,
  type CartLineItem,
  type CartResponse,
} from '@shopnetic/contracts';
import { Modal, ModalContent, ModalTitle, toast } from '@shopnetic/ui';
import { cartStore, useCartCount } from '@/features/cart/cart-store';
import { localized } from '@/lib/localized';
import { AISLE_CART_UPDATED_EVENT } from './aisle-quick-add';
import { AisleFreeShippingBar } from './aisle-free-shipping-bar';
import { AislePrice } from './aisle-price';
import { LineDepartment } from './line-department';
import { linePictureClass } from '../aisle-palette';
import { useSwipeClose } from '../use-swipe-close';

interface AisleCartDrawerProps {
  locale: string;
}

/**
 * Header cart pill + slide-over drawer using the real `@shopnetic/contracts`
 * CartResponse shape (`qty`, `snapshot`, `lineTotalMinor`, `expectedUpdatedAt`)
 * and explicit error/offline states (plan/54 REPORT Must-fix 2 & 3).
 */
export function AisleCartDrawer({ locale }: AisleCartDrawerProps) {
  const t = useTranslations('cart.quickCart');
  const tHeader = useTranslations('common.header');
  const count = useCartCount();
  const [open, setOpen] = useState(false);
  const [bump, setBump] = useState(false);
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<'offline' | 'server' | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const loadCart = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      if (!res.ok) {
        setError('server');
        return;
      }
      const raw: unknown = await res.json().catch(() => null);
      const parsed = cartEnvelopeSchema.safeParse(raw);
      if (!parsed.success) {
        setError('server');
        return;
      }
      setCart(parsed.data.data);
      cartStore.setItemCount(parsed.data.data.itemCount);
    } catch {
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'server');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const onUpdated = () => {
      setBump(true);
      setTimeout(() => setBump(false), 500);
      void cartStore.refetchSummary();
      if (open) void loadCart();
    };
    window.addEventListener(AISLE_CART_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(AISLE_CART_UPDATED_EVENT, onUpdated);
  }, [loadCart, open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) void loadCart();
  }

  const swipe = useSwipeClose('right', () => setOpen(false));

  async function updateQty(item: CartLineItem, nextQty: number) {
    if (mutatingId) return;
    setMutatingId(item.id);
    try {
      const res =
        nextQty <= 0
          ? await fetch(`/api/cart/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
          : await fetch(`/api/cart/items/${encodeURIComponent(item.id)}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                qty: nextQty,
                expectedUpdatedAt: item.updatedAt,
              }),
            });

      if (!res.ok) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          toast.error(t('offline'));
        } else if (res.status === 409) {
          toast.error(t('conflict'));
          await loadCart();
        } else {
          toast.error(t('updateFailed'));
        }
        return;
      }

      const raw: unknown = await res.json().catch(() => null);
      const parsed = cartEnvelopeSchema.safeParse(raw);
      if (parsed.success) {
        setCart(parsed.data.data);
        cartStore.setItemCount(parsed.data.data.itemCount);
      } else {
        await loadCart();
      }
      window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
    } catch {
      toast.error(t('updateFailed'));
    } finally {
      setMutatingId(null);
    }
  }

  const lines = cart
    ? cart.groups.flatMap((group) =>
        group.items.map((item, i) => ({ item, group, last: i === group.items.length - 1 })),
      )
    : [];

  return (
    <>
      {/* A real link, so it works without JavaScript and in a new tab (L17). */}
      <Link
        href={`/${locale}/cart`}
        onClick={(e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          handleOpenChange(true);
        }}
        className={`aisle-cartb${bump ? ' bump' : ''}`}
        aria-label={t('open', { count })}
        aria-haspopup="dialog"
        // Fly-to-cart destination (plan/40 section 6.4).
        data-cart-target=""
      >
        <ShoppingCart className="size-5" aria-hidden="true" />
        <span>{count > 99 ? '99+' : count}</span>
      </Link>
      {/* Outside the link: tells screen readers when the count changes. */}
      <span aria-live="polite" className="sr-only">
        {count > 99 ? tHeader('cartCountOver99') : tHeader('cartCount', { count })}
      </span>

      <Modal open={open} onOpenChange={handleOpenChange}>
        <ModalContent
          {...swipe}
          className="touch-pan-y !fixed !inset-y-0 !right-0 !left-auto !top-0 !m-0 !flex !h-dvh !max-h-none !w-[min(460px,100vw)] !max-w-none !translate-x-0 !translate-y-0 !flex-col !rounded-none !border-0 !p-0"
        >
          <div className="flex h-full flex-col bg-[var(--paper)] text-[var(--ink)]">
            <header className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5 pr-14">
              <ModalTitle className="aisle-heading text-2xl">
                {t('title', { count: cart?.itemCount ?? count })}
              </ModalTitle>
            </header>

            <div className="flex-1 overflow-auto">
              {loading && !cart ? (
                <div className="p-6 text-sm text-[var(--soft)]">{t('loading')}</div>
              ) : error ? (
                <div className="grid place-items-center gap-3 px-6 py-16 text-center" role="alert">
                  {error === 'offline' ? (
                    <WifiOff className="size-8 text-[var(--soft)]" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-8 text-red-600" aria-hidden="true" />
                  )}
                  <p className="text-base font-semibold text-[var(--ink)]">
                    {error === 'offline' ? t('offline') : t('loadFailed')}
                  </p>
                  <button type="button" onClick={() => void loadCart()} className="aisle-btn">
                    {t('retry')}
                  </button>
                </div>
              ) : lines.length === 0 ? (
                <div className="grid place-items-center gap-4 px-6 py-16 text-center">
                  <p className="text-base text-[var(--soft)]">{t('empty')}</p>
                  <button
                    type="button"
                    onClick={() => handleOpenChange(false)}
                    className="aisle-btn"
                  >
                    {t('continue')}
                  </button>
                </div>
              ) : (
                lines.map(({ item, group, last }) => {
                  const { sellerName } = group;
                  const title = localized(item.snapshot.productTitle, locale, item.snapshot.sku);
                  const imgSrc = item.snapshot.mediaStorageKey
                    ? resolveMediaUrl(item.snapshot.mediaStorageKey)
                    : null;
                  const busy = mutatingId === item.id;
                  return (
                    <Fragment key={item.id}>
                      <div className="grid grid-cols-[104px_1fr] items-stretch">
                        <div
                          className={`${linePictureClass(item.department)} grid min-h-[112px] place-items-center p-3`}
                        >
                          {imgSrc ? (
                            <img src={imgSrc} alt="" className="h-20 w-20 object-contain" />
                          ) : null}
                        </div>
                        <div className="flex min-w-0 flex-col border-b border-[var(--line)] px-5 py-3.5">
                          <LineDepartment department={item.department} locale={locale} />
                          <p className="line-clamp-2 font-semibold leading-snug">{title}</p>
                          <span className="mt-0.5 text-xs text-[var(--soft)]">
                            {item.snapshot.variantTitle
                              ? `${item.snapshot.variantTitle} · ${sellerName}`
                              : sellerName}
                          </span>
                          <div className="mt-auto flex items-center justify-between gap-3 pt-2.5">
                            <div className="inline-flex items-center rounded-full shadow-[inset_0_0_0_1.5px_var(--line)]">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void updateQty(item, item.qty - 1)}
                                aria-label={t(item.qty <= 1 ? 'remove' : 'decrease', { title })}
                                className="grid size-9 place-items-center rounded-full hover:bg-[var(--mist)] disabled:opacity-50"
                              >
                                {item.qty <= 1 ? (
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                ) : (
                                  '−'
                                )}
                              </button>
                              <span className="min-w-6 text-center text-sm font-semibold tabular-nums">
                                {item.qty}
                              </span>
                              <button
                                type="button"
                                disabled={busy || item.qty >= item.maxQty}
                                onClick={() => void updateQty(item, item.qty + 1)}
                                aria-label={t('increase', { title })}
                                className="grid size-9 place-items-center rounded-full hover:bg-[var(--mist)] disabled:opacity-50"
                              >
                                +
                              </button>
                            </div>
                            <AislePrice
                              amountMinor={item.lineTotalMinor}
                              currency={item.currency}
                              size="sm"
                            />
                          </div>
                        </div>
                      </div>
                      {last ? (
                        <div className="border-b border-[var(--line)] px-5 pb-3.5 empty:hidden">
                          <AisleFreeShippingBar group={group} locale={locale} />
                        </div>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </div>

            {!error && lines.length > 0 && cart ? (
              <div className="grid gap-3 border-t border-[var(--line)] px-6 py-5">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-semibold text-[var(--soft)]">{t('subtotal')}</span>
                  <AislePrice amountMinor={cart.subtotalMinor} currency={cart.currency} size="md" />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <Link
                    href={`/${locale}/cart`}
                    onClick={() => handleOpenChange(false)}
                    className="aisle-btn aisle-btn-line"
                  >
                    {t('viewCart')}
                  </Link>
                  <Link
                    href={`/${locale}/checkout`}
                    onClick={() => handleOpenChange(false)}
                    className="aisle-btn"
                  >
                    {t('checkout')}
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        </ModalContent>
      </Modal>
    </>
  );
}
