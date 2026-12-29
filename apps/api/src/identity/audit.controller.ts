import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  type AuditEvent,
  type AuditEventsMeta,
  type ResolvableAuditTargetType,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { clampLimit, paginate } from '../common/pagination.js';
import {
  tokenizeForSql,
  buildTokenSearch,
  rankedOffsetFromCursor,
  rankedNextCursor,
} from '../common/text-search.js';
import { ok } from '../common/envelope.js';
import { isRecord } from '../common/is-record.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { accountName, resolveGuardedAuditNames } from './audit-target-names.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DOMAINS = [
  'catalog',
  'identity',
  'seller',
  'orders',
  'buyer',
  'campaign',
  'coupons',
  'dispute',
  'fraud',
  'inventory',
  'media',
  'messaging',
  'notification_template',
  'payment',
  'points',
  'reco',
  'report',
  'returns',
  'review',
  'shipping',
  'slot_item',
  'wallet',
] as const;
type Domain = (typeof DOMAINS)[number];

/** Every `staff:manage`-gated action (`staff.controller.ts`'s invite/role/
 * activate/reset-totp/deprovision endpoints) — the slice `auditlog:read`'s
 * "partial" tier hides (plan/03 section 4). Kept as actions, not as a
 * `targetType`/`STAFF_MANAGE` check, because the audit row itself doesn't
 * record which permission gated the request that wrote it — only what
 * happened. */
const STAFF_MANAGE_ACTIONS = [
  'identity.staff_invited',
  'identity.staff_invite_accepted',
  'identity.staff_role_changed',
  'identity.staff_activated',
  'identity.staff_deprovisioned',
  'identity.staff_totp_reset',
];

/**
 * Verification mapping to ensure every resolvable target type defined in `@shopnetic/contracts`
 * has an active lookup or resolution logic in `resolveEntityNames`.
 */
export const RESOLVED_AUDIT_TARGET_HANDLERS: Record<ResolvableAuditTargetType, string> = {
  account: 'prisma.account',
  brand: 'prisma.brand',
  category: 'prisma.category',
  category_option: 'composite:categoryId:optionTypeId',
  import_job: 'prisma.importJob',
  kyc_document: 'prisma.kycDocument',
  media_asset: 'prisma.mediaAsset',
  offer: 'prisma.offer',
  option_type: 'prisma.optionType',
  option_value: 'prisma.optionValue',
  product: 'prisma.product',
  product_option: 'composite:productId:optionTypeId',
  product_shadow_draft: 'prisma.productShadowDraft',
  seller: 'prisma.seller',
  stock: 'prisma.stock',
  value_set: 'prisma.valueSet',
  variant: 'prisma.variant',
  warehouse: 'prisma.warehouse',
  buyer: 'prisma.account',
  address: 'guarded',
  bogo_deal: 'guarded',
  coupon: 'guarded',
  dispute_case: 'guarded',
  label: 'guarded',
  messaging_thread: 'guarded',
  misinformation_report: 'guarded',
  notification_template: 'guarded',
  order: 'guarded',
  parcel: 'guarded',
  platform_campaign: 'guarded',
  product_answer: 'guarded',
  product_question: 'guarded',
  product_review: 'guarded',
  return_request: 'guarded',
  seller_appeal: 'guarded',
  seller_health_case: 'guarded',
  session: 'guarded',
  session_family: 'guarded',
  shipping_label: 'guarded',
  shipping_zone: 'guarded',
  size_chart: 'guarded',
  slot_item: 'guarded',
  spend_tier: 'guarded',
  sub_order: 'guarded',
  volume_price: 'guarded',
};

/** @internal exported for tests */
export interface RawAuditEvent {
  id: string;
  actor_account_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  ip: string | null;
  correlation_id: string | null;
  created_at: Date;
}

/** `auditlog:read` is staff-only in practice (plan/03 section 4) — this must
 * be `StaffAuthGuard` (`aud=admin` + `plane=staff`), not the generic
 * `AuthGuard` (storefront audience only), or every real admin Bearer token
 * gets rejected as unauthenticated. */
