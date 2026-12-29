import { sellerNoticePermission, type NotificationItem } from '@shopnetic/contracts';
import type { SellerArea } from '@/features/common/access/seller-areas';

/** Where an area's notices lead when their own page is closed to this person. */
const AREA_OF_PERMISSION: Partial<Record<string, SellerArea>> = {
  'seller.order:fulfil': 'orders',
  'seller:returns:manage': 'returns',
  'seller:messages:reply': 'messages',
  'seller:finance:read': 'balance',
  'seller.analytics:read': 'health',
  'shop:manage': 'health',
  'seller:campaigns:join': 'campaigns',
  'seller:digital:manage': 'offers',
  'seller:catalog:manage': 'offers',
};

const AREA_PATH: Partial<Record<SellerArea, string>> = {
  orders: '/orders',
  returns: '/returns',
  messages: '/messages',
  balance: '/balance',
  health: '/health',
  campaigns: '/campaigns',
  offers: '/offers',
  reviews: '/reviews',
};

/** The most exact page for a notice; null = it has none of its own. */
function exactTarget({ type, payload }: NotificationItem): [SellerArea, string] | null {
  const area = AREA_OF_PERMISSION[sellerNoticePermission(type) ?? ''];
  switch (area) {
    case 'messages':
      if (type === 'seller.question_new') {
        const question = payload.questionId ? `&question=${payload.questionId}` : '';
        return ['reviews', `/reviews?tab=questions${question}`];
      }
      return payload.threadId
        ? ['messages', `/messages?threadId=${encodeURIComponent(payload.threadId)}`]
        : null;
    case 'campaigns':
      return payload.campaignId ? ['campaigns', `/campaigns/${payload.campaignId}`] : null;
    case 'health':
      return null;
    case 'balance':
      // Money of one parcel opens that parcel; payouts open the balance (plan/45 PO-T24).
      return type === 'seller.escrow_released' && payload.subOrderId
        ? ['orders', `/orders/${payload.subOrderId}`]
        : null;
    case 'offers':
      // Approved: the new offer waits for stock. Refused: the note is on the proposals page.
      if (type === 'seller.proposal_approved') return ['offers', '/offers'];
      if (type === 'seller.proposal_refused') return ['offers', '/proposals'];
      if (type === 'seller.digital_sold') {
        return ['orders', payload.subOrderId ? `/orders/${payload.subOrderId}` : '/orders'];
      }
      return payload.offerId
        ? ['offers', `/offers?digital=${encodeURIComponent(payload.offerId)}`]
        : null;
    default:
      if (payload.returnNumber) {
        return ['returns', `/returns?return=${encodeURIComponent(payload.returnNumber)}`];
      }
      // One reminder for several parcels opens the list they are in (RV-138).
      if (type === 'seller.ship_by_reminder' && payload.count !== undefined) {
        return ['orders', '/orders?tab=to_pack'];
      }
      return ['orders', payload.subOrderId ? `/orders/${payload.subOrderId}` : '/orders'];
  }
}

/** Path after `/<locale>` a bell row opens, or null when this person may open none (SD-T46). */
export function noticeTarget(
  item: NotificationItem,
  canOpen: (area: SellerArea) => boolean,
): string | null {
  const exact = exactTarget(item);
  if (exact && canOpen(exact[0])) return exact[1];
  // Disputes and questions are answered on the reviews page.
  const area =
    item.type === 'seller.dispute_opened' || item.type === 'seller.question_new'
      ? 'reviews'
      : (AREA_OF_PERMISSION[sellerNoticePermission(item.type) ?? ''] ?? 'orders');
  return canOpen(area) ? (AREA_PATH[area] ?? null) : null;
}
