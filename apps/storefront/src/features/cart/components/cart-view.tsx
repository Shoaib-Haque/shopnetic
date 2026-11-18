'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import type { CartResponse, SavedItem } from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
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
  const tCommon = useTranslations('common');

  const [cart, setCart] = useState<CartResponse | null>(null);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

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
        if (cartRes.status >= 500) {
          setError(tCommon('errorBody') || 'Internal server error');
        } else {
          setError('Failed to load cart');
        }
        return;
      }

      const cartJson = (await cartRes.json()) as { data?: CartResponse };
      const savedJson = (await savedRes.json()) as { data?: { items?: SavedItem[] } };

      const loadedCart = cartJson.data ?? null;
      setCart(loadedCart);
      setSavedItems(savedJson.data?.items ?? []);

      if (loadedCart) {
        cartStore.setItemCount(loadedCart.itemCount);
      }
    } catch {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
      } else {
        setError(tCommon('errorBody') || 'Unable to connect to server');
      }
    } finally {
      setIsLoading(false);
    }
  }, [tCommon]);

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
    undoLabel: t('common.undo'),
  });

  // Quantity update handler with optimistic update and concurrency handling
  const handleUpdateQty = useCallback(
    async (id: string, qty: number, expectedUpdatedAt: string) => {
      if (isBusy) return;
      setIsBusy(true);

      try {
        const res = await fetch(`/api/cart/items/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ qty, expectedUpdatedAt }),
        });

        if (res.status === 409) {
          notify.info(t('alerts.bannerHeading'));
          await loadCartData();
          return;
        }

        if (!res.ok) {
          notify.error('Failed to update quantity');
          await loadCartData();
          return;
        }

        const json = (await res.json()) as { data?: CartResponse };
        if (json.data) {
          setCart(json.data);
          cartStore.setItemCount(json.data.itemCount);
        } else {
          await loadCartData();
        }
      } catch {
        notify.error('Network error updating quantity');
        await loadCartData();
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, loadCartData, t],
  );

  // Save for later handler
  const handleSaveForLater = useCallback(
    async (id: string) => {
      if (isBusy) return;
      setIsBusy(true);

      try {
        const res = await fetch(`/api/cart/save-for-later/${id}`, {
          method: 'POST',
        });

        if (res.ok) {
          notify.saved(t('savedForLater.movedToCart'));
          await loadCartData();
        } else {
          notify.error('Failed to save item for later');
        }
      } catch {
        notify.error('Network error saving item');
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, loadCartData, t],
  );

  // Move saved item back to cart handler
  const handleMoveToCart = useCallback(
    async (id: string) => {
      if (isBusy) return;
      setIsBusy(true);

      try {
        const res = await fetch(`/api/cart/saved-items/${id}/move-to-cart`, {
          method: 'POST',
        });

        if (res.ok) {
          notify.saved(t('savedForLater.movedToCart'));
          await loadCartData();
        } else {
          notify.error('Failed to move item to cart');
        }
      } catch {
        notify.error('Network error moving item');
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, loadCartData, t],
  );

  // Remove saved item
  const handleRemoveSaved = useCallback(
    async (id: string) => {
      if (isBusy) return;
      setIsBusy(true);

      try {
        const res = await fetch(`/api/cart/saved-items/${id}`, {
          method: 'DELETE',
        });

        if (res.ok) {
          notify.info(t('savedForLater.itemRemoved'));
          await loadCartData();
        } else {
          notify.error('Failed to remove saved item');
        }
      } catch {
        notify.error('Network error removing saved item');
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, loadCartData, t],
  );

  // Acknowledge single alert (e.g. price increase)
  const handleAcknowledgeAlert = useCallback(
    async (alertId: string) => {
      if (isBusy) return;
      setIsBusy(true);

      try {
        const res = await fetch(`/api/cart/alerts/${alertId}/acknowledge`, {
          method: 'POST',
        });

        if (res.ok) {
          await loadCartData();
        } else {
          notify.error('Failed to acknowledge update');
        }
      } catch {
        notify.error('Network error acknowledging update');
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, loadCartData],
  );

  // Acknowledge info only alerts
  const handleAcknowledgeInfoOnly = useCallback(async () => {
    if (isBusy) return;
    setIsBusy(true);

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
      setIsBusy(false);
    }
  }, [isBusy, loadCartData]);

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

  if (isLoading) {
    return <CartSkeleton />;
  }

  if (isOffline) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card p-8 text-center sm:p-12">
          <WifiOff className="h-12 w-12 text-muted-foreground" />
          <h2 className="mt-4 text-lg font-bold text-foreground">You are offline</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Please check your internet connection to view or update your cart.
          </p>
          <Button onClick={() => void loadCartData()} className="mt-6 gap-2">
            <RefreshCw className="h-4 w-4" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 p-8 text-center sm:p-12">
          <AlertTriangle className="h-12 w-12 text-destructive" />
          <h2 className="mt-4 text-lg font-bold text-foreground">
            {tCommon('errorTitle') || 'Unable to load cart'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
          <Button onClick={() => void loadCartData()} className="mt-6 gap-2">
            <RefreshCw className="h-4 w-4" />
            {tCommon('retry') || 'Retry'}
          </Button>
        </div>
      </div>
    );
  }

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
  const hasActionAlerts = (cart?.unacknowledgedAlerts ?? []).some(
    (a) => a.severity === 'action_required' || a.severity === 'blocking',
  );
  const canCheckout = totalItemCount > 0 && !hasActionAlerts;

  const isCartEmpty = activeGroups.length === 0 && unavailableItems.length === 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl mb-6">
        {t('title')}
      </h1>

      {/* Global Alerts Banner */}
      {cart?.unacknowledgedAlerts && cart.unacknowledgedAlerts.length > 0 && (
        <CartAlertBanner
          alerts={cart.unacknowledgedAlerts}
          onReview={handleReview}
          onAcknowledgeInfoOnly={handleAcknowledgeInfoOnly}
          isAcknowledging={isBusy}
        />
      )}

      {isCartEmpty ? (
        <div className="space-y-8">
          <CartEmptyState locale={locale} />
          {/* Saved items remain visible even if cart is empty */}
          <SavedForLaterSection
            savedItems={savedItems}
            locale={locale}
            onMoveToCart={handleMoveToCart}
            onRemoveSaved={handleRemoveSaved}
            isBusy={isBusy}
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
                  isBusy={isBusy}
                />
              ))}
            </div>

            {/* Unavailable Items Section */}
            <UnavailableItemsSection
              items={unavailableItems}
              locale={locale}
              onRemove={stageDelete}
              onSaveForLater={handleSaveForLater}
              isBusy={isBusy}
            />

            {/* Saved for Later Section */}
            <SavedForLaterSection
              savedItems={savedItems}
              locale={locale}
              onMoveToCart={handleMoveToCart}
              onRemoveSaved={handleRemoveSaved}
              isBusy={isBusy}
            />
          </div>

          {/* Sticky Order Summary Sidebar */}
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
    </div>
  );
}
