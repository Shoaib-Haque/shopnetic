import { describe, expect, it } from 'vitest';
import { NOTIFICATION_EVENT_CATALOG } from './notifications.js';
import {
  SELLER_MEMBER_PERMISSIONS,
  SELLER_MEMBER_ROLE_PRESETS,
  memberGetsNotice,
  memberPermissionsNow,
  sellerNoticePermission,
} from './seller-team.js';

describe('shop notices for members (plan/53 SD-T45)', () => {
  it('every seller event names the tick a member needs; only the weekly email picks its own readers', () => {
    const open = NOTIFICATION_EVENT_CATALOG.filter(
      (e) => e.audience === 'seller' && sellerNoticePermission(e.eventKey) === null,
    ).map((e) => e.eventKey);
    expect(open).toEqual(['seller.weekly_digest']);
  });

  it('covers the case keys of an event and never a buyer event', () => {
    expect(sellerNoticePermission('seller.order_new.manual')).toBe('seller.order:fulfil');
    expect(sellerNoticePermission('buyer.order_confirmed')).toBeNull();
  });

  it('the weekly email is for a Manager with the reports tick', () => {
    const manager = { role: 'manager' as const, permissions: SELLER_MEMBER_ROLE_PRESETS.manager };
    expect(memberGetsNotice(manager, 'seller.weekly_digest')).toBe(true);
    expect(memberGetsNotice({ ...manager, role: 'finance' }, 'seller.weekly_digest')).toBe(false);
    expect(memberGetsNotice({ ...manager, permissions: [] }, 'seller.weekly_digest')).toBe(false);
  });
});

describe('memberPermissionsNow', () => {
  it('drops unknown keys, keeps four areas while suspended and nothing once closed', () => {
    expect(memberPermissionsNow('approved', ['seller:team:manage', 'shop:manage'])).toEqual([
      'shop:manage',
    ]);
    const kept = [
      'seller.order:fulfil',
      'seller:shipments:manage',
      'seller.analytics:read',
      'seller:finance:read',
    ];
    expect(memberPermissionsNow('suspended', SELLER_MEMBER_PERMISSIONS)).toEqual(kept);
    expect(memberPermissionsNow('offboarding', SELLER_MEMBER_PERMISSIONS)).toEqual(kept);
    expect(memberPermissionsNow('closed', SELLER_MEMBER_PERMISSIONS)).toEqual([]);
  });
});
