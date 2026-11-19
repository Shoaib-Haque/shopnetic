'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ShieldCheck, ShoppingCart, Store, Truck, Check } from 'lucide-react';
import {
  formatMoney,
  cartEnvelopeSchema,
  qtyReducedAlertPayloadSchema,
  apiErrorSchema,
  type CartResponse,
  type StorefrontProductOffer,
} from '@shopnetic/contracts';
import { PriceTag, notify } from '@shopnetic/ui';
import { MotionButton } from '@shopnetic/ui/motion';
import { localized } from '@/lib/localized';
import { cartStore } from '@/features/cart/cart-store';
import { CartDrawer, type AddedItemDetails } from '@/features/cart/components/cart-drawer';
import { usePdpSelection } from './pdp-selection';
import { buyBoxOffer, effectivePriceMinor } from './variant-model';

/** Stock at or below this shows "Only N left" (urgency, plan/04). */
const LOW_STOCK = 5;

const CONDITION_KEYS = [
  'new',
  'refurbished_like_new',
  'refurbished_good',
  'used_like_new',
  'used_good',
  'used_fair',
] as const;
type ConditionKey = (typeof CONDITION_KEYS)[number];
const isConditionKey = (c: string): c is ConditionKey =>
  (CONDITION_KEYS as readonly string[]).includes(c);

export function formatSaleEndDate(isoString: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(isoString),
    );
  } catch {
    return isoString.slice(0, 10);
  }
}

export const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

