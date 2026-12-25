import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  PAYOUT_BANK_CHANGE_HOLD_HOURS,
  type ListOwnPayoutsQuery,
  type PayoutTermsAcceptInput,
  type SellerOwnPayout,
  type SellerPayoutOverview,
  type SellerPayoutTermsView,
} from '@shopnetic/contracts';
import type { SellerPayout } from '@shopnetic/db';
import { currentTermsVersion, payoutEligibility } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextPayoutRunAt } from './payouts-admin.service.js';
import { readSellerPayout } from './seller-payout-read.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

const HOUR_MS = 3_600_000;

function ownView(p: SellerPayout): SellerOwnPayout {
  return {
    id: p.id,
    runWeek: p.runWeek ? p.runWeek.toISOString().slice(0, 10) : null,
    method: p.method,
    amountMinor: Number(p.amountMinor),
    currency: p.currency,
    status: p.status,
    stripeTransferRef: p.stripeTransferRef,
    failureCode: p.failureCode,
    reference: p.reference,
    createdAt: p.createdAt.toISOString(),
  };
}

/** The seller's own payout screens (plan/45 P4, PO-T28 – PO-T29). */
@Injectable()
export class SellerOwnPayoutsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caller's seller id; 403 without a seller profile. */
  async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true },
    });
    if (!seller) throw new AppError('FORBIDDEN', 403, { detail: 'seller profile required' });
    assertMemberCan(actor, seller.id, Permission.SELLER_FINANCE_READ);
    return seller.id;
  }

  async overview(actor: Actor, now = new Date()): Promise<SellerPayoutOverview> {
    const sellerId = await this.sellerIdOf(actor);
    const read = await readSellerPayout(this.prisma, sellerId, now);
    if (!read) throw new AppError('NOT_FOUND', 404, { detail: 'seller not found' });
    const { state, setting, termsVersion, nextHold, lastOpen } = read;
    const e = payoutEligibility(state.eligibility);
    const b = state.balances;
    const bankHoldEnd = setting?.bankChangedAt
      ? new Date(setting.bankChangedAt.getTime() + PAYOUT_BANK_CHANGE_HOLD_HOURS * HOUR_MS)
      : null;
    return {
      currency: 'USD',
      balances: {
        escrowMinor: Number(b.escrowMinor),
        availableMinor: Number(b.availableMinor),
        reserveMinor: Number(b.reserveMinor),
        owedMinor: Number(b.owedMinor),
        payableMinor: Number(e.payableMinor),
      },
      openMinor: Number(state.openMinor),
      eligible: e.eligible,
      reasons: e.reasons,
      nextRunAt: nextPayoutRunAt(now).toISOString(),
      holdReason: setting?.hold ? (setting.holdReason ?? null) : null,
      reserve:
        setting && setting.reservePercent > 0 && setting.reserveDays !== null
          ? { percent: setting.reservePercent, days: setting.reserveDays }
          : null,
      nextReserveReleaseAt: nextHold ? nextHold.releaseAt.toISOString() : null,
      owedSince: setting?.owedSince ? setting.owedSince.toISOString() : null,
      bankHoldUntil: bankHoldEnd && bankHoldEnd > now ? bankHoldEnd.toISOString() : null,
      terms:
        termsVersion === null
          ? null
          : { version: termsVersion, accepted: state.eligibility.termsAccepted },
      lastFailureCode: lastOpen?.failureCode ?? null,
    };
  }

  async list(
    actor: Actor,
    query: ListOwnPayoutsQuery,
  ): Promise<{ items: SellerOwnPayout[]; nextCursor: string | null }> {
    const sellerId = await this.sellerIdOf(actor);
    if (query.cursor) {
      // A cursor from another seller's list is treated as no cursor match: nothing leaks.
      const own = await this.prisma.sellerPayout.findFirst({
        where: { id: query.cursor, sellerId },
        select: { id: true },
      });
      if (!own) return { items: [], nextCursor: null };
    }
    const rows = await this.prisma.sellerPayout.findMany({
      where: { sellerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: page.map(ownView),
      nextCursor: rows.length > query.limit && last ? last.id : null,
    };
  }

  async terms(actor: Actor, now = new Date()): Promise<SellerPayoutTermsView> {
    const sellerId = await this.sellerIdOf(actor);
    const version = await currentTermsVersion(this.prisma, now);
    if (version === null) throw new AppError('NOT_FOUND', 404, { detail: 'no payout terms' });
    const [terms, acceptance] = await Promise.all([
      this.prisma.payoutTerms.findUniqueOrThrow({ where: { version } }),
      this.prisma.payoutTermsAcceptance.findUnique({
        where: { sellerId_version: { sellerId, version } },
      }),
    ]);
    return {
      version: terms.version,
      effectiveAt: terms.effectiveAt.toISOString(),
      body: terms.body,
      accepted: acceptance !== null,
      acceptedAt: acceptance ? acceptance.acceptedAt.toISOString() : null,
    };
  }

  /**
   * Accepting is idempotent: a second click or tab keeps the first acceptance. Only the current
   * version can be accepted (409 `PAYOUT_TERMS_OUTDATED` otherwise), so a stale dialog never
   * accepts text the seller did not see.
   */
  async acceptTerms(
    actor: Actor,
    input: PayoutTermsAcceptInput,
    now = new Date(),
  ): Promise<SellerPayoutTermsView> {
    const sellerId = await this.sellerIdOf(actor);
    const current = await currentTermsVersion(this.prisma, now);
    if (current === null || current !== input.version) {
      throw AppError.conflict('PAYOUT_TERMS_OUTDATED', 'the payout terms changed; read them again');
    }
    await this.prisma.payoutTermsAcceptance.upsert({
      where: { sellerId_version: { sellerId, version: current } },
      create: { sellerId, version: current, acceptedBy: actor.accountId, acceptedAt: now },
      update: {},
    });
    return this.terms(actor, now);
  }
}
