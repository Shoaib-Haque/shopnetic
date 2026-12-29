import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '@shopnetic/db';
import {
  RECO_CACHE_VERSION_KEY,
  localizedTextSchema,
  normaliseSearchTerm,
  type AdminRecoLookupResponse,
  type AdminRecoLookupRail,
  type LocalizedText,
  type RecoRail,
  type RecoRailSource,
  type RecoRailsQuery,
  type RecoRailsResponse,
  type RecoCompareResponse,
  type SearchDocument,
} from '@shopnetic/contracts';
import { PAID_PARTS_CTE } from '@shopnetic/payments';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { SearchService } from '../search/search.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { hashOpaqueToken } from '../identity/opaque-token.js';
import {
  assembleRails,
  candidateIds,
  explainRails,
  type ExplainedRail,
  interleave,
  type RailPlan,
  type RailStep,
  type ShownProducts,
} from './rail-assembly.js';

/** Candidates read per list: enough to fill 12 after filtering. */
export const CANDIDATES = 40;
/** RC-T26: rails without personal data, and the visitor's top categories, are cached 10 minutes. */
export const RAIL_CACHE_SECONDS = 600;
/** RC-T25: recently viewed keeps the last 20 products. */
export const RECENT_MAX = 20;
/** RC-P12: the visitor's top categories from the last 60 days; newer counts more. */
export const AFFINITY_DAYS = 60;
export const AFFINITY_TOP = 3;
/** "New in your categories": products added in the last 30 days. */
export const NEW_DAYS = 30;
/** RC-D8: the compare table shows this product and 3 others, with at most 6 attributes. */
export const COMPARE_OTHERS = 3;
export const COMPARE_ATTRIBUTES = 6;

const DAY_MS = 86_400_000;
const idsSchema = z.array(z.string().uuid());

export interface RailsContext {
  /** The `sn_vid` value, when the browser has one. */
  visitorToken: string | null;
  accountId: string | null;
  now?: Date;
}

/** Who is asking: their browsers (for history) and their switch (RC-P4). */
interface Person {
  visitorIds: string[];
  accountId: string | null;
  personalised: boolean;
  /** Key of the affinity cache. */
  key: string | null;
}

interface ProductInfo {
  categoryId: string;
  sellerId: string | null;
  sellerName: string | null;
}

interface CategoryInfo {
  id: string;
  name: LocalizedText | null;
  parentId: string | null;
  parentName: LocalizedText | null;
}

/** plan/52 RC2: `GET /reco/v1/rails` and `GET /reco/v1/compare` (RC-T22 to RC-T27). */
@Injectable()
export class RecoRailsService {
  private readonly logger = new Logger(RecoRailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly search: SearchService,
    private readonly shipping: ShippingPriceService,
  ) {}

  async rails(input: RecoRailsQuery, ctx: RailsContext): Promise<RecoRailsResponse> {
    const now = ctx.now ?? new Date();
    const query = await this.withCartProducts(input);
    const [person, disabled] = await Promise.all([this.person(ctx), this.disabledRails()]);
    const exclude = new Set([
      ...(query.exclude ?? []),
      ...(query.productIds ?? []),
      ...(query.productId ? [query.productId] : []),
    ]);
    const only = query.rails ? new Set(query.rails) : null;
    const plans = (await this.plans(query, person, now)).filter(
      (p) => !disabled.has(p.rail) && (!only || only.has(p.rail)),
    );
    const shown = await this.shown(candidateIds(plans));
    return { rails: assembleRails(plans, shown, exclude) };
  }

