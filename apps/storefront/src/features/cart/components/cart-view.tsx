'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { WifiOff } from 'lucide-react';
import {
  dealNeedsLowerQty,
  formatMoney,
  cartEnvelopeSchema,
  savedItemsEnvelopeSchema,
  type CartResponse,
  type SavedItem,
} from '@shopnetic/contracts';
import { EmptyState, buttonVariants, cn, notify } from '@shopnetic/ui';
import { NumberRoll } from '@shopnetic/ui/motion';
import { useSession } from '@/features/auth/session-store';
import { cartStore } from '../cart-store';
import { useCartUndoDelete } from '../hooks/use-cart-undo-delete';
import { CartAlertBanner } from './cart-alert-banner';
import { CartEmptyState } from './cart-empty-state';
import { CartSuggestions } from '@/features/reco/components/cart-suggestions';
import { ClientRecoRails } from '@/features/reco/components/client-reco-rails';
import { CartSkeleton } from './cart-skeleton';
import { CartSummarySidebar } from './cart-summary-sidebar';
import { SpendTierBannerList } from './spend-tier-nudge';
import { SavedForLaterSection } from './saved-for-later-section';
import { SellerCartGroup } from './seller-cart-group';
import { AisleFreeShippingBar } from '@/features/redesign/components/aisle-free-shipping-bar';
import { AisleShippingHint } from '@/features/redesign/components/aisle-shipping-hint';
import { UnavailableItemsSection } from './unavailable-items-section';

interface CartViewProps {
  locale: string;
  /** The redesign (plan/54): page gutters, parcel count and the ZIP line under the title. */
  aisles?: boolean;
  /** Shown under the title. */
  banner?: ReactNode;
}

