import { z } from 'zod';
import {
  deliveryAttemptReasonSchema,
  formatMoney,
  goesBack,
  type DeliveryAttemptReason,
  type NotificationPayload,
} from '@shopnetic/contracts';
import { RETURN_LABEL_KEEP_DAYS } from '@shopnetic/payments';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';
import { CAPTURE_MAX_TRIES } from '@shopnetic/payments';
import {
  CARRIER_CHARGE_LINE,
  CARRIER_ON_ITS_WAY,
  CARRIER_TRACKING_LINE,
  cancelMoney,
  type NoticeLinks,
  type NoticeParcel,
  type NoticeReader,
} from './order-notices.js';
import { dealLabel } from './deal-label.js';

const subOrderPayload = z.object({
  orderId: z.string().uuid().optional(),
  subOrderId: z.string().uuid(),
  /** plan/50 SH2: the box, on events of one box. */
  parcelId: z.string().uuid().optional(),
});
const orderPayload = z.object({
  orderId: z.string().uuid(),
  /** plan/55 FR-T13: sellers hear of it on `order.hold_released`. */
  onHold: z.boolean().optional(),
  /** FR-T30: the hold began later, the sellers had their notice. */
  sellersKnow: z.boolean().optional(),
});
const attemptPayload = subOrderPayload.extend({
  attemptNo: z.number().int(),
  reason: deliveryAttemptReasonSchema,
});
const captureFailedPayload = subOrderPayload.extend({ tryNo: z.number().int() });
const refundedPayload = subOrderPayload.extend({
  amountMinor: z.number().int(),
  refundId: z.string().uuid().optional(),
  /** plan/47 RT3: set on return refunds; the buyer gets `buyer.return_refunded` instead. */
  returnId: z.string().uuid().optional(),
  returnNumber: z.string().optional(),
  /** plan/47 RT4: the part that went to the buyer's Shopnetic wallet. */
  walletMinor: z.number().int().nonnegative().optional(),
});
const boxCancelledPayload = subOrderPayload.extend({ reason: z.string().optional() });
const returningPayload = subOrderPayload.extend({ sentBackReason: z.string().optional() });
const shipByReminderPayload = subOrderPayload.extend({
  kind: z.enum(['tomorrow', 'today']),
  /** Set when one message stands for several parcels of the seller (RV-138). */
  dueCount: z.number().int().min(2).optional(),
  orderNumbers: z.array(z.string()).optional(),
});
const holdExpiringPayload = subOrderPayload.extend({
  target: z.enum(['seller', 'admin']),
});
const returnRequestedPayload = subOrderPayload.extend({
  returnId: z.string().uuid(),
  returnNumber: z.string().min(1),
  reasonSummary: z.string().optional(),
  /** plan/50 SH6: a carrier return; its texts never mention a driver or a code. */
  byCarrier: z.boolean().optional(),
});

const ATTEMPT_REASON: Record<DeliveryAttemptReason, string> = {
  nobody_home: 'nobody was home',
  wrong_address: 'the address could not be found',
  refused: 'the parcel was refused',
  unsafe: 'it was not safe to deliver',
  damaged: 'the parcel was damaged',
  other: 'of a problem at the address',
};

/** One of several boxes: the others still come. */
const BOX_REFUND_TEXT = 'We refund the items in this box and their tax.';

const SELLER_CANCEL_REASON: Record<string, string> = {
  changed_mind: 'The buyer changed their mind.',
  buyer_request: 'The buyer asked to cancel it.',
  wrong_price: 'The price was wrong.',
  cannot_fulfil: 'The order could not be sent.',
  out_of_stock: 'The item is out of stock.',
  damaged: 'The item was damaged.',
  late: 'The order was late.',
  hold_expired: 'The payment hold ran out.',
  capture_failed: 'The payment failed.',
};

function itemLines(p: NoticeParcel): string {
  // Like the money lines below, the box rides inside {{itemsText}}, so no template changes.
  const box = p.box ? [`Box ${p.box.no} of ${p.box.count}:`] : [];
  return [...box, ...p.items.map((i) => `- ${i.qty}x ${i.title}`)].join('\n');
}

function dateText(date: Date): string {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

/** A deadline to the minute, e.g. "Dec 23, 2026, 11:38 AM UTC"; empty when there is none. */
function deadlineText(iso: string | null | undefined): string {
  if (!iso) return '';
  const text = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(iso));
  // Some ICU versions put a narrow no-break space before AM/PM.
  return `${text.replace(/\u202f/g, ' ')} UTC`;
}

function body(...parts: (string | null)[]): string {
  return `${parts.filter((p) => p !== null).join('\n\n')}\n`;
}

const DISPATCH_ORDER_EVENTS = new Set<string>([
  DomainEvent.ORDER_PLACED,
  DomainEvent.ORDER_HOLD_RELEASED,
  DomainEvent.SUBORDER_CONFIRMED,
  DomainEvent.SUBORDER_PICKED_UP,
  DomainEvent.SUBORDER_ATTEMPT_FAILED,
  DomainEvent.SUBORDER_RETURNING,
  DomainEvent.SUBORDER_CARRIER_NO_SCAN,
  DomainEvent.SUBORDER_CARRIER_PROBLEM,
  DomainEvent.SUBORDER_DELIVERED,
  DomainEvent.SUBORDER_CANCELLED,
  DomainEvent.SUBORDER_BOX_CANCELLED,
  DomainEvent.SUBORDER_BOX_SPLIT,
  DomainEvent.PAYMENT_REFUNDED,
  DomainEvent.PAYMENT_REFUND_FAILED,
  DomainEvent.PAYMENT_CAPTURE_FAILED,
  DomainEvent.DIGITAL_RELEASED,
  DomainEvent.SUBORDER_SHIP_BY_REMINDER,
  DomainEvent.PAYMENT_HOLD_EXPIRING,
  DomainEvent.DISPUTE_OPENED,
  DomainEvent.RETURN_REQUESTED,
  DomainEvent.RETURN_PICKUP_FAILED,
  DomainEvent.RETURN_PICKED_UP,
  DomainEvent.RETURN_RECEIVED,
  DomainEvent.RETURN_INSPECT_REMINDER,
  DomainEvent.RETURN_INSPECTED,
  DomainEvent.RETURN_REPLACEMENT_SENT,
  DomainEvent.RETURN_SENDING_BACK,
  DomainEvent.RETURN_CANCELLED,
  DomainEvent.RETURN_LABEL_READY,
  DomainEvent.RETURN_LABEL_REMINDER,
  DomainEvent.RETURN_SEND_BACK_NO_SCAN,
  DomainEvent.RETURN_ESCALATED,
  DomainEvent.RETURN_ESCALATION_DECIDED,
]);

export function isOrderDispatchEvent(eventType: string): boolean {
  return DISPATCH_ORDER_EVENTS.has(eventType);
}

/**
 * Where a refund went (plan/47 RT4, RT-P5): the card, the Shopnetic wallet or both. Wallet and
 * split refunds use their own template cases (`.wallet`, `.split`).
 */