@Controller('identity/v1')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  /** Newest-first, cursor-paginated, with optional filters — except a `q`
   * search, which re-ranks by how many tokens matched (`buildTokenSearch`,
   * shared with Category/Brand/Staff), so `id` is no longer the sort order
   * and `cursor` becomes an offset instead of an `id <` bound for that one
   * case (`rankedOffsetFromCursor`/`rankedNextCursor`). */
  @Get('audit-events')
  @RequirePermission(Permission.AUDITLOG_READ)
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
    @Query('q') q?: string,
    @Query('domain') domainRaw?: string,
    @Query('targetType') targetType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('targetId') targetId?: string,
  ): Promise<{
    data: AuditEvent[];
    meta: AuditEventsMeta;
  }> {
    const limit = clampLimit(Number(limitRaw) || DEFAULT_LIMIT, 1, MAX_LIMIT);
    const domain = (DOMAINS as readonly string[]).includes(domainRaw ?? '')
      ? (domainRaw as Domain)
      : undefined;

    const rawQ = q?.trim() ?? '';
    const isFullUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawQ);
    const isUuidPrefix =
      !isFullUuid && /^[0-9a-f-]{8,}$/i.test(rawQ) && rawQ.replace(/-/g, '').length >= 8;

    const tokens = q ? tokenizeForSql(q) : [];
    const isSearch = tokens.length > 0 || isFullUuid || isUuidPrefix;

    const params: unknown[] = [];
    const where: string[] = [];

    if (cursor && !isSearch) {
      params.push(cursor);
      where.push(`ae.id < $${params.length}::uuid`);
    }
    if (!can(actor, Permission.AUDITLOG_READ_FULL)) {
      const placeholders = STAFF_MANAGE_ACTIONS.map((action) => {
        params.push(action);
        return `$${params.length}`;
      });
      where.push(`ae.action NOT IN (${placeholders.join(', ')})`);
    }
    if (domain) {
      params.push(`${domain}.%`);
      where.push(`ae.action LIKE $${params.length}`);
    }
    if (targetType) {
      params.push(targetType);
      where.push(`ae.target_type = $${params.length}`);
    }
    if (targetId) {
      params.push(targetId);
      where.push(`ae.target_id = $${params.length}`);
    }
    if (from) {
      params.push(new Date(from));
      where.push(`ae.created_at >= $${params.length}`);
    }
    if (to) {
      // date-only input (`YYYY-MM-DD`) parses to that day's UTC midnight —
      // used as an exclusive upper bound one day later so the picked "to"
      // day is included in full, not cut off at its own midnight.
      params.push(new Date(new Date(to).getTime() + 24 * 3600 * 1000));
      where.push(`ae.created_at < $${params.length}`);
    }
    let scoreExpr = '0';
    if (isSearch) {
      // If raw query matches full UUID or >= 8-char hex prefix, filter ae.target_id directly (= or LIKE) and rank first
      let targetIdWhere: string | undefined;
      let targetIdScore: string | undefined;
      if (isFullUuid) {
        params.push(rawQ.toLowerCase());
        const pIdx = params.length;
        targetIdWhere = `(ae.target_id = $${pIdx} OR ae.target_id LIKE '%' || $${pIdx} || '%')`;
        targetIdScore = `((ae.target_id = $${pIdx})::int * 1000 + (ae.target_id LIKE '%' || $${pIdx} || '%')::int * 900)`;
      } else if (isUuidPrefix) {
        params.push(`${rawQ.toLowerCase()}%`);
        const pIdx = params.length;
        targetIdWhere = `ae.target_id LIKE $${pIdx}`;
        targetIdScore = `(ae.target_id LIKE $${pIdx})::int * 1000`;
      }

      // Only predictable, known-shape columns/keys — not a general JSON
      // search (plan/16-security.md section 8 leaves deep investigation to
      // the SIEM). Target_id (UUID) is deliberately excluded from the general text
      // haystack so single digits/short tokens (e.g. '1') do not match random UUIDs.
      // Explicit targetId searches (full UUID or >=8 hex prefix) are handled via targetIdWhere above.
      const haystack = `lower(coalesce(acc.email, '') || ' ' ||
        ae.action || ' ' || coalesce(ae.reason, '') || ' ' ||
        coalesce(ae.after->>'email', '') || ' ' || coalesce(ae.before->>'email', ''))`;

      if (tokens.length > 0) {
        const { whereSql, scoreSql } = buildTokenSearch(tokens, haystack, params);
        if (targetIdWhere && targetIdScore) {
          where.push(`(${targetIdWhere} OR ${whereSql})`);
          scoreExpr = `(${targetIdScore} + ${scoreSql})`;
        } else {
          where.push(whereSql);
          scoreExpr = scoreSql;
        }
      } else if (targetIdWhere && targetIdScore) {
        where.push(targetIdWhere);
        scoreExpr = targetIdScore;
      }
    }

    const offset = isSearch ? rankedOffsetFromCursor(cursor) : 0;
    const rows = await this.prisma.$queryRawUnsafe<RawAuditEvent[]>(
      `SELECT ae.id, ae.actor_account_id, acc.email AS actor_email, ae.action,
              ae.target_type, ae.target_id, ae.before, ae.after, ae.reason,
              ae.ip::text AS ip, ae.correlation_id, ae.created_at
         FROM identity.audit_event ae
         LEFT JOIN identity.account acc ON acc.id = ae.actor_account_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY ${isSearch ? `${scoreExpr} DESC, ` : ''}ae.id DESC
        LIMIT ${limit + 1}${isSearch ? ` OFFSET ${offset}` : ''}`,
      ...params,
    );

    const { page, nextCursor: keysetCursor } = paginate(rows, limit);
    const nextCursor = isSearch ? rankedNextCursor(rows.length, limit, offset) : keysetCursor;
    const names = await this.resolveEntityNames(page, actor);
    return ok(req, page.map(toAuditView), {
      count: page.length,
      ...(nextCursor ? { nextCursor } : {}),
      ...(Object.keys(names).length > 0 ? { names } : {}),
    });
  }

  /** @internal exported for tests */
  async resolveEntityNames(rows: RawAuditEvent[], actor?: Actor): Promise<Record<string, string>> {
    const idSet = new Set<string>();
    for (const row of rows) {
      if (row.target_id) {
        if (UUID_REGEX.test(row.target_id)) {
          idSet.add(row.target_id);
        } else if (row.target_id.includes(':')) {
          for (const part of row.target_id.split(':')) {
            if (UUID_REGEX.test(part)) idSet.add(part);
          }
        }
      }
      extractUuids(row.before, idSet);
      extractUuids(row.after, idSet);
    }

    if (idSet.size === 0) return {};
    const ids = Array.from(idSet);

    const [
      accounts,
      brands,
      categories,
      products,
      sellers,
      optionTypes,
      valueSets,
      drafts,
      variants,
      mediaAssets,
      warehouses,
      offers,
      stocks,
      kycDocs,
      importJobs,
      optionValues,
    ] = await Promise.all([
      this.prisma.account.findMany({
        where: { id: { in: ids } },
        select: { id: true, email: true },
      }),
      this.prisma.brand.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, mergedInto: { select: { name: true } } },
      }),
      this.prisma.category.findMany({
        where: { id: { in: ids } },
        select: { id: true, nameI18n: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, slug: true, titleI18n: true },
      }),
      this.prisma.seller.findMany({
        where: { id: { in: ids } },
        select: { id: true, legalName: true, shop: { select: { displayName: true } } },
      }),
      this.prisma.optionType.findMany({
        where: { id: { in: ids } },
        select: { id: true, nameI18n: true },
      }),
      this.prisma.valueSet.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.productShadowDraft.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          product: { select: { titleI18n: true, slug: true } },
        },
      }),
      this.prisma.variant.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          skuCode: true,
          product: { select: { titleI18n: true, slug: true } },
        },
      }),
      this.prisma.mediaAsset.findMany({
        where: { id: { in: ids } },
        select: { id: true, fileKey: true, kind: true, altI18n: true },
      }),
      this.prisma.warehouse.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.offer.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          variantId: true,
          sellerId: true,
        },
      }),
      this.prisma.stock.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          offerId: true,
          warehouse: { select: { name: true } },
        },
      }),
      this.prisma.kycDocument.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          kind: true,
          seller: { select: { legalName: true, shop: { select: { displayName: true } } } },
        },
      }),
      this.prisma.importJob.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          type: true,
          totalRows: true,
        },
      }),
      this.prisma.optionValue.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          code: true,
          labelI18n: true,
        },
      }),
    ]);

    const names: Record<string, string> = {};
    for (const a of accounts) {
      names[a.id] = accountName(a.email);
    }
    for (const b of brands) {
      names[b.id] = b.mergedInto ? `${b.name} (merged into ${b.mergedInto.name})` : b.name;
    }
    for (const c of categories) {
      names[c.id] = resolveI18nString(c.nameI18n, c.id);
    }
    for (const p of products) {
      names[p.id] = resolveI18nString(p.titleI18n, p.slug);
    }
    for (const s of sellers) {
      names[s.id] = s.shop?.displayName ?? s.legalName;
    }
    for (const ot of optionTypes) {
      names[ot.id] = resolveI18nString(ot.nameI18n, ot.id);
    }
    for (const ov of optionValues) {
      names[ov.id] = resolveI18nString(ov.labelI18n, ov.code);
    }
    for (const vs of valueSets) {
      names[vs.id] = vs.name;
    }
    for (const d of drafts) {
      const title = resolveI18nString(d.product?.titleI18n, d.product?.slug);
      names[d.id] = title ? `Draft: ${title}` : d.id;
    }
    for (const v of variants) {
      const title = resolveI18nString(v.product?.titleI18n, v.product?.slug);
      names[v.id] = title ? (v.skuCode ? `${title} (${v.skuCode})` : title) : (v.skuCode ?? v.id);
    }
    for (const m of mediaAssets) {
      const altText = resolveI18nString(m.altI18n);
      names[m.id] = altText
        ? `Media: ${altText}`
        : `Media: ${m.fileKey.split('/').pop() ?? m.fileKey} (${m.kind})`;
    }
    for (const k of kycDocs) {
      const sellerName = k.seller?.shop?.displayName ?? k.seller?.legalName ?? 'Unknown Seller';
      const kindLabel =
        k.kind === 'government_id'
          ? 'Government ID'
          : k.kind === 'business_registration'
            ? 'Business Registration'
            : 'Tax ID';
      names[k.id] = `${kindLabel} [${sellerName}]`;
    }
    for (const j of importJobs) {
      names[j.id] = `${j.type === 'offers' ? 'Offers' : 'Products'} Import (${j.totalRows} rows)`;
    }

    const missingOfferIds = stocks
      .map((s) => s.offerId)
      .filter((id) => !offers.some((o) => o.id === id));
    if (missingOfferIds.length > 0) {
      const extraOffers = await this.prisma.offer.findMany({
        where: { id: { in: missingOfferIds } },
        select: { id: true, variantId: true, sellerId: true },
      });
      offers.push(...extraOffers);
    }

    const missingVariantIds = Array.from(
      new Set(
        offers
          .map((o) => o.variantId)
          .filter((vid) => !names[vid] && !variants.some((v) => v.id === vid)),
      ),
    );
    if (missingVariantIds.length > 0) {
      const extraVariants = await this.prisma.variant.findMany({
        where: { id: { in: missingVariantIds } },
        select: {
          id: true,
          skuCode: true,
          product: { select: { titleI18n: true, slug: true } },
        },
      });
      for (const v of extraVariants) {
        const title = resolveI18nString(v.product?.titleI18n, v.product?.slug);
        names[v.id] = title ? (v.skuCode ? `${title} (${v.skuCode})` : title) : (v.skuCode ?? v.id);
      }
    }

    const missingSellerIds = Array.from(
      new Set(
        offers
          .map((o) => o.sellerId)
          .filter((sid) => !names[sid] && !sellers.some((s) => s.id === sid)),
      ),
    );
    if (missingSellerIds.length > 0) {
      const extraSellers = await this.prisma.seller.findMany({
        where: { id: { in: missingSellerIds } },
        select: { id: true, legalName: true, shop: { select: { displayName: true } } },
      });
      for (const s of extraSellers) {
        names[s.id] = s.shop?.displayName ?? s.legalName;
      }
    }

    for (const w of warehouses) {
      names[w.id] = w.name;
    }
    const offerMap = new Map(offers.map((o) => [o.id, o]));
    for (const o of offers) {
      const variantName = names[o.variantId];
      const sellerName = names[o.sellerId];
      const prodPart = variantName ?? o.variantId;
      names[o.id] = sellerName ? `${prodPart} [${sellerName}]` : prodPart;
    }
    for (const st of stocks) {
      const whName = st.warehouse?.name ?? 'Warehouse';
      const off = offerMap.get(st.offerId);
      const variantName = off ? names[off.variantId] : undefined;
      names[st.id] = variantName ? `${variantName} @ ${whName}` : `@ ${whName}`;
    }
    Object.assign(names, await resolveGuardedAuditNames(this.prisma, rows, actor));
    for (const row of rows) {
      if (row.target_id && row.target_id.includes(':')) {
        const [part1, part2] = row.target_id.split(':');
        if (part1 && part2) {
          if (UUID_REGEX.test(part1) && (names[part1] || names[part2])) {
            const name1 = names[part1] ?? part1;
            const name2 = names[part2] ?? part2;
            names[row.target_id] = `${name1} → ${name2}`;
          } else if (names[part2]) {
            names[row.target_id] = names[part2];
          }
        }
      }
    }
    return names;
  }
}

function resolveI18nString(value: unknown, fallback: string): string;
function resolveI18nString(value: unknown, fallback?: string): string | undefined;
function resolveI18nString(value: unknown, fallback?: string): string | undefined {
  if (!isRecord(value)) return fallback;
  const en = value['en'];
  if (typeof en === 'string' && en.length > 0) return en;
  for (const v of Object.values(value)) {
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return fallback;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractUuids(obj: unknown, set: Set<string>): void {
  if (typeof obj === 'string') {
    if (UUID_REGEX.test(obj)) {
      set.add(obj);
    }
  } else if (Array.isArray(obj)) {
    for (const item of obj) {
      extractUuids(item, set);
    }
  } else if (typeof obj === 'object' && obj !== null) {
    for (const val of Object.values(obj)) {
      extractUuids(val, set);
    }
  }
}

function toAuditView(row: RawAuditEvent): AuditEvent {
  return {
    id: row.id,
    actorAccountId: row.actor_account_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    before: row.before,
    after: row.after,
    reason: row.reason,
    ip: row.ip,
    correlationId: row.correlation_id,
    createdAt: row.created_at.toISOString(),
  };
}