export function CartView({ locale, aisles = false, banner = null }: CartViewProps) {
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
  // Optimistic UI (plan/40 section 6.2): quantities shown before the server
  // confirms, and lines hidden while "save for later" is in flight. The server
  // response replaces them; a failure drops them (rollback) and shows a toast.
  const [qtyOverrides, setQtyOverrides] = useState<ReadonlyMap<string, number>>(new Map());
  const [pendingSaveIds, setPendingSaveIds] = useState<ReadonlySet<string>>(new Set());

  const setOverride = useCallback((id: string, qty: number | undefined) => {
    setQtyOverrides((prev) => {
      const next = new Map(prev);
      if (qty === undefined) next.delete(id);
      else next.set(id, qty);
      return next;
    });
  }, []);
  const setPendingSave = (id: string, pending: boolean) => {
    setPendingSaveIds((prev) => {
      const next = new Set(prev);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  };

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

  // Tracks freshest known updatedAt per line (updated from cart load and PATCH responses)
  // so a second debounce firing while a first PATCH was in flight sends the new updatedAt (M1).
  const latestUpdatedAtRef = useRef<Map<string, string>>(new Map());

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
        for (const group of loadedCart.groups) {
          for (const item of group.items) {
            latestUpdatedAtRef.current.set(item.id, item.updatedAt);
          }
        }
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
  // Tracks the current override map in a ref so the PATCH success path can inspect
  // whether a newer preview was set by a fresh stepper click during the in-flight window.
  const qtyOverridesRef = useRef<ReadonlyMap<string, number>>(qtyOverrides);
  useEffect(() => {
    qtyOverridesRef.current = qtyOverrides;
  });

  const handleUpdateQty = useCallback(
    async (id: string, qty: number, expectedUpdatedAt: string) => {
      if (isOffline) {
        // A1: roll back stale optimistic preview and show offline toast
        setOverride(id, undefined);
        notify.error(t('errors.offlineBanner'));
        return;
      }
      if (qtyInFlightRef.current.has(id)) {
        queuedQtyRef.current.set(id, qty);
        return;
      }
      qtyInFlightRef.current.add(id);
      setItemBusy(id, true);

      let nextQty: number | undefined = qty;
      let nextUpdatedAt = latestUpdatedAtRef.current.get(id) ?? expectedUpdatedAt;
      try {
        while (nextQty !== undefined) {
          const requestedQty = nextQty;
          const res = await fetch(`/api/cart/items/${id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ qty: requestedQty, expectedUpdatedAt: nextUpdatedAt }),
          });

          if (res.status === 409) {
            queuedQtyRef.current.delete(id);
            setOverride(id, undefined);
            notify.info(t('errors.conflict'));
            await loadCartData();
            return;
          }

          if (!res.ok) {
            queuedQtyRef.current.delete(id);
            setOverride(id, undefined); // rollback
            notify.error(t('errors.updateQtyFailed'));
            await loadCartData();
            return;
          }

          const parsed = cartEnvelopeSchema.safeParse(await res.json());
          if (!parsed.success) {
            queuedQtyRef.current.delete(id);
            setOverride(id, undefined);
            await loadCartData();
            return;
          }
          const fresh = parsed.data.data;
          const freshLine = fresh.groups.flatMap((g) => g.items).find((i) => i.id === id);
          if (freshLine) {
            latestUpdatedAtRef.current.set(id, freshLine.updatedAt);
          }
          const queued = queuedQtyRef.current.get(id);
          queuedQtyRef.current.delete(id);

          if (queued !== undefined && freshLine && queued !== freshLine.qty) {
            nextQty = queued;
            nextUpdatedAt = latestUpdatedAtRef.current.get(id) ?? expectedUpdatedAt;
          } else {
            nextQty = undefined;
            // Reconcile: the server's cart replaces the optimistic value.
            // H1 / A2 / L1: Clear the override when it matches requestedQty (clears on clamped response),
            // or if the current override already matches freshLine.qty (e.g. queued value equaled clamp limit).
            // If the user clicked again during in-flight with a different target, currentOverride !== requestedQty,
            // preserving the newer debounce preview.
            const currentOverride = qtyOverridesRef.current.get(id);
            if (
              currentOverride === undefined ||
              currentOverride === requestedQty ||
              (freshLine && currentOverride === freshLine.qty)
            ) {
              setOverride(id, undefined);
            }
            setCart(fresh);
            cartStore.setItemCount(fresh.itemCount);
          }
        }
      } catch {
        queuedQtyRef.current.delete(id);
        setOverride(id, undefined); // rollback
        notify.error(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? t('errors.offlineBanner')
            : t('errors.updateQtyNetwork'),
        );
        await loadCartData();
      } finally {
        qtyInFlightRef.current.delete(id);
        setItemBusy(id, false);
      }
    },
    [isOffline, loadCartData, setOverride, t],
  );

  // Save for later handler
  const handleSaveForLater = useCallback(
    async (id: string) => {
      if (busyItemIds.has(id) || isOffline) return;
      setItemBusy(id, true);

      // A3 / L2: skip optimistic hide when this is the last active item.
      // Filter out items pending undo-delete as well, so 2 items with 1 pending delete
      // does not flash the empty-cart state before the server answers.
      const totalActiveItems = (cart?.groups ?? [])
        .flatMap((g) => g.items)
        .filter((i) => !pendingSaveIds.has(i.id) && !isPendingDelete(i.id)).length;
      const isLastItem = totalActiveItems <= 1;
      if (!isLastItem) setPendingSave(id, true); // optimistic: the line leaves the cart at once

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
        // Success: the reloaded cart no longer has it. Failure: it comes back.
        setPendingSave(id, false);
        setItemBusy(id, false);
      }
    },
    [busyItemIds, cart, isOffline, isPendingDelete, loadCartData, pendingSaveIds, t],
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
      const filteredItems = group.items
        .filter((item) => !isPendingDelete(item.id) && !pendingSaveIds.has(item.id))
        .map((item) => {
          const qty = qtyOverrides.get(item.id);
          return qty === undefined
            ? item
            : { ...item, qty, lineTotalMinor: item.unitPriceMinor * qty };
        });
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
  // Automatic savings known in the cart (deals, then tiers), so the cart matches checkout.
  // A campaign price is already in the unit price.
  const groupSavings = (sellerId: string, items: readonly { dealDiscountMinor: number }[]) =>
    items.reduce((sum, item) => sum + item.dealDiscountMinor, 0) +
    (cart?.appliedSpendTiers ?? [])
      .filter((tier) => tier.ownerType === 'seller' && tier.sellerId === sellerId)
      .reduce((sum, tier) => sum + tier.discountMinor, 0);
  const platformTierSavings = activeGroups.length
    ? (cart?.appliedSpendTiers ?? [])
        .filter((tier) => tier.ownerType === 'platform')
        .reduce((sum, tier) => sum + tier.discountMinor, 0)
    : 0;
  const totalSavings = Math.min(
    totalSubtotal,
    activeGroups.reduce((sum, g) => sum + groupSavings(g.sellerId, g.items), 0) +
      platformTierSavings,
  );
  // plan/50 SH-T7: only when every group has one, so the total is never missing a fee. A group of
  // digital items only has no shipping at all (plan/51 DG-T35).
  const shippingMinor = activeGroups.reduce<number | null>((sum, g) => {
    if (sum === null) return null;
    if (g.items.length > 0 && g.items.every((i) => i.digital)) return sum;
    return g.shipping ? sum + g.shipping.feeMinor : null;
  }, 0);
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
  const hasCampaignBlock = activeGroups.some((g) => g.items.some(dealNeedsLowerQty));
  const canCheckout = totalItemCount > 0 && !hasActionAlerts && !hasCampaignBlock && !isOffline;

  const isCartEmpty = activeGroups.length === 0 && unavailableItems.length === 0;

  const gutter = aisles ? 'px-[var(--gut)]' : 'mx-auto max-w-screen-2xl px-4 md:px-6 lg:px-8';

  if (isLoading) {
    return <CartSkeleton gutter={gutter} />;
  }

  // Full-page offline view only if initial load failed offline (P9)
  if (isOffline && !cart) {
    return (
      <div className={cn(gutter, 'py-16')}>
        <EmptyState
          illustration="offline"
          title={t('errors.offlineTitle')}
          description={t('errors.offlineDescription')}
          action={{ label: t('errors.retry'), onClick: () => void loadCartData() }}
        />
      </div>
    );
  }

  if (error && !cart) {
    return (
      <div role="alert" className={cn(gutter, 'py-16')}>
        <EmptyState
          illustration="error"
          title={t('errors.title')}
          description={error}
          action={{ label: t('errors.retry'), onClick: () => void loadCartData() }}
        />
      </div>
    );
  }

  // Digital items need no parcel (plan/51).
  const parcelCount = activeGroups.filter((g) => g.items.some((i) => !i.digital)).length;
  const checkoutDisabled = !canCheckout || totalItemCount === 0 || isOffline;

  return (
    <div className={cn(gutter, 'py-6 pb-32 lg:pb-10', aisles && 'md:pt-10')}>
      <div className="mb-6">
        <h1 className="text-h1 text-foreground">
          {isCartEmpty ? t('title') : t('titleCount', { count: totalItemCount })}
        </h1>
        {aisles && !isCartEmpty && parcelCount > 0 ? (
          <p className="mt-2 text-body text-muted-foreground">
            {t('parcels', { count: parcelCount })}
          </p>
        ) : null}
        {parcelCount > 0 ? banner : null}
      </div>

      {/* Offline Status Warning Banner (P9: keep cart visible, show banner, disable mutations) */}
      {isOffline && (
        <div
          role="status"
          className="mb-6 flex items-center gap-2 rounded-card bg-warning-muted p-4 text-body-sm text-foreground"
        >
          <WifiOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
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
          {/* plan/52 RC-T34: an empty cart shows "Popular right now". */}
          <ClientRecoRails
            query={{ surface: 'empty' }}
            locale={locale}
            skeleton
            aisles={aisles}
            wrap={(content) => <div className={cn(aisles && 'aisle-inset')}>{content}</div>}
          />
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
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
          {/* Active Cart Line Items */}
          <div className="space-y-6 lg:col-span-8">
            <div id="cart-active-groups" className="space-y-6">
              {activeGroups.map((group) => (
                <SellerCartGroup
                  key={group.sellerId}
                  sellerId={group.sellerId}
                  sellerName={group.sellerName}
                  subtotalMinor={group.subtotalMinor}
                  savingsMinor={groupSavings(group.sellerId, group.items)}
                  shipping={group.shipping}
                  shippingHint={aisles ? <AisleShippingHint /> : null}
                  freeShipping={
                    aisles ? <AisleFreeShippingBar group={group} locale={locale} /> : null
                  }
                  currency="USD"
                  items={group.items}
                  locale={locale}
                  appliedTiers={(cart?.appliedSpendTiers ?? []).filter(
                    (t) => t.ownerType === 'seller' && t.sellerId === group.sellerId,
                  )}
                  tierNudges={(cart?.spendTierNudges ?? []).filter(
                    (n) => n.ownerType === 'seller' && n.sellerId === group.sellerId,
                  )}
                  appliedDeals={(cart?.appliedDeals ?? []).filter(
                    (d) => d.sellerId === group.sellerId,
                  )}
                  dealNudges={(cart?.dealNudges ?? []).filter((n) => n.sellerId === group.sellerId)}
                  volumeNudges={(cart?.volumeNudges ?? []).filter(
                    (n) => n.sellerId === group.sellerId,
                  )}
                  onUpdateQty={handleUpdateQty}
                  onPreviewQty={(id, qty) => setOverride(id, qty)}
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

            {/* plan/52 RC-T34: "You may also like" under the lines; adding reloads the cart. */}
            <CartSuggestions
              variantIds={activeGroups.flatMap((g) => g.items.map((i) => i.variantId))}
              locale={locale}
              onAdded={loadCartData}
              aisles={aisles}
              disabled={isOffline}
            />
          </div>

          {/* Sticky Order Summary Sidebar (Desktop) */}
          <div className="space-y-4 lg:col-span-4">
            <SpendTierBannerList
              applied={(cart?.appliedSpendTiers ?? []).filter((t) => t.ownerType === 'platform')}
              nudges={(cart?.spendTierNudges ?? []).filter((n) => n.ownerType === 'platform')}
              locale={locale}
              totalSubtotalMinor={cart?.subtotalMinor ?? 0}
            />
            <CartSummarySidebar
              itemCount={totalItemCount}
              subtotalMinor={totalSubtotal}
              savingsMinor={totalSavings}
              shippingMinor={shippingMinor}
              notDelivered={activeGroups.some((g) => g.shipping?.delivers === false)}
              noShipping={
                activeGroups.length > 0 &&
                activeGroups.every((g) => g.items.length > 0 && g.items.every((i) => i.digital))
              }
              currency="USD"
              locale={locale}
              canCheckout={canCheckout}
              hasUnacknowledgedAlerts={hasActionAlerts}
            />
          </div>
        </div>
      )}

      {/* Mobile sticky checkout bar (< lg, safe-area aware), plan/40 section 5.5. */}
      {!isCartEmpty && (
        <div className="fixed inset-x-0 bottom-0 z-sticky bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <span className="block text-caption text-muted-foreground">
                {totalSavings > 0 || shippingMinor
                  ? t('summary.total')
                  : t('summary.subtotal', { count: totalItemCount })}
              </span>
              <NumberRoll
                value={totalSubtotal - totalSavings + (shippingMinor ?? 0)}
                format={(n) => formatMoney(n, 'USD', locale)}
                className="text-h3 text-foreground"
              />
            </div>
            <Link
              href={
                isSignedIn ? `/${locale}/checkout` : `/${locale}/login?next=/${locale}/checkout`
              }
              aria-disabled={checkoutDisabled || undefined}
              tabIndex={checkoutDisabled ? -1 : undefined}
              className={cn(
                buttonVariants({ size: 'lg' }),
                'h-12 shrink-0 px-5 font-semibold',
                checkoutDisabled && 'pointer-events-none opacity-50',
              )}
            >
              {isSignedIn ? t('summary.checkout') : t('summary.checkoutGuest')}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
