import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import {
  loadCampaignPricingFacts,
  resolveCampaignLines,
  type Cart,
  type CartItem,
  type CartItemAlert,
  type CartItemAlertChangeType,
  type Prisma,
} from '@shopnetic/db';
import {
  activeSalePriceMinor,
  cartItemSnapshotSchema,
  computeDealClaimedPct,
  effectivePriceMinor,
  PLATFORM_LINE_QTY_CAP,
  dealNeedsLowerQty,
  type CartLineItem,
  type CartResponse,
  type SellerCartGroup,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadProductDepartments } from '../catalog/product-department.js';
import { OfferService } from '../inventory/offer.service.js';
import { SellerService } from '../seller/seller.service.js';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import {
  computeSpendTierNudges,
  evaluateSessionCoupons,
  type LineForEval,
} from '../coupons/coupon-eval.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { loadLiveSpendTiers } from '../coupons/spend-tier-loader.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { loadLiveDeals } from '../coupons/bogo-deal-loader.js';
import { computeDealNudges } from '../coupons/bogo-eval.js';
import { toAppliedDealView, toDealNudgeView } from '../coupons/bogo-views.js';
import { computeVolumeNudges, priceLines, type VolumeLineInput } from '../coupons/volume-eval.js';
import { loadLiveVolumeRules } from '../coupons/volume-price-loader.js';

interface CartWithItemsAndAlerts extends Cart {
  items: CartItem[];
  alerts: CartItemAlert[];
}

/** Reasons a line is unavailable; a line carries at most one of these open at a time. */
const BLOCKING_TYPES: CartItemAlertChangeType[] = [
  'listing_removed',
  'seller_suspended',
  'listing_paused',
  'out_of_stock',
];

@Injectable()
export class CartRevalidationService {
  private readonly logger = new Logger(CartRevalidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly offerService: OfferService,
    private readonly sellerService: SellerService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
    @Optional() private readonly spendTiers?: SpendTierService,
    @Optional() private readonly bogoDeals?: BogoDealService,
    @Optional() private readonly shippingPrices?: ShippingPriceService,
  ) {}

