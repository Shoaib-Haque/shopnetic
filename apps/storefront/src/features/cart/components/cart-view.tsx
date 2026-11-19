'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import {
  formatMoney,
  cartEnvelopeSchema,
  savedItemsEnvelopeSchema,
  type CartResponse,
  type SavedItem,
} from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { cartStore } from '../cart-store';
import { useCartUndoDelete } from '../hooks/use-cart-undo-delete';
import { CartAlertBanner } from './cart-alert-banner';
import { CartEmptyState } from './cart-empty-state';
import { CartSkeleton } from './cart-skeleton';
import { CartSummarySidebar } from './cart-summary-sidebar';
import { SavedForLaterSection } from './saved-for-later-section';
import { SellerCartGroup } from './seller-cart-group';
import { UnavailableItemsSection } from './unavailable-items-section';

interface CartViewProps {
  locale: string;
}

export function CartView({ locale }: CartViewProps) {
  const t = useTranslations('cart');
  const session = useSession();
  const isSignedIn = session.status === 'user';

  const [cart, setCart] = useState<CartResponse | null>(null);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyItemIds, setBusyItemIds] = useState<Set<string>>(new Set());
  const [isAcknowledgingAlerts, setIsAcknowledgingAlerts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const setItemBusy = (id: string, busy: boolean) => {
    setBusyItemIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  // Online / offline listeners
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadCartData = useCallback(async () => {
    try {
      setError(null);
      const [cartRes, savedRes] = await Promise.all([
        fetch('/api/cart', { cache: 'no-store' }),
        fetch('/api/cart/saved-items', { cache: 'no-store' }),
      ]);

      if (!cartRes.ok) {
        setError(t('errors.loadFailed'));
        return;
      }

      const cartJson = await cartRes.json();
      const savedJson = await savedRes.json();

      const parsedCart = cartEnvelopeSchema.safeParse(cartJson);
      const parsedSaved = savedItemsEnvelopeSchema.safeParse(savedJson);

      const loadedCart = parsedCart.success ? parsedCart.data.data : null;
      const loadedSaved = parsedSaved.success ? parsedSaved.data.data : [];

      setCart(loadedCart);
      setSavedItems(loadedSaved);

      if (loadedCart) {
        cartStore.setItemCount(loadedCart.itemCount);
      }
    } catch {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
      } else {
        setError(t('errors.loadFailed'));
      }
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadCartData();
  }, [loadCartData]);

  // Commit deletion to backend
  const commitDelete = useCallback(
    async (id: string) => {
      try {
        await fetch(`/api/cart/items/${id}`, { method: 'DELETE' });
        await loadCartData();
      } catch {
        // ignore background failure
      }
    },
    [loadCartData],
  );

  // Undo delete hook
  const { stageDelete, isPendingDelete } = useCartUndoDelete({
    onCommitDelete: commitDelete,
    itemTitleOf: (id) => {
      for (const group of cart?.groups ?? []) {
        const item = group.items.find((i) => i.id === id);
        if (item) return item.snapshot.variantTitle || 'Item';
      }
      return 'Item';
    },
    removedMessage: () => t('line.itemRemoved'),
    restoredMessage: () => t('line.itemRestored'),
    undoLabel: t('line.undo'),
  });

  // Quantity updates: one PATCH in flight per line. A change made while that line is saving is
  // queued (latest value wins) and sent with the fresh updatedAt once the first one returns.
  const qtyInFlightRef = useRef<Set<string>>(new Set());
  const queuedQtyRef = useRef<Map<string, number>>(new Map());

  const handleUpdateQty = useCallback(
    async (id: string, qty: number, expectedUpdatedAt: string) => {
      if (isOffline) return;
      if (qtyInFlightRef.current.has(id)) {
        queuedQtyRef.current.set(id, qty);
        return;
      }
      qtyInFlightRef.current.add(id);
      setItemBusy(id, true);

      let nextQty: number | undefined = qty;
      let nextUpdatedAt = expectedUpdatedAt;
      try {
        while (nextQty !== undefined) {
          const res = await fetch(`/api/cart/items/${id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ qty: nextQty, expectedUpdatedAt: nextUpdatedAt }),
          });

          if (res.status === 409) {
            queuedQtyRef.current.delete(id);
            notify.info(t('errors.conflict'));
            await loadCartData();
            return;
          }

          if (!res.ok) {
            queuedQtyRef.current.delete(id);
            notify.error(t('errors.updateQtyFailed'));
            await loadCartData();
            return;
          }

          const parsed = cartEnvelopeSchema.safeParse(await res.json());
          if (!parsed.success) {
            queuedQtyRef.current.delete(id);
            await loadCartData();
            return;
          }
          const fresh = parsed.data.data;
          const freshLine = fresh.groups.flatMap((g) => g.items).find((i) => i.id === id);
          const queued = queuedQtyRef.current.get(id);
          queuedQtyRef.current.delete(id);

          if (queued !== undefined && freshLine && queued !== freshLine.qty) {
            nextQty = queued;
            nextUpdatedAt = freshLine.updatedAt;
          } else {
            nextQty = undefined;
            setCart(fresh);
            cartStore.setItemCount(fresh.itemCount);
          }
        }
      } catch {
        queuedQtyRef.current.delete(id);
        notify.error(t('errors.updateQtyNetwork'));
        await loadCartData();
      } finally {
        qtyInFlightRef.current.delete(id);
        setItemBusy(id, false);
      }
    },
    [isOffline, loadCartData, t],
  );

  // Save for later handler
  const handleSaveForLater = useCallback(
    async (id: string) => {
      if (busyItemIds.has(id) || isOffline) return;
      setItemBusy(id, true);

      try {
        const res = await fetch(`/api/cart/save-for-later/${id}`, {
          method: 'POST',
        });

        if (res.ok) {
          notify.saved(t('savedForLater.savedSuccess'));
          await loadCartData();
        } else {
          notify.error(t('errors.saveForLaterFailed'));
        }
      } catch {
        notify.error(t('errors.saveForLaterFailed'));
      } finally {
        setItemBusy(id, false);
      }
    },
    [busyItemIds, isOffline, loadCartData, t],
  );

  // Move saved item back to cart handler
  const handleMoveToCart = useCallback(
    async (id: string) => {
      if (busyItemIds.has(id) || isOffline) return;
      setItemBusy(id, true);

      try {
        const res = await fetch(`/api/cart/saved-items/${id}/move-to-cart`, {
          method: 'POST',
        });

        if (res.ok) {
          notify.saved(t('savedForLater.movedToCart'));
          await loadCartData();
        } else {
          notify.error(t('errors.moveToCartFailed'));
        }
      } catch {
        notify.error(t('errors.moveToCartFailed'));
      } finally {
        setItemBusy(id, false);
      }
    },
    [busyItemIds, isOffline, loadCartData, t],
  );

  // Remove saved item
  const handleRemoveSaved = useCallback(
    async (id: string) => {
      if (busyItemIds.has(id) || isOffline) return;
      setItemBusy(id, true);

      try {
        const res = await fetch(`/api/cart/saved-items/${id}`, {
          method: 'DELETE',
        });

        if (res.ok) {
          notify.info(t('savedForLater.itemRemoved'));
          await loadCartData();
        } else {
          notify.error(t('errors.removeFailed'));
        }
      } catch {
        notify.error(t('errors.removeFailed'));
      } finally {
        setItemBusy(id, false);
      }
    },
    [busyItemIds, isOffline, loadCartData, t],
  );

  // Acknowledge single alert (e.g. price increase)
  const handleAcknowledgeAlert = useCallback(
    async (alertId: string) => {
      if (isOffline) return;
      try {
        const res = await fetch(`/api/cart/alerts/${alertId}/acknowledge`, {
          method: 'POST',
        });

        if (res.ok) {
          await loadCartData();
        } else {
          notify.error(t('errors.acknowledgeFailed'));
        }
      } catch {
        notify.error(t('errors.acknowledgeFailed'));
      }
    },
    [isOffline, loadCartData, t],
  );

  // Acknowledge info only alerts
  const handleAcknowledgeInfoOnly = useCallback(async () => {
    if (isOffline || isAcknowledgingAlerts) return;
    setIsAcknowledgingAlerts(true);

    try {
      const res = await fetch('/api/cart/alerts/acknowledge-all', {
        method: 'POST',
      });

      if (res.ok) {
        await loadCartData();
      }
    } catch {
      // non-blocking
    } finally {
      setIsAcknowledgingAlerts(false);
    }
  }, [isOffline, isAcknowledgingAlerts, loadCartData]);

  // Review button scrolls to first item needing attention
  const handleReview = useCallback(() => {
    if (!cart) return;
    const itemWithAlert = cart.unacknowledgedAlerts.find((a) => a.cartItemId);
    if (itemWithAlert?.cartItemId) {
      const el = document.getElementById(`cart-item-${itemWithAlert.cartItemId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }
    const firstGroup = document.getElementById('cart-active-groups');
    firstGroup?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [cart]);

  // Filter out pending deletes from groups and compute dynamic values
  const rawGroups = cart?.groups ?? [];
  const activeGroups = rawGroups
    .map((group) => {
      const filteredItems = group.items.filter((item) => !isPendingDelete(item.id));
      const groupSubtotal = filteredItems.reduce((sum, item) => sum + item.lineTotalMinor, 0);
      return {
        ...group,
        items: filteredItems,
        subtotalMinor: groupSubtotal,
        itemCount: filteredItems.reduce((sum, item) => sum + item.qty, 0),
      };
    })
    .filter((group) => group.items.length > 0);

  const unavailableItems = (cart?.unavailableItems ?? []).filter(
    (item) => !isPendingDelete(item.id),
  );

  const totalSubtotal = activeGroups.reduce((sum, g) => sum + g.subtotalMinor, 0);
  const totalItemCount = activeGroups.reduce((sum, g) => sum + g.itemCount, 0);

  // Sync header badge dynamically with active item count excluding pending deletes (P3)
  useEffect(() => {
    if (!isLoading) {
      cartStore.setItemCount(totalItemCount);
    }
  }, [totalItemCount, isLoading]);

  // Exclude alerts for pending deleted items from checkout gating and alert banner (P3)
  const activeAlerts = (cart?.unacknowledgedAlerts ?? []).filter(
    (a) => !a.cartItemId || !isPendingDelete(a.cartItemId),
  );
  const hasActionAlerts = activeAlerts.some(
    (a) => a.severity === 'action_required' || a.severity === 'blocking',
  );
  const canCheckout = totalItemCount > 0 && !hasActionAlerts && !isOffline;

  const isCartEmpty = activeGroups.length === 0 && unavailableItems.length === 0;

  if (isLoading) {
    return <CartSkeleton />;
  }

  // Full-page offline view only if initial load failed offline (P9)
  if (isOffline && !cart) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card p-8 text-center sm:p-12">
          <WifiOff className="h-12 w-12 text-muted-foreground" />
          <h2 className="mt-4 text-lg font-bold text-foreground">{t('errors.offlineTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('errors.offlineDescription')}</p>
          <Button onClick={() => void loadCartData()} className="mt-6 gap-2">
            <RefreshCw className="h-4 w-4" />
            {t('errors.retry')}
          </Button>
        </div>
      </div>
    );
  }

  if (error && !cart) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 p-8 text-center sm:p-12">
          <AlertTriangle className="h-12 w-12 text-destructive" />
          <h2 className="mt-4 text-lg font-bold text-foreground">{t('errors.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
          <Button onClick={() => void loadCartData()} className="mt-6 gap-2">
            <RefreshCw className="h-4 w-4" />
            {t('errors.retry')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 pb-32 lg:pb-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl mb-6">
        {t('title')}
      </h1>

      {/* Offline Status Warning Banner (P9: keep cart visible, show banner, disable mutations) */}
      {isOffline && (
        <div className="mb-6 flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>{t('errors.offlineBanner')}</span>
        </div>
      )}

      {/* Global Alerts Banner (excluding pending deletes) */}
      {activeAlerts.length > 0 && (
        <CartAlertBanner
          alerts={activeAlerts}
          onReview={handleReview}
          onAcknowledgeInfoOnly={handleAcknowledgeInfoOnly}
          isAcknowledging={isAcknowledgingAlerts}
        />
      )}

      {isCartEmpty ? (
        <div className="space-y-8">
          <CartEmptyState locale={locale} />
          {/* Saved items remain visible even if cart is empty (P1) */}
          <SavedForLaterSection
            savedItems={savedItems}
            locale={locale}
            onMoveToCart={handleMoveToCart}
            onRemoveSaved={handleRemoveSaved}
            isBusy={isOffline}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Active Cart Line Items */}
          <div className="lg:col-span-8 space-y-6">
            <div id="cart-active-groups" className="space-y-6">
              {activeGroups.map((group) => (
                <SellerCartGroup
                  key={group.sellerId}
                  sellerId={group.sellerId}
                  sellerName={group.sellerName}
                  subtotalMinor={group.subtotalMinor}
                  currency="USD"
                  items={group.items}
                  locale={locale}
                  onUpdateQty={handleUpdateQty}
                  onRemove={stageDelete}
                  onSaveForLater={handleSaveForLater}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                  isBusy={isOffline}
                  busyItemIds={busyItemIds}
                />
              ))}
            </div>

            {/* Unavailable Items Section */}
            <UnavailableItemsSection
              items={unavailableItems}
              locale={locale}
              onRemove={stageDelete}
              onSaveForLater={handleSaveForLater}
              isBusy={isOffline}
            />

            {/* Saved for Later Section (P1: correctly loaded and rendered) */}
            <SavedForLaterSection
              savedItems={savedItems}
              locale={locale}
              onMoveToCart={handleMoveToCart}
              onRemoveSaved={handleRemoveSaved}
              isBusy={isOffline}
            />
          </div>

          {/* Sticky Order Summary Sidebar (Desktop) */}
          <div className="lg:col-span-4">
            <CartSummarySidebar
              itemCount={totalItemCount}
              subtotalMinor={totalSubtotal}
              currency="USD"
              locale={locale}
              canCheckout={canCheckout}
              hasUnacknowledgedAlerts={hasActionAlerts}
            />
          </div>
        </div>
      )}

      {/* Mobile Sticky Checkout Bar (<1024px, safe-area aware) (P6) */}
      {!isCartEmpty && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 bg-background/95 backdrop-blur-sm border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] z-30 shadow-lg">
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-xs text-muted-foreground block">
                {t('summary.subtotal', { count: totalItemCount })}
              </span>
              <span className="text-lg font-bold text-foreground">
                {formatMoney(totalSubtotal, 'USD', locale)}
              </span>
            </div>
            {isSignedIn ? (
              <Link
                href={`/${locale}/checkout`}
                className={`inline-flex h-11 min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors ${
                  !canCheckout || totalItemCount === 0 || isOffline
                    ? 'pointer-events-none opacity-50'
                    : ''
                }`}
              >
                {t('summary.checkout')}
              </Link>
            ) : (
              <Link
                href={`/${locale}/login?next=/${locale}/checkout`}
                className={`inline-flex h-11 min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors ${
                  !canCheckout || totalItemCount === 0 || isOffline
                    ? 'pointer-events-none opacity-50'
                    : ''
                }`}
              >
                {t('summary.checkoutGuest')}
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
