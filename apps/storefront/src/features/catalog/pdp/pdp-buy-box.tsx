'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Check, LockKeyhole, ShieldCheck, ShoppingCart, Store, Truck } from 'lucide-react';
import {
  DIGITAL_REFUND_DAYS,
  LOW_STOCK_LIMIT,
  formatMoney,
  cartEnvelopeSchema,
  qtyReducedAlertPayloadSchema,
  apiErrorSchema,
  type CartResponse,
  type StorefrontProductOffer,
} from '@shopnetic/contracts';
import { Button, PriceTag, StatusBadge, Surface, notify } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { cartStore } from '@/features/cart/cart-store';
import { CartDrawer, type AddedItemDetails } from '@/features/cart/components/cart-drawer';
import { flyToCart } from '@/features/cart/fly-to-cart';
import { SellerRating, formatSellerRatingAvg } from '@/features/shop/components/seller-rating';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';
import { PdpDeliveryDate } from './pdp-delivery-date';
import { usePdpSelection } from './pdp-selection';
import { MessageSellerButton } from '@/features/messaging/message-seller-button';
import {
  activeCampaign,
  buyBoxOffer,
  compareAtPriceMinor,
  effectivePriceMinor,
} from './variant-model';

/** Stock at or below this shows "Only N left" (urgency, plan/04). */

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
      <p className="text-caption text-warning">{t('saleEndsCountdown', { hours, minutes })}</p>
    );
  }

  // SSR first paint or >= 48 hours away: format with UTC
  return (
    <p className="text-caption text-warning">
      {t('saleEnds', { date: formatSaleEndDate(saleEndsAt, locale) })}
    </p>
  );
}

function SellerName({ offer, locale }: { offer: StorefrontProductOffer; locale: string }) {
  const t = useTranslations('catalog.pdp');
  const avg = formatSellerRatingAvg(offer.sellerRatingAvg, locale);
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
        <ShieldCheck className="size-4 text-success" role="img" aria-label={t('verifiedBadge')} />
      )}
      <span aria-hidden="true" className="text-muted-foreground">
        ·
      </span>
      <SellerRating
        count={offer.sellerRatingCount}
        avgText={avg}
        label={t('sellerRatingLabel', { avg, count: offer.sellerRatingCount })}
        newSellerText={t('newSeller')}
      />
    </span>
  );
}

