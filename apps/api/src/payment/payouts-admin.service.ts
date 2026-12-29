import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Permission, can, type Actor } from '@shopnetic/auth';
import {
  payoutIneligibleReasonSchema,
  type ListPayoutRunsQuery,
  type ListSellerPayoutsQuery,
  type PayoutHoldInput,
  type PayoutOutsideInput,
  type PayoutPauseInput,
  type PayoutReserveInput,
  type PayoutRunDetail,
  type PayoutRunSkippedSeller,
  type PayoutRunView,
  type PayoutsOverview,
  type SellerPayoutChangedPayload,
  type SellerPayoutSummary,
  type SellerPayoutView,
} from '@shopnetic/contracts';
import { Prisma, type PayoutRun, type SellerPayout } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  PAYOUT_RUN_HOUR_UTC,
  loadSellerPayoutState,
  lockSellerPayouts,
  payoutEligibility,
  payoutOutsideJournal,
  payoutWeekOf,
  postJournal,
} from '@shopnetic/payments';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PayoutRunQueueService } from '../queue/payout-run-queue.service.js';
import { writeSellerOutbox } from '../seller/seller-outbox.js';
import { readSellerPayout } from './seller-payout-read.js';
import { afterCursor } from '../reviews/after-cursor.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const TX = { timeout: 30_000, maxWait: 5_000 } as const;

const skippedDetailSchema = z.array(
  z.object({
    sellerId: z.string().uuid(),
    payableMinor: z.number().int(),
    reasons: z.array(payoutIneligibleReasonSchema),
  }),
);

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Next Monday 03:00 UTC from `now` (plan/45 PO-T12). */
export function nextPayoutRunAt(now: Date): Date {
  const due = new Date(payoutWeekOf(now).getTime() + PAYOUT_RUN_HOUR_UTC * HOUR_MS);
  return now.getTime() < due.getTime() ? due : new Date(due.getTime() + 7 * DAY_MS);
}

export function stripeTransferUrl(ref: string | null): string | null {
  if (!ref || !ref.startsWith('tr_')) return null;
  return `https://dashboard.stripe.com/test/connect/transfers/${encodeURIComponent(ref)}`;
}

/** Edit guard: `null` means "no settings row yet"; anything else must match exactly (ms). */
function assertExpected(current: Date | null, expected: string | null): void {
  const now = current ? current.toISOString() : null;
  if (now !== expected) {
    throw AppError.conflict('CONFLICT', 'payout settings were changed by someone else');
  }
}

type PayoutRow = SellerPayout;

