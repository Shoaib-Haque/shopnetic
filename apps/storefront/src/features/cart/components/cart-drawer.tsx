'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingBag, ArrowRight, AlertTriangle } from 'lucide-react';
import { formatMoney, type CartResponse } from '@shopnetic/contracts';
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerBody,
} from '@shopnetic/ui';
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
}

export function CartDrawer({ open, onOpenChange, addedItem, cart, locale }: CartDrawerProps) {
  const t = useTranslations('cart.drawer');
  const tSummary = useTranslations('cart.summary');
  const session = useSession();
  const isSignedIn = session.status === 'user';

  const subtotalMinor =
    cart?.subtotalMinor ?? (addedItem ? addedItem.priceMinor * addedItem.qty : 0);
  const itemCount = cart?.itemCount ?? addedItem?.qty ?? 0;

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent side="right" closeLabel={t('close')} className="flex flex-col">
        <DrawerHeader className="border-b border-border pb-4">
          <DrawerTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ShoppingBag className="h-4 w-4" />
            </span>
            <span aria-live="polite">{t('title')}</span>
          </DrawerTitle>
        </DrawerHeader>

        <DrawerBody className="flex-1 overflow-y-auto p-4 space-y-4">
          {addedItem && (
            <div className="flex gap-3 rounded-lg border border-border bg-card p-3 shadow-2xs">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md border bg-muted">
                <ProductMedia
                  src={addedItem.mediaUrl}
                  alt={addedItem.productTitle}
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="flex-1 min-w-0">
                <h4 className="text-sm font-semibold text-foreground line-clamp-2">
                  {addedItem.productTitle}
                </h4>
                {addedItem.variantTitle && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{addedItem.variantTitle}</p>
                )}
                <div className="mt-1 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {t('qtyLabel', { count: addedItem.qty })}
                  </span>
                  <span className="font-bold text-foreground">
                    {formatMoney(addedItem.priceMinor, addedItem.currency, locale)}
                  </span>
                </div>

                {addedItem.wasClamped && addedItem.clampedLimit != null && (
                  <div className="mt-2 flex items-center gap-1.5 rounded-sm bg-amber-500/10 p-1.5 text-caption text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('clampedWarning', { count: addedItem.clampedLimit })}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Subtotal Summary */}
          <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{t('subtotal', { count: itemCount })}</span>
              <span className="font-bold text-foreground text-base">
                {formatMoney(subtotalMinor, 'USD', locale)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground italic">{tSummary('shippingNotice')}</p>
          </div>
        </DrawerBody>

        {/* Drawer Footer Actions */}
        <div className="border-t border-border p-4 space-y-2 bg-card">
          <Link
            href={`/${locale}/cart`}
            className="inline-flex w-full h-11 min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-input bg-background px-4 text-sm font-semibold text-foreground hover:bg-muted transition-colors"
            onClick={() => onOpenChange(false)}
          >
            {t('viewCart')}
            <ArrowRight className="h-4 w-4" />
          </Link>

          {isSignedIn ? (
            <Button
              disabled
              className="w-full h-11 min-h-[44px] rounded-full font-semibold opacity-60 cursor-not-allowed"
              title={tSummary('checkoutOpensSoon')}
            >
              {tSummary('checkoutOpensSoon')}
            </Button>
          ) : (
            <Link
              href={`/${locale}/login?next=/${locale}/cart`}
              className="inline-flex w-full h-11 min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
              onClick={() => onOpenChange(false)}
            >
              {tSummary('checkoutGuest')}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
