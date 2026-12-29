import { can, Permission, type Actor } from '@shopnetic/auth';
import { isAnonymizedEmail } from '@shopnetic/contracts';
import type { PrismaService } from '../prisma/prisma.service.js';
import { localizedTitle } from '../reviews/author-label.js';

/** An erased buyer keeps an account row without personal data: a neutral text, never an address. */
export function accountName(email: string): string {
  return isAnonymizedEmail(email) ? 'Deleted buyer' : email;
}

type Names = Iterable<readonly [id: string, name: string]>;

interface GuardedType {
  types: readonly string[];
  /** What the reader needs to see such a thing on its own page; `null`: the audit log is enough. */
  permission: Permission | null;
  what: string;
  load: (db: PrismaService, ids: string[]) => Promise<Names>;
}

const byId = (ids: string[]) => ({ where: { id: { in: ids } } });

async function productTitles(db: PrismaService, ids: string[]): Promise<Map<string, string>> {
  const rows = await db.product.findMany({
    ...byId([...new Set(ids)]),
    select: { id: true, titleI18n: true, slug: true },
  });
  return new Map(rows.map((p) => [p.id, localizedTitle(p.titleI18n, p.slug)]));
}

async function shopNames(db: PrismaService, ids: string[]): Promise<Map<string, string>> {
  const rows = await db.seller.findMany({
    ...byId([...new Set(ids)]),
    select: { id: true, legalName: true, shop: { select: { displayName: true } } },
  });
  return new Map(rows.map((s) => [s.id, s.shop?.displayName ?? s.legalName]));
}

/** "SN-1001 [Shop]" for each parcel id. */
async function parcelNames(db: PrismaService, ids: string[]): Promise<Map<string, string>> {
  const rows = await db.subOrder.findMany({
    ...byId([...new Set(ids)]),
    select: { id: true, sellerNameSnapshot: true, order: { select: { orderNumber: true } } },
  });
  return new Map(rows.map((s) => [s.id, `${s.order.orderNumber} [${s.sellerNameSnapshot}]`]));
}

const withName =
  (prefix: string, names: Map<string, string>) =>
  (row: { id: string; ref: string }): [string, string] => {
    const name = names.get(row.ref);
    return [row.id, name ? `${prefix} [${name}]` : prefix];
  };

