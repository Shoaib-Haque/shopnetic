import { describe, expect, it } from 'vitest';
import { SELLER_MEMBER_PERMISSIONS } from '@shopnetic/contracts';
import messages from '../../../messages/en/common.json';
import { actionLabelKey, permissionLabelKey } from './team-labels';

function textAt(path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (at, key) => (typeof at === 'object' && at !== null ? Reflect.get(at, key) : undefined),
      messages.team,
    );
}

/** Every audited action the owner or a member can cause in the portal (SD-T43). */
const PORTAL_ACTIONS = [
  'seller.create',
  'seller.status_change',
  'seller.shop_update',
  'seller.business_address_update',
  'seller.kyc_document_submitted',
  'seller.policy_updated',
  'seller.order_settings_updated',
  'seller.appeal_sent',
  'seller.member_invited',
  'seller.member_invite_resent',
  'seller.member_invite_cancelled',
  'seller.member_joined',
  'seller.member_updated',
  'seller.member_removed',
  'offer.create',
  'offer.update',
  'offer.update_queued_for_review',
  'offer.delete',
  'offer.restore',
  'stock.update',
  'warehouse.create',
  'warehouse.update',
  'warehouse.delete',
  'inventory.bulk_import_queued',
  'catalog.product_created',
  'catalog.product_resubmitted',
  'catalog.product_options_changed',
  'catalog.variant_created',
  'catalog.media_created',
  'catalog.draft_created',
  ...['coupon', 'spend_tier', 'bogo_deal', 'volume_price'].flatMap((k) =>
    ['created', 'updated', 'paused', 'resumed'].map((v) => `coupons.${k}_${v}`),
  ),
  'coupons.coupon_accepted',
  'coupons.coupon_stopped',
  'coupons.volume_price_deleted',
  'coupons.volume_price_restored',
  'orders.suborder_confirmed',
  'orders.suborder_packed',
  'orders.suborder_cancelled',
  'orders.suborder_returned',
  'orders.box_cancelled',
  'orders.box_split',
];

describe('team labels', () => {
  it('every permission and every portal action has a text', () => {
    const keys = [
      ...SELLER_MEMBER_PERMISSIONS.map(permissionLabelKey),
      ...PORTAL_ACTIONS.map(actionLabelKey),
    ];
    expect(keys.filter((k) => typeof textAt(k) !== 'string')).toEqual([]);
  });
});
