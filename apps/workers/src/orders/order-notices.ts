import { z } from 'zod';
import {
  deliveryAttemptReasonSchema,
  formatMoney,
  goesBack,
  type ActorType,
  type DeliveryAttemptReason,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { CAPTURE_MAX_TRIES } from '@shopnetic/payments';
import type { DealLabelInput } from './deal-label.js';

/**
 * Emails of the order steps (plan/42 section 8, OL-5): which event tells whom what. No code of a
 * parcel or delivery is ever in an email. English only, like the order confirmation.
 */
export interface Notice {
  /** Unique per event; makes the message go out once. */
  key: string;
  to: string;
  subject: string;
  text: string;
}

/** plan/50 SH4b: texts of a carrier box; shared with the dispatch fallbacks and the templates. */
export const CARRIER_CHARGE_LINE =
  'A carrier delivers it. Your card is charged when the seller buys the shipping label.';
export const CARRIER_ON_ITS_WAY = (sellerName: string): string =>
  `Your parcel from ${sellerName} is on its way with the carrier.`;
export const CARRIER_TRACKING_LINE = 'The tracking number is on your order page.';

export interface NoticeParcel {
  subOrderId: string;
  orderNumber: string;
  isCard: boolean;
  /** plan/47 RT5: a free replacement parcel; delivered with the buyer's code, never paid. */
  isReplacement?: boolean;
  /**
   * plan/51 DG-T21: a digital part. Nothing to confirm or pack, so the seller is told when it sells
   * (`seller.digital_sold`), not on `order.placed`. Optional for older fixtures.
   */
  digital?: boolean;
  totalMinor: number;
  /** plan/47 RT4: part of `totalMinor` paid from the Shopnetic wallet. Optional for older fixtures. */
  walletPaidMinor?: number;
  discountMinor?: number;
  spendTiers?: { name: string; ownerType: 'platform' | 'seller'; discountMinor: number }[];
  /** C4 deals on this parcel (BG13). */
  deals?: (DealLabelInput & {
    name: string;
    ownerType: 'platform' | 'seller';
    discountMinor: number;
  })[];
  sellerEarnsMinor?: number | null;
  currency: string;
  sellerName: string;
  shipBy: Date | null;
  autoAccepted: boolean;
  /** plan/55: the payment check never let this order go on, so its seller was never told of it. */
  /** Waits since it was placed, so its seller has not heard of it (plan/55 FR-T22, FR-T30). */
  isHeld?: boolean;
  cancelledBy: ActorType | null;
  cancelReason: string | null;
  items: { title: string; qty: number }[];
  /** plan/50 SH2: set when the event is about one of several boxes; `items` are then its items.
   * `isCharged`: this one took the money for all of them, and its notice carries the invoice.
   * `cancelledBy`: only when the box was cancelled by itself (SH3). */
  box?: { no: number; count: number; isCharged: boolean; cancelledBy?: ActorType | null };
  /** plan/50 SH4b: delivered by a carrier: no driver and no delivery code; charged at the label. */
  byCarrier?: boolean;
  /** `null`: the account is gone. */
  buyerEmail: string | null;
  sellerEmail: string | null;
  buyerAccountId?: string | null;
  sellerAccountId?: string | null;
  /** Latest succeeded refund id on this parcel (fallback for older PAYMENT_REFUNDED events, INV-T10a). */
  latestRefundId?: string | null;
}

export interface NoticeReader {
  /** `boxId`: the box the event is about. */
  parcel(subOrderId: string, boxId?: string): Promise<NoticeParcel | null>;
  parcelsOfOrder(orderId: string): Promise<NoticeParcel[]>;
  /** Active staff who may manage orders. */
  orderAdmins(): Promise<{ accountId: string; email: string }[]>;
}

export interface NoticeLinks {
  buyerOrder(orderNumber: string): string;
  sellerOrder(subOrderId: string): string;
  sellerOrdersToPack(): string;
  adminDeliveries(): string;
}

export function noticeLinks(env: {
  APP_WEB_URL: string;
  SELLER_WEB_URL: string;
  ADMIN_WEB_URL: string;
  ADMIN_BASE_PATH: string;
}): NoticeLinks {
  return {
    buyerOrder: (n) => `${env.APP_WEB_URL}/en/account/orders/${encodeURIComponent(n)}`,
    sellerOrder: (id) => `${env.SELLER_WEB_URL}/en/orders/${id}`,
    sellerOrdersToPack: () => `${env.SELLER_WEB_URL}/en/orders?tab=to_pack`,
    adminDeliveries: () => `${env.ADMIN_WEB_URL}/en/${env.ADMIN_BASE_PATH}/deliveries`,
  };
}

const subOrderPayload = z.object({ subOrderId: z.string().uuid() });
const attemptPayload = subOrderPayload.extend({
  attemptNo: z.number().int(),
  reason: deliveryAttemptReasonSchema,
});
const captureFailedPayload = subOrderPayload.extend({ tryNo: z.number().int() });
const refundedPayload = subOrderPayload.extend({ amountMinor: z.number().int() });
/** `sentBackReason`: an admin sent the parcel back after pickup (OL-7a). */
const returningPayload = subOrderPayload.extend({ sentBackReason: z.string().optional() });
const shipByReminderPayload = subOrderPayload.extend({
  kind: z.enum(['tomorrow', 'today']),
});
const holdExpiringPayload = subOrderPayload.extend({
  target: z.enum(['seller', 'admin']),
});
const orderPayload = z.object({
  orderId: z.string().uuid(),
  /** plan/55 FR-T13: sellers hear of it on `order.hold_released`. */
  onHold: z.boolean().optional(),
  /** FR-T30: the hold began later, the sellers had their notice. */
  sellersKnow: z.boolean().optional(),
});

const ATTEMPT_REASON: Record<DeliveryAttemptReason, string> = {
  nobody_home: 'nobody was home',
  wrong_address: 'the address could not be found',
  refused: 'the parcel was refused',
  unsafe: 'it was not safe to deliver',
  damaged: 'the parcel was damaged',
  other: 'of a problem at the address',
};

/** `other` has no text: the reason is in a staff note, which never leaves the admin app. */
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
  return p.items.map((i) => `- ${i.qty}x ${i.title}`).join('\n');
}

