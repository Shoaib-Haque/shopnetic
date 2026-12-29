'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, AlertTriangle, ShieldCheck, ShoppingCart } from 'lucide-react';
import { z } from 'zod';
import {
  formatMoney,
  apiErrorSchema,
  checkoutSessionViewSchema,
  codStatusSchema,
  couponErrorCodeSchema,
  SAVED_CARD_LIMIT,
  savedCardListResponseSchema,
  type AddressView,
  type CheckoutSessionView,
  type CouponErrorCode,
  type SavedCardView,
} from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { MotionButton, FadeIn } from '@shopnetic/ui/motion';
import { useSession } from '@/features/auth/session-store';
import { cartStore } from '@/features/cart/cart-store';
import { CheckoutSkeleton } from './checkout-skeleton';
import { StepShippingAddress } from './step-shipping-address';
import { StepDelivery } from './step-delivery';
import { StepPayment, type PaymentMethodRef } from './step-payment';
import { runStripeNextAction, type StripeCardHandle } from './stripe-card-form';
import { StepReviewPlace } from './step-review-place';
import { isServed } from './delivery-time';
import { CheckoutOrderSummary } from './checkout-order-summary';

const COUPON_ERROR_KEY: Record<CouponErrorCode, string> = {
  COUPON_NOT_FOUND: 'coupon.COUPON_NOT_FOUND',
  COUPON_NOT_STARTED: 'coupon.COUPON_NOT_STARTED',
  COUPON_EXPIRED: 'coupon.COUPON_EXPIRED',
  COUPON_PAUSED: 'coupon.COUPON_PAUSED',
  COUPON_PAUSED_BY_ADMIN: 'coupon.COUPON_PAUSED_BY_ADMIN',
  COUPON_ENDED: 'coupon.COUPON_ENDED',
  COUPON_NOT_ACCEPTED: 'coupon.COUPON_NOT_ACCEPTED',
  COUPON_MIN_SPEND: 'coupon.COUPON_MIN_SPEND',
  COUPON_LIMIT_REACHED: 'coupon.COUPON_LIMIT_REACHED',
  COUPON_BUYER_LIMIT_REACHED: 'coupon.COUPON_BUYER_LIMIT_REACHED',
  COUPON_BUDGET_SPENT: 'coupon.COUPON_BUDGET_SPENT',
  COUPON_NO_ELIGIBLE_ITEMS: 'coupon.COUPON_NO_ELIGIBLE_ITEMS',
  COUPON_SLOT_TAKEN: 'coupon.COUPON_SLOT_TAKEN',
  COUPON_INVALID: 'coupon.COUPON_INVALID',
};

const couponErrorExtraSchema = z
  .object({
    missingMinor: z.number().optional(),
    extra: z.object({ missingMinor: z.number().optional() }).optional(),
  })
  .passthrough();

export type CheckoutStep = 'shipping' | 'delivery' | 'payment' | 'review';

/**
 * Placing found the tax could not be worked out: show the session as the server would (plan/33
 * TX-T10), tax 0 and totals without it, so the order total never keeps a tax that no longer holds.
 */
export function withTaxFailed(
  session: CheckoutSessionView,
  taxStatus: 'unavailable' | 'address_invalid',
): CheckoutSessionView {
  return {
    ...session,
    taxStatus,
    taxTotalMinor: 0,
    grandTotalMinor: session.grandTotalMinor - session.taxTotalMinor,
    groups: session.groups.map((g) => ({
      ...g,
      taxMinor: 0,
      totalMinor: g.totalMinor - g.taxMinor,
    })),
  };
}

const stockUnavailablePayloadSchema = z.object({
  error: z
    .object({
      lines: z
        .array(
          z.object({
            offerId: z.string(),
            available: z.number(),
          }),
        )
        .optional(),
    })
    .passthrough(),
});

/** CM-T24: `session` is sent when the line now has the normal price and the buyer can go on. */
const dealErrorSchema = z.object({
  error: z.object({
    code: z.enum(['DEAL_SOLD_OUT', 'DEAL_LIMIT_REACHED']),
    left: z.number().int().optional(),
    limit: z.number().int().optional(),
    bought: z.number().int().optional(),
    session: checkoutSessionViewSchema.optional(),
  }),
});

export interface CheckoutViewProps {
  locale: string;
}

