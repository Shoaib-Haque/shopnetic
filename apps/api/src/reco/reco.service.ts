import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  normaliseSearchTerm,
  type RecoClearHistoryResult,
  type RecoEvent,
  type RecoSettings,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashOpaqueToken } from '../identity/opaque-token.js';

/** A visit ends after 30 minutes without a view or search (plan/52 shorthand "Visit"). */
export const VISIT_GAP_MS = 30 * 60 * 1000;
/** RC-P3: the same product by the same visitor counts once per 30 minutes. */
export const VIEW_REPEAT_MS = 30 * 60 * 1000;
/** RC-P3: more views than this in an hour is a bot; the rest of that hour is not stored. */
export const VIEWS_PER_HOUR_MAX = 120;

/**
 * RC-P3: user agents that are not people. Kept short and broad; a missing user agent is a bot too.
 * Real browsers never send these words.
 */
const BOT_UA_RE =
  /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|curl|wget|python|httpclient|okhttp|axios|node-fetch|go-http|java\/|facebookexternalhit|embedly|monitor/i;

export function isBotUserAgent(ua: string | undefined): boolean {
  if (!ua || ua.trim().length === 0) return true;
  return BOT_UA_RE.test(ua);
}

export interface IngestContext {
  /** The raw `sn_vid` cookie value; only its hash is stored. */
  visitorToken: string;
  /** The signed-in buyer, or null for a guest. */
  accountId: string | null;
  userAgent: string | undefined;
  now?: Date;
}

export interface IngestResult {
  views: number;
  searches: number;
  railEvents: number;
  /**
   * True when this browser's cookie belongs to another account: nothing was stored and the BFF
   * makes a new cookie (RC-T14).
   */
  rotate: boolean;
}

type Tx = Prisma.TransactionClient;

const EMPTY: IngestResult = { views: 0, searches: 0, railEvents: 0, rotate: false };

/** plan/52 RC0: view, search and rail capture, and the buyer's switch (RC-T12..T15). */
@Injectable()
export class RecoService {
  constructor(private readonly prisma: PrismaService) {}

  async ingest(events: readonly RecoEvent[], ctx: IngestContext): Promise<IngestResult> {
    if (isBotUserAgent(ctx.userAgent)) return EMPTY;
    const now = ctx.now ?? new Date();
    const tokenHash = hashOpaqueToken(ctx.visitorToken);

    return this.prisma.$transaction(async (tx) => {
      const visitor = await this.lockVisitor(tx, tokenHash, ctx.accountId, now);
      if (visitor === 'rotate') return { ...EMPTY, rotate: true };
      if (!(await this.isPersonalised(tx, visitor.id, visitor.accountId))) return EMPTY;

      const visitId =
        visitor.currentVisitId && now.getTime() - visitor.lastSeenAt.getTime() <= VISIT_GAP_MS
          ? visitor.currentVisitId
          : randomUUID();

      const result: IngestResult = { ...EMPTY };
      const views = events.filter((e) => e.type === 'pdp_view');
      if (views.length > 0) {
        const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
        let budget =
          VIEWS_PER_HOUR_MAX -
          (await tx.recoProductView.count({
            where: { visitorId: visitor.id, createdAt: { gte: hourAgo } },
          }));
        const repeatSince = new Date(now.getTime() - VIEW_REPEAT_MS);
        const recent = await tx.recoProductView.findMany({
          where: {
            visitorId: visitor.id,
            productId: { in: views.map((v) => v.productId) },
            createdAt: { gte: repeatSince },
          },
          select: { productId: true },
        });
        const seen = new Set(recent.map((r) => r.productId));
        for (const v of views) {
          if (budget <= 0 || seen.has(v.productId)) continue;
          seen.add(v.productId);
          budget--;
          await tx.recoProductView.create({
            data: {
              visitorId: visitor.id,
              productId: v.productId,
              visitId,
              source: v.source,
              rail: v.source === 'rail' ? (v.rail ?? null) : null,
              createdAt: now,
            },
          });
          result.views++;
        }
      }

      const terms = new Set<string>();
      for (const e of events) {
        if (e.type !== 'search') continue;
        const term = normaliseSearchTerm(e.term);
        if (!term || terms.has(term)) continue;
        terms.add(term);
        // One row per term and visit: the search page renders more than once.
        const dup = await tx.recoSearchEvent.findFirst({
          where: { visitorId: visitor.id, visitId, termNorm: term },
          select: { id: true },
        });
        if (dup) continue;
        await tx.recoSearchEvent.create({
          data: {
            visitorId: visitor.id,
            visitId,
            termNorm: term,
            resultCount: e.resultCount,
            createdAt: now,
          },
        });
        result.searches++;
      }

      for (const e of events) {
        if (e.type !== 'rail_impression' && e.type !== 'rail_click') continue;
        await tx.recoRailEvent.create({
          data: {
            visitorId: visitor.id,
            rail: e.rail,
            surface: e.surface,
            kind: e.type === 'rail_click' ? 'click' : 'impression',
            productIds: e.type === 'rail_click' ? [e.productId] : [...new Set(e.productIds)],
            createdAt: now,
          },
        });
        result.railEvents++;
      }

      const touched = result.views > 0 || result.searches > 0;
      await tx.recoVisitor.update({
        where: { id: visitor.id },
        data: touched ? { lastSeenAt: now, currentVisitId: visitId } : { lastSeenAt: now },
      });
      return result;
    });
  }