  async revalidate(cart: CartWithItemsAndAlerts): Promise<CartResponse> {
    const lineCap = Math.min(
      PLATFORM_LINE_QTY_CAP,
      Math.max(1, this.env?.CART_LINE_QTY_CAP ?? PLATFORM_LINE_QTY_CAP),
    );
    const availableLines: CartLineItem[] = [];
    const availableEvalLines: (LineForEval & { variantId: string })[] = [];
    const unavailableLines: CartLineItem[] = [];
    const handlingDaysByLine = new Map<string, number>();
    // plan/51 DG-T35: digital lines have no shipping, zone or delivery day.
    const digitalLineIds = new Set<string>();
    /** C5: list and sale price per available line, for the volume pass after the loop (VP5). */
    const listAndSale = new Map<
      string,
      { listPriceMinor: bigint; salePriceMinor: bigint | null }
    >();

    for (const item of cart.items) {
      let isAvailable = true;
      let availableStock = 0;
      let livePriceMinor = item.addedPriceMinor;
      let isOnSale = false;
      let currentSellerName = '';
      let isSellerApproved = true;
      let offerMinQty = 1;
      let offerMaxQty: number | null = null;

      try {
        const offer = await this.offerService.get(item.offerId);
        currentSellerName = offer.sellerName;
        handlingDaysByLine.set(item.id, offer.handlingDays);
        availableStock = Math.max(0, offer.totalAvailable);
        offerMinQty = offer.minQty ?? 1;
        offerMaxQty = offer.maxQty ?? null;
        if (offer.productKind === 'digital_file') offerMaxQty = 1; // plan/51 DG-P10
        if (offer.productKind !== 'physical') digitalLineIds.add(item.id);

        try {
          const seller = await this.sellerService.get(offer.sellerId);
          if (seller.status !== 'approved') {
            isSellerApproved = false;
          }
        } catch {
          isSellerApproved = false;
        }

        if (offer.deletedAt) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'listing_removed', 'blocking', {}, {});
        } else if (!isSellerApproved) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'seller_suspended', 'blocking', {}, {});
        } else if (
          offer.status === 'out_of_stock' ||
          (offer.status === 'active' && availableStock <= 0)
        ) {
          // Inventory flips the offer to out_of_stock when stock hits 0 — tell the buyer that,
          // not "paused".
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'out_of_stock', 'blocking', {}, {});
        } else if (offer.status !== 'active' || !offer.isProductLive) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'listing_paused', 'blocking', {}, {});
        } else if (availableStock <= 0) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'out_of_stock', 'blocking', {}, {});
        } else {
          // Conditions cleared: resolve any stale blocking alerts
          await this.resolveAlerts(item.id, [
            'listing_removed',
            'seller_suspended',
            'listing_paused',
            'out_of_stock',
          ]);

          // Check stock clamping
          if (availableStock < item.qty) {
            const previousQty = item.qty;
            const clampedQty = availableStock;
            await this.prisma.cartItem.update({
              where: { id: item.id },
              data: { qty: clampedQty },
            });
            item.qty = clampedQty;
            await this.ensureAlert(
              cart.id,
              item.id,
              'qty_reduced',
              'action_required',
              { previousQty },
              { availableStock: clampedQty },
            );
          }

          // Check price drift
          livePriceMinor = effectivePriceMinor({
            priceMinor: BigInt(offer.priceMinor),
            salePriceMinor: offer.salePriceMinor != null ? BigInt(offer.salePriceMinor) : null,
            saleStartsAt: offer.saleStartsAt,
            saleEndsAt: offer.saleEndsAt,
          });
          isOnSale = livePriceMinor < BigInt(offer.priceMinor);
          listAndSale.set(item.id, {
            listPriceMinor: BigInt(offer.priceMinor),
            salePriceMinor: activeSalePriceMinor({
              salePriceMinor: offer.salePriceMinor != null ? BigInt(offer.salePriceMinor) : null,
              saleStartsAt: offer.saleStartsAt,
              saleEndsAt: offer.saleEndsAt,
            }),
          });
          if (livePriceMinor < item.addedPriceMinor) {
            // Price drop -> update baseline automatically + info alert
            await this.resolveAlerts(item.id, ['price_increased']);
            await this.prisma.cartItem.update({
              where: { id: item.id },
              data: { addedPriceMinor: livePriceMinor },
            });
            await this.ensureAlert(
              cart.id,
              item.id,
              'price_decreased',
              'info',
              { oldPriceMinor: Number(item.addedPriceMinor) },
              { newPriceMinor: Number(livePriceMinor) },
            );
            item.addedPriceMinor = livePriceMinor;
          } else if (livePriceMinor > item.addedPriceMinor) {
            // Price rise -> keep baseline until acknowledged + action_required alert
            await this.resolveAlerts(item.id, ['price_decreased']);
            await this.ensureAlert(
              cart.id,
              item.id,
              'price_increased',
              'action_required',
              { oldPriceMinor: Number(item.addedPriceMinor) },
              { newPriceMinor: Number(livePriceMinor) },
            );
          } else {
            // Prices are equal. A pending rise went back down -> resolve it. A drop is already in
            // the baseline, so its info alert ("was $X") stays until the buyer acknowledges it.
            await this.resolveAlerts(item.id, ['price_increased']);
          }
        }
      } catch (err) {
        this.logger.debug(`Offer ${item.offerId} not accessible during revalidation: ${err}`);
        isAvailable = false;
        const isNotFound =
          (err instanceof AppError &&
            (err.code === 'NOT_FOUND' || err.code === 'OFFER_NOT_FOUND')) ||
          (err as { status?: number }).status === 404;
        if (isNotFound) {
          await this.ensureAlert(cart.id, item.id, 'listing_removed', 'blocking', {}, {});
        }
      }

      // Load item alerts
      const itemAlerts = await this.prisma.cartItemAlert.findMany({
        where: { cartItemId: item.id, acknowledgedAt: null, resolvedAt: null },
      });

      const snapshot = cartItemSnapshotSchema.parse(item.snapshot);
      if (currentSellerName && snapshot) {
        snapshot.sellerName = currentSellerName;
      }

      const unitPriceNumber = Number(isAvailable ? livePriceMinor : item.addedPriceMinor);
      const lineTotalNumber = unitPriceNumber * item.qty;

      const minQty = Math.max(1, offerMinQty);
      const maxAllowed = offerMaxQty !== null ? Math.min(offerMaxQty, lineCap) : lineCap;
      const maxQty = isAvailable ? Math.max(0, Math.min(maxAllowed, availableStock)) : 0;

      const lineItem: CartLineItem = {
        ...(digitalLineIds.has(item.id) ? { digital: true } : {}),
        id: item.id,
        offerId: item.offerId,
        variantId: item.variantId,
        sellerId: item.sellerId,
        qty: item.qty,
        unitPriceMinor: unitPriceNumber,
        addedPriceMinor: Number(item.addedPriceMinor),
        currency: 'USD',
        lineTotalMinor: lineTotalNumber,
        snapshot,
        isAvailable,
        availableStock,
        minQty,
        maxQty,
        alerts: itemAlerts.map((a) => ({
          id: a.id,
          cartItemId: a.cartItemId,
          savedItemId: a.savedItemId,
          changeType: a.changeType,
          severity: a.severity,
          oldValue: a.oldValue,
          newValue: a.newValue,
          acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
        dealDiscountMinor: 0,
        listUnitPriceMinor: null,
        volumeBps: 0,
        campaignEntryId: null,
        campaignName: null,
        campaignPriceMinor: null,
        campaignIssue: null,
        campaignUnitsLeft: null,
        campaignBuyerLimit: null,
        campaignBuyerBought: 0,
        campaignDealClaimedPct: null,
        updatedAt: item.updatedAt.toISOString(),
      };

      if (isAvailable) {
        availableLines.push(lineItem);
        availableEvalLines.push({
          id: item.id,
          sellerId: item.sellerId,
          variantId: item.variantId,
          unitPriceMinor: livePriceMinor,
          qty: item.qty,
          onSale: isOnSale,
          ...(digitalLineIds.has(item.id) ? { digital: true } : {}),
        });
      } else {
        unavailableLines.push(lineItem);
      }
    }

    // plan/54 SR-P3: every line shows its department, sold-out ones too.
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: cart.items.map((i) => i.variantId) } },
      select: { id: true, productId: true },
    });
    const productByVariant = new Map(variants.map((v) => [v.id, v.productId]));
    const departments = await loadProductDepartments(this.prisma, [...productByVariant.values()]);
    for (const line of [...availableLines, ...unavailableLines]) {
      line.department = departments.get(productByVariant.get(line.variantId) ?? '') ?? null;
    }

    // C5 volume prices (VP3, VP5): after the price-change alerts, which compare the offer price,
    // so a quantity change never raises a price alert. All variants of a product count together.
    let volumeNudges: CartResponse['volumeNudges'] = [];
    if (availableEvalLines.length > 0) {
      for (const l of availableEvalLines) l.productId = productByVariant.get(l.variantId);
      const volumeInputs: VolumeLineInput[] = availableEvalLines.flatMap((l) => {
        const prices = listAndSale.get(l.id);
        return prices
          ? [{ id: l.id, sellerId: l.sellerId, productId: l.productId, qty: l.qty, ...prices }]
          : [];
      });
      const volumeRules = await loadLiveVolumeRules(
        this.prisma,
        volumeInputs.map((l) => ({ sellerId: l.sellerId, productId: l.productId })),
      );
      if (volumeRules.length > 0) {
        const priced = priceLines(volumeInputs, volumeRules);
        const lineById = new Map(availableLines.map((l) => [l.id, l]));
        for (const evalLine of availableEvalLines) {
          const price = priced.get(evalLine.id);
          const line = lineById.get(evalLine.id);
          const prices = listAndSale.get(evalLine.id);
          if (!price || !line || !prices || price.volumeBps === 0) continue;
          evalLine.unitPriceMinor = price.unitPriceMinor;
          evalLine.onSale = price.onSale;
          line.unitPriceMinor = Number(price.unitPriceMinor);
          line.lineTotalMinor = line.unitPriceMinor * line.qty;
          line.listUnitPriceMinor = Number(prices.listPriceMinor);
          line.volumeBps = price.volumeBps;
        }
        volumeNudges = computeVolumeNudges(volumeInputs, volumeRules);
      }
    }

    // CM2a: campaign pricing pass (CM-T18, CM-T19, CM-T24, CM-T25)
    if (availableLines.length > 0) {
      const now = new Date();
      // The buyer's own checkout hold must not make the deal look sold out to the same buyer.
      const ownSession = cart.accountId
        ? await this.prisma.checkoutSession.findFirst({
            where: { accountId: cart.accountId, status: 'open', expiresAt: { gt: now } },
            orderBy: { createdAt: 'desc' },
            select: { id: true },
          })
        : null;
      const campaignFacts = await loadCampaignPricingFacts(
        this.prisma,
        availableLines.map((l) => l.offerId),
        { buyerAccountId: cart.accountId, excludeSessionId: ownSession?.id ?? null, now },
      );
      const ownPriceOf = (line: CartLineItem): bigint => {
        const own = listAndSale.get(line.id);
        return own ? (own.salePriceMinor ?? own.listPriceMinor) : BigInt(line.unitPriceMinor);
      };
      const pricedById = resolveCampaignLines(
        availableLines.map((line) => ({
          id: line.id,
          offerId: line.offerId,
          qty: line.qty,
          ownPriceMinor: ownPriceOf(line),
          volumePriceMinor: line.volumeBps > 0 ? BigInt(line.unitPriceMinor) : null,
        })),
        campaignFacts,
        now,
      );
      const evalById = new Map(availableEvalLines.map((l) => [l.id, l]));
      for (const line of availableLines) {
        const facts = campaignFacts.get(line.offerId);
        const priced = pricedById.get(line.id);
        if (!facts || !priced) continue;
        line.campaignUnitsLeft = priced.unitsLeft;
        line.campaignBuyerLimit = priced.buyerLimit;
        line.campaignBuyerBought = priced.buyerBought;
        line.campaignDealClaimedPct =
          priced.winner === 'campaign'
            ? computeDealClaimedPct(facts.entry.dealQty, facts.soldQty, false)
            : priced.refusalReason === 'sold_out'
              ? computeDealClaimedPct(facts.entry.dealQty, facts.soldQty, true)
              : null;
        if (priced.winner === 'campaign') {
          const ev = evalById.get(line.id);
          if (ev) {
            ev.unitPriceMinor = priced.effectiveUnitPriceMinor;
            ev.onSale = true;
          }
          // The unit price is what the buyer pays; the own price is the struck-through one.
          line.listUnitPriceMinor = Number(ownPriceOf(line));
          line.unitPriceMinor = Number(priced.effectiveUnitPriceMinor);
          line.lineTotalMinor = line.unitPriceMinor * line.qty;
          line.volumeBps = 0;
          line.campaignEntryId = priced.campaignEntryId;
          line.campaignName = priced.campaignName;
          line.campaignPriceMinor = Number(priced.effectiveUnitPriceMinor);
        } else if (priced.refusalReason) {
          line.campaignName = facts.entry.campaignName;
          line.campaignPriceMinor = Number(facts.entry.campaignPriceMinor);
          line.campaignIssue = priced.refusalReason;
        }
      }
    }
    const hasBlockingCampaignIssue = availableLines.some(dealNeedsLowerQty);

    // Refresh unacknowledged and unresolved cart alerts
    const unacknowledgedAlerts = await this.prisma.cartItemAlert.findMany({
      where: { cartId: cart.id, acknowledgedAt: null, resolvedAt: null },
    });

    // Group available lines by seller
    const sellerGroupMap = new Map<string, CartLineItem[]>();
    for (const line of availableLines) {
      const existing = sellerGroupMap.get(line.sellerId) ?? [];
      existing.push(line);
      sellerGroupMap.set(line.sellerId, existing);
    }

    const groups: SellerCartGroup[] = [];
    let subtotalMinor = 0;
    let itemCount = 0;

    for (const [sellerId, items] of sellerGroupMap.entries()) {
      const sellerSubtotal = items.reduce((sum, i) => sum + i.lineTotalMinor, 0);
      const sellerItemCount = items.reduce((sum, i) => sum + i.qty, 0);
      const sellerName = items[0]?.snapshot.sellerName ?? 'Seller';

      groups.push({
        sellerId,
        sellerName,
        subtotalMinor: sellerSubtotal,
        itemCount: sellerItemCount,
        items,
        shipping: null,
      });

      subtotalMinor += sellerSubtotal;
      itemCount += sellerItemCount;
    }

    const hasBlockingOrActionAlerts = unacknowledgedAlerts.some(
      (a) => a.severity === 'blocking' || a.severity === 'action_required',
    );
    const canCheckout =
      availableLines.length > 0 && !hasBlockingOrActionAlerts && !hasBlockingCampaignIssue;
    const liveTiers =
      availableEvalLines.length > 0
        ? this.spendTiers
          ? await this.spendTiers.getLiveTiersForEval(groups.map((g) => g.sellerId))
          : await loadLiveSpendTiers(
              this.prisma,
              groups.map((g) => g.sellerId),
            )
        : [];
    // C4 deals (BG7, BG13): same pure functions as checkout, for guests too.
    const sellerIdsInCart = groups.map((g) => g.sellerId);
    const liveDeals =
      availableEvalLines.length > 0
        ? this.bogoDeals
          ? await this.bogoDeals.getLiveDealsForEval(sellerIdsInCart)
          : await loadLiveDeals(this.prisma, sellerIdsInCart)
        : [];
    // plan/50 SH-T7: the same rule as checkout, on the items after deals and tiers.
    const physicalEvalLines = availableEvalLines.filter((l) => !l.digital);
    const shipQuote =
      cart.accountId && physicalEvalLines.length > 0
        ? await this.shippingPrices?.quoteForBuyer(cart.accountId, physicalEvalLines)
        : null;
    const itemsAfterSavings = new Map<string, bigint>();
    const tierEval = evaluateSessionCoupons(
      availableEvalLines,
      [],
      (discounted) => {
        for (const [sellerId, minor] of discounted) itemsAfterSavings.set(sellerId, minor);
        return new Map();
      },
      liveTiers,
      liveDeals,
    );
    for (const g of groups) {
      for (const item of g.items) {
        item.dealDiscountMinor = Number(tierEval.perLineDeal.get(item.id) ?? 0n);
      }
      const physicalItems = g.items.filter((i) => !digitalLineIds.has(i.id));
      if (shipQuote && physicalItems.length > 0) {
        g.shipping = shipQuote.cartView(
          g.sellerId,
          itemsAfterSavings.get(g.sellerId) ??
            physicalItems.reduce((sum, i) => sum + BigInt(i.lineTotalMinor), 0n),
          Math.max(1, ...physicalItems.map((i) => handlingDaysByLine.get(i.id) ?? 1)),
          new Date(),
        );
      }
    }
    const appliedDeals = tierEval.appliedDeals.map(toAppliedDealView);
    const dealNudges = computeDealNudges(availableEvalLines, liveDeals, tierEval.appliedDeals).map(
      toDealNudgeView,
    );
    const appliedSpendTiers = tierEval.appliedSpendTiers.map((t) => ({
      tierId: t.tierId,
      name: t.name,
      ownerType: t.ownerType,
      sellerId: t.sellerId,
      sellerName: t.sellerName,
      thresholdMinor: Number(t.thresholdMinor),
      saveMinor: Number(t.saveMinor),
      discountMinor: Number(t.discountMinor),
    }));
    const spendTierNudges = computeSpendTierNudges(
      availableEvalLines,
      liveTiers,
      tierEval.perLineDeal,
    ).map((n) => ({
      tierId: n.tierId,
      name: n.name,
      ownerType: n.ownerType,
      sellerId: n.sellerId,
      sellerName: n.sellerName,
      thresholdMinor: Number(n.thresholdMinor),
      currentMinor: Number(n.currentMinor),
      missingMinor: Number(n.missingMinor),
      saveMinor: Number(n.saveMinor),
    }));

    return {
      id: cart.id,
      currency: 'USD',
      itemCount,
      sellerCount: groups.length,
      subtotalMinor,
      updatedAt: cart.updatedAt.toISOString(),
      groups,
      unavailableItems: unavailableLines,
      unacknowledgedAlerts: unacknowledgedAlerts.map((a) => ({
        id: a.id,
        cartItemId: a.cartItemId,
        savedItemId: a.savedItemId,
        changeType: a.changeType,
        severity: a.severity,
        oldValue: a.oldValue,
        newValue: a.newValue,
        acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      canCheckout,
      appliedSpendTiers,
      spendTierNudges,
      appliedDeals,
      dealNudges,
      volumeNudges,
    };
  }

  private async resolveAlerts(
    cartItemId: string,
    changeTypes: CartItemAlertChangeType[],
  ): Promise<void> {
    await this.prisma.cartItemAlert.updateMany({
      where: {
        cartItemId,
        changeType: { in: changeTypes },
        resolvedAt: null,
      },
      data: {
        resolvedAt: new Date(),
        acknowledgedAt: new Date(),
      },
    });
  }

  /**
   * Open `changeType` on the line unless one is already open. Serialized per line with a
   * transaction-scoped advisory lock: the header badge and the cart page revalidate the same
   * cart in parallel, and a plain find-then-create opened duplicate alerts.
   */
  private async ensureAlert(
    cartId: string,
    cartItemId: string,
    changeType: CartItemAlert['changeType'],
    severity: CartItemAlert['severity'],
    oldValue: Record<string, unknown>,
    newValue: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Wrapped in a sub-select: Prisma cannot deserialize the `void` result of the lock call.
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${cartItemId}))) AS l`;

      // A line has at most one blocking reason: opening one closes the others (a paused offer
      // that then runs out of stock reports "out of stock" only).
      if (severity === 'blocking') {
        const others = BLOCKING_TYPES.filter((t) => t !== changeType);
        await tx.cartItemAlert.updateMany({
          where: { cartItemId, changeType: { in: others }, acknowledgedAt: null, resolvedAt: null },
          data: { resolvedAt: new Date(), acknowledgedAt: new Date() },
        });
      }

      const existing = await tx.cartItemAlert.findFirst({
        where: { cartItemId, changeType, acknowledgedAt: null, resolvedAt: null },
      });
      if (!existing) {
        await tx.cartItemAlert.create({
          data: {
            cartId,
            cartItemId,
            changeType,
            severity,
            oldValue: oldValue as Prisma.InputJsonValue,
            newValue: newValue as Prisma.InputJsonValue,
          },
        });
      }
    });
  }
}