export function CheckoutView({ locale }: { locale: string }) {
  const t = useTranslations('checkout');
  const tErrors = useTranslations('checkout.errors');
  const tGuest = useTranslations('checkout.guest');
  const router = useRouter();
  const sessionUser = useSession();

  // State machine
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [session, setSession] = useState<CheckoutSessionView | null>(null);
  // plan/47 RT4: the wallet pays the whole order, so no card is taken.
  const walletCoversAll = Boolean(
    session?.wallet?.use &&
      session.grandTotalMinor > 0 &&
      session.wallet.appliedMinor >= session.grandTotalMinor,
  );
  const [addresses, setAddresses] = useState<AddressView[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodRef>('pm_card_visa');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const stripeCardRef = useRef<StripeCardHandle | null>(null);
  const [stripeReady, setStripeReady] = useState(false);
  const [savedCards, setSavedCards] = useState<SavedCardView[]>([]);
  const [savedCardLimit, setSavedCardLimit] = useState<number>(SAVED_CARD_LIMIT);
  const [selectedSavedCardId, setSelectedSavedCardId] = useState<string | null>(null);
  const [saveCard, setSaveCard] = useState(false);
  const [activeStep, setActiveStep] = useState<CheckoutStep>('shipping');
  const [completedSteps, setCompletedSteps] = useState<Record<CheckoutStep, boolean>>({
    shipping: false,
    delivery: false,
    payment: false,
    review: false,
  });

  // plan/51 DG-T9: an order with only digital items has no delivery step; the address is the
  // billing address (DG-P9), so the buyer goes on to payment.
  const goPastAddress = useCallback((sess: Pick<CheckoutSessionView, 'needsDelivery'> | null) => {
    if (sess && !sess.needsDelivery) {
      setCompletedSteps((prev) => ({ ...prev, shipping: true, delivery: true }));
      setActiveStep('payment');
      return;
    }
    setCompletedSteps((prev) => ({ ...prev, shipping: true }));
    setActiveStep('delivery');
  }, []);

  // Stock hold state
  const [holdExpiresAt, setHoldExpiresAt] = useState<Date | null>(null);
  const [holdRemainingSeconds, setHoldRemainingSeconds] = useState<number | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [holdFailed, setHoldFailed] = useState(false);

  // Place order state
  const [isPlacing, setIsPlacing] = useState(false);
  const placingRef = useRef(false);
  // DG-T41: one hold call at a time, even when "Continue to review" is clicked twice quickly.
  const holdingRef = useRef(false);
  const [placeErrorBanner, setPlaceErrorBanner] = useState<{
    type: 'total_changed' | 'stock_unavailable' | 'cart_blocked' | 'deal_quantity' | 'generic';
    message: string;
    oldTotal?: number;
    newTotal?: number;
  } | null>(null);
  // The place button sits at the bottom; bring the banner above into view when it appears.
  const placeErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = placeErrorRef.current;
    // jsdom has no scrollIntoView.
    if (placeErrorBanner && el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [placeErrorBanner]);
  const [stockUnavailableMap, setStockUnavailableMap] = useState<Record<string, number>>({});
  const [isOffline, setIsOffline] = useState(false);

  // Coupon state
  const [couponBusy, setCouponBusy] = useState(false);
  const couponBusyRef = useRef(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  // Points state (plan/34 LP4)
  const [pointsBusy, setPointsBusy] = useState(false);
  const pointsBusyRef = useRef(false);
  const [pointsError, setPointsError] = useState<string | null>(null);
  // Wallet state (plan/47 RT4)
  const [walletBusy, setWalletBusy] = useState(false);
  const walletBusyRef = useRef(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  // Idempotency key reference: preserved across network retries, regenerated on changes
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  );

  const resetIdempotencyKey = useCallback(() => {
    idempotencyKeyRef.current =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }, []);

  // Offline detection
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    setIsOffline(typeof window !== 'undefined' && window.navigator.onLine === false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Countdown timer effect
  useEffect(() => {
    if (!holdExpiresAt) {
      setHoldRemainingSeconds(null);
      return;
    }

    const updateTimer = () => {
      const diffMs = holdExpiresAt.getTime() - Date.now();
      const secs = Math.max(0, Math.floor(diffMs / 1000));
      setHoldRemainingSeconds(secs);
      if (secs <= 0) {
        setHoldExpired(true);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [holdExpiresAt]);

  // plan/50 SH-T54: cash was chosen, then the address moved into a carrier zone (or another reason
  // came up). The choice is dropped and the buyer is asked to choose again.
  const codNow = session?.cod;
  const paymentProviderNow = session?.paymentProvider;
  useEffect(() => {
    if (paymentMethod !== 'cod' || codNow === undefined || codNow === 'available') return;
    setPaymentMethod(paymentProviderNow === 'stripe' ? 'stripe_card' : 'pm_card_visa');
    setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
    setPaymentError(tErrors('codNotAvailable'));
  }, [codNow, paymentMethod, paymentProviderNow, tErrors]);

  // Initial load: create or reuse session & load addresses
  useEffect(() => {
    if (sessionUser.status === 'loading') return;
    if (sessionUser.status !== 'user') {
      setLoadingInitial(false);
      return;
    }

    let isMounted = true;

    async function initCheckout() {
      try {
        setLoadingInitial(true);
        setInitError(null);

        // 1. POST /api/checkout/sessions
        const sessionRes = await fetch('/api/checkout/sessions', {
          method: 'POST',
          headers: { accept: 'application/json' },
        });

        const sessionJson = (await sessionRes.json().catch(() => null)) as {
          data?: CheckoutSessionView;
          error?: { code?: string; message?: string; extra?: { lineIds?: string[] } };
        } | null;

        if (!sessionRes.ok) {
          if (sessionRes.status === 401 || sessionJson?.error?.code === 'UNAUTHORIZED') {
            router.push(`/${locale}/login?next=/${locale}/checkout`);
            return;
          }
          if (sessionJson?.error?.code === 'CART_EMPTY') {
            router.replace(`/${locale}/cart`);
            return;
          }
          // CM-T24: the cart shows how many the buyer can still have at the deal price.
          if (dealErrorSchema.safeParse(sessionJson).success) {
            notify.error(tErrors('dealReviewCart'));
            router.replace(`/${locale}/cart`);
            return;
          }
          // plan/51 DG-P10 (B7): the buyer already owns this file and its year still runs.
          if (sessionJson?.error?.code === 'DIGITAL_ALREADY_OWNED') {
            notify.error(tErrors('alreadyOwned'));
            router.replace(`/${locale}/cart`);
            return;
          }
          if (sessionJson?.error?.code === 'CART_BLOCKED') {
            notify.error(tErrors('reviewCartFirst'));
            router.replace(`/${locale}/cart`);
            return;
          }
          setInitError(
            sessionRes.status === 429 || sessionJson?.error?.code === 'RATE_LIMITED'
              ? tErrors('rateLimited')
              : sessionJson?.error?.code === 'BUYER_BLOCKED'
                ? tErrors('buyerBlocked')
                : (sessionJson?.error?.message ?? tErrors('load')),
          );
          return;
        }

        const sess = sessionJson?.data;
        if (!sess) {
          setInitError(tErrors('load'));
          return;
        }

        if (!isMounted) return;
        setSession(sess);
        if (sess.paymentProvider === 'stripe') {
          setPaymentMethod('stripe_card');
          try {
            const cardsRes = await fetch('/api/account/cards', {
              headers: { accept: 'application/json' },
            });
            if (cardsRes.ok) {
              const cardsRaw: unknown = await cardsRes.json().catch(() => null);
              const cardsParsed = z
                .object({ data: savedCardListResponseSchema })
                .safeParse(cardsRaw);
              if (cardsParsed.success && isMounted) {
                const { cards, limit } = cardsParsed.data.data;
                setSavedCards(cards);
                setSavedCardLimit(limit);
                const firstActive = cards.find((c) => !c.expired);
                setSelectedSavedCardId(firstActive ? firstActive.id : null);
              }
            }
          } catch {
            // Non-blocking: buyer can still enter a new card.
          }
        }

        // 2. GET /api/addresses
        const addrRes = await fetch('/api/addresses', {
          headers: { accept: 'application/json' },
        });
        const addrJson = (await addrRes.json().catch(() => null)) as {
          data?: AddressView[];
        } | null;

        const addrList = addrJson?.data ?? [];
        if (!isMounted) return;
        setAddresses(addrList);

        // Determine selected address
        const defaultAddr = addrList.find((a) => a.isDefault) ?? addrList[0] ?? null;
        // The session's address counts only while the buyer still has it (it may have been
        // deleted since); otherwise fall back to the default, or leave step 1 open.
        const sessionAddressId =
          sess.addressId && addrList.some((a) => a.id === sess.addressId) ? sess.addressId : null;
        const initialAddressId = sessionAddressId ?? defaultAddr?.id ?? null;
        setSelectedAddressId(initialAddressId);

        // Advance steps based on session state
        if (sessionAddressId) {
          goPastAddress(sess);
        } else if (initialAddressId) {
          // If address exists but not set on session, set it
          void handleSelectAddress(initialAddressId, sess.id);
        }
      } catch (err) {
        if (isMounted) {
          if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            setInitError(tErrors('offline'));
          } else {
            setInitError(tErrors('load'));
          }
        }
      } finally {
        if (isMounted) setLoadingInitial(false);
      }
    }

    void initCheckout();

    return () => {
      isMounted = false;
    };
  }, [sessionUser.status, locale, router]);

  // Set Address handler
  const handleSelectAddress = async (addressId: string, customSessionId?: string) => {
    const sId = customSessionId ?? session?.id;
    if (!sId) return;

    resetIdempotencyKey();
    setSelectedAddressId(addressId);

    try {
      const res = await fetch(`/api/checkout/sessions/${sId}/address`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ addressId }),
      });

      const json = (await res.json().catch(() => null)) as {
        data?: CheckoutSessionView;
        error?: { code?: string; message?: string };
      } | null;

      if (!res.ok || !json?.data) {
        notify.error(json?.error?.message ?? tErrors('updateAddressFailed'));
        return;
      }

      setSession(json.data);
      goPastAddress(json.data);
    } catch {
      notify.error(tErrors('updateAddressNetwork'));
    }
  };

  // plan/33 TX-T10: after "We could not calculate tax", ask for the session again.
  const [isRetryingTax, setIsRetryingTax] = useState(false);
  const handleRetryTax = useCallback(async () => {
    if (!session) return;
    setIsRetryingTax(true);
    try {
      const res = await fetch(`/api/checkout/sessions/${session.id}`, {
        headers: { accept: 'application/json' },
      });
      const raw: unknown = await res.json().catch(() => null);
      const parsed = z.object({ data: checkoutSessionViewSchema }).safeParse(raw);
      if (!res.ok || !parsed.success) {
        notify.error(tErrors('taxUnavailable'));
        return;
      }
      setSession(parsed.data.data);
    } catch {
      notify.error(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? tErrors('taxRetryOffline')
          : tErrors('taxUnavailable'),
      );
    } finally {
      setIsRetryingTax(false);
    }
  }, [session, tErrors]);

  // CM-T24: the deal ran out or the buyer limit is reached, at the hold or at placing.
  const showDealError = useCallback(
    (raw: unknown): 'repriced' | 'blocked' | null => {
      const parsed = dealErrorSchema.safeParse(raw);
      if (!parsed.success) return null;
      const { code, left, limit, bought, session: fresh } = parsed.data.error;
      resetIdempotencyKey();
      if (fresh) {
        const oldTotal = session?.grandTotalMinor;
        setSession(fresh);
        setPlaceErrorBanner({
          type: 'total_changed',
          message: tErrors(code === 'DEAL_SOLD_OUT' ? 'dealSoldOut' : 'dealLimitUsed'),
          ...(oldTotal !== undefined ? { oldTotal, newTotal: fresh.grandTotalMinor } : {}),
        });
        return 'repriced';
      }
      setPlaceErrorBanner({
        type: 'deal_quantity',
        message:
          code === 'DEAL_SOLD_OUT'
            ? tErrors('dealOnlyLeft', { count: left ?? 0 })
            : tErrors('dealLimit', { count: Math.max(0, (limit ?? 0) - (bought ?? 0)) }),
      });
      return 'blocked';
    },
    [session?.grandTotalMinor, resetIdempotencyKey, tErrors],
  );

  // Hold Stock handler
  const handleHoldStock = useCallback(
    async (sId: string, isRetry = false): Promise<boolean> => {
      if (holdingRef.current && !isRetry) return false;
      holdingRef.current = true;
      setIsHolding(true);
      try {
        const res = await fetch(`/api/checkout/sessions/${sId}/hold`, {
          method: 'POST',
          headers: { accept: 'application/json' },
        });

        const json = (await res.json().catch(() => null)) as {
          data?: { holdExpiresAt: string };
          error?: {
            code?: string;
            message?: string;
            extra?: { lines?: { offerId: string; available: number }[]; lineIds?: string[] };
          };
        } | null;

        if (!res.ok) {
          if (json?.error?.code === 'STOCK_UNAVAILABLE') {
            setHoldExpired(false);
            setHoldRemainingSeconds(null);
            setHoldExpiresAt(null);
            setHoldFailed(false);
            const parsedError = stockUnavailablePayloadSchema.safeParse(json);
            const lines = parsedError.success ? (parsedError.data.error.lines ?? []) : [];
            const map: Record<string, number> = {};
            lines.forEach((l) => {
              map[l.offerId] = l.available;
            });
            setStockUnavailableMap(map);
            setPlaceErrorBanner({
              type: 'stock_unavailable',
              message: tErrors('stockUnavailable'),
            });
            return false;
          }

          const deal = showDealError(json);
          if (deal !== null) {
            setHoldExpiresAt(null);
            setHoldFailed(false);
            // Hold the items at the normal price now; the buyer reviews the new total and places.
            if (deal === 'repriced' && !isRetry) await handleHoldStock(sId, true);
            return false;
          }

          if (json?.error?.code === 'CART_BLOCKED') {
            setPlaceErrorBanner({
              type: 'cart_blocked',
              message: tErrors('cartBlocked'),
            });
            return false;
          }

          setHoldFailed(true);
          notify.error(json?.error?.message ?? tErrors('hold'));
          return false;
        }

        if (json?.data?.holdExpiresAt) {
          setHoldExpiresAt(new Date(json.data.holdExpiresAt));
          setHoldExpired(false);
          setHoldFailed(false);
          setPlaceErrorBanner((b) => (b?.type === 'deal_quantity' ? null : b));
          return true;
        }
        setHoldFailed(true);
        return false;
      } catch (err) {
        setHoldFailed(true);
        if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          notify.error(tErrors('offline'));
        } else {
          notify.error(tErrors('hold'));
        }
        return false;
      } finally {
        holdingRef.current = false;
        setIsHolding(false);
      }
    },
    [tErrors, showDealError],
  );

  // Transition to review step triggers hold
  const handleEnterReviewStep = async () => {
    if (!session) return;
    if (
      session.paymentProvider === 'stripe' &&
      paymentMethod !== 'cod' &&
      selectedSavedCardId === null &&
      !walletCoversAll
    ) {
      const sub = await stripeCardRef.current?.submit();
      if (!sub?.ok) {
        if (sub?.message) setPaymentError(sub.message);
        return;
      }
    }
    setPaymentError(null);
    setCompletedSteps((prev) => ({ ...prev, payment: true }));
    setActiveStep('review');
    await handleHoldStock(session.id);
  };

  // Place order saga (strictly accessible on review step)
  const handlePlaceOrder = async () => {
    if (!session || isPlacing || placingRef.current || isOffline) return;
    if (activeStep !== 'review') {
      notify.error(tErrors('reviewOrderFirst'));
      return;
    }

    placingRef.current = true;
    setIsPlacing(true);
    setPlaceErrorBanner(null);

    try {
      // If hold expired, failed, or not yet acquired, hold first
      if (holdExpired || !holdExpiresAt || holdFailed) {
        const holdOk = await handleHoldStock(session.id);
        if (!holdOk) return;
      }

      let resolvedPmRef: string | undefined =
        paymentMethod === 'cod' || walletCoversAll ? undefined : paymentMethod;
      let resolvedSavedCardId: string | undefined;
      if (session.paymentProvider === 'stripe' && paymentMethod !== 'cod' && !walletCoversAll) {
        if (selectedSavedCardId) {
          resolvedSavedCardId = selectedSavedCardId;
          resolvedPmRef = undefined;
          // New place key on every Place click for saved cards too (S2).
          resetIdempotencyKey();
        } else {
          const created = await stripeCardRef.current?.createPaymentMethod();
          if (created && 'error' in created && created.connection) {
            // Nothing was charged or placed and the card is fine: stay here, Place can be clicked again.
            setPlaceErrorBanner({ type: 'generic', message: tErrors('place') });
            return;
          }
          if (!created || 'error' in created) {
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(created?.error ?? tErrors('paymentDeclined'));
            return;
          }
          resolvedPmRef = created.paymentMethodRef;
          // H2: a new pm_ from a new Place click gets a fresh place idempotency key;
          // this key is kept for this click's 3-D Secure loop and IDEMPOTENCY_IN_PROGRESS retries.
          resetIdempotencyKey();
        }
      }

      const idempotencyKey = idempotencyKeyRef.current;
      let attempts = 0;

      const executePlace = async (): Promise<boolean> => {
        try {
          const res = await fetch(`/api/checkout/sessions/${session.id}/place`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': idempotencyKey,
            },
            body: JSON.stringify({
              ...(paymentMethod === 'cod'
                ? { paymentMethodType: 'cod' }
                : walletCoversAll
                  ? { paymentMethodType: 'card' }
                  : resolvedSavedCardId
                    ? { paymentMethodType: 'card', savedCardId: resolvedSavedCardId }
                    : { paymentMethodType: 'card', paymentMethodRef: resolvedPmRef, saveCard }),
              expectedGrandTotalMinor: session.grandTotalMinor,
            }),
          });

          const rawJson: unknown = await res.json().catch(() => null);

          // Success: 201 or 200 replay with orderNumber
          const placeSuccessSchema = z.object({
            data: z.object({ orderNumber: z.string() }),
            meta: z.object({ isReplay: z.boolean().optional() }).optional(),
          });
          const successParsed = placeSuccessSchema.safeParse(rawJson);
          if (res.ok && successParsed.success) {
            // Sync cart summary in client store
            void cartStore.refetchSummary();

            router.push(`/${locale}/orders/${successParsed.data.data.orderNumber}/confirmation`);
            return true;
          }

          // Validate error against API error schema (flattened envelope, no .extra)
          if (res.status === 401) {
            router.push(`/${locale}/login?next=/${locale}/checkout`);
            return false;
          }

          const errorParsed = apiErrorSchema.safeParse(rawJson);
          if (!errorParsed.success) {
            notify.error(tErrors('place'));
            return false;
          }

          const err = errorParsed.data.error;
          const code = err.code;

          if (code === 'UNAUTHORIZED') {
            router.push(`/${locale}/login?next=/${locale}/checkout`);
            return false;
          }

          if (code === 'IDEMPOTENCY_IN_PROGRESS') {
            if (attempts < 3) {
              attempts++;
              await new Promise((r) => setTimeout(r, 1000));
              return executePlace();
            }
            notify.error(tErrors('inProgress'));
            return false;
          }

          if (code === 'PROMOTION_CHANGED') {
            const oldTotal = session.grandTotalMinor;
            const refreshed = await fetch(`/api/checkout/sessions/${session.id}`);
            if (refreshed.ok) {
              const parsed = z
                .object({ data: checkoutSessionViewSchema })
                .safeParse(await refreshed.json());
              if (parsed.success) {
                const nextSession = parsed.data.data;
                setSession(nextSession);
                resetIdempotencyKey();
                setPlaceErrorBanner({
                  type: 'total_changed',
                  message: tErrors('promotionChanged'),
                  oldTotal,
                  newTotal: nextSession.grandTotalMinor,
                });
                return false;
              }
            }
            setPlaceErrorBanner({
              type: 'total_changed',
              message: tErrors('promotionChanged'),
              oldTotal,
              newTotal: oldTotal,
            });
            return false;
          }

          if (code === 'TOTAL_CHANGED' || code === 'COUPON_INVALID' || code === 'WALLET_CHANGED') {
            const freshSessionParsed = checkoutSessionViewSchema.safeParse(err.session);
            if (freshSessionParsed.success) {
              const freshSession = freshSessionParsed.data;
              const oldTotal = session.grandTotalMinor;
              const newTotal = freshSession.grandTotalMinor;
              setSession(freshSession);
              resetIdempotencyKey();
              setPlaceErrorBanner({
                type: 'total_changed',
                message:
                  code === 'COUPON_INVALID'
                    ? tErrors('couponInvalid')
                    : code === 'WALLET_CHANGED'
                      ? tErrors('walletChanged')
                      : tErrors('totalChanged'),
                // plan/47 RT4: a wallet change leaves the total as it is; only the card part moves.
                ...(code === 'WALLET_CHANGED' ? {} : { oldTotal, newTotal }),
              });
            }
            return false;
          }

          // plan/50 SH-T10: the zone was closed since; the delivery step says so and offers the address.
          if (code === 'ZONE_NOT_SERVED') {
            const fresh = checkoutSessionViewSchema.safeParse(err.session);
            if (fresh.success) setSession(fresh.data);
            resetIdempotencyKey();
            setActiveStep('delivery');
            setCompletedSteps((prev) => ({ ...prev, delivery: false, review: false }));
            notify.error(tErrors('zoneNotServed'));
            return false;
          }

          if (showDealError(rawJson) !== null) return false;

          if (code === 'PAYMENT_METHOD_REQUIRED') {
            resetIdempotencyKey();
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(tErrors('paymentMethodRequired'));
            return false;
          }

          if (code === 'IDEMPOTENCY_CONFLICT') {
            resetIdempotencyKey();
            const msg = tErrors('idempotencyConflict');
            setPlaceErrorBanner({ type: 'generic', message: msg });
            notify.error(msg);
            return false;
          }

          if (code === 'SAVED_CARD_EXPIRED' || code === 'SAVED_CARD_UNAVAILABLE') {
            resetIdempotencyKey();
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(
              code === 'SAVED_CARD_UNAVAILABLE'
                ? tErrors('savedCardUnavailable')
                : tErrors('savedCardExpired'),
            );
            if (code === 'SAVED_CARD_UNAVAILABLE') {
              try {
                const cardsRes = await fetch('/api/account/cards', {
                  headers: { accept: 'application/json' },
                });
                if (cardsRes.ok) {
                  const cardsRaw: unknown = await cardsRes.json().catch(() => null);
                  const cardsParsed = z
                    .object({ data: savedCardListResponseSchema })
                    .safeParse(cardsRaw);
                  if (cardsParsed.success) {
                    const { cards, limit } = cardsParsed.data.data;
                    setSavedCards(cards);
                    setSavedCardLimit(limit);
                    const firstActive = cards.find((c) => !c.expired);
                    setSelectedSavedCardId(firstActive ? firstActive.id : null);
                  }
                }
              } catch {
                // Non-blocking refresh
              }
            }
            return false;
          }

          if (code === 'PAYMENT_ACTION_REQUIRED') {
            const actions = err.actions ?? [];
            for (const action of actions) {
              const res3ds = stripeCardRef.current
                ? await stripeCardRef.current.handleNextAction(action.clientSecret)
                : await runStripeNextAction(action.clientSecret, tErrors('threeDsFailed'));
              if (!res3ds.ok) {
                resetIdempotencyKey();
                setActiveStep('payment');
                setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
                setPaymentError(res3ds.message ?? tErrors('threeDsFailed'));
                return false;
              }
            }
            return executePlace();
          }

          if (code === 'PAYMENT_DECLINED') {
            const declineCode = err.declineCode;
            // Hold was released server-side
            resetIdempotencyKey();
            setHoldExpired(true);
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(
              declineCode === 'insufficient_funds'
                ? tErrors('insufficientFunds')
                : tErrors('paymentDeclined'),
            );
            return false;
          }

          if (code === 'CARD_TRIES_LIMIT') {
            // The items stay held; another way to pay still works (plan/55 FR-P3).
            resetIdempotencyKey();
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(tErrors('cardTriesLimit'));
            return false;
          }

          if (code === 'COD_NOT_AVAILABLE') {
            // The items stay held; only another way to pay is needed.
            const cod = codStatusSchema.safeParse(err.cod);
            if (cod.success) setSession({ ...session, cod: cod.data });
            resetIdempotencyKey();
            setPaymentMethod(session.paymentProvider === 'stripe' ? 'stripe_card' : 'pm_card_visa');
            setActiveStep('payment');
            setCompletedSteps((prev) => ({ ...prev, payment: false, review: false }));
            setPaymentError(tErrors('codNotAvailable'));
            return false;
          }

          if (code === 'HOLD_EXPIRED') {
            setHoldExpired(true);
            notify.error(tErrors('holdExpired'));
            return false;
          }

          if (code === 'STOCK_UNAVAILABLE') {
            setHoldExpired(false);
            setHoldRemainingSeconds(null);
            setHoldExpiresAt(null);
            setHoldFailed(false);
            const lines = err.lines ?? [];
            const map: Record<string, number> = {};
            lines.forEach((l) => {
              map[l.offerId] = l.available;
            });
            setStockUnavailableMap(map);
            setPlaceErrorBanner({
              type: 'stock_unavailable',
              message: tErrors('stockUnavailable'),
            });
            return false;
          }

          if (code === 'CART_BLOCKED') {
            setPlaceErrorBanner({
              type: 'cart_blocked',
              message: tErrors('cartBlocked'),
            });
            return false;
          }

          if (code === 'TAX_UNAVAILABLE' || code === 'TAX_ADDRESS_INVALID') {
            notify.error(
              tErrors(code === 'TAX_UNAVAILABLE' ? 'taxUnavailable' : 'taxAddressInvalid'),
            );
            // The view shows the tax state (and Try again); Place order stays off until it is ok.
            setSession(
              withTaxFailed(
                session,
                code === 'TAX_UNAVAILABLE' ? 'unavailable' : 'address_invalid',
              ),
            );
            return false;
          }

          if (res.status >= 500) {
            notify.error(tErrors('place'));
            return false;
          }

          notify.error(err.detail ?? err.title ?? tErrors('place'));
          return false;
        } catch (err) {
          if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            notify.error(tErrors('offline'));
          } else {
            notify.error(tErrors('place'));
          }
          return false;
        }
      };

      await executePlace();
    } finally {
      placingRef.current = false;
      setIsPlacing(false);
    }
  };

  const mapCouponError = useCallback(
    (code: string, missingMinor = 0, currency = 'USD'): string => {
      const parsed = couponErrorCodeSchema.safeParse(code);
      if (!parsed.success) {
        return tErrors('coupon.COUPON_GENERIC');
      }
      if (parsed.data === 'COUPON_MIN_SPEND') {
        return tErrors(COUPON_ERROR_KEY[parsed.data], {
          amount: formatMoney(missingMinor, currency, locale),
        });
      }
      return tErrors(COUPON_ERROR_KEY[parsed.data]);
    },
    [locale, tErrors],
  );

  const handleApplyCoupon = useCallback(
    async (code: string): Promise<boolean> => {
      if (!session || couponBusyRef.current) return false;
      if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setCouponError(tErrors('coupon.COUPON_OFFLINE'));
        return false;
      }
      couponBusyRef.current = true;
      setCouponBusy(true);
      setCouponError(null);
      try {
        const res = await fetch(`/api/checkout/sessions/${session.id}/coupons`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        });
        const raw: unknown = await res.json().catch(() => null);
        if (res.ok) {
          const parsed = z.object({ data: checkoutSessionViewSchema }).safeParse(raw);
          if (parsed.success) {
            setSession(parsed.data.data);
            resetIdempotencyKey();
          }
          return true;
        }
        if (res.status >= 500) {
          setCouponError(tErrors('coupon.COUPON_SERVER'));
          return false;
        }
        const errParsed = apiErrorSchema.safeParse(raw);
        if (errParsed.success) {
          const extraParsed = couponErrorExtraSchema.safeParse(errParsed.data.error);
          const missingMinor = extraParsed.success
            ? (extraParsed.data.missingMinor ?? extraParsed.data.extra?.missingMinor ?? 0)
            : 0;
          setCouponError(mapCouponError(errParsed.data.error.code, missingMinor, session.currency));
        } else {
          setCouponError(tErrors('coupon.COUPON_GENERIC'));
        }
        return false;
      } catch {
        setCouponError(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? tErrors('coupon.COUPON_OFFLINE')
            : tErrors('coupon.COUPON_SERVER'),
        );
        return false;
      } finally {
        couponBusyRef.current = false;
        setCouponBusy(false);
      }
    },
    [session, isOffline, mapCouponError, resetIdempotencyKey, tErrors],
  );

  const handleRemoveCoupon = useCallback(
    async (code: string) => {
      if (!session || couponBusyRef.current) return;
      if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setCouponError(tErrors('coupon.COUPON_OFFLINE'));
        return;
      }
      couponBusyRef.current = true;
      setCouponBusy(true);
      setCouponError(null);
      try {
        const res = await fetch(
          `/api/checkout/sessions/${session.id}/coupons/${encodeURIComponent(code)}`,
          { method: 'DELETE' },
        );
        const raw: unknown = await res.json().catch(() => null);
        if (res.ok) {
          const parsed = z.object({ data: checkoutSessionViewSchema }).safeParse(raw);
          if (parsed.success) {
            setSession(parsed.data.data);
            resetIdempotencyKey();
          }
        } else if (res.status >= 500) {
          setCouponError(tErrors('coupon.COUPON_SERVER'));
        } else {
          setCouponError(tErrors('coupon.COUPON_GENERIC'));
        }
      } catch {
        setCouponError(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? tErrors('coupon.COUPON_OFFLINE')
            : tErrors('coupon.COUPON_SERVER'),
        );
      } finally {
        couponBusyRef.current = false;
        setCouponBusy(false);
      }
    },
    [session, isOffline, resetIdempotencyKey, tErrors],
  );

  const handleSetPoints = useCallback(
    async (points: number): Promise<boolean> => {
      if (!session || pointsBusyRef.current) return false;
      if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setPointsError(tErrors('points.offline'));
        return false;
      }
      pointsBusyRef.current = true;
      setPointsBusy(true);
      setPointsError(null);
      try {
        const res = await fetch(`/api/checkout/sessions/${session.id}/points`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ points }),
        });
        const raw: unknown = await res.json().catch(() => null);
        if (res.ok) {
          const parsed = z.object({ data: checkoutSessionViewSchema }).safeParse(raw);
          if (parsed.success) {
            setSession(parsed.data.data);
            resetIdempotencyKey();
          }
          return true;
        }
        if (res.status >= 500) {
          setPointsError(tErrors('points.server'));
          return false;
        }
        const errParsed = apiErrorSchema.safeParse(raw);
        const code = errParsed.success ? errParsed.data.error.code : null;
        const max = z
          .object({ error: z.object({ maxUsable: z.number().int() }).passthrough() })
          .safeParse(raw);
        setPointsError(
          code === 'POINTS_OVER_LIMIT'
            ? tErrors('points.overLimit', { max: max.success ? max.data.error.maxUsable : 0 })
            : code === 'POINTS_BELOW_MINIMUM'
              ? tErrors('points.belowMinimum')
              : tErrors('points.generic'),
        );
        return false;
      } catch {
        setPointsError(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? tErrors('points.offline')
            : tErrors('points.server'),
        );
        return false;
      } finally {
        pointsBusyRef.current = false;
        setPointsBusy(false);
      }
    },
    [session, isOffline, resetIdempotencyKey, tErrors],
  );

  const handleSetWallet = useCallback(
    async (use: boolean): Promise<void> => {
      if (!session || walletBusyRef.current) return;
      if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setWalletError(tErrors('wallet.offline'));
        return;
      }
      walletBusyRef.current = true;
      setWalletBusy(true);
      setWalletError(null);
      try {
        const res = await fetch(`/api/checkout/sessions/${session.id}/wallet`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ use }),
        });
        const raw: unknown = await res.json().catch(() => null);
        const parsed = z.object({ data: checkoutSessionViewSchema }).safeParse(raw);
        if (res.ok && parsed.success) {
          setSession(parsed.data.data);
          resetIdempotencyKey();
          return;
        }
        setWalletError(res.status >= 500 ? tErrors('wallet.server') : tErrors('wallet.generic'));
      } catch {
        setWalletError(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? tErrors('wallet.offline')
            : tErrors('wallet.server'),
        );
      } finally {
        walletBusyRef.current = false;
        setWalletBusy(false);
      }
    },
    [session, isOffline, resetIdempotencyKey, tErrors],
  );

  // Back to cart with optional session abandon
  const handleBackToCart = async () => {
    if (session) {
      await fetch(`/api/checkout/sessions/${session.id}`, { method: 'DELETE' }).catch(() => {});
    }
    router.push(`/${locale}/cart`);
  };

  // If visitor is unauthenticated, render guest step
  if (!loadingInitial && sessionUser.status !== 'user') {
    return (
      <div className="max-w-md mx-auto py-12 px-4 text-center space-y-6">
        <div className="h-16 w-16 mx-auto rounded-full bg-primary/10 flex items-center justify-center text-primary">
          <ShoppingCart className="h-8 w-8" />
        </div>
        <div className="space-y-2">
          <h1 className="text-h1 text-foreground">{tGuest('title')}</h1>
          <p className="text-body-sm text-muted-foreground">{tGuest('subtitle')}</p>
        </div>
        <div className="space-y-3 pt-2">
          <Link
            href={`/${locale}/login?next=/${locale}/checkout`}
            className="inline-flex w-full h-11 min-h-[44px] items-center justify-center rounded-control bg-primary px-6 text-body-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-1"
          >
            {tGuest('signInButton')}
          </Link>
          <Link
            href={`/${locale}/register?next=/${locale}/checkout`}
            className="inline-flex w-full h-11 min-h-[44px] items-center justify-center rounded-control border border-border bg-background px-6 text-body-sm font-semibold text-foreground hover:bg-muted transition-colors"
          >
            {tGuest('createAccount')}
          </Link>
        </div>
      </div>
    );
  }

  if (loadingInitial) {
    return <CheckoutSkeleton />;
  }

  if (initError || !session) {
    return (
      <div className="max-w-md mx-auto py-12 px-4 text-center space-y-4">
        <h1 className="sr-only">{t('title')}</h1>
        <AlertTriangle className="h-12 w-12 text-destructive mx-auto" />
        <h2 className="text-h3 text-foreground">{initError ?? tErrors('load')}</h2>
        <Button onClick={() => window.location.reload()} variant="outline">
          Try again
        </Button>
      </div>
    );
  }

  const isStockUnavailable =
    placeErrorBanner?.type === 'stock_unavailable' ||
    Boolean(stockUnavailableMap && Object.keys(stockUnavailableMap).length > 0);

  const served = isServed(session);
  const canPlace =
    activeStep === 'review' &&
    Boolean(completedSteps.shipping) &&
    Boolean(completedSteps.delivery) &&
    Boolean(completedSteps.payment) &&
    Boolean(session.addressId) &&
    session.taxStatus === 'ok' &&
    served &&
    Boolean(paymentMethod) &&
    Boolean(holdExpiresAt && !holdExpired && !holdFailed) &&
    !isStockUnavailable &&
    placeErrorBanner?.type !== 'cart_blocked' &&
    placeErrorBanner?.type !== 'deal_quantity';

  const handleContinueCurrentStep = () => {
    if (activeStep === 'shipping') {
      if (selectedAddressId) {
        goPastAddress(session);
      } else {
        notify.error(tErrors('selectShippingAddress'));
      }
    } else if (activeStep === 'delivery') {
      if (!served) return;
      setCompletedSteps((prev) => ({ ...prev, delivery: true }));
      setActiveStep('payment');
    } else if (activeStep === 'payment') {
      void handleEnterReviewStep();
    }
  };

  return (
    <FadeIn className="space-y-6">
      <h1 className="sr-only">{t('title')}</h1>
      {/* Top Navigation Bar */}
      <div className="flex items-center justify-between border-b border-border pb-4">
        <button
          type="button"
          onClick={handleBackToCart}
          className="inline-flex items-center gap-1.5 text-body-sm font-medium text-muted-foreground hover:text-foreground transition-colors min-h-[44px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{tErrors('backToCart')}</span>
        </button>

        <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-success" />
          <span className="hidden sm:inline">Secure Checkout</span>
        </div>
      </div>

      {/* Place Order Error Banner */}
      {placeErrorBanner && (
        <div
          ref={placeErrorRef}
          role="alert"
          className="scroll-mt-24 rounded-card border border-warning/40 bg-warning-muted p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-warning font-semibold text-body-sm">
            <AlertTriangle className="h-4 w-4" />
            <span>{placeErrorBanner.message}</span>
          </div>

          {placeErrorBanner.type === 'total_changed' &&
            placeErrorBanner.oldTotal !== undefined &&
            placeErrorBanner.newTotal !== undefined && (
              <p className="text-caption text-muted-foreground">
                Old Total: {formatMoney(placeErrorBanner.oldTotal, session.currency, locale)} → New
                Total:{' '}
                <span className="font-bold text-foreground">
                  {formatMoney(placeErrorBanner.newTotal, session.currency, locale)}
                </span>
              </p>
            )}

          {placeErrorBanner.type === 'stock_unavailable' && (
            <div className="pt-1">
              <Link
                href={`/${locale}/cart`}
                className="text-caption font-semibold text-primary underline"
              >
                {tErrors('updateCart')}
              </Link>
            </div>
          )}

          {(placeErrorBanner.type === 'cart_blocked' ||
            placeErrorBanner.type === 'deal_quantity') && (
            <div className="pt-1">
              <Link
                href={`/${locale}/cart`}
                className="text-caption font-semibold text-primary underline"
              >
                {tErrors('updateCart')}
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Main Grid: Steps Left, Order Summary Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-4">
          {/* Step 1: Shipping Address */}
          <StepShippingAddress
            addresses={addresses}
            selectedAddressId={selectedAddressId}
            isOpen={activeStep === 'shipping'}
            isCompleted={completedSteps.shipping}
            onOpen={() => setActiveStep('shipping')}
            onSelectAddress={(addrId) => handleSelectAddress(addrId)}
            onAddressCreated={(newAddr) => {
              setAddresses((prev) => [newAddr, ...prev]);
            }}
            billing={!session.needsDelivery}
          />

          {/* Step 2: Delivery Review (none when every item is digital, plan/51 DG-T9) */}
          {session.needsDelivery && (
            <StepDelivery
              session={session}
              locale={locale}
              isOpen={activeStep === 'delivery'}
              isCompleted={completedSteps.delivery}
              onOpen={() => setActiveStep('delivery')}
              isOffline={isOffline}
              onChangeAddress={() => setActiveStep('shipping')}
              onContinue={() => {
                setCompletedSteps((prev) => ({ ...prev, delivery: true }));
                setActiveStep('payment');
              }}
            />
          )}

          {/* Step 3: Payment Method */}
          <StepPayment
            stepNumber={session.needsDelivery ? 3 : 2}
            selectedMethod={paymentMethod}
            paymentProvider={session.paymentProvider}
            amountMinor={Math.max(0, session.grandTotalMinor - (session.wallet?.appliedMinor ?? 0))}
            billingCountry={addresses.find((a) => a.id === selectedAddressId)?.country ?? null}
            stripeCardRef={stripeCardRef}
            stripeReady={stripeReady}
            onStripeReadyChange={setStripeReady}
            savedCards={savedCards}
            savedCardLimit={savedCardLimit}
            selectedSavedCardId={selectedSavedCardId}
            onSelectSavedCard={(cardId) => {
              resetIdempotencyKey();
              setSelectedSavedCardId(cardId);
              setPaymentError(null);
            }}
            saveCard={saveCard}
            onSaveCardChange={setSaveCard}
            isOpen={activeStep === 'payment'}
            isCompleted={completedSteps.payment}
            onOpen={() => setActiveStep('payment')}
            onSelectMethod={(method) => {
              resetIdempotencyKey();
              setPaymentMethod(method);
              setPaymentError(null);
            }}
            onContinue={() => void handleEnterReviewStep()}
            errorMessage={paymentError}
            cod={session.cod}
            groups={session.groups}
            currency={session.currency}
            locale={locale}
            walletCoversAll={walletCoversAll}
          />

          {/* Step 4: Review & Place Order */}
          <StepReviewPlace
            session={session}
            locale={locale}
            isCod={paymentMethod === 'cod'}
            isOpen={activeStep === 'review'}
            onOpen={() => setActiveStep('review')}
            onPlaceOrder={() => void handlePlaceOrder()}
            isPlacing={isPlacing}
            holdRemainingSeconds={holdRemainingSeconds}
            holdExpired={holdExpired}
            isHoldLive={Boolean(holdExpiresAt && !holdExpired)}
            canPlace={canPlace}
            isOffline={isOffline}
            onRehold={() => void handleHoldStock(session.id)}
            isHolding={isHolding}
            holdFailed={holdFailed}
            stockUnavailableMap={stockUnavailableMap}
            isStockUnavailable={isStockUnavailable}
          />
        </div>

        {/* Right Sticky Order Summary */}
        <div className="lg:col-span-4">
          <CheckoutOrderSummary
            session={session}
            locale={locale}
            activeStep={activeStep}
            canContinueStep={
              activeStep === 'shipping'
                ? Boolean(selectedAddressId)
                : activeStep === 'payment' &&
                    session.paymentProvider === 'stripe' &&
                    paymentMethod !== 'cod' &&
                    !walletCoversAll
                  ? stripeReady
                  : true
            }
            onContinueStep={handleContinueCurrentStep}
            isPlacing={isPlacing}
            holdRemainingSeconds={holdRemainingSeconds}
            holdExpired={holdExpired}
            isHoldLive={Boolean(holdExpiresAt && !holdExpired)}
            canPlace={canPlace}
            isOffline={isOffline}
            onPlaceOrder={() => void handlePlaceOrder()}
            onRehold={() => void handleHoldStock(session.id)}
            isHolding={isHolding}
            holdFailed={holdFailed}
            isStockUnavailable={isStockUnavailable}
            onApplyCoupon={handleApplyCoupon}
            onRemoveCoupon={handleRemoveCoupon}
            couponBusy={couponBusy}
            couponError={couponError}
            onSetPoints={handleSetPoints}
            pointsBusy={pointsBusy}
            pointsError={pointsError}
            onSetWallet={handleSetWallet}
            walletBusy={walletBusy}
            walletError={walletError}
            onRetryTax={() => void handleRetryTax()}
            isRetryingTax={isRetryingTax}
          />
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar (<1024px) */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card/95 backdrop-blur-md px-4 py-3 shadow-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-4 max-w-lg mx-auto">
          <div>
            <span className="text-caption text-muted-foreground">{t('summary.total')}</span>
            <p className="text-lg font-extrabold text-foreground tracking-tight">
              {formatMoney(session.grandTotalMinor, session.currency, locale)}
            </p>
          </div>

          <div className="flex-1 max-w-[200px]">
            {activeStep === 'shipping' && (
              <Button
                type="button"
                onClick={() => {
                  if (selectedAddressId) {
                    goPastAddress(session);
                  } else {
                    notify.error(tErrors('selectShippingAddress'));
                  }
                }}
                disabled={!selectedAddressId}
                className="w-full h-11 min-h-[44px] font-semibold text-body-sm shadow-1"
              >
                {t('steps.shipping.continue')}
              </Button>
            )}

            {activeStep === 'delivery' && (
              <Button
                type="button"
                onClick={() => {
                  setCompletedSteps((prev) => ({ ...prev, delivery: true }));
                  setActiveStep('payment');
                }}
                disabled={!served || isOffline}
                className="w-full h-11 min-h-[44px] font-semibold text-body-sm shadow-1"
              >
                {t('steps.delivery.continueToPayment')}
              </Button>
            )}

            {activeStep === 'payment' && (
              <Button
                type="button"
                onClick={() => void handleEnterReviewStep()}
                disabled={isOffline}
                className="w-full h-11 min-h-[44px] font-semibold text-body-sm shadow-1"
              >
                {t('steps.payment.continueToReview')}
              </Button>
            )}

            {activeStep === 'review' && (
              <MotionButton
                type="button"
                onClick={() => void handlePlaceOrder()}
                disabled={!canPlace || isPlacing || holdExpired || holdFailed || isOffline}
                loading={isPlacing}
                className="w-full h-11 min-h-[44px] font-semibold text-body-sm shadow-1"
              >
                {isPlacing ? t('steps.review.placing') : t('steps.review.placeOrder')}
              </MotionButton>
            )}
          </div>
        </div>
      </div>
    </FadeIn>
  );
}