const GUARDED: readonly GuardedType[] = [
  {
    types: ['address'],
    permission: Permission.BUYER_READ,
    what: 'Address',
    load: async (db, ids) =>
      (
        await db.address.findMany({
          ...byId(ids),
          select: { id: true, account: { select: { email: true } } },
        })
      ).map((a) => [a.id, `Address [${accountName(a.account.email)}]`]),
  },
  {
    types: ['session'],
    permission: null,
    what: 'Session',
    load: async (db, ids) =>
      (
        await db.session.findMany({
          ...byId(ids),
          select: { id: true, account: { select: { email: true } } },
        })
      ).map((s) => [s.id, `Session [${accountName(s.account.email)}]`]),
  },
  {
    types: ['session_family'],
    permission: null,
    what: 'Session',
    load: async (db, ids) =>
      (
        await db.session.findMany({
          where: { familyId: { in: ids } },
          distinct: ['familyId'],
          select: { familyId: true, account: { select: { email: true } } },
        })
      ).map((s) => [s.familyId, `Session [${accountName(s.account.email)}]`]),
  },
  {
    types: ['notification_template'],
    permission: Permission.CMS_MANAGE,
    what: 'Message template',
    load: async (db, ids) =>
      (
        await db.notificationTemplate.findMany({
          ...byId(ids),
          select: { id: true, eventKey: true, channel: true, locale: true },
        })
      ).map((n) => [n.id, `${n.eventKey} (${n.channel}, ${n.locale})`]),
  },
  {
    types: ['order'],
    permission: Permission.ORDER_MANAGE,
    what: 'Order',
    load: async (db, ids) =>
      (await db.order.findMany({ ...byId(ids), select: { id: true, orderNumber: true } })).map(
        (o) => [o.id, o.orderNumber],
      ),
  },
  {
    types: ['sub_order'],
    permission: Permission.ORDER_MANAGE,
    what: 'Parcel',
    load: parcelNames,
  },
  {
    types: ['parcel'],
    permission: Permission.ORDER_MANAGE,
    what: 'Box',
    load: async (db, ids) => {
      const rows = await db.parcel.findMany({
        ...byId(ids),
        select: { id: true, boxNo: true, subOrderId: true },
      });
      const orders = await parcelNames(
        db,
        rows.map((p) => p.subOrderId),
      );
      return rows.map((p) => withName(`Box ${p.boxNo}`, orders)({ id: p.id, ref: p.subOrderId }));
    },
  },
  {
    types: ['label', 'shipping_label'],
    permission: Permission.SHIPPING_LABELS_READ,
    what: 'Label',
    load: async (db, ids) => {
      const rows = await db.shippingLabel.findMany({
        ...byId(ids),
        select: { id: true, carrier: true, service: true, subOrderId: true },
      });
      const orders = await parcelNames(
        db,
        rows.map((l) => l.subOrderId),
      );
      return rows.map((l) =>
        withName(`${l.carrier} ${l.service}`, orders)({ id: l.id, ref: l.subOrderId }),
      );
    },
  },
  {
    types: ['return_request'],
    permission: Permission.RETURN_READ,
    what: 'Return',
    load: async (db, ids) =>
      (
        await db.returnRequest.findMany({ ...byId(ids), select: { id: true, returnNumber: true } })
      ).map((r) => [r.id, r.returnNumber]),
  },
  {
    types: ['dispute_case'],
    permission: Permission.DISPUTE_WORK,
    what: 'Dispute',
    load: async (db, ids) =>
      (await db.disputeCase.findMany({ ...byId(ids), select: { id: true, caseNumber: true } })).map(
        (d) => [d.id, d.caseNumber],
      ),
  },
  {
    types: ['misinformation_report'],
    permission: Permission.REPORT_RESOLVE,
    what: 'Report',
    load: async (db, ids) =>
      (
        await db.misinformationReport.findMany({
          ...byId(ids),
          select: { id: true, targetType: true, reasonCategory: true },
        })
      ).map((r) => [r.id, `Report: ${r.reasonCategory} (${r.targetType})`]),
  },
  {
    types: ['product_review'],
    permission: Permission.REVIEW_MODERATE,
    what: 'Review',
    load: async (db, ids) => {
      const rows = await db.productReview.findMany({
        ...byId(ids),
        select: { id: true, productId: true },
      });
      const titles = await productTitles(
        db,
        rows.map((r) => r.productId),
      );
      return rows.map((r) => withName('Review', titles)({ id: r.id, ref: r.productId }));
    },
  },
  {
    types: ['product_question'],
    permission: Permission.REVIEW_MODERATE,
    what: 'Question',
    load: async (db, ids) => {
      const rows = await db.productQuestion.findMany({
        ...byId(ids),
        select: { id: true, productId: true },
      });
      const titles = await productTitles(
        db,
        rows.map((q) => q.productId),
      );
      return rows.map((q) => withName('Question', titles)({ id: q.id, ref: q.productId }));
    },
  },
  {
    types: ['product_answer'],
    permission: Permission.REVIEW_MODERATE,
    what: 'Answer',
    load: async (db, ids) => {
      const rows = await db.productAnswer.findMany({
        ...byId(ids),
        select: { id: true, question: { select: { productId: true } } },
      });
      const titles = await productTitles(
        db,
        rows.map((a) => a.question.productId),
      );
      return rows.map((a) => withName('Answer', titles)({ id: a.id, ref: a.question.productId }));
    },
  },
  {
    types: ['messaging_thread'],
    permission: Permission.MESSAGE_MODERATE,
    what: 'Chat',
    load: async (db, ids) => {
      const rows = await db.messageThread.findMany({
        ...byId(ids),
        select: { id: true, sellerId: true },
      });
      const shops = await shopNames(
        db,
        rows.map((t) => t.sellerId),
      );
      return rows.map((t) => withName('Chat', shops)({ id: t.id, ref: t.sellerId }));
    },
  },
  {
    types: ['seller_appeal'],
    permission: Permission.SELLER_HEALTH_READ,
    what: 'Appeal',
    load: async (db, ids) => {
      const rows = await db.sellerAppeal.findMany({
        ...byId(ids),
        select: { id: true, sellerId: true },
      });
      const shops = await shopNames(
        db,
        rows.map((a) => a.sellerId),
      );
      return rows.map((a) => withName('Appeal', shops)({ id: a.id, ref: a.sellerId }));
    },
  },
  {
    types: ['seller_health_case'],
    permission: Permission.SELLER_HEALTH_READ,
    what: 'Health case',
    load: async (db, ids) => {
      const rows = await db.sellerHealthCase.findMany({
        ...byId(ids),
        select: { id: true, sellerId: true },
      });
      const shops = await shopNames(
        db,
        rows.map((c) => c.sellerId),
      );
      return rows.map((c) => withName('Health case', shops)({ id: c.id, ref: c.sellerId }));
    },
  },
  {
    types: ['platform_campaign'],
    permission: Permission.CAMPAIGN_MANAGE,
    what: 'Campaign',
    load: async (db, ids) =>
      (
        await db.platformCampaign.findMany({
          ...byId(ids),
          select: { id: true, name: true, slug: true },
        })
      ).map((c) => [c.id, localizedTitle(c.name, c.slug)]),
  },
  {
    types: ['slot_item'],
    permission: Permission.CAMPAIGN_MANAGE,
    what: 'Slot item',
    load: async (db, ids) =>
      (
        await db.slotItem.findMany({ ...byId(ids), select: { id: true, title: true, slot: true } })
      ).map((s) => [s.id, `${s.slot}: ${localizedTitle(s.title, 'no title')}`]),
  },
  {
    types: ['coupon'],
    permission: Permission.COUPON_MANAGE,
    what: 'Coupon',
    load: async (db, ids) =>
      (
        await db.coupon.findMany({ ...byId(ids), select: { id: true, name: true, code: true } })
      ).map((c) => [c.id, `${c.name} (${c.code})`]),
  },
  {
    types: ['spend_tier'],
    permission: Permission.COUPON_MANAGE,
    what: 'Spend tier',
    load: async (db, ids) =>
      (await db.spendTier.findMany({ ...byId(ids), select: { id: true, name: true } })).map((s) => [
        s.id,
        s.name,
      ]),
  },
  {
    types: ['bogo_deal'],
    permission: Permission.COUPON_MANAGE,
    what: 'Deal',
    load: async (db, ids) =>
      (await db.bogoDeal.findMany({ ...byId(ids), select: { id: true, name: true } })).map((b) => [
        b.id,
        b.name,
      ]),
  },
  {
    types: ['volume_price'],
    permission: Permission.COUPON_MANAGE,
    what: 'Volume price',
    load: async (db, ids) => {
      const rows = await db.volumePrice.findMany({
        ...byId(ids),
        select: { id: true, productId: true },
      });
      const titles = await productTitles(
        db,
        rows.map((v) => v.productId),
      );
      return rows.map((v) => withName('Volume price', titles)({ id: v.id, ref: v.productId }));
    },
  },
  {
    types: ['shipping_zone'],
    permission: Permission.SHIPPING_MANAGE,
    what: 'Shipping zone',
    load: async (db, ids) =>
      (await db.shippingZone.findMany({ ...byId(ids), select: { id: true, name: true } })).map(
        (z) => [z.id, z.name],
      ),
  },
  {
    types: ['size_chart'],
    permission: null,
    what: 'Size table',
    load: async (db, ids) =>
      (await db.sizeChart.findMany({ ...byId(ids), select: { id: true, titleI18n: true } })).map(
        (c) => [c.id, localizedTitle(c.titleI18n, 'Size table')],
      ),
  },
];

/** @internal exported for tests */
export const GUARDED_AUDIT_TARGET_TYPES = GUARDED.flatMap((g) => g.types);

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Names for targets that live outside catalog and identity (RV-36): one query per type on the page,
 * none for a type that is not there. Who may not open such a thing on its own page reads only what
 * kind of thing it was.
 */
export async function resolveGuardedAuditNames(
  db: PrismaService,
  rows: readonly { target_type: string | null; target_id: string | null }[],
  actor: Actor | undefined,
): Promise<Record<string, string>> {
  const found = await Promise.all(
    GUARDED.map(async (g): Promise<Names> => {
      const ids = new Set<string>();
      for (const row of rows) {
        if (row.target_type && row.target_id && g.types.includes(row.target_type)) {
          if (UUID.test(row.target_id)) ids.add(row.target_id);
        }
      }
      if (ids.size === 0) return [];
      if (g.permission !== null && !(actor && can(actor, g.permission))) {
        return [...ids].map((id) => [id, `${g.what} (no access)`]);
      }
      return g.load(db, [...ids]);
    }),
  );
  return Object.fromEntries(found.flatMap((names) => [...names]));
}