export function refundDestination(
  amountMinor: number,
  walletMinor: number,
  currency: string,
): {
  caseSuffix: '' | '.wallet' | '.split';
  text: string;
  cardWait: string;
  vars: Record<string, string>;
} {
  const wallet = Math.min(Math.max(walletMinor, 0), amountMinor);
  const card = amountMinor - wallet;
  const wait = ' Your bank may need a few days to show it.';
  if (wallet === 0) return { caseSuffix: '', text: 'to your card', cardWait: wait, vars: {} };
  const walletFormatted = formatMoney(wallet, currency, 'en');
  if (card === 0) {
    return {
      caseSuffix: '.wallet',
      text: 'to your Shopnetic wallet',
      cardWait: ' You can use it at checkout or cash it out.',
      vars: { walletFormatted },
    };
  }
  const cardFormatted = formatMoney(card, currency, 'en');
  return {
    caseSuffix: '.split',
    text: `(${cardFormatted} to your card and ${walletFormatted} to your Shopnetic wallet)`,
    cardWait: wait,
    vars: { walletFormatted, cardFormatted },
  };
}

/**
 * plan/51 DG-T21: the buyer's items are ready (no key or link in the mail, DG-T13); the seller sold
 * them. Both open the order.
 */
function digitalReleasedJobs(
  eventId: string,
  p: NoticeParcel,
  inApp: NotificationPayload,
  itemsText: string,
  buyerLink: string,
  sellerLink: string,
  correlationId: string | undefined,
): NotificationDispatchJob[] {
  const out: NotificationDispatchJob[] = [];
  if (p.buyerAccountId) {
    out.push(
      makeJob(
        eventId,
        'buyer.digital_ready',
        p.buyerAccountId,
        {
          ...inApp,
          itemsText,
          buyerLink,
          url: `/en/account/orders/${encodeURIComponent(p.orderNumber)}`,
          _inAppPayload: inApp,
          _fallbackSubject: `Order ${p.orderNumber}: your digital items are ready`,
          _fallbackText: body(
            `Your digital items from ${p.sellerName} are ready. Download your files or show your key on your order page, or in My downloads.`,
            itemsText,
            'Once you download a file or show a key, it can no longer be returned.',
            buyerLink,
          ),
        },
        correlationId,
      ),
    );
  }
  if (p.sellerAccountId) {
    const earns =
      p.sellerEarnsMinor != null
        ? `You earn: ${formatMoney(p.sellerEarnsMinor, p.currency)}`
        : null;
    out.push(
      makeJob(
        eventId,
        'seller.digital_sold',
        p.sellerAccountId,
        {
          ...inApp,
          itemsText,
          earnsText: earns ?? '',
          sellerLink,
          url: `/en/orders/${p.subOrderId}`,
          _inAppPayload: inApp,
          _fallbackSubject: `Sold: order ${p.orderNumber}`,
          _fallbackText: body(
            'You sold digital items. The buyer was charged and can download them now. You have nothing to send.',
            itemsText,
            earns,
            sellerLink,
          ),
        },
        correlationId,
      ),
    );
  }
  return out;
}

/** plan/55 FR-P8: one short email per order when the payment check is done. */
function checkDoneJob(
  eventId: string,
  orderId: string,
  p: NoticeParcel,
  buyerAccountId: string,
  links: NoticeLinks,
  correlationId: string | undefined,
): NotificationDispatchJob {
  const buyerLink = `See your order: ${links.buyerOrder(p.orderNumber)}`;
  const inApp: NotificationPayload = { orderId, orderNumber: p.orderNumber };
  return makeJob(
    eventId,
    'buyer.order_confirmed.check_done',
    buyerAccountId,
    {
      ...inApp,
      buyerLink,
      // The bell text says that the seller confirmed it; that comes later.
      _skipInApp: true,
      _inAppPayload: inApp,
      _fallbackSubject: `Order ${p.orderNumber} is confirmed`,
      _fallbackText: body(
        'Thank you for waiting. We have finished checking your order and it goes on as normal.',
        buyerLink,
      ),
    },
    correlationId,
  );
}

/** plan/55 FR-P8: says that it could not be confirmed, never why. */
function checkCancelledJob(
  eventId: string,
  p: NoticeParcel,
  buyerAccountId: string,
  inApp: NotificationPayload,
  itemsText: string,
  buyerLink: string,
  correlationId: string | undefined,
): NotificationDispatchJob {
  const money = cancelMoney(p);
  return makeJob(
    eventId,
    'buyer.order_cancelled.payment_check',
    buyerAccountId,
    {
      ...inApp,
      itemsText,
      moneyText: money.text,
      buyerLink,
      _inAppPayload: inApp,
      _fallbackSubject: `Order ${p.orderNumber} could not be confirmed`,
      _fallbackText: body(
        `We could not confirm your order, so your items from ${p.sellerName} were cancelled.`,
        itemsText,
        money.text,
        buyerLink,
      ),
    },
    correlationId,
  );
}

function makeJob(
  eventId: string,
  eventKey: string,
  accountId: string,
  payload: Record<string, unknown>,
  correlationId?: string,
): NotificationDispatchJob {
  return {
    eventId,
    eventKey,
    accountIds: [accountId],
    payload: { locale: 'en', ...payload },
    ...(correlationId ? { correlationId } : {}),
  };
}

/**
 * Turns a committed order domain event into per-recipient `NotificationDispatchJob`s
 * for `QueueName.NOTIFICATION_DISPATCH` (plan/15 section 2, plan/42 section 8).
 * Never includes `deliveryCode`, the return code or staff notes.
 */
