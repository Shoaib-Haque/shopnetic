'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ShoppingBag, ArrowRight, AlertTriangle } from 'lucide-react';
import { dealNeedsLowerQty, formatMoney, type CartResponse } from '@shopnetic/contracts';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerBody,
  buttonVariants,
  cn,
} from '@shopnetic/ui';
import { NumberRoll } from '@shopnetic/ui/motion';
import { ProductMedia } from '@/components/product-media';
import { useSession } from '@/features/auth/session-store';

export interface AddedItemDetails {
  productTitle: string;
  variantTitle?: string | undefined;
  mediaUrl?: string | null | undefined;
  priceMinor: number;
  qty: number;
  currency: 'USD';
  wasClamped?: boolean | undefined;
  clampedLimit?: number | undefined;
}

interface CartDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  addedItem: AddedItemDetails | null;
  cart: CartResponse | null;
  locale: string;
  onCloseAutoFocus?: (event: Event) => void;
}

const LG = '(min-width: 1024px)';
const subscribeLg = (cb: () => void) => {
  const mq = window.matchMedia(LG);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** Right panel on lg+, bottom sheet with drag-to-close below (plan/40 section 5.5). */
function useDrawerSide(): 'right' | 'bottom' {
  const lg = useSyncExternalStore(
    subscribeLg,
    () => window.matchMedia(LG).matches,
    () => true, // server: the drawer is never open on first paint
  );
  return lg ? 'right' : 'bottom';
}

export function CartDrawer({
  open,
  onOpenChange,
  addedItem,
  cart,
  locale,
  onCloseAutoFocus,
}: CartDrawerProps) {
  const t = useTranslations('cart.drawer');
  const tSummary = useTranslations('cart.summary');
  const session = useSession();
  const isSignedIn = session.status === 'user';
  const side = useDrawerSide();

  const isNavigatingRef = useRef(false);

  useEffect(() => {
    if (open) {
      isNavigatingRef.current = false;
    }
  }, [open]);

  const subtotalMinor =
    cart?.subtotalMinor ?? (addedItem ? addedItem.priceMinor * addedItem.qty : 0);
  const itemCount = cart?.itemCount ?? addedItem?.qty ?? 0;

  // A5: compute checkout gating from the cart — mirrors cart-view.tsx canCheckout logic.
  const canCheckout = !!cart && cart.itemCount > 0;
  // cart.unacknowledgedAlerts contains only alerts that need attention (action_required/blocking).
  const hasActionAlerts = (cart?.unacknowledgedAlerts ?? []).some(
    (a) => a.severity === 'action_required' || a.severity === 'blocking',
  );
  const hasCampaignBlock = (cart?.groups ?? []).some((g) => g.items.some(dealNeedsLowerQty));
  const checkoutDisabled = !canCheckout || hasActionAlerts || hasCampaignBlock;

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        side={side}
        closeLabel={t('close')}
        onCloseAutoFocus={(e) => {
          if (isNavigatingRef.current) return;
          onCloseAutoFocus?.(e);
        }}
        className={cn('flex flex-col', side === 'right' && 'bg-surface shadow-3')}
      >
        <DrawerHeader className="border-b border-border pb-4">
          <DrawerTitle className="flex items-center gap-2 text-h3 text-foreground">
            <span className="flex size-8 items-center justify-center rounded-full bg-success-muted text-success">
              <ShoppingBag className="size-4" aria-hidden="true" />
            </span>
            <span aria-live="polite">{t('title')}</span>
          </DrawerTitle>
        </DrawerHeader>

        <DrawerBody className="flex-1 overflow-y-auto p-4 space-y-4">
          {addedItem && (
            <div className="flex gap-3">
              <div className="relative size-16 shrink-0 overflow-hidden rounded-control bg-surface-sunken">
                <ProductMedia
                  src={addedItem.mediaUrl}
                  alt={addedItem.productTitle}
                  className="h-full w-full object-contain p-1"
                />
              </div>

              <div className="flex-1 min-w-0">
                <h4 className="line-clamp-2 text-body-sm font-medium text-foreground">
                  {addedItem.productTitle}
                </h4>
                {addedItem.variantTitle && (
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    {addedItem.variantTitle}
                  </p>
                )}
                <div className="mt-1 flex items-center justify-between text-body-sm">
                  <span className="text-muted-foreground">
                    {t('qtyLabel', { count: addedItem.qty })}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatMoney(addedItem.priceMinor, addedItem.currency, locale)}
                  </span>
                </div>

                {addedItem.wasClamped && addedItem.clampedLimit != null && (
                  <div className="mt-2 flex items-center gap-1.5 rounded-control bg-warning-muted p-2 text-caption text-foreground">
                    <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
                    <span>{t('clampedWarning', { count: addedItem.clampedLimit })}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Subtotal Summary */}
          <div className="space-y-1 rounded-card bg-surface-sunken p-4 text-body-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{t('subtotal', { count: itemCount })}</span>
              <NumberRoll
                value={subtotalMinor}
                format={(n) => formatMoney(n, 'USD', locale)}
                className="text-h3 text-foreground"
              />
            </div>
            <p className="text-caption text-muted-foreground">{tSummary('shippingNotice')}</p>
          </div>
        </DrawerBody>

        {/* Drawer Footer Actions */}
        <div className="space-y-2 border-t border-border p-4">
          <Link
            href={`/${locale}/cart`}
            className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'w-full gap-1.5')}
            onClick={() => {
              isNavigatingRef.current = true;
              onOpenChange(false);
            }}
          >
            {t('viewCart')}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>

          {isSignedIn ? (
            <Link
              href={`/${locale}/checkout`}
              aria-disabled={checkoutDisabled || undefined}
              tabIndex={checkoutDisabled ? -1 : undefined}
              className={cn(
                buttonVariants({ size: 'lg' }),
                'w-full gap-1.5 font-semibold',
                checkoutDisabled && 'pointer-events-none opacity-50',
              )}
              onClick={() => {
                if (!checkoutDisabled) {
                  isNavigatingRef.current = true;
                  onOpenChange(false);
                }
              }}
            >
              {tSummary('checkout')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          ) : (
            <Link
              href={`/${locale}/login?next=/${locale}/checkout`}
              className={cn(buttonVariants({ size: 'lg' }), 'w-full gap-1.5 font-semibold')}
              onClick={() => {
                isNavigatingRef.current = true;
                onOpenChange(false);
              }}
            >
              {tSummary('checkoutGuest')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