/** Campaign badge, link, countdown and claimed % (plan/49 CM-D3, CM-T32, CM-T33). */
function OfferCampaign({ offer, locale }: { offer: StorefrontProductOffer; locale: string }) {
  const t = useTranslations('catalog.pdp');
  if (!offer.campaign) return null;
  if (offer.campaign.soldOut) {
    return <p className="text-caption font-medium text-muted-foreground">{t('dealSoldOut')}</p>;
  }
  const badge = (
    <StatusBadge tone="success" className="w-fit max-w-full">
      <span className="truncate">{offer.campaign.name}</span>
    </StatusBadge>
  );
  return (
    <div className="flex flex-col gap-1">
      {offer.campaign.slug ? (
        <Link
          href={`/${locale}/campaigns/${offer.campaign.slug}`}
          className="-my-2 inline-flex min-h-11 w-fit max-w-full items-center py-2 hover:underline"
        >
          {badge}
        </Link>
      ) : (
        badge
      )}
      {offer.campaign.type ? (
        <CampaignCountdown
          targetAt={offer.campaign.endsAt}
          type={offer.campaign.type}
          refreshOnZero
          locale={locale}
        />
      ) : null}
      {offer.campaign.dealClaimedPct !== null && offer.campaign.dealClaimedPct !== undefined ? (
        <div className="max-w-[14rem] space-y-0.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary"
              style={{ width: `${offer.campaign.dealClaimedPct}%` }}
            />
          </div>
          <p className="text-caption text-muted-foreground">
            {t('dealClaimed', { pct: offer.campaign.dealClaimedPct })}
          </p>
        </div>
      ) : null}
    </div>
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
  const isDigital = product?.kind === 'digital_file' || product?.kind === 'digital_key';
  const conditionLabel = (c: string) => (isConditionKey(c) ? t(`conditions.${c}`) : c);

  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [addedItem, setAddedItem] = useState<AddedItemDetails | null>(null);
  const [cartData, setCartData] = useState<CartResponse | null>(null);
  const buyBoxRef = useRef<HTMLDivElement>(null);
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const stickyButtonRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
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

    // Optimistic add (plan/40 section 6.2): the image flies to the cart right
    // away and the badge counts +1 when it lands, before the server answers.
    // The server's count then reconciles it; a failure rolls it back.
    const prevCount = cartStore.getState().itemCount;
    let settled = false;
    const stageImage = document.querySelector<HTMLImageElement>(
      '[data-pdp-stage-slug] [aria-hidden="false"] img',
    );
    const flight = flyToCart(stageImage).then(() => {
      if (!settled) cartStore.setItemCount(prevCount + 1);
    });
    const rollback = () => {
      settled = true;
      cartStore.setItemCount(prevCount);
    };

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
        rollback();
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
      if (!parsed.success) {
        // Added, but the body is unreadable: let the summary endpoint decide the count.
        settled = true;
        void cartStore.refetchSummary();
        return;
      }
      const cart = parsed.data.data;
      setCartData(cart);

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
      // Let the flight land first, then reconcile with the server count and
      // open the mini-cart.
      await flight;
      settled = true;
      cartStore.setItemCount(cart.itemCount);
      setDrawerOpen(true);
    } catch {
      rollback();
      notify.error(tCartErrors('addToCartNetwork'));
    } finally {
      setAdding(false);
    }
  }, [adding, offer, product, variant, locale, gallery, tCartErrors, router]);

  // The Add button is disabled while a request runs, so the browser drops focus to <body>.
  // Put it back on the button that started the add, or on a visible one (WCAG 2.4.3).
  const focusAddButton = useCallback(() => {
    const candidates = [lastTriggerRef.current, mainButtonRef.current, stickyButtonRef.current];
    const target = candidates.find((el) => el && el.getClientRects().length > 0) ?? candidates[0];
    target?.focus({ preventScroll: true });
  }, []);

  // A failed add opens no mini-cart, so nothing else restores focus. Only when the
  // user hasn't moved it meanwhile.
  const wasAddingRef = useRef(false);
  useEffect(() => {
    const finished = wasAddingRef.current && !adding;
    wasAddingRef.current = adding;
    if (finished && !drawerOpen && document.activeElement === document.body) focusAddButton();
  }, [adding, drawerOpen, focusAddButton]);

  const cta = (full: boolean) => (
    <Button
      ref={full ? mainButtonRef : stickyButtonRef}
      onClick={(e) => {
        lastTriggerRef.current = e.currentTarget;
        void handleAddToCart();
      }}
      disabled={!offer || !offer.inStock || adding}
      loading={adding}
      className={
        full ? 'h-12 w-full gap-2 font-semibold' : 'h-11 shrink-0 gap-1.5 px-5 font-semibold'
      }
    >
      {justAdded ? (
        <>
          <Check className="size-4" aria-hidden="true" />
          {t('addedToCart')}
        </>
      ) : (
        <>
          <ShoppingCart className="size-4" aria-hidden="true" />
          {t('addToCart')}
        </>
      )}
    </Button>
  );

  return (
    <>
      <Surface variant="raised" className="flex flex-col gap-5 p-6">
        {offer ? (
          <>
            <div className="flex flex-col gap-1.5">
              <PriceTag
                amountMinor={effectivePriceMinor(offer)}
                compareAtMinor={compareAtPriceMinor(offer)}
                compareAtLabel={t('listPrice')}
                currency={offer.currency}
                locale={locale}
                size="lg"
              />
              <OfferCampaign offer={offer} locale={locale} />
              {offer.saleEndsAt && !activeCampaign(offer) && (
                <SaleEndsLine saleEndsAt={offer.saleEndsAt} locale={locale} />
              )}
              {offer.inStock ? (
                <p className="text-body-sm font-semibold text-success">
                  {offer.availableQuantity > 0 && offer.availableQuantity <= LOW_STOCK_LIMIT
                    ? t('lowStock', { count: offer.availableQuantity })
                    : t('inStock')}
                </p>
              ) : (
                <p className="text-body-sm font-semibold text-destructive">{t('outOfStock')}</p>
              )}
            </div>

            {/* Delivery, sold-by and condition as a 2-column key/value list (plan/40 section 5.4). */}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body-sm">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Truck className="size-4" aria-hidden="true" />
                {t('delivery')}
              </dt>
              {isDigital ? (
                <dd data-testid="pdp-digital-delivery">
                  <StatusBadge tone="neutral" className="mr-2">
                    {t(product?.kind === 'digital_key' ? 'digital.key' : 'digital.file')}
                  </StatusBadge>
                  {t('digital.delivery')}
                </dd>
              ) : (
                <dd>
                  {t('shipsIn', { days: offer.handlingDays })}
                  <PdpDeliveryDate handlingDays={offer.handlingDays} locale={locale} />
                </dd>
              )}
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Store className="size-4" aria-hidden="true" />
                {t('soldBy')}
              </dt>
              <dd className="space-y-1.5">
                <SellerName offer={offer} locale={locale} />
                {offer.sellerReplyBucket ? (
                  <p
                    className="text-caption text-muted-foreground"
                    data-testid="buybox-reply-bucket"
                  >
                    {t(`replyBuckets.${offer.sellerReplyBucket}`)}
                  </p>
                ) : null}
                <div>
                  <MessageSellerButton
                    sellerId={offer.sellerId}
                    productId={product?.id}
                    locale={locale}
                  />
                </div>
              </dd>
              {isDigital ? null : (
                <>
                  <dt className="text-muted-foreground">{t('condition')}</dt>
                  <dd>{conditionLabel(offer.condition)}</dd>
                </>
              )}
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <ShieldCheck className="size-4" aria-hidden="true" />
                {t('returnsLabel')}
              </dt>
              <dd className="space-y-1">
                <p data-testid="pdp-return-rule">
                  {isDigital
                    ? t('digital.refund', { days: DIGITAL_REFUND_DAYS })
                    : offer.changedMindReturnable !== false
                      ? t('returnsWindow', { days: product?.returnWindowDays ?? 14 })
                      : t('returnsFaultyOnly')}
                </p>
                {/* plan/53 SD-T22: the seller's note always comes after the platform rule. */}
                {!isDigital && offer.sellerPolicy?.returnNote ? (
                  <p
                    className="whitespace-pre-line text-caption text-muted-foreground"
                    data-testid="pdp-seller-return-note"
                  >
                    {t('sellerReturnNote', { note: offer.sellerPolicy.returnNote })}
                  </p>
                ) : null}
                {offer.sellerPolicy && offer.sellerSlug ? (
                  <Link
                    href={`/${locale}/shop/${offer.sellerSlug}#policies`}
                    className="text-caption text-primary hover:underline"
                    data-testid="pdp-shop-policies-link"
                  >
                    {t('shopPolicies')}
                  </Link>
                ) : null}
              </dd>
              {!isDigital && offer.sellerPolicy && offer.sellerPolicy.warrantyKind !== 'none' ? (
                <>
                  <dt className="text-muted-foreground">{t('warrantyLabel')}</dt>
                  <dd data-testid="pdp-warranty">
                    {offer.sellerPolicy.warrantyKind === 'months'
                      ? t('warrantyMonths', { months: offer.sellerPolicy.warrantyMonths ?? 0 })
                      : t('warranty.manufacturer')}
                  </dd>
                </>
              ) : null}
              <div className="aisle-only-rows">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <LockKeyhole className="size-4" aria-hidden="true" />
                  {t('paymentLabel')}
                </dt>
                <dd>{t('paymentSafe')}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            {variant?.noOfferReason === 'out_of_stock'
              ? t('outOfStock')
              : variant?.noOfferReason === 'in_review'
                ? t('downloadInReview')
                : t('noOffers')}
          </p>
        )}

        {/* Observed: the sticky bar appears once this button leaves the viewport. */}
        <div ref={buyBoxRef}>{cta(true)}</div>

        {others.length > 0 && (
          // Native disclosure: works before hydration and without JS.
          <details className="group border-t border-border pt-4 text-body-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
              {t('otherOffersCount', {
                count: others.length,
                price: formatMoney(
                  Math.min(...others.map(effectivePriceMinor)),
                  others[0]?.currency,
                  locale,
                ),
              })}
            </summary>
            <ul className="mt-1 divide-y divide-border">
              {others.map((o) => (
                <li key={o.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="flex flex-col gap-0.5">
                    <SellerName offer={o} locale={locale} />
                    {isDigital ? (
                      !o.inStock && (
                        <span className="text-caption text-muted-foreground">
                          {t('outOfStock')}
                        </span>
                      )
                    ) : (
                      <span className="text-caption text-muted-foreground">
                        {conditionLabel(o.condition)} · {t('shipsIn', { days: o.handlingDays })}
                        {!o.inStock && ` · ${t('outOfStock')}`}
                      </span>
                    )}
                    {o.sellerReplyBucket ? (
                      <span className="text-caption text-muted-foreground">
                        {t(`replyBuckets.${o.sellerReplyBucket}`)}
                      </span>
                    ) : null}
                    <div className="pt-1">
                      <MessageSellerButton
                        sellerId={o.sellerId}
                        productId={product?.id}
                        locale={locale}
                      />
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <PriceTag
                      amountMinor={effectivePriceMinor(o)}
                      compareAtMinor={activeCampaign(o) ? compareAtPriceMinor(o) : null}
                      currency={o.currency}
                      locale={locale}
                      size="sm"
                    />
                    <OfferCampaign offer={o} locale={locale} />
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Surface>

      {/* Mobile sticky buy bar (< md): shown once the main button scrolls out of
          view. z-sticky (20) sits under drawers (40) and toasts (60); the page
          adds bottom padding below md so it never covers the footer links. */}
      {!isBuyBoxVisible && offer && offer.inStock && (
        <div
          data-sticky-buy-bar=""
          className="fixed inset-x-0 bottom-0 z-sticky flex items-center justify-between gap-3 bg-surface/95 px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-2 backdrop-blur md:hidden"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {gallery[0]?.url && (
              <img
                src={gallery[0].url}
                alt=""
                width={40}
                height={40}
                className="size-10 shrink-0 rounded-control bg-surface-sunken object-contain"
              />
            )}
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-caption text-muted-foreground">
                {product?.titleI18n ? localized(product.titleI18n, locale, 'Product') : 'Product'}
              </span>
              <span className="text-body font-semibold tabular-nums text-foreground">
                {formatMoney(effectivePriceMinor(offer), offer.currency, locale)}
              </span>
            </div>
          </div>
          {cta(false)}
        </div>
      )}

      {/* Mini-Cart Drawer (opens on Add to Cart) */}
      <CartDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        addedItem={addedItem}
        cart={cartData}
        locale={locale}
        onCloseAutoFocus={focusAddButton}
      />
    </>
  );
}