  /** RC-T14: after sign-in the browser's history becomes the account's. */
  async link(visitorToken: string, accountId: string): Promise<{ rotate: boolean }> {
    const tokenHash = hashOpaqueToken(visitorToken);
    return this.prisma.$transaction(async (tx) => {
      const visitor = await this.lockVisitor(tx, tokenHash, accountId, new Date());
      return { rotate: visitor === 'rotate' };
    });
  }

  async getAccountSettings(accountId: string): Promise<RecoSettings> {
    const pref = await this.prisma.recoAccountPref.findUnique({ where: { accountId } });
    return { personalised: pref?.personalised ?? true };
  }

  /** RC-P4: the switch follows the account onto every browser it signed in on. */
  async setAccountSettings(accountId: string, settings: RecoSettings): Promise<RecoSettings> {
    await this.prisma.$transaction([
      this.prisma.recoAccountPref.upsert({
        where: { accountId },
        create: { accountId, personalised: settings.personalised },
        update: { personalised: settings.personalised },
      }),
      this.prisma.recoVisitor.updateMany({
        where: { accountId },
        data: { personalised: settings.personalised },
      }),
    ]);
    return { personalised: settings.personalised };
  }

  async getVisitorSettings(visitorToken: string): Promise<RecoSettings> {
    const visitor = await this.prisma.recoVisitor.findUnique({
      where: { tokenHash: hashOpaqueToken(visitorToken) },
      select: { personalised: true },
    });
    return { personalised: visitor?.personalised ?? true };
  }

  /** RC-P4, guest: kept on this browser's visitor row (made if missing). */
  async setVisitorSettings(visitorToken: string, settings: RecoSettings): Promise<RecoSettings> {
    const tokenHash = hashOpaqueToken(visitorToken);
    await this.prisma.recoVisitor.upsert({
      where: { tokenHash },
      create: { tokenHash, personalised: settings.personalised },
      update: { personalised: settings.personalised },
    });
    return { personalised: settings.personalised };
  }

  /**
   * RC-T14 "Clear my history": every browser of the account loses its views, searches and rail
   * events, and the visitor rows go, so an old cookie starts empty. The switch stays as it was.
   */
  async clearAccountHistory(accountId: string): Promise<RecoClearHistoryResult> {
    return this.prisma.$transaction(async (tx) => {
      const visitors = await tx.recoVisitor.findMany({
        where: { accountId },
        select: { id: true },
      });
      const ids = visitors.map((v) => v.id);
      if (ids.length === 0) return { views: 0, searches: 0 };
      const views = await tx.recoProductView.deleteMany({ where: { visitorId: { in: ids } } });
      const searches = await tx.recoSearchEvent.deleteMany({ where: { visitorId: { in: ids } } });
      await tx.recoRailEvent.deleteMany({ where: { visitorId: { in: ids } } });
      await tx.recoVisitor.deleteMany({ where: { id: { in: ids } } });
      return { views: views.count, searches: searches.count };
    });
  }

  /**
   * The visitor row of this cookie, locked for the batch (two beacons at once must not both start
   * a visit or both store the same view). Made when missing; linked to the account on first sight.
   * `rotate` when the cookie already belongs to another account.
   */
  private async lockVisitor(
    tx: Tx,
    tokenHash: string,
    accountId: string | null,
    now: Date,
  ): Promise<
    | { id: string; accountId: string | null; currentVisitId: string | null; lastSeenAt: Date }
    | 'rotate'
  > {
    await tx.$executeRaw(
      // Made without an account; the link below copies the account's switch onto it.
      Prisma.sql`INSERT INTO "reco"."visitor" ("id", "token_hash", "created_at", "last_seen_at")
                 VALUES (${randomUUID()}::uuid, ${tokenHash}, ${now}, ${now})
                 ON CONFLICT ("token_hash") DO NOTHING`,
    );
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        account_id: string | null;
        current_visit_id: string | null;
        last_seen_at: Date;
      }>
    >(
      Prisma.sql`SELECT "id", "account_id", "current_visit_id", "last_seen_at"
                 FROM "reco"."visitor" WHERE "token_hash" = ${tokenHash} FOR UPDATE`,
    );
    const row = rows[0];
    if (!row) throw new Error('reco visitor row missing after insert');
    if (accountId && row.account_id && row.account_id !== accountId) return 'rotate';
    if (accountId && !row.account_id) {
      const pref = await tx.recoAccountPref.findUnique({ where: { accountId } });
      await tx.recoVisitor.update({
        where: { id: row.id },
        data: { accountId, ...(pref ? { personalised: pref.personalised } : {}) },
      });
    }
    return {
      id: row.id,
      accountId: accountId ?? row.account_id,
      currentVisitId: row.current_visit_id,
      lastSeenAt: row.last_seen_at,
    };
  }

  /** RC-P4: the account's switch wins; a guest's is on the visitor row. */
  private async isPersonalised(
    tx: Tx,
    visitorId: string,
    accountId: string | null,
  ): Promise<boolean> {
    if (accountId) {
      const pref = await tx.recoAccountPref.findUnique({ where: { accountId } });
      if (pref) return pref.personalised;
    }
    const v = await tx.recoVisitor.findUniqueOrThrow({
      where: { id: visitorId },
      select: { personalised: true },
    });
    return v.personalised;
  }
}