  /**
   * plan/52 RC-P16, RC-T38: "Why is this suggested?" for staff. The product page's rails with no
   * buyer (no history), from the same lists and filters buyers get; each rail shows every step's
   * counts, the step used and its products with the number behind the reason. A switched-off rail
   * is worked out on its own (it takes no products from the rails below). `null` = no product.
   */
  async lookup(productId: string): Promise<AdminRecoLookupResponse | null> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true, titleI18n: true, slug: true },
    });
    if (!product) return null;
    const nobody: Person = { visitorIds: [], accountId: null, personalised: false, key: null };
    const [plans, disabled, hidden, info] = await Promise.all([
      this.pdpPlans(productId, nobody),
      this.disabledRails(),
      this.prisma.recoHiddenProduct.findUnique({
        where: { productId },
        select: { productId: true },
      }),
      this.productInfo(productId),
    ]);
    const shown = await this.shown(candidateIds(plans));
    const exclude = new Set([productId]);
    const on = explainRails(
      plans.filter((p) => !disabled.has(p.rail)),
      shown,
      exclude,
      { stopAtWinner: false },
    );
    const off = explainRails(
      plans.filter((p) => disabled.has(p.rail)),
      shown,
      exclude,
      { stopAtWinner: false },
    );
    const byRail = new Map([...on, ...off].map((r) => [r.plan.rail, r]));
    const ordered = plans.flatMap((p) => byRail.get(p.rail) ?? []);
    const evidence = await this.evidence(productId, info?.categoryId ?? null, ordered);
    return {
      product: {
        productId: product.id,
        title: localized(product.titleI18n) ?? { en: product.slug },
        slug: product.slug,
      },
      hidden: hidden !== null,
      rails: ordered.map((r): AdminRecoLookupRail => {
        const step = r.chosen === null ? undefined : r.plan.steps[r.chosen];
        const source = step?.source ?? null;
        return {
          rail: r.plan.rail,
          enabled: !disabled.has(r.plan.rail),
          used: source,
          fallback: (r.chosen ?? 0) > 0,
          titleParams: { ...r.plan.titleParams, ...step?.titleParams },
          steps: r.steps.map((s, i) => ({
            ...s,
            titleParams: { ...r.plan.titleParams, ...r.plan.steps[i]?.titleParams },
          })),
          products: r.products.map((card) => ({
            productId: card.productId,
            title: card.title,
            slug: card.slug,
            evidence: source ? (evidence.get(`${source}:${card.productId}`) ?? null) : null,
          })),
        };
      }),
    };
  }

  /** Buyers or visitors behind each pair, units behind each best seller: `source:productId` → n. */
  private async evidence(
    productId: string,
    categoryId: string | null,
    rails: readonly ExplainedRail[],
  ): Promise<Map<string, number>> {
    const ids = [...new Set(rails.flatMap((r) => r.products.map((p) => p.productId)))];
    const out = new Map<string, number>();
    if (ids.length === 0) return out;
    const pairs = await this.prisma.recoProductPair.findMany({
      where: { productId, relatedProductId: { in: ids } },
      select: { kind: true, relatedProductId: true, evidence: true },
    });
    for (const p of pairs) out.set(`${p.kind}:${p.relatedProductId}`, p.evidence);
    const category = categoryId ? await this.category(categoryId) : null;
    const scopes: Array<[RecoRailSource, string]> = [];
    if (category) scopes.push(['best_in_category', category.id]);
    if (category?.parentId) scopes.push(['best_in_parent_category', category.parentId]);
    for (const [source, scope] of scopes) {
      const rows = await this.prisma.recoProductList.findMany({
        where: { list: 'best_category_30d', scope, productId: { in: ids } },
        select: { productId: true, score: true },
      });
      for (const r of rows) out.set(`${source}:${r.productId}`, Math.round(r.score));
    }
    return out;
  }

  /** RC3: the cart sends its lines as variants; they become `productIds`. */
  private async withCartProducts(query: RecoRailsQuery): Promise<RecoRailsQuery> {
    if (!query.variantIds || query.variantIds.length === 0) return query;
    const fromVariants = await this.ids(Prisma.sql`
      SELECT DISTINCT "product_id"::text AS "id" FROM "catalog"."variant"
      WHERE "id" = ANY(${query.variantIds}::uuid[])`);
    return { ...query, productIds: [...new Set([...(query.productIds ?? []), ...fromVariants])] };
  }

  /**
   * RC-T27, RC-D8: this product and up to 3 shown similar ones, with delivery to the buyer's
   * default address and the category's main attributes (first 6 that apply, axes first). Empty
   * when the product is not shown or has nothing to compare with.
   */
  async compare(productId: string, accountId: string | null): Promise<RecoCompareResponse> {
    const empty: RecoCompareResponse = { products: [], attributes: [] };
    const similar = await this.cached(`similar:${productId}`, () => this.similar(productId));
    const shown = await this.shown([productId, ...similar]);
    const self = shown.cards.get(productId);
    if (!self || !shown.sellers.has(productId)) return empty;
    const others = similar
      .filter((id) => shown.sellers.has(id) && shown.cards.has(id))
      .slice(0, COMPARE_OTHERS);
    if (others.length === 0) return empty;
    const products = [self, ...others.flatMap((id) => shown.cards.get(id) ?? [])];

    const options = await this.prisma.categoryOption.findMany({
      where: { categoryId: self.categoryId, applicability: { not: 'not_applicable' } },
      orderBy: [{ isVariantAxis: 'desc' }, { position: 'asc' }],
      select: { optionTypeId: true, optionType: { select: { nameI18n: true, deletedAt: true } } },
    });
    const attributes = options
      .filter((o) => !o.optionType.deletedAt)
      .flatMap((o) => {
        const name = localized(o.optionType.nameI18n);
        return name ? [{ optionTypeId: o.optionTypeId, name }] : [];
      })
      .slice(0, COMPARE_ATTRIBUTES);

    const typeIds = attributes.map((a) => a.optionTypeId);
    const productIds = products.map((p) => p.productId);
    const valueRows =
      typeIds.length > 0
        ? await this.prisma.$queryRaw<
            Array<{ product_id: string; option_type_id: string; label: unknown }>
          >`
            SELECT DISTINCT v."product_id"::text AS "product_id",
                   vov."option_type_id"::text AS "option_type_id",
                   ov."label_i18n" AS "label", ov."position"
            FROM "catalog"."variant_option_value" vov
            JOIN "catalog"."variant" v ON v."id" = vov."variant_id" AND v."deleted_at" IS NULL
            JOIN "catalog"."option_value" ov ON ov."id" = vov."option_value_id"
            WHERE v."product_id" = ANY(${productIds}::uuid[])
              AND vov."option_type_id" = ANY(${typeIds}::uuid[])
            ORDER BY ov."position"`
        : [];
    const values = new Map<string, Record<string, LocalizedText[]>>();
    for (const r of valueRows) {
      const label = localized(r.label);
      if (!label) continue;
      const own = values.get(r.product_id) ?? {};
      (own[r.option_type_id] ??= []).push(label);
      values.set(r.product_id, own);
    }

    const estimate = accountId ? await this.shipping.estimateForBuyer(accountId) : null;
    return {
      attributes,
      products: products.map((p) => ({
        product: p,
        delivery: p.isDigital ? ('instant' as const) : estimate,
        values: values.get(p.productId) ?? {},
      })),
    };
  }

  /** The rails of a surface, in display order (RC-T32 to RC-T34). */
  private async plans(query: RecoRailsQuery, person: Person, now: Date): Promise<RailPlan[]> {
    switch (query.surface) {
      case 'pdp':
        return query.productId ? this.pdpPlans(query.productId, person) : [];
      case 'home':
        return this.homePlans(person, now);
      case 'cart': {
        const sources = query.productIds ?? [];
        return [
          plan('cart_also_like', {}, [
            step('bought_together', await this.pairs('bought_together', sources)),
            step('also_bought', await this.pairs('also_bought', sources)),
            step('popular_now', await this.list('popular_now', 'global')),
          ]),
        ];
      }
      case 'confirmation': {
        if (!query.orderNumber || !person.accountId) return [];
        const sources = await this.orderProducts(query.orderNumber, person.accountId);
        if (sources.length === 0) return [];
        return [
          plan('confirmation_also_got', {}, [
            step('bought_together', await this.pairs('bought_together', sources)),
            step('also_bought', await this.pairs('also_bought', sources)),
          ]),
        ];
      }
      case 'category': {
        const category = query.categoryId ? await this.category(query.categoryId) : null;
        return category ? [await this.bestInCategoryPlan(category)] : [];
      }
      case 'search': {
        const term = query.q ? normaliseSearchTerm(query.q) : null;
        if (!term) return [];
        return [
          plan('searched_also_bought', { term }, [
            step('search_term', await this.cached(`term:${term}`, () => this.termProducts(term))),
          ]),
        ];
      }
      case 'empty':
        return [
          plan('popular_now', {}, [
            step('popular_now', await this.list('popular_now', 'global')),
            step('trending', await this.list('trending_7d', 'global')),
          ]),
        ];
      case 'orders':
        return person.accountId
          ? [plan('buy_again', {}, [step('bought_before', await this.buyAgain(person.accountId))])]
          : [];
    }
  }

  /** RC-T32: product page rails. */
  private async pdpPlans(productId: string, person: Person): Promise<RailPlan[]> {
    const info = await this.productInfo(productId);
    if (!info) return [];
    const category = await this.category(info.categoryId);
    const [together, alsoBought, alsoViewed, similar, bestCat] = await Promise.all([
      this.pairs('bought_together', [productId]),
      this.pairs('also_bought', [productId]),
      this.pairs('also_viewed', [productId]),
      this.cached(`similar:${productId}`, () => this.similar(productId)),
      this.list('best_category_30d', info.categoryId),
    ]);
    const catParams = category?.name ? { category: category.name } : {};
    const plans: RailPlan[] = [
      plan('bought_together', {}, [
        step('bought_together', together),
        step('also_bought', alsoBought),
      ]),
      plan('also_bought', {}, [
        step('also_bought', alsoBought),
        step('also_viewed', alsoViewed),
        step('best_in_category', bestCat, catParams),
      ]),
      plan('also_viewed', {}, [
        step('also_viewed', alsoViewed),
        step('similar', similar),
        step('best_in_category', bestCat, catParams),
      ]),
    ];
    if (info.sellerId) {
      const sellerId = info.sellerId;
      plans.push(
        plan('more_from_seller', info.sellerName ? { seller: info.sellerName } : {}, [
          step(
            'more_from_seller',
            await this.cached(`seller:${sellerId}`, () => this.moreFromSeller(sellerId)),
          ),
        ]),
      );
    }
    if (category) plans.push(await this.bestInCategoryPlan(category));
    if (person.personalised && person.visitorIds.length > 0) {
      plans.push(
        plan('recently_viewed', {}, [
          step('recently_viewed', await this.recentlyViewed(person.visitorIds)),
        ]),
      );
    }
    return plans;
  }

  /**
   * RC-T33: the home page's own rails (curated slots, New arrivals, Deals and Trending come from
   * the existing home endpoints). With the switch off, or no history, none of these is shown.
   */
  private async homePlans(person: Person, now: Date): Promise<RailPlan[]> {
    if (!person.personalised) return [];
    const plans: RailPlan[] = [];
    if (person.visitorIds.length > 0) {
      plans.push(
        plan('recently_viewed', {}, [
          step('recently_viewed', await this.recentlyViewed(person.visitorIds)),
        ]),
      );
    }
    const top = await this.topCategories(person, now);
    if (top.length > 0) {
      const lists = await Promise.all(top.map((c) => this.list('best_category_30d', c)));
      plans.push(plan('inspired_by_browsing', {}, [step('top_categories', interleave(lists))]));
    }
    if (person.accountId) {
      plans.push(
        plan('buy_again', {}, [step('bought_before', await this.buyAgain(person.accountId))]),
      );
    }
    if (top.length > 0) {
      plans.push(
        plan('deals_for_you', {}, [step('top_categories', await this.dealsIn(top, now))]),
        plan('new_in_categories', {}, [step('top_categories', await this.newIn(top, now))]),
      );
    }
    if (person.accountId) {
      const state = await this.stateOf(person.accountId);
      if (state) {
        plans.push(
          plan('popular_near_you', { state }, [
            step('state', await this.list('top_state_30d', state)),
          ]),
        );
      }
    }
    return plans;
  }

  /** Best sellers in the category, else in its parent (RC-T22). */
  private async bestInCategoryPlan(category: CategoryInfo): Promise<RailPlan> {
    const steps: RailStep[] = [
      step('best_in_category', await this.list('best_category_30d', category.id)),
    ];
    if (category.parentId && category.parentName) {
      steps.push(
        step('best_in_parent_category', await this.list('best_category_30d', category.parentId), {
          category: category.parentName,
        }),
      );
    }
    return plan('best_in_category', category.name ? { category: category.name } : {}, steps);
  }

  // ---------------------------------------------------------------------------------------------
  // Who is asking

  private async person(ctx: RailsContext): Promise<Person> {
    const visitor = ctx.visitorToken
      ? await this.prisma.recoVisitor.findUnique({
          where: { tokenHash: hashOpaqueToken(ctx.visitorToken) },
          select: { id: true, accountId: true, personalised: true },
        })
      : null;
    // A cookie linked to another account is not this person's history.
    const own =
      visitor && (!visitor.accountId || visitor.accountId === ctx.accountId) ? visitor : null;
    if (!ctx.accountId) {
      return {
        visitorIds: own ? [own.id] : [],
        accountId: null,
        personalised: own?.personalised ?? true,
        key: own ? `v:${own.id}` : null,
      };
    }
    const [pref, linked] = await Promise.all([
      this.prisma.recoAccountPref.findUnique({ where: { accountId: ctx.accountId } }),
      this.prisma.recoVisitor.findMany({
        where: { accountId: ctx.accountId },
        select: { id: true },
      }),
    ]);
    const ids = new Set(linked.map((v) => v.id));
    if (own) ids.add(own.id);
    return {
      visitorIds: [...ids],
      accountId: ctx.accountId,
      personalised: pref?.personalised ?? own?.personalised ?? true,
      // Clearing the history removes the browsers, so the list made from them is no longer found.
      key: `a:${ctx.accountId}:${hashOpaqueToken([...ids].sort().join())}`,
    };
  }

  private async disabledRails(): Promise<Set<RecoRail>> {
    const rows = await this.prisma.recoRailSetting.findMany({
      where: { enabled: false },
      select: { rail: true },
    });
    return new Set(rows.map((r) => r.rail));
  }

  // ---------------------------------------------------------------------------------------------
  // Shown products and cards (RC-T23, RC-T55)

  /**
   * Shown in the database (active, not deleted, not hidden by staff, an active buy box offer)
   * and in stock in the search index, which uses the same stock rule as the cards (digital
   * kinds, backorder). One query and one index call per request.
   */
  private async shown(ids: readonly string[]): Promise<ShownProducts> {
    if (ids.length === 0) return { sellers: new Map(), cards: new Map() };
    const rows = await this.prisma.$queryRaw<Array<{ id: string; seller_id: string | null }>>`
      SELECT p."id"::text AS "id",
             (ARRAY_AGG(b."winning_seller_id"::text ORDER BY b."winning_price_minor" ASC NULLS LAST))[1]
               AS "seller_id"
      FROM "catalog"."product" p
      JOIN "catalog"."variant" v ON v."product_id" = p."id" AND v."deleted_at" IS NULL
      JOIN "inventory"."buybox" b ON b."variant_id" = v."id"
      JOIN "inventory"."offer" o ON o."id" = b."winning_offer_id"
        AND o."status"::text = 'active' AND o."deleted_at" IS NULL
      WHERE p."id" = ANY(${ids}::uuid[]) AND p."status"::text = 'active' AND p."deleted_at" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "reco"."hidden_product" h WHERE h."product_id" = p."id")
      GROUP BY p."id"`;
    const sellers = new Map(rows.map((r) => [r.id, r.seller_id]));
    const hits: SearchDocument[] =
      sellers.size > 0 ? await this.search.findInStockByProductIds([...sellers.keys()]) : [];
    return { sellers, cards: new Map(hits.map((h) => [h.productId, h])) };
  }

  // ---------------------------------------------------------------------------------------------
  // Candidate lists without personal data (cached, RC-T26)

  /** Related products of one or more products, best first (several: scores added up). */
  private pairs(
    kind: 'bought_together' | 'also_bought' | 'also_viewed',
    sources: readonly string[],
  ): Promise<string[]> {
    if (sources.length === 0) return Promise.resolve([]);
    const load = () =>
      this.ids(Prisma.sql`
        SELECT "related_product_id"::text AS "id"
        FROM "reco"."product_pair"
        WHERE "kind" = ${kind}::"reco"."PairKind" AND "product_id" = ANY(${sources}::uuid[])
        GROUP BY "related_product_id"
        ORDER BY SUM("score") DESC, MAX("evidence") DESC, "related_product_id"
        LIMIT ${CANDIDATES}`);
    // Only one product's pairs are worth caching (a cart's mix is rarely asked twice).
    return sources.length === 1 ? this.cached(`pair:${kind}:${sources[0]}`, load) : load();
  }

  private list(
    kind: 'trending_7d' | 'popular_now' | 'best_category_30d' | 'top_state_30d',
    scope: string,
  ): Promise<string[]> {
    return this.cached(`list:${kind}:${scope}`, () =>
      this.ids(Prisma.sql`
        SELECT "product_id"::text AS "id" FROM "reco"."product_list"
        WHERE "list" = ${kind}::"reco"."ListKind" AND "scope" = ${scope}
        ORDER BY "rank" LIMIT ${CANDIDATES}`),
    );
  }

  private similar(productId: string): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT "similar_product_id"::text AS "id" FROM "reco"."similar_product"
      WHERE "product_id" = ${productId}::uuid
      ORDER BY "score" DESC, "similar_product_id" LIMIT ${CANDIDATES}`);
  }

  private termProducts(term: string): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT "product_id"::text AS "id" FROM "reco"."term_product"
      WHERE "term_norm" = ${term}
      ORDER BY "score" DESC, "product_id" LIMIT ${CANDIDATES}`);
  }

  /**
   * Products whose buy box seller (the winner of the cheapest variant, as on the card and in the
   * 3-per-seller rule) is this seller; best sellers of 7 days first, then newest. A product where
   * the seller wins only a dearer variant is someone else's card, so it is left out.
   */
  private moreFromSeller(sellerId: string): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT p."id"::text AS "id"
      FROM "catalog"."product" p
      JOIN "catalog"."variant" v ON v."product_id" = p."id" AND v."deleted_at" IS NULL
      JOIN "inventory"."buybox" b ON b."variant_id" = v."id" AND b."winning_offer_id" IS NOT NULL
      LEFT JOIN "reco"."product_list" pl
        ON pl."list" = 'trending_7d' AND pl."scope" = 'global' AND pl."product_id" = p."id"
      WHERE p."status"::text = 'active' AND p."deleted_at" IS NULL
      GROUP BY p."id"
      HAVING (ARRAY_AGG(b."winning_seller_id" ORDER BY b."winning_price_minor" ASC NULLS LAST))[1] = ${sellerId}::uuid
      ORDER BY MAX(COALESCE(pl."score", 0)) DESC, MAX(p."created_at") DESC, p."id"
      LIMIT ${CANDIDATES}`);
  }

  // ---------------------------------------------------------------------------------------------
  // Personal candidate lists (never cached, except the top categories)

  /** RC-T25: last 20 different products of the person's browsers, newest first. */
  private recentlyViewed(visitorIds: readonly string[]): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT "product_id"::text AS "id" FROM "reco"."product_view"
      WHERE "visitor_id" = ANY(${visitorIds}::uuid[])
      GROUP BY "product_id"
      ORDER BY MAX("created_at") DESC, "product_id"
      LIMIT ${RECENT_MAX}`);
  }

  /**
   * RC-P12: top 3 categories of the last 60 days. A view counts 1, an item in the cart 3, an
   * order line 5; each weight halves about every 3 weeks (e^(-age / 30 days)).
   */
  private topCategories(person: Person, now: Date): Promise<string[]> {
    if (!person.key || (person.visitorIds.length === 0 && !person.accountId)) {
      return Promise.resolve([]);
    }
    const since = new Date(now.getTime() - AFFINITY_DAYS * DAY_MS);
    const account = person.accountId;
    return this.cached(`aff:${person.key}`, () =>
      this.ids(Prisma.sql`
        WITH ev AS (
          SELECT pv."product_id", pv."created_at" AS "at", 1.0 AS "w"
          FROM "reco"."product_view" pv
          WHERE pv."visitor_id" = ANY(${person.visitorIds}::uuid[]) AND pv."created_at" >= ${since}
          UNION ALL
          SELECT v."product_id", ci."created_at", 3.0
          FROM "cart"."cart" c
          JOIN "cart"."cart_item" ci ON ci."cart_id" = c."id"
          JOIN "catalog"."variant" v ON v."id" = ci."variant_id"
          WHERE c."account_id" = ${account}::uuid AND c."deleted_at" IS NULL AND ci."created_at" >= ${since}
          UNION ALL
          SELECT l."product_id", o."placed_at", 5.0
          FROM "orders"."order" o
          JOIN "orders"."sub_order" so ON so."order_id" = o."id"
          JOIN "orders"."order_line" l ON l."sub_order_id" = so."id"
          WHERE o."account_id" = ${account}::uuid AND o."placed_at" >= ${since}
        )
        SELECT p."category_id"::text AS "id"
        FROM ev JOIN "catalog"."product" p ON p."id" = ev."product_id"
        GROUP BY p."category_id"
        ORDER BY SUM(ev."w" * EXP(-EXTRACT(EPOCH FROM (${now}::timestamptz - ev."at")) / 2592000.0)) DESC,
                 p."category_id"
        LIMIT ${AFFINITY_TOP}`),
    );
  }

  /** Products of these categories (and their sub-categories) on an offer sale now, biggest cut first. */
  private dealsIn(categoryIds: readonly string[], now: Date): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT p."id"::text AS "id"
      FROM "catalog"."category" top
      JOIN "catalog"."category" c ON (c."id" = top."id" OR c."path" <@ top."path") AND c."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."category_id" = c."id"
      JOIN "catalog"."variant" v ON v."product_id" = p."id" AND v."deleted_at" IS NULL
      JOIN "inventory"."buybox" b ON b."variant_id" = v."id"
      JOIN "inventory"."offer" o ON o."id" = b."winning_offer_id"
      WHERE top."id" = ANY(${categoryIds}::uuid[])
        AND o."sale_price_minor" IS NOT NULL AND o."sale_price_minor" < o."price_minor"
        AND (o."sale_starts_at" IS NULL OR o."sale_starts_at" <= ${now})
        AND (o."sale_ends_at" IS NULL OR o."sale_ends_at" > ${now})
      GROUP BY p."id"
      ORDER BY MAX(1 - o."sale_price_minor"::float / o."price_minor") DESC, p."id"
      LIMIT ${CANDIDATES}`);
  }

  /** Products of these categories (and sub-categories) added in the last 30 days, newest first. */
  private newIn(categoryIds: readonly string[], now: Date): Promise<string[]> {
    const since = new Date(now.getTime() - NEW_DAYS * DAY_MS);
    return this.ids(Prisma.sql`
      SELECT p."id"::text AS "id"
      FROM "catalog"."category" top
      JOIN "catalog"."category" c ON (c."id" = top."id" OR c."path" <@ top."path") AND c."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."category_id" = c."id"
      WHERE top."id" = ANY(${categoryIds}::uuid[]) AND p."created_at" >= ${since}
      GROUP BY p."id"
      ORDER BY MAX(p."created_at") DESC, p."id"
      LIMIT ${CANDIDATES}`);
  }

  /**
   * RC-T30: products of paid lines that were not cancelled, returned or refunded in full, newest
   * purchase first. Downloads and keys are left out (the buyer still owns them, RC-P7), and so are
   * categories bought once (`repeat_purchase` false).
   */
  private buyAgain(accountId: string): Promise<string[]> {
    return this.ids(Prisma.sql`
      WITH ${PAID_PARTS_CTE}
      SELECT l."product_id"::text AS "id"
      FROM paid_parts pp
      JOIN "orders"."sub_order" so ON so."id" = pp."sub_order_id"
        AND so."status"::text NOT IN ('cancelled', 'returned')
      JOIN "orders"."order" o ON o."id" = so."order_id" AND o."account_id" = ${accountId}::uuid
      JOIN "orders"."order_line" l ON l."sub_order_id" = so."id" AND l."replacement_of_line_id" IS NULL
      JOIN "catalog"."product" p ON p."id" = l."product_id" AND p."kind"::text = 'physical'
      JOIN "catalog"."category" c ON c."id" = p."category_id" AND c."repeat_purchase"
      WHERE l."qty" > COALESCE((
              SELECT SUM(rl."qty") FROM "payment"."refund_line" rl
              JOIN "payment"."refund" r ON r."id" = rl."refund_id" AND r."status"::text = 'succeeded'
              WHERE rl."order_line_id" = l."id"), 0)
          + COALESCE((
              SELECT SUM(rt."qty") FROM "orders"."return_line" rt
              WHERE rt."order_line_id" = l."id" AND rt."refund_items_minor" IS NOT NULL), 0)
      GROUP BY l."product_id"
      ORDER BY MAX(o."placed_at") DESC, l."product_id"
      LIMIT ${CANDIDATES}`);
  }

  /** RC-D7: the state of the default address, else of the last order. */
  private async stateOf(accountId: string): Promise<string | null> {
    const address = await this.prisma.address.findFirst({
      where: { accountId, isDefault: true, deletedAt: null },
      select: { state: true },
    });
    if (address) return address.state.trim().toUpperCase();
    const rows = await this.prisma.$queryRaw<Array<{ state: string | null }>>`
      SELECT UPPER(TRIM("shipping_address"->>'state')) AS "state" FROM "orders"."order"
      WHERE "account_id" = ${accountId}::uuid ORDER BY "placed_at" DESC LIMIT 1`;
    const state = rows[0]?.state ?? null;
    return state && /^[A-Z]{2}$/.test(state) ? state : null;
  }

  /** The products of the buyer's own order; another buyer's order number gives nothing. */
  private orderProducts(orderNumber: string, accountId: string): Promise<string[]> {
    return this.ids(Prisma.sql`
      SELECT DISTINCT l."product_id"::text AS "id"
      FROM "orders"."order" o
      JOIN "orders"."sub_order" so ON so."order_id" = o."id"
      JOIN "orders"."order_line" l ON l."sub_order_id" = so."id"
      WHERE o."order_number" = ${orderNumber} AND o."account_id" = ${accountId}::uuid`);
  }

  // ---------------------------------------------------------------------------------------------
  // Page context

  private async productInfo(productId: string): Promise<ProductInfo | null> {
    const rows = await this.prisma.$queryRaw<
      Array<{ category_id: string; seller_id: string | null; seller_name: string | null }>
    >`
      SELECT p."category_id"::text AS "category_id",
             (ARRAY_AGG(b."winning_seller_id"::text ORDER BY b."winning_price_minor" ASC NULLS LAST))[1] AS "seller_id",
             (ARRAY_AGG(b."winning_seller_name" ORDER BY b."winning_price_minor" ASC NULLS LAST))[1] AS "seller_name"
      FROM "catalog"."product" p
      LEFT JOIN "catalog"."variant" v ON v."product_id" = p."id" AND v."deleted_at" IS NULL
      LEFT JOIN "inventory"."buybox" b ON b."variant_id" = v."id" AND b."winning_offer_id" IS NOT NULL
      WHERE p."id" = ${productId}::uuid AND p."deleted_at" IS NULL
      GROUP BY p."id"`;
    const row = rows[0];
    return row
      ? { categoryId: row.category_id, sellerId: row.seller_id, sellerName: row.seller_name }
      : null;
  }

  private async category(categoryId: string): Promise<CategoryInfo | null> {
    const c = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: {
        id: true,
        nameI18n: true,
        parent: { select: { id: true, nameI18n: true, deletedAt: true } },
      },
    });
    if (!c) return null;
    const parent = c.parent && !c.parent.deletedAt ? c.parent : null;
    return {
      id: c.id,
      name: localized(c.nameI18n),
      parentId: parent?.id ?? null,
      parentName: parent ? localized(parent.nameI18n) : null,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers

  private async ids(sql: Prisma.Sql): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(sql);
    return rows.map((r) => r.id);
  }

  /**
   * RC-T26: a 10-minute Redis cache whose keys carry the jobs' version number. Redis failing never
   * fails a rail: the list is read from the database instead.
   */
  private async cached(key: string, load: () => Promise<string[]>): Promise<string[]> {
    let fullKey: string | null = null;
    try {
      const version = (await this.redis.client.get(RECO_CACHE_VERSION_KEY)) ?? '0';
      fullKey = `reco:c:${version}:${key}`;
      const hit = await this.redis.client.get(fullKey);
      if (hit !== null) {
        const parsed = idsSchema.safeParse(JSON.parse(hit));
        if (parsed.success) return parsed.data;
      }
    } catch (err) {
      this.logger.warn(
        `reco cache read failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      fullKey = null;
    }
    const ids = await load();
    if (fullKey) {
      this.redis.client
        .set(fullKey, JSON.stringify(ids), 'EX', RAIL_CACHE_SECONDS)
        .catch((err: unknown) =>
          this.logger.warn(
            `reco cache write failed: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }
    return ids;
  }
}

/**
 * Rails without the 3-per-seller cap (RC-P6): one seller by design, or the buyer's own history,
 * where the cap would hide products the buyer viewed or bought (owner, 2026-12-23).
 */
const UNCAPPED_RAILS: ReadonlySet<RecoRail> = new Set([
  'more_from_seller',
  'recently_viewed',
  'buy_again',
]);

function plan(rail: RecoRail, titleParams: RailPlan['titleParams'], steps: RailStep[]): RailPlan {
  return UNCAPPED_RAILS.has(rail)
    ? { rail, titleParams, steps, sellerCap: Number.POSITIVE_INFINITY }
    : { rail, titleParams, steps };
}

function step(
  source: RailStep['source'],
  ids: readonly string[],
  titleParams?: RailStep['titleParams'],
): RailStep {
  return titleParams ? { source, ids, titleParams } : { source, ids };
}

/** Names are stored as `{ en: … }`; a bad one is left out rather than sent empty. */
function localized(value: unknown): LocalizedText | null {
  const parsed = localizedTextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
