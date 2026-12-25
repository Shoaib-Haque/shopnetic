import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import type { Prisma, ShopPolicy as ShopPolicyRow } from '@shopnetic/db';
import type {
  ShopPolicy,
  ShopPolicyFields,
  ShopPolicyHideRequest,
  ShopPolicyShowRequest,
  StorefrontShopPolicy,
  UpdateShopPolicyRequest,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError, type AppErrorFieldIssue } from '../common/app-error.js';
import { screenUserText } from '../common/text-screening.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { assertMemberCan, ownSellerWhere } from './acting-seller.js';

type Tx = Prisma.TransactionClient;

/** The text fields that go through contact-detail screening (SD-T19). */
const SCREENED_FIELDS = ['returnNote', 'ownText'] as const;

export function toShopPolicy(row: ShopPolicyRow): ShopPolicy {
  return {
    version: row.version,
    handlingDays: row.handlingDays,
    warrantyKind: row.warrantyKind,
    warrantyMonths: row.warrantyMonths,
    returnNote: row.returnNote,
    ownText: row.ownText,
    textHidden:
      row.textHiddenAt != null
        ? { at: row.textHiddenAt.toISOString(), reason: row.textHiddenReason ?? '' }
        : null,
    since: row.createdAt.toISOString(),
  };
}

/** What buyers see: hidden text is left out here, never sent to the storefront (SD-T20). */
export function toStorefrontShopPolicy(row: ShopPolicyRow): StorefrontShopPolicy {
  const hidden = row.textHiddenAt != null;
  return {
    handlingDays: row.handlingDays,
    warrantyKind: row.warrantyKind,
    warrantyMonths: row.warrantyMonths,
    returnNote: hidden ? null : row.returnNote,
    ownText: hidden ? null : row.ownText,
    since: row.createdAt.toISOString(),
  };
}

/**
 * Buyer pages: the policy in force for each seller (missing = none saved). A plain function so
 * the storefront (catalog module) can use it without importing the seller module.
 */
export async function loadStorefrontShopPolicies(
  db: Pick<PrismaService, 'shopPolicy'>,
  sellerIds: string[],
): Promise<Map<string, StorefrontShopPolicy>> {
  const out = new Map<string, StorefrontShopPolicy>();
  if (sellerIds.length === 0) return out;
  const rows = await db.shopPolicy.findMany({
    where: { sellerId: { in: [...new Set(sellerIds)] } },
    orderBy: [{ sellerId: 'asc' }, { version: 'desc' }],
    distinct: ['sellerId'],
  });
  for (const r of rows) out.set(r.sellerId, toStorefrontShopPolicy(r));
  return out;
}

function sameFields(row: ShopPolicyRow, p: ShopPolicyFields): boolean {
  return (
    row.handlingDays === p.handlingDays &&
    row.warrantyKind === p.warrantyKind &&
    row.warrantyMonths === p.warrantyMonths &&
    row.returnNote === p.returnNote &&
    row.ownText === p.ownText
  );
}

/**
 * plan/53 SD2: versioned shop policies (SD-T18..SD-T23). The highest version is in force; a
 * save writes a new version. Writes take a per-seller advisory lock so the version check and
 * the insert cannot race.
 */
@Injectable()
export class ShopPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The actor's approved shop; a member needs `seller:policies:manage`, or one of `readers`. */
  async ownSellerId(actor: Actor, ...readers: Permission[]): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: 'Seller is not approved or not found',
      });
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_POLICIES_MANAGE, ...readers);
    return seller.id;
  }

  private current(db: Tx | PrismaService, sellerId: string): Promise<ShopPolicyRow | null> {
    return db.shopPolicy.findFirst({ where: { sellerId }, orderBy: { version: 'desc' } });
  }

  private async lock(tx: Tx, sellerId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('shop_policy_' || ${sellerId}))`;
  }

  private stale(): AppError {
    return new AppError('SHOP_POLICY_STALE', 409, {
      detail: 'The shop policy changed since it was loaded',
    });
  }

  async get(sellerId: string): Promise<ShopPolicy | null> {
    const row = await this.current(this.prisma, sellerId);
    return row ? toShopPolicy(row) : null;
  }

  async save(
    sellerId: string,
    input: UpdateShopPolicyRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShopPolicy> {
    const p = input.policy;
    const issues: AppErrorFieldIssue[] = [];
    for (const field of SCREENED_FIELDS) {
      const text = p[field];
      if (text && screenUserText(text, { context: 'policy' }).flagged) {
        issues.push({
          field: `policy.${field}`,
          rule: 'contact_details',
          message: 'shopPolicy.err.contactDetails',
        });
      }
    }
    if (issues.length > 0) {
      throw new AppError('CONTACT_DETAILS_NOT_ALLOWED', 422, {
        detail: 'Contact details or links are not allowed in shop policies',
        fields: issues,
      });
    }

    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, sellerId);
      const cur = await this.current(tx, sellerId);
      if ((cur?.version ?? 0) !== input.expectedVersion) throw this.stale();
      // A save that changes nothing writes no version (SD-T18).
      if (cur && sameFields(cur, p)) return cur;
      const created = await tx.shopPolicy.create({
        data: {
          sellerId,
          version: (cur?.version ?? 0) + 1,
          handlingDays: p.handlingDays,
          warrantyKind: p.warrantyKind,
          warrantyMonths: p.warrantyMonths,
          returnNote: p.returnNote,
          ownText: p.ownText,
          createdBy: actor.accountId,
        },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'seller.policy_updated',
          targetType: 'seller',
          targetId: sellerId,
          before: cur ? toShopPolicy(cur) : null,
          after: toShopPolicy(created),
          ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
          ...(meta.correlationId !== undefined ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return created;
    });
    return toShopPolicy(row);
  }

  /** SD-T20: staff hide (or show again) the text of the version in force. */
  async setTextHidden(
    sellerId: string,
    input: ShopPolicyHideRequest | ShopPolicyShowRequest,
    hide: boolean,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShopPolicy> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
    }
    const reason = 'reason' in input ? input.reason : undefined;

    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, sellerId);
      const cur = await this.current(tx, sellerId);
      if (!cur) throw new AppError('NOT_FOUND', 404, { detail: 'No shop policy' });
      if (cur.version !== input.expectedVersion) throw this.stale();
      if (hide === (cur.textHiddenAt != null)) return cur;
      const updated = await tx.shopPolicy.update({
        where: { id: cur.id },
        data: hide
          ? {
              textHiddenAt: new Date(),
              textHiddenBy: actor.accountId,
              textHiddenReason: reason ?? null,
            }
          : { textHiddenAt: null, textHiddenBy: null, textHiddenReason: null },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: hide ? 'seller.policy_text_hidden' : 'seller.policy_text_shown',
          targetType: 'seller',
          targetId: sellerId,
          before: { version: cur.version, textHidden: cur.textHiddenAt != null },
          after: { version: cur.version, textHidden: hide },
          ...(reason !== undefined ? { reason } : {}),
          ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
          ...(meta.correlationId !== undefined ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return updated;
    });
    return toShopPolicy(row);
  }
}