export function SaleEndsLine({
  saleEndsAt,
  locale,
  now: propNow,
  initialMounted = false,
}: {
  saleEndsAt: string;
  locale: string;
  now?: number;
  initialMounted?: boolean;
}) {
  const t = useTranslations('catalog.pdp');
  const [mounted, setMounted] = useState(initialMounted);
  const [currentNow, setCurrentNow] = useState(() => propNow ?? Date.now());

  useEffect(() => {
    setMounted(true);
    if (propNow != null) return;
    const interval = setInterval(() => {
      setCurrentNow(Date.now());
    }, 60000);
    return () => clearInterval(interval);
  }, [propNow]);

  const effectiveNow = propNow ?? currentNow;
  const diffMs = new Date(saleEndsAt).getTime() - effectiveNow;

  // After mount, hide the line once the sale has expired
  if (mounted && diffMs <= 0) {
    return null;
  }

  // After mount, show relative countdown if under 48 hours away
  if (mounted && diffMs < FORTY_EIGHT_HOURS_MS) {
    const totalMinutes = Math.floor(diffMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return (
      <p className="text-xs font-medium text-warning">
        {t('saleEndsCountdown', { hours, minutes })}
      </p>
    );
  }

  // SSR first paint or >= 48 hours away: format with UTC
  return (
    <p className="text-xs font-medium text-warning">
      {t('saleEnds', { date: formatSaleEndDate(saleEndsAt, locale) })}
    </p>
  );
}

function SellerName({ offer, locale }: { offer: StorefrontProductOffer; locale: string }) {
  const t = useTranslations('catalog.pdp');
  return (
    <span className="inline-flex items-center gap-1">
      {offer.sellerSlug ? (
        <Link
          href={`/${locale}/shop/${offer.sellerSlug}`}
          className="font-medium text-primary hover:underline"
        >
          {offer.sellerName}
        </Link>
      ) : (
        <span className="font-medium">{offer.sellerName}</span>
      )}
      {offer.isSellerVerified && (
        <ShieldCheck className="h-4 w-4 text-success" role="img" aria-label={t('verifiedBadge')} />
      )}
    </span>
  );
}

/** Price, stock, delivery, seller and cart CTA for the selected variant. */
export function PdpBuyBox() {
  const router = useRouter();
  const t = useTranslations('catalog.pdp');
  const tCartErrors = useTranslations('cart.errors');
  const { product, variant, gallery, locale } = usePdpSelection();
  const offer = buyBoxOffer(variant);
  const others = (variant?.offers ?? []).filter((o) => o.id !== offer?.id);
  const conditionLabel = (c: string) => (isConditionKey(c) ? t(`conditions.${c}`) : c);

  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [addedItem, setAddedItem] = useState<AddedItemDetails | null>(null);
  const [cartData, setCartData] = useState<CartResponse | null>(null);
  const buyBoxRef = useRef<HTMLDivElement>(null);
  const [isBuyBoxVisible, setIsBuyBoxVisible] = useState(true);

  useEffect(() => {
    const el = buyBoxRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsBuyBoxVisible(entry?.isIntersecting ?? true);
      },
      { threshold: 0.1 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleAddToCart = useCallback(async () => {
    if (!offer || !offer.inStock || adding) return;
    setAdding(true);

    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({ offerId: offer.id, qty: 1 }),
      });

      if (!res.ok) {
        const errorJson = await res.json().catch(() => null);
        const parsedError = apiErrorSchema.safeParse(errorJson);
        if (parsedError.success && parsedError.data.error.code === 'OFFER_NOT_FOUND') {
          router.refresh();
          notify.error(tCartErrors('offerNotFound'));
          return;
        }
        notify.error(tCartErrors('addToCartFailed'));
        return;
      }

      const parsed = cartEnvelopeSchema.safeParse(await res.json());
      if (parsed.success) {
        const cart = parsed.data.data;
        setCartData(cart);
        cartStore.setItemCount(cart.itemCount);

        const line = cart.groups.flatMap((g) => g.items).find((i) => i.offerId === offer.id);
        const freshAlert = line?.alerts.find(
          (a) => a.changeType === 'qty_reduced' && Date.now() - Date.parse(a.createdAt) < 10000,
        );
        const clampedData = freshAlert
          ? qtyReducedAlertPayloadSchema.safeParse(freshAlert.newValue).data
          : undefined;

        const variantTitle = variant?.optionValues?.length
          ? variant.optionValues
              .map((v) => localized(v.optionValueName, locale, v.optionValueCode))
              .join(', ')
          : undefined;

        setAddedItem({
          productTitle: product?.titleI18n
            ? localized(product.titleI18n, locale, 'Product')
            : 'Product',
          variantTitle,
          mediaUrl: gallery[0]?.url ?? null,
          priceMinor: effectivePriceMinor(offer),
          qty: line?.qty ?? 1,
          currency: 'USD',
          wasClamped: Boolean(freshAlert),
          clampedLimit: clampedData?.clampedQty,
        });

        setJustAdded(true);
        setTimeout(() => setJustAdded(false), 1500);
        setDrawerOpen(true);
      }
    } catch {
      notify.error(tCartErrors('addToCartNetwork'));
    } finally {
      setAdding(false);
    }
  }, [adding, offer, product, variant, locale, gallery, tCartErrors, router]);

  return (
    <>
      <div ref={buyBoxRef} className="flex flex-col gap-4 rounded-lg border bg-card p-4 shadow-sm">
        {offer ? (
          <>
            <div className="flex flex-col gap-1">
              <PriceTag
                amountMinor={effectivePriceMinor(offer)}
                compareAtMinor={offer.salePriceMinor != null ? offer.priceMinor : null}
                compareAtLabel={t('listPrice')}
                currency={offer.currency}
                locale={locale}
                size="lg"
              />
              {offer.saleEndsAt && <SaleEndsLine saleEndsAt={offer.saleEndsAt} locale={locale} />}
              {offer.inStock ? (
                <p className="text-sm font-semibold text-success">
                  {offer.availableQuantity > 0 && offer.availableQuantity <= LOW_STOCK
                    ? t('lowStock', { count: offer.availableQuantity })
                    : t('inStock')}
                </p>
              ) : (
                <p className="text-sm font-semibold text-destructive">{t('outOfStock')}</p>
              )}
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Truck className="h-4 w-4" aria-hidden="true" />
                {t('delivery')}
              </dt>
              <dd>{t('shipsIn', { days: offer.handlingDays })}</dd>
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Store className="h-4 w-4" aria-hidden="true" />
                {t('soldBy')}
              </dt>
              <dd>
                <SellerName offer={offer} locale={locale} />
              </dd>
              <dt className="text-muted-foreground">{t('condition')}</dt>
              <dd>{conditionLabel(offer.condition)}</dd>
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('noOffers')}</p>
        )}

        <div className="flex flex-col items-center gap-2">
          <MotionButton
            onClick={handleAddToCart}
            disabled={!offer || !offer.inStock || adding}
            loading={adding}
            className="h-11 w-full rounded-full text-sm font-semibold gap-2"
          >
            {justAdded ? (
              <>
                <Check className="h-4 w-4 text-success" aria-hidden="true" />
                {t('addedToCart')}
              </>
            ) : (
              <>
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {t('addToCart')}
              </>
            )}
          </MotionButton>
        </div>

        {others.length > 0 && (
          // Native disclosure: works before hydration and without JS.
          <details className="group border-t pt-3 text-sm">
            <summary className="cursor-pointer list-none font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
              {t('otherOffersCount', {
                count: others.length,
                price: formatMoney(
                  Math.min(...others.map(effectivePriceMinor)),
                  others[0]?.currency,
                  locale,
                ),
              })}
            </summary>
            <ul className="mt-2 divide-y">
              {others.map((o) => (
                <li key={o.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="flex flex-col gap-0.5">
                    <SellerName offer={o} locale={locale} />
                    <span className="text-xs text-muted-foreground">
                      {conditionLabel(o.condition)} · {t('shipsIn', { days: o.handlingDays })}
                      {!o.inStock && ` · ${t('outOfStock')}`}
                    </span>
                  </div>
                  <PriceTag
                    amountMinor={effectivePriceMinor(o)}
                    currency={o.currency}
                    locale={locale}
                    size="sm"
                  />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {/* Mobile Sticky Buy Bar (<768px only, safe-area aware, z-30 strictly below toasts, shown only when buy box out of view) */}
      {!isBuyBoxVisible && offer && offer.inStock && (
        <div className="fixed bottom-0 left-0 right-0 z-30 flex items-center justify-between gap-3 border-t border-border bg-background/95 backdrop-blur-sm px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-lg md:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            {gallery[0]?.url && (
              <img
                src={gallery[0].url}
                alt=""
                className="size-10 rounded-md object-cover border border-border shrink-0"
              />
            )}
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-semibold text-foreground truncate max-w-[140px] sm:max-w-[200px]">
                {product?.titleI18n ? localized(product.titleI18n, locale, 'Product') : 'Product'}
              </span>
              <span className="text-sm font-bold text-foreground">
                {formatMoney(effectivePriceMinor(offer), offer.currency, locale)}
              </span>
            </div>
          </div>
          <MotionButton
            onClick={handleAddToCart}
            disabled={adding}
            loading={adding}
            className="h-11 min-h-[44px] rounded-full px-5 text-sm font-semibold shrink-0 gap-1.5"
          >
            {justAdded ? (
              <>
                <Check className="h-4 w-4 text-success" />
                {t('addedToCart')}
              </>
            ) : (
              <>
                <ShoppingCart className="h-4 w-4" />
                {t('addToCart')}
              </>
            )}
          </MotionButton>
        </div>
      )}

      {/* Mini-Cart Drawer (opens on Add to Cart) */}
      <CartDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        addedItem={addedItem}
        cart={cartData}
        locale={locale}
      />
    </>
  );
}
