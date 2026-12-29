import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_EVENT_CATALOG,
  SELLER_MEMBER_ROLES,
  SELLER_MEMBER_ROLE_PRESETS,
  notificationItemSchema,
  sellerNoticePermission,
  type NotificationItem,
} from '@shopnetic/contracts';
import { canOpenArea, type SellerArea } from '@/features/common/access/seller-areas';
import { noticeTarget } from './notice-target';

const SUB = '0193a000-0000-7000-8000-000000000001';
const everything = () => true;

function notice(type: string, payload: Partial<NotificationItem['payload']> = {}) {
  return notificationItemSchema.parse({
    id: '0193a000-0000-7000-8000-000000000002',
    type,
    payload,
    readAt: null,
    createdAt: '2026-12-25T10:00:00.000Z',
  });
}

describe('noticeTarget', () => {
  it('opens the exact page for the owner', () => {
    const open = (type: string, payload = {}) => noticeTarget(notice(type, payload), everything);
    expect(open('seller.order_new', { subOrderId: SUB })).toBe(`/orders/${SUB}`);
    expect(open('seller.escrow_released', { subOrderId: SUB })).toBe(`/orders/${SUB}`);
    expect(open('seller.ship_by_reminder', { subOrderId: SUB })).toBe(`/orders/${SUB}`);
    expect(open('seller.ship_by_reminder', { kind: 'today', count: 12 })).toBe(
      '/orders?tab=to_pack',
    );
    expect(open('seller.payout_sent')).toBe('/balance');
    expect(open('seller.health_warning')).toBe('/health');
    expect(open('seller.appeal_decided')).toBe('/health');
    expect(open('seller.message_new')).toBe('/messages');
    expect(open('seller.proposal_approved', {})).toBe('/offers');
    expect(open('seller.proposal_refused', {})).toBe('/proposals');
    expect(open('seller.question_new', { questionId: SUB })).toBe(
      `/reviews?tab=questions&question=${SUB}`,
    );
    expect(open('seller.campaign_update')).toBe('/campaigns');
    expect(open('seller.digital_low_keys')).toBe('/offers');
  });

  it('a member lands on the page of their own area, or nowhere', () => {
    const finance = (a: SellerArea) => a === 'balance';
    expect(noticeTarget(notice('seller.escrow_released', { subOrderId: SUB }), finance)).toBe(
      '/balance',
    );
    const returns = (a: SellerArea) => a === 'returns' || a === 'reviews';
    expect(noticeTarget(notice('seller.dispute_opened', { subOrderId: SUB }), returns)).toBe(
      '/reviews',
    );
    expect(noticeTarget(notice('seller.order_new', { subOrderId: SUB }), returns)).toBeNull();
  });

  it('every notice a role gets leads to a page that role may open', () => {
    const types = NOTIFICATION_EVENT_CATALOG.filter((e) => e.eventKey.startsWith('seller.'));
    for (const role of SELLER_MEMBER_ROLES) {
      const access = { role, permissions: [...SELLER_MEMBER_ROLE_PRESETS[role]] };
      for (const { eventKey } of types) {
        const needed = sellerNoticePermission(eventKey);
        if (!needed || !access.permissions.includes(needed)) continue;
        const target = noticeTarget(notice(eventKey), (a) => canOpenArea(access, a));
        expect(target, `${role} ${eventKey}`).not.toBeNull();
      }
    }
  });
});