export async function buildOrderDispatchJobs(
  job: DomainEventJob,
  reader: NoticeReader,
  links: NoticeLinks,
): Promise<NotificationDispatchJob[]> {
  const correlationId =
    job.headers && typeof job.headers['correlationId'] === 'string'
      ? job.headers['correlationId']
      : undefined;
  const out: NotificationDispatchJob[] = [];

  if (
    job.eventType === DomainEvent.ORDER_PLACED ||
    job.eventType === DomainEvent.ORDER_HOLD_RELEASED
  ) {
    const { orderId, onHold, sellersKnow } = orderPayload.parse(job.payload);
    if (onHold) return out;
    const parcels = await reader.parcelsOfOrder(orderId);
    const [first] = parcels;
    if (job.eventType === DomainEvent.ORDER_HOLD_RELEASED && first?.buyerAccountId) {
      out.push(checkDoneJob(job.id, orderId, first, first.buyerAccountId, links, correlationId));
    }
    if (sellersKnow) return out;
    for (const p of parcels) {
      // One that was cancelled while the order waited is nobody's work.
      if (job.eventType === DomainEvent.ORDER_HOLD_RELEASED && p.cancelledBy !== null) continue;
      // plan/51 DG-T21: a digital part is told when it sells (`seller.digital_sold`).
      if (!p.sellerAccountId || p.digital) continue;
      const shipByDate = p.shipBy ? dateText(p.shipBy) : undefined;
      const caseKey = p.autoAccepted
        ? p.shipBy
          ? 'seller.order_new.auto_accepted'
          : 'seller.order_new.auto_accepted_no_date'
        : p.shipBy
          ? 'seller.order_new.manual'
          : 'seller.order_new.manual_no_date';
      const due = shipByDate ? ` Please pack it by ${shipByDate}.` : '';
      const intro = p.autoAccepted
        ? `You have a new order. It was accepted automatically.${due}`
        : `You have a new order. Please confirm it.${due}`;
      // A seller deal is the seller's own discount; a platform deal is paid by Shopnetic (BG13).
      const dealLines = (p.deals ?? [])
        .filter((d) => d.discountMinor > 0)
        .map(
          (d) =>
            `${d.name} (${dealLabel(d, p.currency)}): -${formatMoney(d.discountMinor, p.currency)}${
              d.ownerType === 'platform' ? ' (paid by Shopnetic)' : ''
            }`,
        );
      const tierLines = (p.spendTiers ?? [])
        .filter((t) => t.discountMinor > 0)
        .map((t) => `${t.name}: -${formatMoney(t.discountMinor, p.currency)}`);
      const discountLine =
        (p.discountMinor ?? 0) > 0
          ? `Discount applied: -${formatMoney(p.discountMinor ?? 0, p.currency)}`
          : null;
      const earnsLine =
        p.sellerEarnsMinor != null
          ? `You earn: ${formatMoney(p.sellerEarnsMinor, p.currency)}`
          : null;
      // The money lines ride inside {{itemsText}} so the seeded and admin-edited templates
      // (intro, itemsText, sellerLink) show them without a template change.
      const moneyLines = [...dealLines, ...tierLines, discountLine, earnsLine].filter(
        (l): l is string => l !== null,
      );
      const itemsText =
        moneyLines.length > 0 ? `${itemLines(p)}\n\n${moneyLines.join('\n')}` : itemLines(p);
      const sellerLink = `Open it: ${links.sellerOrder(p.subOrderId)}`;
      const inApp: NotificationPayload = {
        orderId,
        subOrderId: p.subOrderId,
        orderNumber: p.orderNumber,
        amountMinor: p.totalMinor,
        currency: p.currency,
      };
      out.push(
        makeJob(
          job.id,
          caseKey,
          p.sellerAccountId,
          {
            ...inApp,
            ...(shipByDate ? { shipByDate } : {}),
            itemsText,
            sellerLink,
            url: `/en/orders/${p.subOrderId}`,
            _inAppPayload: inApp,
            _fallbackSubject: `New order ${p.orderNumber}`,
            _fallbackText: body(intro, itemsText, sellerLink),
          },
          correlationId,
        ),
      );
    }
    return out;
  }

  const parsedSub = subOrderPayload.parse(job.payload);
  const p = await reader.parcel(parsedSub.subOrderId, parsedSub.parcelId);
  if (!p) return out;
  const orderId = parsedSub.orderId ?? p.subOrderId;
  const order = p.orderNumber;
  const itemsText = itemLines(p);
  const buyerLink = `See your order: ${links.buyerOrder(order)}`;
  const sellerLink = `Open it: ${links.sellerOrder(p.subOrderId)}`;
  const baseInApp: NotificationPayload = {
    orderId,
    subOrderId: p.subOrderId,
    orderNumber: order,
    sellerName: p.sellerName,
  };

  if (job.eventType === DomainEvent.SUBORDER_CANCELLED && p.cancelReason === 'fraud_check') {
    // The seller was never told of this order (FR-T13).
    if (!p.buyerAccountId) return out;
    const inApp: NotificationPayload = { ...baseInApp, reason: p.cancelReason };
    return [
      checkCancelledJob(job.id, p, p.buyerAccountId, inApp, itemsText, buyerLink, correlationId),
    ];
  }

  // plan/51 DG-T21: a digital part is paid right after placement. A declined charge is told once,
  // by its cancel; the seller hears of the part only when it sells.
  if (p.digital) {
    if (job.eventType === DomainEvent.DIGITAL_RELEASED) {
      out.push(
        ...digitalReleasedJobs(
          job.id,
          p,
          baseInApp,
          itemsText,
          buyerLink,
          sellerLink,
          correlationId,
        ),
      );
      return out;
    }
    if (job.eventType === DomainEvent.PAYMENT_CAPTURE_FAILED) return out;
    if (job.eventType === DomainEvent.SUBORDER_CANCELLED) {
      if (p.buyerAccountId && p.cancelledBy !== 'buyer') {
        const inApp: NotificationPayload = {
          ...baseInApp,
          ...(p.cancelReason ? { reason: p.cancelReason } : {}),
        };
        const payment = p.cancelReason === 'capture_failed';
        out.push(
          makeJob(
            job.id,
            payment ? 'buyer.order_cancelled.digital_payment' : 'buyer.order_cancelled.digital',
            p.buyerAccountId,
            {
              ...inApp,
              itemsText,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: payment
                ? `Order ${order}: payment not completed`
                : `Order ${order}: digital items from ${p.sellerName} cancelled`,
              _fallbackText: body(
                payment
                  ? `We could not charge your card for your digital items from ${p.sellerName}, so they were cancelled. You were not charged.`
                  : `Your digital items from ${p.sellerName} were cancelled. You were not charged.`,
                itemsText,
                payment ? 'You can buy them again with another card.' : null,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      return out;
    }
  }

  switch (job.eventType) {
    case DomainEvent.SUBORDER_CONFIRMED: {
      if (!p.buyerAccountId) break;
      out.push(
        makeJob(
          job.id,
          !p.isCard
            ? 'buyer.order_confirmed.cod'
            : p.byCarrier
              ? 'buyer.order_confirmed.carrier'
              : 'buyer.order_confirmed.card',
          p.buyerAccountId,
          {
            ...baseInApp,
            itemsText,
            buyerLink,
            _skipInApp: p.autoAccepted,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order} confirmed by ${p.sellerName}`,
            _fallbackText: body(
              `${p.sellerName} confirmed your order and is getting it ready.`,
              itemsText,
              !p.isCard
                ? null
                : p.byCarrier
                  ? CARRIER_CHARGE_LINE
                  : 'Your card is charged when the parcel leaves the seller.',
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_PICKED_UP: {
      if (!p.buyerAccountId) break;
      // plan/47 RT5 (review fix): a replacement parcel is delivered with the buyer's code on any
      // order, and has no invoice. RT4: so is a cash parcel the wallet paid in full (no cash due).
      const walletPaidAll =
        !p.isCard && (p.walletPaidMinor ?? 0) > 0 && (p.walletPaidMinor ?? 0) >= p.totalMinor;
      const needsCode = p.isCard || p.isReplacement === true || walletPaidAll;
      // plan/50 SH-P7: one charge when the first box leaves, so nobody expects a second one.
      const pickedUpItems =
        p.box && p.isCard && p.isReplacement !== true && !p.byCarrier
          ? `${itemsText}\n\nYou pay once for all ${p.box.count} boxes, when the first one leaves. Each box has its own delivery code.`
          : itemsText;
      // plan/50 SH4b: a carrier box has no driver and no delivery code.
      const pickedUpCase = p.byCarrier
        ? 'buyer.parcel_picked_up.carrier'
        : needsCode
          ? 'buyer.parcel_picked_up.card'
          : 'buyer.parcel_picked_up.cod';
      out.push(
        makeJob(
          job.id,
          pickedUpCase,
          p.buyerAccountId,
          {
            ...baseInApp,
            itemsText: pickedUpItems,
            buyerLink,
            url: `/en/account/orders/${encodeURIComponent(order)}`,
            ...(p.isCard && p.isReplacement !== true && p.box?.isCharged !== false
              ? { _attachDocument: { kind: 'invoice', subOrderId: p.subOrderId } }
              : {}),
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order} is on its way`,
            _fallbackText: p.byCarrier
              ? body(
                  CARRIER_ON_ITS_WAY(p.sellerName),
                  pickedUpItems,
                  CARRIER_TRACKING_LINE,
                  buyerLink,
                )
              : body(
                  `Your parcel from ${p.sellerName} is on its way.`,
                  pickedUpItems,
                  needsCode
                    ? 'You will need a delivery code. You find it on your order page. Tell it to our delivery staff when you receive the parcel, and to nobody before that.'
                    : null,
                  buyerLink,
                ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_ATTEMPT_FAILED: {
      if (!p.buyerAccountId) break;
      const { attemptNo, reason } = attemptPayload.parse(job.payload);
      const whyReason = ATTEMPT_REASON[reason];
      const refund = !p.isCard
        ? 'You have nothing to pay.'
        : reason === 'refused'
          ? 'We refund the items and their tax. The shipping fee is not refunded.'
          : p.box
            ? BOX_REFUND_TEXT
            : 'We refund the full amount.';
      const back = goesBack(reason, attemptNo);
      const isBoxBack = back && p.box !== undefined;
      const attemptSubject = isBoxBack
        ? `Order ${order}: one box could not be delivered`
        : back
          ? `Order ${order} could not be delivered`
          : `Order ${order}: delivery attempt failed`;
      const nextStepText = back
        ? `The ${isBoxBack ? 'box' : 'parcel'} goes back to the seller. ${refund}`
        : 'We will try again.';
      const caseKey = !back
        ? 'buyer.attempt_failed.nobody_home_retry'
        : `buyer.attempt_failed.${reason}_${p.box ? 'box' : p.isCard ? 'card' : 'cod'}`;
      const inApp: NotificationPayload = { ...baseInApp, attemptNo, reason };
      out.push(
        makeJob(
          job.id,
          caseKey,
          p.buyerAccountId,
          {
            ...inApp,
            itemsText,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: attemptSubject,
            _fallbackText: body(
              `We could not deliver ${isBoxBack ? 'one box of your order' : 'your parcel'} from ${p.sellerName} because ${whyReason}.`,
              isBoxBack ? itemsText : null,
              nextStepText,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_RETURNING: {
      const sentBack = returningPayload.parse(job.payload).sentBackReason !== undefined;
      if (p.sellerAccountId) {
        const returningReasonText = sentBack
          ? 'Our team stopped the delivery of this parcel. It is coming back to you.'
          : 'This parcel could not be delivered and is coming back to you.';
        out.push(
          makeJob(
            job.id,
            sentBack ? 'seller.parcel_returning.stopped' : 'seller.parcel_returning.undeliverable',
            p.sellerAccountId,
            {
              ...baseInApp,
              itemsText,
              sellerLink,
              _inAppPayload: baseInApp,
              _fallbackSubject: `Order ${order} is coming back`,
              _fallbackText: body(
                returningReasonText,
                itemsText,
                'When you have it, mark it as received back.',
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      if (sentBack && p.buyerAccountId) {
        const refundText = p.box
          ? BOX_REFUND_TEXT
          : p.isCard
            ? 'We refund the full amount.'
            : 'You have nothing to pay.';
        out.push(
          makeJob(
            job.id,
            `buyer.parcel_stopped.${p.box ? 'box' : p.isCard ? 'card' : 'cod'}`,
            p.buyerAccountId,
            {
              ...baseInApp,
              itemsText,
              buyerLink,
              _skipInApp: true,
              _fallbackSubject: `Order ${order}: ${p.box ? 'one box' : 'parcel'} from ${p.sellerName} stopped`,
              _fallbackText: body(
                `We stopped the delivery of ${p.box ? 'one box of your order' : 'your parcel'} from ${p.sellerName}. It goes back to the seller.`,
                itemsText,
                refundText,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.SUBORDER_CARRIER_NO_SCAN: {
      if (!p.sellerAccountId) break;
      out.push(
        makeJob(
          job.id,
          'seller.carrier_no_scan',
          p.sellerAccountId,
          {
            ...baseInApp,
            itemsText,
            sellerLink,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order}: carrier has not scanned your box`,
            _fallbackText: body(
              `The carrier has not scanned your box for order ${order} yet.`,
              itemsText,
              'Hand the box to the carrier or check the tracking.',
              sellerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_CARRIER_PROBLEM: {
      if (!p.sellerAccountId) break;
      out.push(
        makeJob(
          job.id,
          'seller.carrier_problem',
          p.sellerAccountId,
          {
            ...baseInApp,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order}: carrier delivery problem`,
            _fallbackText: `Carrier reported a delivery problem for order ${order}.\n`,
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_DELIVERED: {
      if (!p.buyerAccountId) break;
      out.push(
        makeJob(
          job.id,
          'buyer.parcel_delivered',
          p.buyerAccountId,
          {
            ...baseInApp,
            itemsText,
            buyerLink,
            url: `/en/account/orders/${encodeURIComponent(order)}`,
            ...(!p.isCard
              ? { _attachDocument: { kind: 'invoice', subOrderId: p.subOrderId } }
              : {}),
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order} was delivered`,
            _fallbackText: body(
              `Your parcel from ${p.sellerName} was delivered.`,
              itemsText,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_CANCELLED: {
      const inApp: NotificationPayload = {
        ...baseInApp,
        ...(p.cancelReason ? { reason: p.cancelReason } : {}),
      };
      if (p.buyerAccountId) {
        const cancelIntro =
          p.cancelledBy === 'buyer'
            ? `You cancelled your parcel from ${p.sellerName}.`
            : `Your parcel from ${p.sellerName} was cancelled.`;
        const money = cancelMoney(p);
        const moneyText = money.text;
        const who =
          p.cancelledBy === 'buyer'
            ? 'by_buyer'
            : p.cancelledBy === 'seller'
              ? 'by_seller'
              : 'by_support';
        const pm = p.isCard ? 'card' : 'cash';
        out.push(
          makeJob(
            job.id,
            `buyer.order_cancelled.${who}_${pm}${money.caseSuffix}`,
            p.buyerAccountId,
            {
              ...inApp,
              ...money.vars,
              itemsText,
              buyerLink,
              _skipInApp: p.cancelledBy === 'buyer',
              _inAppPayload: inApp,
              _fallbackSubject: `Order ${order}: parcel from ${p.sellerName} cancelled`,
              _fallbackText: body(cancelIntro, itemsText, moneyText, buyerLink),
            },
            correlationId,
          ),
        );
      }
      if (p.sellerAccountId && p.cancelledBy !== 'seller' && !p.isHeld) {
        const cancelIntro =
          p.cancelledBy === 'buyer'
            ? 'The buyer cancelled this order. Please do not send it.'
            : 'This order was cancelled. Please do not send it.';
        const reasonText = p.cancelReason ? SELLER_CANCEL_REASON[p.cancelReason] : undefined;
        const noRestock = p.cancelReason === 'out_of_stock' || p.cancelReason === 'damaged';
        const who = p.cancelledBy === 'buyer' ? 'by_buyer' : 'by_support';
        const reasonKey = reasonText && p.cancelReason ? `_${p.cancelReason}` : '';
        out.push(
          makeJob(
            job.id,
            `seller.order_cancelled.${who}${reasonKey}`,
            p.sellerAccountId,
            {
              ...inApp,
              itemsText,
              sellerLink,
              url: `/en/orders/${p.subOrderId}`,
              _inAppPayload: inApp,
              _fallbackSubject: `Order ${order} was cancelled`,
              _fallbackText: body(
                cancelIntro,
                reasonText ?? null,
                itemsText,
                noRestock ? null : 'The items are back in your stock.',
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.SUBORDER_BOX_CANCELLED: {
      const { reason } = boxCancelledPayload.parse(job.payload);
      const by = p.box?.cancelledBy ?? null;
      const inApp: NotificationPayload = { ...baseInApp, ...(reason ? { reason } : {}) };
      if (p.buyerAccountId) {
        const who = by === 'buyer' || by === 'seller' ? `by_${by}` : 'by_support';
        out.push(
          makeJob(
            job.id,
            `buyer.order_cancelled.box_${who}`,
            p.buyerAccountId,
            {
              ...inApp,
              itemsText,
              buyerLink,
              // The bell text is about the whole order.
              _skipInApp: true,
              _inAppPayload: inApp,
              _fallbackSubject: `Order ${order}: one box cancelled`,
              _fallbackText: body(
                by === 'buyer'
                  ? `You cancelled one box of your order from ${p.sellerName}.`
                  : `One box of your order from ${p.sellerName} was cancelled.`,
                itemsText,
                `${BOX_REFUND_TEXT} The rest of your order is not changed.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      if (p.sellerAccountId && by !== 'seller') {
        const who = by === 'buyer' ? 'by_buyer' : by === 'system' ? 'by_system' : 'by_support';
        out.push(
          makeJob(
            job.id,
            `seller.order_cancelled.box_${who}`,
            p.sellerAccountId,
            {
              ...inApp,
              itemsText,
              sellerLink,
              url: `/en/orders/${p.subOrderId}`,
              _skipInApp: true,
              _inAppPayload: inApp,
              _fallbackSubject: `Order ${order}: one box cancelled`,
              _fallbackText: body(
                by === 'buyer'
                  ? 'The buyer cancelled one box of this order. Please do not send it.'
                  : by === 'system'
                    ? 'One box of this order was not packed in time, so it was cancelled. Please do not send it.'
                    : 'One box of this order was cancelled. Please do not send it.',
                itemsText,
                'The buyer gets a refund for these items. The rest of the order is not changed.',
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.SUBORDER_BOX_SPLIT: {
      if (!p.buyerAccountId) break;
      const shipByDate = p.shipBy ? dateText(p.shipBy) : '';
      out.push(
        makeJob(
          job.id,
          'buyer.order_confirmed.box_later',
          p.buyerAccountId,
          {
            ...baseInApp,
            shipByDate,
            itemsText,
            buyerLink,
            _skipInApp: true,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Order ${order}: some items come later`,
            _fallbackText: body(
              `${p.sellerName} sends some items of your order in another box. They leave the seller by ${shipByDate}.`,
              itemsText,
              'You do not pay more for delivery.',
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_REFUNDED: {
      if (!p.buyerAccountId) break;
      const parsedRefund = refundedPayload.parse(job.payload);
      const { amountMinor, refundId: eventRefundId } = parsedRefund;
      const refundId = eventRefundId ?? p.latestRefundId ?? undefined;
      const amountFormatted = formatMoney(amountMinor, p.currency, 'en');
      const refundTo = refundDestination(amountMinor, parsedRefund.walletMinor ?? 0, p.currency);
      if (parsedRefund.returnId && parsedRefund.returnNumber) {
        const { returnId, returnNumber } = parsedRefund;
        const inApp: NotificationPayload = {
          ...baseInApp,
          returnId,
          returnNumber,
          amountMinor,
          currency: p.currency,
        };
        out.push(
          makeJob(
            job.id,
            `buyer.return_refunded${refundTo.caseSuffix}`,
            p.buyerAccountId,
            {
              ...inApp,
              amountFormatted,
              ...refundTo.vars,
              buyerLink,
              ...(refundId
                ? { _attachDocument: { kind: 'credit_note', subOrderId: p.subOrderId, refundId } }
                : {}),
              _inAppPayload: inApp,
              _fallbackSubject: `Refund for return ${returnNumber}`,
              _fallbackText: body(
                `We refunded ${amountFormatted} ${refundTo.text} for return ${returnNumber} (order ${order}).${refundTo.cardWait} The credit note is attached.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
        break;
      }
      const inApp: NotificationPayload = { ...baseInApp, amountMinor, currency: p.currency };
      out.push(
        makeJob(
          job.id,
          // plan/51 DG4: a card refund of digital items names them, not a parcel.
          p.digital && refundTo.caseSuffix === ''
            ? 'buyer.payment_refunded.digital'
            : `buyer.payment_refunded${refundTo.caseSuffix}`,
          p.buyerAccountId,
          {
            ...inApp,
            amountFormatted,
            ...refundTo.vars,
            buyerLink,
            url: `/en/account/orders/${encodeURIComponent(order)}`,
            ...(refundId
              ? {
                  _attachDocument: {
                    kind: 'credit_note',
                    subOrderId: p.subOrderId,
                    refundId,
                  },
                }
              : {}),
            _inAppPayload: inApp,
            _fallbackSubject: `Refund for order ${order}`,
            _fallbackText: body(
              `We refunded ${amountFormatted} ${refundTo.text} for your ${p.digital ? 'digital items' : 'parcel'} from ${p.sellerName}.${refundTo.cardWait}`,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_REFUND_FAILED: {
      if (!p.buyerAccountId) break;
      out.push(
        makeJob(
          job.id,
          'buyer.payment_refund_failed',
          p.buyerAccountId,
          {
            ...baseInApp,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Refund failed for order ${order}`,
            _fallbackText: `Refund failed for order ${order}.`,
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_CAPTURE_FAILED: {
      const { tryNo } = captureFailedPayload.parse(job.payload);
      const final = tryNo >= CAPTURE_MAX_TRIES;
      if (tryNo !== 1 && !final) break;
      const amountFormatted = formatMoney(p.totalMinor, p.currency, 'en');
      const inApp: NotificationPayload = { ...baseInApp, tryNo, isLastTry: final };
      if (p.buyerAccountId) {
        const nextText = final
          ? 'You can cancel this parcel on your order page.'
          : 'We may try again. You can also cancel this parcel on your order page.';
        out.push(
          makeJob(
            job.id,
            final ? 'buyer.payment_declined.final' : 'buyer.payment_declined.retry',
            p.buyerAccountId,
            {
              ...inApp,
              amountFormatted,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Payment problem with order ${order}`,
              _fallbackText: body(
                `We could not charge ${amountFormatted} to your card for your parcel from ${p.sellerName}. You were not charged and the parcel was not sent.`,
                nextText,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      if (p.sellerAccountId) {
        const declinedIntro = final
          ? "The buyer's payment was declined for the last time. The parcel will not be picked up. Please cancel the order."
          : "The buyer's payment was declined at pickup, so the parcel stays with you. We may try again.";
        out.push(
          makeJob(
            job.id,
            final ? 'seller.payment_declined.final' : 'seller.payment_declined.retry',
            p.sellerAccountId,
            {
              ...inApp,
              sellerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Payment declined for order ${order}`,
              _fallbackText: body(declinedIntro, sellerLink),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_REQUESTED: {
      const { returnId, returnNumber, reasonSummary, byCarrier } = returnRequestedPayload.parse(
        job.payload,
      );
      if (p.buyerAccountId) {
        const inApp = { ...baseInApp, returnId, returnNumber };
        out.push(
          makeJob(
            job.id,
            byCarrier ? 'buyer.return_approved.carrier' : 'buyer.return_approved',
            p.buyerAccountId,
            {
              ...inApp,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${returnNumber} approved`,
              _fallbackText: body(
                `Your return request ${returnNumber} for order ${order} has been approved.`,
                byCarrier
                  ? 'A carrier takes it back to the seller. We email you the return label when it is ready: print it, stick it on the box and drop the box off with the carrier.'
                  : 'Your 6-digit return code is on the return page. Give it to our delivery staff when they pick up your item.',
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      if (p.sellerAccountId) {
        const inApp = { ...baseInApp, returnId, returnNumber };
        out.push(
          makeJob(
            job.id,
            'seller.return_coming',
            p.sellerAccountId,
            {
              ...inApp,
              reasonSummary: reasonSummary ?? 'Return requested',
              itemsText,
              sellerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${returnNumber} coming for order ${order}`,
              _fallbackText: body(
                `A return (${returnNumber}) was requested for order ${order}.`,
                reasonSummary ? `Reason: ${reasonSummary}` : null,
                itemsText,
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_PICKED_UP: {
      const { returnId, returnNumber, byCarrier } = returnRequestedPayload.parse(job.payload);
      if (p.buyerAccountId) {
        const inApp = { ...baseInApp, returnId, returnNumber };
        out.push(
          makeJob(
            job.id,
            byCarrier ? 'buyer.return_picked_up.carrier' : 'buyer.return_picked_up',
            p.buyerAccountId,
            {
              ...inApp,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: byCarrier
                ? `Return ${returnNumber} is on its way`
                : `Return ${returnNumber} picked up`,
              _fallbackText: body(
                byCarrier
                  ? `The carrier has your return ${returnNumber} for order ${order} and is taking it to the seller.`
                  : `Our delivery staff picked up your return ${returnNumber} for order ${order} and are bringing it to the seller.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_PICKUP_FAILED: {
      const parsed = returnRequestedPayload
        .extend({
          reason: z.string().optional(),
          cancelled: z.boolean().optional(),
        })
        .parse(job.payload);
      if (p.buyerAccountId) {
        const inApp = {
          ...baseInApp,
          returnId: parsed.returnId,
          returnNumber: parsed.returnNumber,
        };
        const eventKey = parsed.cancelled
          ? 'buyer.return_pickup_failed.cancelled'
          : 'buyer.return_pickup_failed.retry';
        const reasonText = parsed.reason ?? 'pickup failed';
        out.push(
          makeJob(
            job.id,
            eventKey,
            p.buyerAccountId,
            {
              ...inApp,
              reasonText,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: parsed.cancelled
                ? `Return ${parsed.returnNumber} cancelled after 3 pickup attempts`
                : `Return ${parsed.returnNumber} pickup attempt failed`,
              _fallbackText: body(
                parsed.cancelled
                  ? `Return ${parsed.returnNumber} was cancelled after 3 failed pickup attempts (${reasonText}). You can request a new return if you are still inside the return window.`
                  : `We could not pick up your return ${parsed.returnNumber} (${reasonText}). We will try again.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_RECEIVED: {
      const parsed = returnRequestedPayload
        .extend({ sellerDeadlineAt: z.string().datetime().optional() })
        .parse(job.payload);
      if (p.sellerAccountId) {
        const inApp = {
          ...baseInApp,
          returnId: parsed.returnId,
          returnNumber: parsed.returnNumber,
        };
        const deadlineAt = deadlineText(parsed.sellerDeadlineAt);
        out.push(
          makeJob(
            job.id,
            'seller.return_arrived',
            p.sellerAccountId,
            {
              ...inApp,
              deadlineAt,
              sellerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${parsed.returnNumber} delivered to you for inspection`,
              _fallbackText: body(
                `Return ${parsed.returnNumber} for order ${order} has been handed over to you. Please inspect it by ${deadlineAt}, otherwise it will be accepted automatically.`,
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_INSPECT_REMINDER: {
      const parsed = returnRequestedPayload
        .extend({ sellerDeadlineAt: z.string().datetime().nullable().optional() })
        .parse(job.payload);
      if (p.sellerAccountId) {
        const inApp = {
          ...baseInApp,
          returnId: parsed.returnId,
          returnNumber: parsed.returnNumber,
        };
        const deadlineAt = deadlineText(parsed.sellerDeadlineAt);
        out.push(
          makeJob(
            job.id,
            'seller.return_inspect_reminder',
            p.sellerAccountId,
            {
              ...inApp,
              deadlineAt,
              sellerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Reminder: inspect return ${parsed.returnNumber} within 24 hours`,
              _fallbackText: body(
                `Return ${parsed.returnNumber} for order ${order} will be accepted automatically at ${deadlineAt} if not inspected.`,
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.RETURN_INSPECTED: {
      const parsed = returnRequestedPayload
        .extend({
          outcome: z.enum(['accepted', 'partly_rejected', 'rejected']),
          resolution: z.enum(['refund', 'replace']).optional(),
          escalationDeadlineAt: z.string().datetime().nullable().optional(),
        })
        .parse(job.payload);
      // plan/47 RT5: an accepted replacement is told by `buyer.replacement_sent` (or its
      // out-of-stock case); "your refund will follow" would be wrong.
      const replaceAccepted = parsed.outcome === 'accepted' && parsed.resolution === 'replace';
      if (p.buyerAccountId && !replaceAccepted) {
        const inApp = {
          ...baseInApp,
          returnId: parsed.returnId,
          returnNumber: parsed.returnNumber,
        };
        const eventKey = `buyer.return_inspected.${parsed.outcome}`;
        const summary =
          parsed.outcome === 'accepted'
            ? `Your return ${parsed.returnNumber} for order ${order} was accepted. Your refund will follow shortly.`
            : parsed.outcome === 'partly_rejected'
              ? `Some items in return ${parsed.returnNumber} were accepted (your refund will follow) and some were rejected.`
              : `Your return ${parsed.returnNumber} for order ${order} was rejected after inspection.`;
        // RT5 (RT-T18): the last day to ask Shopnetic to review, on the return page.
        // The templates bring their own sentence, so they get the date alone.
        const escalationDeadline = deadlineText(parsed.escalationDeadlineAt);
        const reviewHint = escalationDeadline
          ? `You can ask Shopnetic to review the rejected items on the return page until ${escalationDeadline}.`
          : null;
        out.push(
          makeJob(
            job.id,
            eventKey,
            p.buyerAccountId,
            {
              ...inApp,
              buyerLink,
              _inAppPayload: inApp,
              escalationDeadline,
              _fallbackSubject: `Return ${parsed.returnNumber} ${parsed.outcome.replace('_', ' ')}`,
              _fallbackText: body(summary, reviewHint, buyerLink),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    // plan/47 RT5 (RT-T18): replacement parcel made, or out of stock and refunded instead.
    case DomainEvent.RETURN_REPLACEMENT_SENT: {
      const parsed = returnRequestedPayload
        .extend({
          unavailable: z.boolean().optional(),
          failed: z.boolean().optional(),
          failReason: z.enum(['cancelled', 'not_delivered']).optional(),
        })
        .parse(job.payload);
      if (!p.buyerAccountId) break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      const unavailable = parsed.unavailable === true;
      // Review fix: the replacement parcel was cancelled or not delivered; refunded instead.
      if (parsed.failed === true) {
        // A cancelled replacement never left; the older payloads without a reason read as not delivered.
        const cancelled = parsed.failReason === 'cancelled';
        out.push(
          makeJob(
            job.id,
            cancelled ? 'buyer.replacement_sent.cancelled' : 'buyer.replacement_sent.failed',
            p.buyerAccountId,
            {
              ...inApp,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${parsed.returnNumber}: refund instead of a replacement`,
              _fallbackText: body(
                cancelled
                  ? `The replacement parcel for return ${parsed.returnNumber} was cancelled, so we refund you instead.`
                  : `The replacement parcel for return ${parsed.returnNumber} could not be delivered, so we refund you instead.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
        break;
      }
      out.push(
        makeJob(
          job.id,
          unavailable ? 'buyer.replacement_sent.unavailable' : 'buyer.replacement_sent',
          p.buyerAccountId,
          {
            ...inApp,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: unavailable
              ? `Return ${parsed.returnNumber}: refund instead of a replacement`
              : `Your replacement for return ${parsed.returnNumber} is on its way`,
            _fallbackText: body(
              unavailable
                ? `The item for return ${parsed.returnNumber} is out of stock now, so we refund you instead of sending a replacement.`
                : `The seller accepted return ${parsed.returnNumber}. A replacement parcel at no charge is being prepared for order ${order}; you will get a delivery code when it is on its way.`,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/47 RT5 (RT-D12): rejected items on their way back (no review asked in 7 days).
    case DomainEvent.RETURN_SENDING_BACK: {
      const parsed = returnRequestedPayload
        .extend({ cause: z.enum(['not_escalated', 'upheld']) })
        .parse(job.payload);
      // Upheld: the decision mail already says the items come back.
      if (!p.buyerAccountId || parsed.cause === 'upheld') break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      out.push(
        makeJob(
          job.id,
          parsed.byCarrier ? 'buyer.return_sending_back.carrier' : 'buyer.return_sending_back',
          p.buyerAccountId,
          {
            ...inApp,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber}: items coming back to you`,
            _fallbackText: body(
              parsed.byCarrier
                ? `The rejected items of return ${parsed.returnNumber} are being sent back to you by carrier at no charge.\nThe tracking is on the return page once the seller has sent them.`
                : `The rejected items of return ${parsed.returnNumber} are being sent back to you at no charge.\nYour 6-digit code will be on the return page when they are on their way. Give it to our delivery staff.`,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/50 SH-T75: the buyer prints it. A send-back label was asked for by the seller itself.
    case DomainEvent.RETURN_LABEL_READY: {
      const parsed = returnRequestedPayload
        .extend({ kind: z.enum(['return', 'send_back']) })
        .parse(job.payload);
      if (!p.buyerAccountId || parsed.kind !== 'return') break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      out.push(
        makeJob(
          job.id,
          'buyer.return_label_ready',
          p.buyerAccountId,
          {
            ...inApp,
            keepDays: RETURN_LABEL_KEEP_DAYS,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber}: your return label is ready`,
            _fallbackText: body(
              `Your return label for return ${parsed.returnNumber} (order ${order}) is ready.`,
              `Open the return page, print the label and stick it on the box. Drop the box off with the carrier within ${RETURN_LABEL_KEEP_DAYS} days.`,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/50 SH-D9: day 10 of an unused label.
    case DomainEvent.RETURN_LABEL_REMINDER: {
      const parsed = returnRequestedPayload
        .extend({ lastDay: z.string().datetime() })
        .parse(job.payload);
      if (!p.buyerAccountId) break;
      const lastDayDate = dateText(new Date(parsed.lastDay));
      const inApp = {
        ...baseInApp,
        returnId: parsed.returnId,
        returnNumber: parsed.returnNumber,
        lastDayDate,
      };
      out.push(
        makeJob(
          job.id,
          'buyer.return_label_reminder',
          p.buyerAccountId,
          {
            ...inApp,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber}: please drop off your box`,
            _fallbackText: body(
              `You have not sent return ${parsed.returnNumber} (order ${order}) yet.`,
              `Please drop the box off with the carrier by ${lastDayDate}. After that day the return is cancelled.`,
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // Only the cancel on day 14 (plan/50 SH-D9); the buyer or staff did the other ones.
    case DomainEvent.RETURN_CANCELLED: {
      const parsed = returnRequestedPayload
        .extend({ reason: z.string().optional() })
        .parse(job.payload);
      if (!p.buyerAccountId || parsed.reason !== 'not_sent') break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      out.push(
        makeJob(
          job.id,
          'buyer.return_not_sent',
          p.buyerAccountId,
          {
            ...inApp,
            keepDays: RETURN_LABEL_KEEP_DAYS,
            buyerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber} cancelled`,
            _fallbackText: body(
              `Return ${parsed.returnNumber} (order ${order}) was cancelled because the box was not sent within ${RETURN_LABEL_KEEP_DAYS} days. Nothing was charged.`,
              'If you still want to return the items, you can ask for a new return while the return window is open.',
              buyerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/50 SH-T80: the seller's send-back label has no scan after 7 days.
    case DomainEvent.RETURN_SEND_BACK_NO_SCAN: {
      const parsed = returnRequestedPayload.parse(job.payload);
      if (!p.sellerAccountId) break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      out.push(
        makeJob(
          job.id,
          'seller.return_send_back_no_scan',
          p.sellerAccountId,
          {
            ...inApp,
            sellerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber}: carrier has not scanned your send-back`,
            _fallbackText: body(
              `The carrier has not scanned the send-back box of return ${parsed.returnNumber} (order ${order}) yet.`,
              'Hand the box to the carrier or check the tracking.',
              sellerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/47 RT5 (RT-D11): the buyer asked Shopnetic to review the seller's rejection.
    case DomainEvent.RETURN_ESCALATED: {
      const parsed = returnRequestedPayload
        .extend({ caseNumber: z.string().min(1) })
        .parse(job.payload);
      if (!p.sellerAccountId) break;
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      out.push(
        makeJob(
          job.id,
          'seller.return_escalated',
          p.sellerAccountId,
          {
            ...inApp,
            caseNumber: parsed.caseNumber,
            sellerLink,
            _inAppPayload: inApp,
            _fallbackSubject: `Return ${parsed.returnNumber} sent to Shopnetic for review`,
            _fallbackText: body(
              `The buyer asked Shopnetic to review your rejection of return ${parsed.returnNumber} (case ${parsed.caseNumber}).`,
              'Our staff decide with your inspection notes and photos; keep the items until then.',
              sellerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    // plan/47 RT5 (RT-P10): staff decided an escalated return.
    case DomainEvent.RETURN_ESCALATION_DECIDED: {
      const parsed = returnRequestedPayload
        .extend({ decision: z.enum(['refund', 'uphold']) })
        .parse(job.payload);
      const inApp = { ...baseInApp, returnId: parsed.returnId, returnNumber: parsed.returnNumber };
      const refund = parsed.decision === 'refund';
      if (p.buyerAccountId) {
        out.push(
          makeJob(
            job.id,
            `buyer.return_escalation_decided.${parsed.decision}`,
            p.buyerAccountId,
            {
              ...inApp,
              buyerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${parsed.returnNumber}: Shopnetic decided`,
              _fallbackText: body(
                refund
                  ? `We reviewed return ${parsed.returnNumber} and decided in your favour. Your refund for the rejected items will follow shortly.`
                  : `We reviewed return ${parsed.returnNumber} and agree with the seller. The rejected items are being sent back to you at no charge; your code will be on the return page.`,
                buyerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      if (p.sellerAccountId) {
        out.push(
          makeJob(
            job.id,
            `seller.return_escalation_decided.${parsed.decision}`,
            p.sellerAccountId,
            {
              ...inApp,
              sellerLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Return ${parsed.returnNumber}: Shopnetic decided`,
              _fallbackText: body(
                refund
                  ? `We reviewed return ${parsed.returnNumber} and refunded the buyer for the items you rejected. The refund and the pickup fee are taken from your balance; keep the items.`
                  : `We reviewed return ${parsed.returnNumber} and agree with your rejection. Our delivery staff will collect the items from you and take them back to the buyer.`,
                sellerLink,
              ),
            },
            correlationId,
          ),
        );
      }
      break;
    }

    case DomainEvent.SUBORDER_SHIP_BY_REMINDER: {
      if (!p.sellerAccountId) break;
      const { kind, dueCount, orderNumbers = [] } = shipByReminderPayload.parse(job.payload);
      if (dueCount !== undefined) {
        const rest = dueCount - orderNumbers.length;
        const ordersText = [
          ...orderNumbers.map((n) => `- ${n}`),
          ...(rest > 0 ? [`and ${rest} more`] : []),
        ].join('\n');
        const ordersLink = `See them: ${links.sellerOrdersToPack()}`;
        const when = kind === 'tomorrow' ? 'by tomorrow' : 'today';
        // No parcel ids: the message is about all of them, and opens the list.
        const inApp: NotificationPayload = { sellerName: p.sellerName, kind, count: dueCount };
        out.push(
          makeJob(
            job.id,
            kind === 'tomorrow'
              ? 'seller.ship_by_reminder.due_many'
              : 'seller.ship_by_reminder.overdue_many',
            p.sellerAccountId,
            {
              ...inApp,
              itemsText: ordersText,
              sellerLink: ordersLink,
              _inAppPayload: inApp,
              _fallbackSubject: `Reminder: pack ${dueCount} orders ${when}`,
              _fallbackText: body(
                `Please pack these ${dueCount} orders and mark them as packed ${when}. New ones need to be confirmed first.`,
                ordersText,
                ordersLink,
              ),
            },
            correlationId,
          ),
        );
        break;
      }
      const reminderSubject =
        kind === 'tomorrow'
          ? `Reminder: pack order ${order} by tomorrow`
          : `Reminder: order ${order} is due today`;
      const reminderIntro =
        kind === 'tomorrow'
          ? 'Please pack this order and mark it as packed by tomorrow.'
          : 'Please pack this order and mark it as packed today.';
      const shipByDate = p.shipBy ? dateText(p.shipBy) : undefined;
      const caseKey =
        kind === 'tomorrow'
          ? p.shipBy
            ? 'seller.ship_by_reminder.due'
            : 'seller.ship_by_reminder.due_no_date'
          : p.shipBy
            ? 'seller.ship_by_reminder.overdue'
            : 'seller.ship_by_reminder.overdue_no_date';
      const inApp: NotificationPayload = { ...baseInApp, kind };
      out.push(
        makeJob(
          job.id,
          caseKey,
          p.sellerAccountId,
          {
            ...inApp,
            ...(shipByDate ? { shipByDate } : {}),
            itemsText,
            sellerLink,
            _inAppPayload: inApp,
            _fallbackSubject: reminderSubject,
            _fallbackText: body(
              reminderIntro,
              shipByDate ? `Ship-by date: ${shipByDate}.` : null,
              itemsText,
              sellerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_HOLD_EXPIRING: {
      const { target } = holdExpiringPayload.parse(job.payload);
      if (target !== 'seller' || !p.sellerAccountId) break;
      out.push(
        makeJob(
          job.id,
          'seller.hold_expiring',
          p.sellerAccountId,
          {
            ...baseInApp,
            itemsText,
            sellerLink,
            _inAppPayload: baseInApp,
            _fallbackSubject: `Action needed: card hold for order ${order} expires in 2 days`,
            _fallbackText: body(
              "The buyer's card hold expires in 2 days. Please pack this order soon so it can be picked up before it is cancelled.",
              itemsText,
              sellerLink,
            ),
          },
          correlationId,
        ),
      );
      break;
    }

    case DomainEvent.DISPUTE_OPENED: {
      if (!p.sellerAccountId) break;
      const caseNumber =
        typeof job.payload?.['caseNumber'] === 'string' ? job.payload['caseNumber'] : '';
      out.push(
        makeJob(
          job.id,
          'seller.dispute_opened',
          p.sellerAccountId,
          {
            ...baseInApp,
            caseNumber,
            url: `/en/orders/${p.subOrderId}`,
            _inAppPayload: baseInApp,
            _fallbackSubject: `A-to-Z dispute ${caseNumber} opened`,
            _fallbackText: `Dispute ${caseNumber} has been opened for order ${order}. Please respond within 72 hours.\n`,
          },
          correlationId,
        ),
      );
      break;
    }
  }

  return out;
}