function dateText(date: Date): string {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

/** One paragraph per entry. */
function body(...parts: (string | null)[]): string {
  return `${parts.filter((p) => p !== null).join('\n\n')}\n`;
}

/** The emails of one event; empty for events that tell nobody. Throws on an unreadable payload. */
export async function orderNotices(
  job: DomainEventJob,
  reader: NoticeReader,
  links: NoticeLinks,
): Promise<Notice[]> {
  const out: Notice[] = [];
  const toBuyer = (p: NoticeParcel, subject: string, text: string): void => {
    if (p.buyerEmail) out.push({ key: `${job.id}_buyer`, to: p.buyerEmail, subject, text });
  };
  const toSeller = (p: NoticeParcel, subject: string, text: string): void => {
    if (p.sellerEmail) {
      out.push({ key: `${job.id}_seller_${p.subOrderId}`, to: p.sellerEmail, subject, text });
    }
  };
  const buyerLink = (p: NoticeParcel): string =>
    `See your order: ${links.buyerOrder(p.orderNumber)}`;
  const sellerLink = (p: NoticeParcel): string => `Open it: ${links.sellerOrder(p.subOrderId)}`;

  if (
    job.eventType === DomainEvent.ORDER_PLACED ||
    job.eventType === DomainEvent.ORDER_HOLD_RELEASED
  ) {
    const { orderId, onHold, sellersKnow } = orderPayload.parse(job.payload);
    if (onHold || sellersKnow) return out;
    for (const p of await reader.parcelsOfOrder(orderId)) {
      if (p.digital) continue;
      const due = p.shipBy ? ` Please pack it by ${dateText(p.shipBy)}.` : '';
      toSeller(
        p,
        `New order ${p.orderNumber}`,
        body(
          p.autoAccepted
            ? `You have a new order. It was accepted automatically.${due}`
            : `You have a new order. Please confirm it.${due}`,
          itemLines(p),
          (p.discountMinor ?? 0) > 0
            ? `Discount applied: -${formatMoney(p.discountMinor ?? 0, p.currency)}`
            : null,
          p.sellerEarnsMinor != null
            ? `You earn: ${formatMoney(p.sellerEarnsMinor, p.currency)}`
            : null,
          sellerLink(p),
        ),
      );
    }
    return out;
  }

  if (!MAILED.has(job.eventType)) return out;
  const p = await reader.parcel(subOrderPayload.parse(job.payload).subOrderId);
  if (!p) return out;
  const order = p.orderNumber;

  switch (job.eventType) {
    case DomainEvent.SUBORDER_CONFIRMED:
      toBuyer(
        p,
        `Order ${order} confirmed by ${p.sellerName}`,
        body(
          `${p.sellerName} confirmed your order and is getting it ready.`,
          itemLines(p),
          !p.isCard
            ? null
            : p.byCarrier
              ? CARRIER_CHARGE_LINE
              : 'Your card is charged when the parcel leaves the seller.',
          buyerLink(p),
        ),
      );
      break;

    case DomainEvent.SUBORDER_PICKED_UP:
      toBuyer(
        p,
        `Order ${order} is on its way`,
        p.byCarrier
          ? body(
              CARRIER_ON_ITS_WAY(p.sellerName),
              itemLines(p),
              CARRIER_TRACKING_LINE,
              buyerLink(p),
            )
          : body(
              `Your parcel from ${p.sellerName} is on its way.`,
              itemLines(p),
              p.isCard
                ? 'You will need a delivery code. You find it on your order page. Tell it to our delivery staff when you receive the parcel, and to nobody before that.'
                : null,
              buyerLink(p),
            ),
      );
      break;

    case DomainEvent.SUBORDER_ATTEMPT_FAILED: {
      const { attemptNo, reason } = attemptPayload.parse(job.payload);
      const why = `We could not deliver your parcel from ${p.sellerName} because ${ATTEMPT_REASON[reason]}.`;
      const refund = !p.isCard
        ? 'You have nothing to pay.'
        : reason === 'refused'
          ? 'We refund the items and their tax. The shipping fee is not refunded.'
          : 'We refund the full amount.';
      const back = goesBack(reason, attemptNo);
      toBuyer(
        p,
        back ? `Order ${order} could not be delivered` : `Order ${order}: delivery attempt failed`,
        body(
          why,
          back ? `The parcel goes back to the seller. ${refund}` : 'We will try again.',
          buyerLink(p),
        ),
      );
      break;
    }

    case DomainEvent.SUBORDER_RETURNING: {
      const sentBack = returningPayload.parse(job.payload).sentBackReason !== undefined;
      toSeller(
        p,
        `Order ${order} is coming back`,
        body(
          sentBack
            ? 'Our team stopped the delivery of this parcel. It is coming back to you.'
            : 'This parcel could not be delivered and is coming back to you.',
          itemLines(p),
          'When you have it, mark it as received back.',
          sellerLink(p),
        ),
      );
      // A failed attempt already told the buyer.
      if (sentBack) {
        toBuyer(
          p,
          `Order ${order}: parcel from ${p.sellerName} stopped`,
          body(
            `We stopped the delivery of your parcel from ${p.sellerName}. It goes back to the seller.`,
            itemLines(p),
            p.isCard ? 'We refund the full amount.' : 'You have nothing to pay.',
            buyerLink(p),
          ),
        );
      }
      break;
    }

    case DomainEvent.SUBORDER_DELIVERED:
      toBuyer(
        p,
        `Order ${order} was delivered`,
        body(`Your parcel from ${p.sellerName} was delivered.`, itemLines(p), buyerLink(p)),
      );
      break;

    case DomainEvent.SUBORDER_CANCELLED: {
      const money = cancelMoney(p).text;
      toBuyer(
        p,
        `Order ${order}: parcel from ${p.sellerName} cancelled`,
        body(
          p.cancelledBy === 'buyer'
            ? `You cancelled your parcel from ${p.sellerName}.`
            : `Your parcel from ${p.sellerName} was cancelled.`,
          itemLines(p),
          money,
          buyerLink(p),
        ),
      );
      if (p.cancelledBy !== 'seller' && !p.isHeld) {
        const reason = p.cancelReason ? SELLER_CANCEL_REASON[p.cancelReason] : undefined;
        toSeller(
          p,
          `Order ${order} was cancelled`,
          body(
            p.cancelledBy === 'buyer'
              ? 'The buyer cancelled this order. Please do not send it.'
              : 'This order was cancelled. Please do not send it.',
            reason ?? null,
            itemLines(p),
            // Out of stock and damaged units are not put back (plan/42 section 13, 1.4).
            p.cancelReason === 'out_of_stock' || p.cancelReason === 'damaged'
              ? null
              : 'The items are back in your stock.',
            sellerLink(p),
          ),
        );
      }
      break;
    }

    case DomainEvent.PAYMENT_REFUNDED: {
      const { amountMinor } = refundedPayload.parse(job.payload);
      toBuyer(
        p,
        `Refund for order ${order}`,
        body(
          `We refunded ${formatMoney(amountMinor, p.currency, 'en')} to your card for your parcel from ${p.sellerName}. Your bank may need a few days to show it.`,
          buyerLink(p),
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_CAPTURE_FAILED: {
      const { tryNo } = captureFailedPayload.parse(job.payload);
      const final = tryNo >= CAPTURE_MAX_TRIES;
      // The first and the last one; nobody needs the ones in between.
      if (tryNo !== 1 && !final) break;
      const amount = formatMoney(p.totalMinor, p.currency, 'en');
      toBuyer(
        p,
        `Payment problem with order ${order}`,
        body(
          `We could not charge ${amount} to your card for your parcel from ${p.sellerName}. You were not charged and the parcel was not sent.`,
          final
            ? 'You can cancel this parcel on your order page.'
            : 'We may try again. You can also cancel this parcel on your order page.',
          buyerLink(p),
        ),
      );
      toSeller(
        p,
        `Payment declined for order ${order}`,
        body(
          final
            ? "The buyer's payment was declined for the last time. The parcel will not be picked up. Please cancel the order."
            : "The buyer's payment was declined at pickup, so the parcel stays with you. We may try again.",
          sellerLink(p),
        ),
      );
      for (const admin of await reader.orderAdmins()) {
        out.push({
          key: `${job.id}_admin_${admin.accountId}`,
          to: admin.email,
          subject: `Payment declined for order ${order}`,
          text: body(
            `The card of order ${order} (seller ${p.sellerName}, ${amount}) was declined at pickup (try ${tryNo} of ${CAPTURE_MAX_TRIES}).`,
            final ? 'The parcel stays with the seller and has left the delivery list.' : null,
            `Parcels: ${links.adminDeliveries()}`,
          ),
        });
      }
      break;
    }

    case DomainEvent.SUBORDER_SHIP_BY_REMINDER: {
      const { kind } = shipByReminderPayload.parse(job.payload);
      toSeller(
        p,
        kind === 'tomorrow'
          ? `Reminder: pack order ${order} by tomorrow`
          : `Reminder: order ${order} is due today`,
        body(
          kind === 'tomorrow'
            ? 'Please pack this order and mark it as packed by tomorrow.'
            : 'Please pack this order and mark it as packed today.',
          p.shipBy ? `Ship-by date: ${dateText(p.shipBy)}.` : null,
          itemLines(p),
          sellerLink(p),
        ),
      );
      break;
    }

    case DomainEvent.PAYMENT_HOLD_EXPIRING: {
      const { target } = holdExpiringPayload.parse(job.payload);
      if (target === 'seller') {
        toSeller(
          p,
          `Action needed: card hold for order ${order} expires in 2 days`,
          body(
            "The buyer's card hold expires in 2 days. Please pack this order soon so it can be picked up before it is cancelled.",
            itemLines(p),
            sellerLink(p),
          ),
        );
      } else {
        for (const admin of await reader.orderAdmins()) {
          out.push({
            key: `${job.id}_admin_${admin.accountId}`,
            to: admin.email,
            subject: `Hold expiring: parcel of order ${order} waits for pickup`,
            text: body(
              `The parcel from ${p.sellerName} is packed and waiting for pickup. The card hold expires in 2 days.`,
              `Waiting for pickup: ${links.adminDeliveries()}?view=waiting_pickup&list=all`,
            ),
          });
        }
      }
      break;
    }
  }
  return out;
}

const MAILED: ReadonlySet<string> = new Set([
  DomainEvent.SUBORDER_CONFIRMED,
  DomainEvent.SUBORDER_PICKED_UP,
  DomainEvent.SUBORDER_ATTEMPT_FAILED,
  DomainEvent.SUBORDER_RETURNING,
  DomainEvent.SUBORDER_DELIVERED,
  DomainEvent.SUBORDER_CANCELLED,
  DomainEvent.SUBORDER_SHIP_BY_REMINDER,
  DomainEvent.PAYMENT_REFUNDED,
  DomainEvent.PAYMENT_CAPTURE_FAILED,
  DomainEvent.PAYMENT_HOLD_EXPIRING,
]);

/** Events this module answers. */
export function isOrderNoticeEvent(eventType: string): boolean {
  return (
    eventType === DomainEvent.ORDER_PLACED ||
    eventType === DomainEvent.ORDER_HOLD_RELEASED ||
    MAILED.has(eventType)
  );
}

/**
 * What a cancelled parcel means for the money (plan/47 RT4): the card hold is released (or there
 * is nothing to pay in cash), and the part paid from the Shopnetic wallet is back in it.
 * A parcel with a wallet part uses its own template case (`.wallet`).
 */
export function cancelMoney(
  p: Pick<NoticeParcel, 'isCard' | 'totalMinor' | 'walletPaidMinor' | 'currency'>,
): {
  caseSuffix: '' | '.wallet';
  text: string;
  vars: Record<string, string>;
} {
  const wallet = Math.min(Math.max(p.walletPaidMinor ?? 0, 0), p.totalMinor);
  const rest = p.totalMinor - wallet;
  const base =
    rest === 0
      ? 'You are not charged for this parcel.'
      : p.isCard
        ? 'You are not charged for this parcel. The amount reserved on your card is released; your bank may need a few days to show it.'
        : 'You have nothing to pay for this parcel.';
  if (wallet === 0) return { caseSuffix: '', text: base, vars: {} };
  const walletFormatted = formatMoney(wallet, p.currency, 'en');
  return {
    caseSuffix: '.wallet',
    text: `${base} The ${walletFormatted} paid from your Shopnetic wallet is back in your wallet.`,
    vars: { walletFormatted, moneyText: base },
  };
}