/** Admin payout screens (plan/45 P3, PO-T25 – PO-T26). */
@Injectable()
export class PayoutsAdminService {
  private readonly recordSeller: ReturnType<typeof auditRecordFor>;
  private readonly recordControl: ReturnType<typeof auditRecordFor>;
  private readonly recordRun: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    audit: AuditService,
    private readonly runQueue: PayoutRunQueueService,
  ) {
    this.recordSeller = auditRecordFor(audit, 'seller');
    this.recordControl = auditRecordFor(audit, 'payout_control');
    this.recordRun = auditRecordFor(audit, 'payout_run');
  }

  private capabilities(actor: Actor) {
    return {
      manage: can(actor, Permission.PAYOUT_MANAGE),
      pause: can(actor, Permission.PAYOUT_PAUSE_ALL),
    };
  }

  private async emailsOf(ids: Array<string | null>): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((v): v is string => v !== null))];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.account.findMany({
      where: { id: { in: unique } },
      select: { id: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, r.email]));
  }

  private async sellerNamesOf(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.seller.findMany({
      where: { id: { in: unique } },
      select: { id: true, legalName: true, shop: { select: { displayName: true } } },
    });
    return new Map(rows.map((r) => [r.id, r.shop?.displayName ?? r.legalName]));
  }

  private async payoutViews(rows: PayoutRow[]): Promise<SellerPayoutView[]> {
    const [names, emails] = await Promise.all([
      this.sellerNamesOf(rows.map((r) => r.sellerId)),
      this.emailsOf(rows.map((r) => r.createdBy)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      runWeek: r.runWeek ? day(r.runWeek) : null,
      sellerId: r.sellerId,
      sellerName: names.get(r.sellerId) ?? '(deleted)',
      method: r.method,
      amountMinor: Number(r.amountMinor),
      currency: r.currency.trim(),
      status: r.status,
      stripeTransferRef: r.stripeTransferRef,
      stripeDashboardUrl: stripeTransferUrl(r.stripeTransferRef),
      failureCode: r.failureCode,
      reference: r.reference,
      note: r.note,
      createdByName: r.createdBy ? (emails.get(r.createdBy) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private runView(r: PayoutRun): PayoutRunView {
    return {
      week: day(r.week),
      status: r.status,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      sellersPaid: r.sellersPaid,
      totalMinor: Number(r.totalMinor),
      skipped: r.skipped,
      failed: r.failed,
      errorCode: r.errorCode,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Page: overview, runs, payouts
  // -------------------------------------------------------------------------------------------

  async overview(actor: Actor, now = new Date()): Promise<PayoutsOverview> {
    const control = await this.prisma.payoutControl.findUnique({ where: { id: 1 } });
    const emails = await this.emailsOf([control?.pausedBy ?? null]);
    return {
      control: {
        paused: control?.paused ?? false,
        pausedReason: control?.pausedReason ?? null,
        pausedByName: control?.pausedBy ? (emails.get(control.pausedBy) ?? null) : null,
        pausedAt: control?.pausedAt ? control.pausedAt.toISOString() : null,
        updatedAt: control ? control.updatedAt.toISOString() : null,
      },
      can: this.capabilities(actor),
      nextRunAt: nextPayoutRunAt(now).toISOString(),
    };
  }

  async listRuns(
    query: ListPayoutRunsQuery,
  ): Promise<{ items: PayoutRunView[]; nextCursor: string | null }> {
    const rows = await this.prisma.payoutRun.findMany({
      where: query.cursor ? { week: { lt: new Date(`${query.cursor}T00:00:00Z`) } } : {},
      orderBy: { week: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.runView(r)),
      nextCursor: rows.length > query.limit && last ? day(last.week) : null,
    };
  }

  async runDetail(week: string): Promise<PayoutRunDetail> {
    const weekDate = new Date(`${week}T00:00:00Z`);
    const run = await this.prisma.payoutRun.findUnique({ where: { week: weekDate } });
    if (!run) throw new AppError('NOT_FOUND', 404, { detail: 'payout run not found' });
    const rows = await this.prisma.sellerPayout.findMany({
      where: { runWeek: weekDate },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const parsed = skippedDetailSchema.safeParse(run.skippedDetail);
    let skippedSellers: PayoutRunSkippedSeller[] | null = null;
    if (run.skippedDetail !== null && parsed.success) {
      const names = await this.sellerNamesOf(parsed.data.map((s) => s.sellerId));
      skippedSellers = parsed.data.map((s) => ({
        ...s,
        sellerName: names.get(s.sellerId) ?? '(deleted)',
      }));
    }
    return { run: this.runView(run), payouts: await this.payoutViews(rows), skippedSellers };
  }

  async listPayouts(
    query: ListSellerPayoutsQuery,
  ): Promise<{ items: SellerPayoutView[]; nextCursor: string | null }> {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = new Date(`${query.from}T00:00:00Z`);
    if (query.to) createdAt.lt = new Date(new Date(`${query.to}T00:00:00Z`).getTime() + DAY_MS);
    const rows = await this.prisma.sellerPayout.findMany({
      where: {
        ...afterCursor(query.cursor).where,
        ...(query.sellerId ? { sellerId: query.sellerId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.method ? { method: query.method } : {}),
        ...(query.from || query.to ? { createdAt } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...afterCursor(query.cursor).page,
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: await this.payoutViews(page),
      nextCursor: rows.length > query.limit && last ? last.id : null,
    };
  }

  /** "Retry failed" (PO-T16): the workers retry the week's open rows with their own keys. */
  async retryRun(week: string, actor: Actor, meta: RequestMeta): Promise<{ open: number }> {
    const weekDate = new Date(`${week}T00:00:00Z`);
    const run = await this.prisma.payoutRun.findUnique({ where: { week: weekDate } });
    if (!run) throw new AppError('NOT_FOUND', 404, { detail: 'payout run not found' });
    const open = await this.prisma.sellerPayout.count({
      where: { runWeek: weekDate, status: { in: ['pending', 'failed'] } },
    });
    if (open === 0) {
      throw new AppError('PAYOUT_NOTHING_TO_RETRY', 409, {
        detail: 'this run has no failed payouts',
      });
    }
    await this.runQueue.enqueueRetry(week);
    await this.recordRun(actor, 'payout.retry_requested', week, meta, { after: { week, open } });
    return { open };
  }

  // -------------------------------------------------------------------------------------------
  // Pause switch (Super Admin, PO-D9)
  // -------------------------------------------------------------------------------------------

  async setPaused(
    paused: boolean,
    input: PayoutPauseInput,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<PayoutsOverview> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ paused: boolean; updatedAt: Date }>>(Prisma.sql`
        SELECT "paused", "updated_at" AS "updatedAt"
        FROM "payment"."payout_control" WHERE "id" = 1 FOR UPDATE`);
      const current = locked[0] ?? null;
      assertExpected(current?.updatedAt ?? null, input.expectedUpdatedAt);
      if ((current?.paused ?? false) === paused) {
        throw AppError.conflict(
          'CONFLICT',
          paused ? 'payouts are already paused' : 'payouts are not paused',
        );
      }
      const data = paused
        ? { paused: true, pausedReason: input.reason, pausedBy: actor.accountId, pausedAt: now }
        : { paused: false, pausedReason: null, pausedBy: null, pausedAt: null };
      await tx.payoutControl.upsert({
        where: { id: 1 },
        create: { id: 1, ...data, updatedAt: now },
        update: { ...data, updatedAt: now },
      });
      await this.recordControl(
        actor,
        paused ? 'payout.paused' : 'payout.resumed',
        '1',
        meta,
        { before: { paused: !paused }, after: { paused }, reason: input.reason },
        tx,
      );
    });
    return this.overview(actor, now);
  }

  // -------------------------------------------------------------------------------------------
  // Seller window (PO-T26)
  // -------------------------------------------------------------------------------------------

  async sellerSummary(
    sellerId: string,
    actor: Actor,
    now = new Date(),
  ): Promise<SellerPayoutSummary> {
    const read = await readSellerPayout(this.prisma, sellerId, now);
    if (!read) throw new AppError('NOT_FOUND', 404, { detail: 'seller not found' });
    const { state, setting, termsVersion, nextHold, last } = read;
    const e = payoutEligibility(state.eligibility);
    const emails = await this.emailsOf([setting?.heldBy ?? null]);
    const b = state.balances;
    return {
      sellerId,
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
      setting: {
        hold: setting?.hold ?? false,
        holdReason: setting?.holdReason ?? null,
        heldAt: setting?.heldAt ? setting.heldAt.toISOString() : null,
        heldByName: setting?.heldBy ? (emails.get(setting.heldBy) ?? null) : null,
        reservePercent: setting?.reservePercent ?? 0,
        reserveDays: setting?.reserveDays ?? null,
        reserveReason: setting?.reserveReason ?? null,
        owedSince: setting?.owedSince ? setting.owedSince.toISOString() : null,
        bankChangedAt: setting?.bankChangedAt ? setting.bankChangedAt.toISOString() : null,
        payWhileSuspended: setting?.payWhileSuspended ?? false,
        payWhileSuspendedReason: setting?.payWhileSuspendedReason ?? null,
        updatedAt: setting ? setting.updatedAt.toISOString() : null,
      },
      termsVersion,
      termsAccepted: state.eligibility.termsAccepted,
      nextReserveReleaseAt: nextHold ? nextHold.releaseAt.toISOString() : null,
      lastPayouts: await this.payoutViews(last),
      can: this.capabilities(actor),
    };
  }

  /**
   * One seller change: advisory lock, edit guard, the change, audit and the seller outbox event,
   * all in one transaction.
   */
  private async changeSeller(
    sellerId: string,
    expectedUpdatedAt: string | null,
    apply: (
      tx: Prisma.TransactionClient,
      ctx: { accountId: string; now: Date },
    ) => Promise<Omit<SellerPayoutChangedPayload, 'sellerId' | 'accountId'>>,
  ): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const seller = await tx.seller.findUnique({
        where: { id: sellerId },
        select: { accountId: true },
      });
      if (!seller) throw new AppError('NOT_FOUND', 404, { detail: 'seller not found' });
      await lockSellerPayouts(tx, sellerId);
      const setting = await tx.sellerPayoutSetting.findUnique({
        where: { sellerId },
        select: { updatedAt: true },
      });
      assertExpected(setting?.updatedAt ?? null, expectedUpdatedAt);
      const event = await apply(tx, { accountId: seller.accountId, now });
      const payload: SellerPayoutChangedPayload = {
        sellerId,
        accountId: seller.accountId,
        ...event,
      };
      await writeSellerOutbox(tx, 'seller', DomainEvent.SELLER_PAYOUT_CHANGED, sellerId, payload);
    }, TX);
  }

  async setHold(
    sellerId: string,
    hold: boolean,
    input: PayoutHoldInput,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerPayoutSummary> {
    await this.changeSeller(sellerId, input.expectedUpdatedAt, async (tx, { now }) => {
      const before = await tx.sellerPayoutSetting.findUnique({
        where: { sellerId },
        select: { hold: true, holdReason: true },
      });
      if ((before?.hold ?? false) === hold) {
        throw AppError.conflict(
          'CONFLICT',
          hold ? 'payouts are already on hold' : 'payouts are not on hold',
        );
      }
      const data = hold
        ? { hold: true, holdReason: input.reason, heldBy: actor.accountId, heldAt: now }
        : { hold: false, holdReason: null, heldBy: null, heldAt: null };
      await tx.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, ...data, updatedAt: now },
        update: { ...data, updatedAt: now },
      });
      await this.recordSeller(
        actor,
        hold ? 'payout.hold_set' : 'payout.hold_released',
        sellerId,
        meta,
        {
          before: { hold: before?.hold ?? false, holdReason: before?.holdReason ?? null },
          after: { hold, holdReason: hold ? input.reason : null },
          reason: input.reason,
        },
        tx,
      );
      return {
        kind: hold ? 'held' : 'hold_released',
        reason: input.reason,
        reservePercent: null,
        reserveDays: null,
        amountMinor: null,
        reference: null,
        payoutId: null,
      };
    });
    return this.sellerSummary(sellerId, actor);
  }

  /**
   * plan/53 SD-P11 "Release held payout": lets the weekly run pay a suspended seller (or takes
   * that back). Only while the seller is suspended; a new suspension resets it.
   */
  async setPayWhileSuspended(
    sellerId: string,
    on: boolean,
    input: PayoutHoldInput,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerPayoutSummary> {
    await this.changeSeller(sellerId, input.expectedUpdatedAt, async (tx, { now }) => {
      const seller = await tx.seller.findUnique({
        where: { id: sellerId },
        select: { status: true },
      });
      if (on && seller?.status !== 'suspended') {
        throw AppError.conflict('CONFLICT', 'the seller is not suspended');
      }
      const before = await tx.sellerPayoutSetting.findUnique({
        where: { sellerId },
        select: { payWhileSuspended: true },
      });
      if ((before?.payWhileSuspended ?? false) === on) {
        throw AppError.conflict(
          'CONFLICT',
          on ? 'payouts are already released' : 'payouts are not released',
        );
      }
      const data = on
        ? {
            payWhileSuspended: true,
            payWhileSuspendedReason: input.reason,
            payWhileSuspendedBy: actor.accountId,
            payWhileSuspendedAt: now,
          }
        : {
            payWhileSuspended: false,
            payWhileSuspendedReason: null,
            payWhileSuspendedBy: null,
            payWhileSuspendedAt: null,
          };
      await tx.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, ...data, updatedAt: now },
        update: { ...data, updatedAt: now },
      });
      await this.recordSeller(
        actor,
        on ? 'payout.suspended_release_set' : 'payout.suspended_release_removed',
        sellerId,
        meta,
        {
          before: { payWhileSuspended: before?.payWhileSuspended ?? false },
          after: { payWhileSuspended: on },
          reason: input.reason,
        },
        tx,
      );
      return {
        kind: on ? 'hold_released' : 'held',
        reason: input.reason,
        reservePercent: null,
        reserveDays: null,
        amountMinor: null,
        reference: null,
        payoutId: null,
      };
    });
    return this.sellerSummary(sellerId, actor);
  }

  async setReserve(
    sellerId: string,
    input: PayoutReserveInput,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerPayoutSummary> {
    await this.changeSeller(sellerId, input.expectedUpdatedAt, async (tx, { now }) => {
      const before = await tx.sellerPayoutSetting.findUnique({
        where: { sellerId },
        select: { reservePercent: true, reserveDays: true, reserveReason: true },
      });
      const reserveDays = input.percent === 0 ? null : input.days;
      const data = { reservePercent: input.percent, reserveDays, reserveReason: input.reason };
      await tx.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, ...data, updatedAt: now },
        update: { ...data, updatedAt: now },
      });
      await this.recordSeller(
        actor,
        'payout.reserve_set',
        sellerId,
        meta,
        {
          before: {
            reservePercent: before?.reservePercent ?? 0,
            reserveDays: before?.reserveDays ?? null,
          },
          after: { reservePercent: input.percent, reserveDays },
          reason: input.reason,
        },
        tx,
      );
      return {
        kind: 'reserve_changed',
        reason: input.reason,
        reservePercent: input.percent,
        reserveDays,
        amountMinor: null,
        reference: null,
        payoutId: null,
      };
    });
    return this.sellerSummary(sellerId, actor);
  }

  /** PO-T7: Dr `seller_available` / Cr `cash_office`, amount ≤ payable at that moment. */
  async recordOutside(
    sellerId: string,
    input: PayoutOutsideInput,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerPayoutSummary> {
    await this.changeSeller(sellerId, input.expectedUpdatedAt, async (tx, { now }) => {
      const state = await loadSellerPayoutState(tx, sellerId, now);
      if (!state) throw new AppError('NOT_FOUND', 404, { detail: 'seller not found' });
      const payable = payoutEligibility(state.eligibility).payableMinor;
      const max = payable > 0n ? payable : 0n;
      if (BigInt(input.amountMinor) > max) {
        throw new AppError('PAYOUT_AMOUNT_TOO_HIGH', 422, {
          detail: 'amount is more than the seller can be paid',
          extra: { payableMinor: Number(max) },
        });
      }
      const payoutId = randomUUID();
      await tx.sellerPayout.create({
        data: {
          id: payoutId,
          sellerId,
          method: 'outside_stripe',
          amountMinor: BigInt(input.amountMinor),
          status: 'sent',
          idempotencyKey: `outside:${payoutId}`,
          reference: input.reference,
          note: input.note,
          createdBy: actor.accountId,
        },
      });
      await postJournal(tx, {
        ...payoutOutsideJournal(payoutId, sellerId, BigInt(input.amountMinor)),
        description: `Paid outside Stripe, reference ${input.reference}`.slice(0, 200),
      });
      // Moves the edit guard so a second tab sees the newest payable amount.
      await tx.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, updatedAt: now },
        update: { updatedAt: now },
      });
      await this.recordSeller(
        actor,
        'payout.outside_recorded',
        sellerId,
        meta,
        {
          after: {
            payoutId,
            amountMinor: input.amountMinor,
            reference: input.reference,
            note: input.note,
          },
        },
        tx,
      );
      return {
        kind: 'outside_recorded',
        reason: null,
        reservePercent: null,
        reserveDays: null,
        amountMinor: input.amountMinor,
        reference: input.reference,
        payoutId,
      };
    });
    return this.sellerSummary(sellerId, actor);
  }
}
