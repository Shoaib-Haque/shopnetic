import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  addressViewSchema,
  activeSalePriceMinor,
  effectivePriceMinor,
  GENERAL_GOODS_TAX_CODE,
  dealNeedsLowerQty,
  localizedTextSchema,
  SAVED_CARD_LIMIT,
  type AddressView,
  type AppliedCouponView,
  type CampaignRefusalReason,
  type AppliedDealView,
  type AppliedSpendTierView,
  type ApplyCouponInput,
  type CheckoutLineView,
  type CheckoutPointsView,
  type CheckoutWalletView,
  type CheckoutSessionView,
  type CheckoutTaxExempt,
  type CheckoutTaxStatus,
  type CodStatus,
  type DealNudgeView,
  type DeliveryWay,
  type HoldResponse,
  type PlaceOrderInput,
  type SellerCheckoutGroup,
  type SetCheckoutPointsInput,
  type SetCheckoutWalletInput,
  type SpendTierNudgeView,
  type OrderDetailView,
  POINTS_MIN_BALANCE,
  POINTS_STEP,
  partKindOf,
  type PartKind,
  type ProductDepartment,
} from '@shopnetic/contracts';
import {
  allocateWallet,
  chargeDigitalPart,
  digitalKinds,
  holdLicenseKeys,
  lockWallet,
  refreshDigitalOfferStatus,
  releaseHeldKeys,
  sellHeldKeys,
  ensureBoxes,
  mapStripeDeclineError,
  planBoxes,
  PointsError,
  emitCampaignPriceChanged,
  recomputeCampaignBudgetState,
  reserveParcelWallet,
  WalletError,
  walletSpendable,
  spendPointsAtPlacement,
  StripeIdempotencyConflictError,
  StripePaymentProvider,
  type AttachedCardDetails,
  type BoxPlan,
  type CardRisk,
  type PaymentProviderName,
} from '@shopnetic/payments';
import { DomainEvent } from '@shopnetic/events';
import { isBuyerBlocked } from '../identity/buyer-gate.js';
import { isSavedCardExpired } from '../payment/saved-cards.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { FraudService } from '../fraud/fraud.service.js';
import { worstRisk } from '../fraud/fraud-rules.js';
import { noticeSoldOut } from '../campaigns/campaign-store.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { ShippingPriceService, type ShippingQuote } from '../shipping/shipping-price.service.js';
import { PLACEMENT_MIN_REMAINING_MS, TaxService, type TaxQuoteResult } from '../tax/tax.service.js';
import { TaxInputsService } from '../tax/tax-inputs.service.js';
import { changedMindReturnable } from '../catalog/returnable.js';
import { ownedFileOffers } from '../digital/owned-files.js';
import {
  parseStoredTaxQuote,
  type StoredTaxQuote,
  type TaxParcelInput,
  type TaxQuoteInput,
} from '../tax/tax.types.js';
import { codStatus } from '../orders/cod.js';
import {
  PAYMENT_PROVIDER,
  PAYMENT_PROVIDER_REGISTRY,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '../payment/payment-provider.interface.js';
import { generateOrderNumber } from '../orders/order-number.js';
import { toAddressView } from '../identity/address.service.js';
import { toOrderDetailView } from '../orders/order-mapper.js';
import { loadProductDepartments } from '../catalog/product-department.js';
import { commissionMinor, shipBy } from '../orders/order-state.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import {
  CouponInvalidError,
  CouponService,
  type SessionEvaluation,
  type SessionPoints,
} from '../coupons/coupon.service.js';
import { computeSpendTierNudges } from '../coupons/coupon-eval.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { computeDealNudges } from '../coupons/bogo-eval.js';
import { priceWithVolume } from '../coupons/volume-pricing.js';
import { toAppliedDealView, toDealNudgeView } from '../coupons/bogo-views.js';
import { writeInventoryOutbox } from '../inventory/inventory-outbox.js';
import { RedisService } from '../redis/redis.service.js';
import {
  Prisma,
  loadCampaignPricingFacts,
  resolveCampaignLines,
  type CheckoutLine,
  type CheckoutSession,
  type Offer,
} from '@shopnetic/db';

function earliest(dates: readonly Date[]): Date | null {
  return dates.length === 0 ? null : new Date(Math.min(...dates.map((d) => d.getTime())));
}

/** Order for stock rows touched in one transaction; plain code-point order of the uuid text. */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Gives held units back to their stock rows and tells open product pages, in the caller's
 * transaction (plan/15 section 1: every availability change writes `stock.updated`).
 */
async function returnHeldStock(
  tx: Prisma.TransactionClient,
  held: readonly { stockId: string; offerId: string; qty: number }[],
  reason: string,
): Promise<void> {
  // Stock id order, as everywhere else that changes several stock rows (OL-3: no deadlock).
  for (const r of [...held].sort((a, b) => byId(a.stockId, b.stockId))) {
    await tx.$executeRaw`
      UPDATE "inventory"."stock"
      SET "reserved" = GREATEST(0, "reserved" - ${r.qty})
      WHERE "id" = ${r.stockId}::uuid
    `;
    await writeInventoryOutbox(tx, 'stock', 'stock.updated', r.stockId, {
      stockId: r.stockId,
      offerId: r.offerId,
      reason,
    });
  }
}

function toCouponEvalLines<
  T extends Pick<
    CheckoutLine,
    | 'id'
    | 'sellerId'
    | 'productId'
    | 'qty'
    | 'unitPriceMinor'
    | 'onSale'
    | 'campaignEntryId'
    | 'campaignPriceMinor'
  >,
>(lines: readonly T[]): T[] {
  return lines.map((l) =>
    l.campaignEntryId && l.campaignPriceMinor !== null
      ? { ...l, unitPriceMinor: l.campaignPriceMinor, onSale: true }
      : l,
  );
}

/**
 * plan/51 DG-T1: a seller part is seller + kind. The physical part keeps the bare seller id, so a
 * cart without digital items has the same keys (tax parcels, card holds, sub-orders) as before.
 */
export function partKey(sellerId: string, kind: PartKind): string {
  return kind === 'digital' ? `${sellerId}:digital` : sellerId;
}

function partOf(l: Pick<CheckoutLine, 'sellerId' | 'kind'>): string {
  return partKey(l.sellerId, l.kind);
}

interface CheckoutPart {
  key: string;
  sellerId: string;
  kind: PartKind;
}

/** The parts of these lines in line order: the order of tax parcels and sub-orders. */
function partsOf(lines: readonly Pick<CheckoutLine, 'sellerId' | 'kind'>[]): CheckoutPart[] {
  const parts = new Map<string, CheckoutPart>();
  for (const l of lines) {
    const key = partOf(l);
    if (!parts.has(key)) parts.set(key, { key, sellerId: l.sellerId, kind: l.kind });
  }
  return [...parts.values()];
}

/** A per-line amount added up per part. */
function sumByPart(
  lines: readonly Pick<CheckoutLine, 'id' | 'sellerId' | 'kind'>[],
  perLine: ReadonlyMap<string, bigint> | undefined,
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const l of lines) {
    const amount = perLine?.get(l.id);
    if (amount === undefined) continue;
    const key = partOf(l);
    out.set(key, (out.get(key) ?? 0n) + amount);
  }
  return out;
}

type DiscountParts = { platformDiscountMinor: bigint; sellerDiscountMinor: bigint };

/**
 * plan/51 DG-T2: codes, deals, tiers and points are worked out per seller over all of the seller's
 * items; each line takes its own share to its part. Campaign parts are per line already (CM-T21).
 */
function partDiscounts(
  perLine: ReadonlyMap<string, DiscountParts>,
  lines: readonly Pick<
    CheckoutLine,
    | 'id'
    | 'sellerId'
    | 'kind'
    | 'campaignEntryId'
    | 'campaignPlatformPartMinor'
    | 'campaignSellerPartMinor'
  >[],
): Map<string, DiscountParts> {
  const out = new Map<string, DiscountParts>();
  for (const l of lines) {
    const key = partOf(l);
    const prev = out.get(key) ?? { platformDiscountMinor: 0n, sellerDiscountMinor: 0n };
    const d = perLine.get(l.id);
    const campaign = l.campaignEntryId !== null;
    out.set(key, {
      platformDiscountMinor:
        prev.platformDiscountMinor +
        (d?.platformDiscountMinor ?? 0n) +
        (campaign ? l.campaignPlatformPartMinor : 0n),
      sellerDiscountMinor:
        prev.sellerDiscountMinor +
        (d?.sellerDiscountMinor ?? 0n) +
        (campaign ? l.campaignSellerPartMinor : 0n),
    });
  }
  return out;
}

const isPhysical = (l: Pick<CheckoutLine, 'kind'>): boolean => l.kind === 'physical';

interface GroupMeta {
  shippingMinor: number;
  shippingDiscountMinor: number;
  taxMinor: number;
  handlingDays: number;
  /** plan/50: left out while there is no address. */
  delivers?: boolean;
  fullShippingMinor?: number;
  deliverBy?: string | null;
  boxCount?: number;
  way?: DeliveryWay;
}

/** What each seller would send from where, for lines of a checkout (plan/50 SH-T12). */
function planSellerBoxes(
  lines: readonly Pick<CheckoutLine, 'id' | 'sellerId' | 'offerId' | 'qty'>[],
  stocks: readonly {
    id: string;
    offerId: string;
    warehouseId: string;
    onHand: number;
    reserved: number;
    warehouse: { isDefault: boolean };
  }[],
): Map<string, BoxPlan> {
  const available = stocks.map((s) => ({
    stockId: s.id,
    offerId: s.offerId,
    warehouseId: s.warehouseId,
    isDefaultWarehouse: s.warehouse.isDefault,
    available: s.onHand - s.reserved,
  }));
  return new Map(
    [...new Set(lines.map((l) => l.sellerId))].map((sellerId) => [
      sellerId,
      planBoxes(
        lines
          .filter((l) => l.sellerId === sellerId)
          .map((l) => ({ lineId: l.id, offerId: l.offerId, qty: l.qty })),
        available,
      ),
    ]),
  );
}

export function toCheckoutSessionView(
  session: CheckoutSession & { lines: CheckoutLine[] },
  address: AddressView | null,
  groupMeta: Map<string, GroupMeta>,
  cod: CodStatus,
  appliedCoupons: AppliedCouponView[] = [],
  perSellerDiscounts: Map<
    string,
    { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }
  > = new Map(),
  appliedSpendTiers: AppliedSpendTierView[] = [],
  spendTierNudges: SpendTierNudgeView[] = [],
  perSellerSpendTier: Map<string, bigint> = new Map(),
  deals: {
    appliedDeals?: AppliedDealView[];
    dealNudges?: DealNudgeView[];
    perSellerDeal?: ReadonlyMap<string, bigint>;
    perLineDeal?: ReadonlyMap<string, bigint>;
  } = {},
  points: CheckoutPointsView | null = null,
  perSellerPoints: ReadonlyMap<string, bigint> = new Map(),
  paymentProvider: PaymentProviderName = 'fake',
  tax: { status: CheckoutTaxStatus; exempt: CheckoutTaxExempt | null } = {
    status: address ? 'ok' : 'no_address',
    exempt: null,
  },
  wallet: CheckoutWalletView | null = null,
  campaignNames: ReadonlyMap<string, string> = new Map(),
  departments: ReadonlyMap<string, ProductDepartment> = new Map(),
): CheckoutSessionView {
  // One group per seller part (plan/51 DG-T1). Every map passed in is keyed by `partKey`.
  const sellerMap = new Map<
    string,
    { sellerId: string; kind: PartKind; sellerName: string; lines: CheckoutLineView[] }
  >();

  const lineViews: CheckoutLineView[] = session.lines.map((line) => {
    const titleObj = line.titleSnapshot as Record<string, unknown> | null;
    const title =
      typeof titleObj === 'string'
        ? titleObj
        : typeof titleObj?.en === 'string'
          ? (titleObj.en as string)
          : 'Product';

    const lv: CheckoutLineView = {
      id: line.id,
      cartItemId: line.cartItemId,
      offerId: line.offerId,
      sellerId: line.sellerId,
      variantId: line.variantId,
      productId: line.productId,
      qty: line.qty,
      unitPriceMinor: Number(line.unitPriceMinor),
      listUnitPriceMinor: line.listUnitPriceMinor !== null ? Number(line.listUnitPriceMinor) : null,
      onSale: line.onSale,
      lineTotalMinor: Number(line.unitPriceMinor) * line.qty,
      title,
      mediaKey: line.mediaKey,
      department: departments.get(line.productId) ?? null,
      sellerName: line.sellerNameSnapshot,
      dealDiscountMinor: Number(deals.perLineDeal?.get(line.id) ?? 0n),
      volumeBps: line.volumeBps,
      campaignEntryId: line.campaignEntryId,
      campaignName: line.campaignEntryId ? (campaignNames.get(line.campaignEntryId) ?? null) : null,
      campaignPriceMinor: line.campaignPriceMinor !== null ? Number(line.campaignPriceMinor) : null,
      campaignPlatformPartMinor: Number(line.campaignPlatformPartMinor),
      campaignSellerPartMinor: Number(line.campaignSellerPartMinor),
      kind: line.kind,
    };

    const key = partOf(line);
    let group = sellerMap.get(key);
    if (!group) {
      group = {
        sellerId: line.sellerId,
        kind: line.kind,
        sellerName: line.sellerNameSnapshot,
        lines: [],
      };
      sellerMap.set(key, group);
    }
    group.lines.push(lv);

    return lv;
  });

  const groups: SellerCheckoutGroup[] = Array.from(sellerMap.entries()).map(([key, group]) => {
    const itemsSubtotalMinor = group.lines.reduce((acc, l) => acc + l.lineTotalMinor, 0);
    const meta = groupMeta.get(key);
    const shippingMinor = meta ? meta.shippingMinor : 0;
    const shippingDiscountMinor = meta ? meta.shippingDiscountMinor : 0;
    const taxMinor = meta ? meta.taxMinor : 0;
    const handlingDays = meta ? meta.handlingDays : 1;
    const sellerDisc = perSellerDiscounts.get(key);
    const discountMinor = Number(
      (sellerDisc?.platformDiscountMinor ?? 0n) + (sellerDisc?.sellerDiscountMinor ?? 0n),
    );
    const spendTierDiscountMinor = Number(perSellerSpendTier.get(key) ?? 0n);
    const dealDiscountMinor = Number(deals.perSellerDeal?.get(key) ?? 0n);
    const totalMinor =
      Math.max(0, itemsSubtotalMinor - discountMinor) +
      Math.max(0, shippingMinor - shippingDiscountMinor) +
      taxMinor;

    return {
      sellerId: group.sellerId,
      kind: group.kind,
      sellerName: group.sellerName,
      itemsSubtotalMinor,
      shippingMinor,
      taxMinor,
      discountMinor,
      spendTierDiscountMinor,
      dealDiscountMinor,
      pointsDiscountMinor: Number(perSellerPoints.get(key) ?? 0n),
      shippingDiscountMinor,
      totalMinor,
      handlingDays,
      delivers: meta?.delivers ?? true,
      fullShippingMinor: meta?.fullShippingMinor ?? shippingMinor,
      deliverBy: meta?.deliverBy ?? null,
      boxCount: meta?.boxCount ?? 1,
      way: meta?.way ?? 'own_staff',
      lines: group.lines,
    };
  });
  // plan/51 DG-T1: a seller's physical part is shown before its digital part; sellers keep the order
  // in which their first item comes.
  const sellerOrder = new Map<string, number>();
  for (const g of groups)
    if (!sellerOrder.has(g.sellerId)) sellerOrder.set(g.sellerId, sellerOrder.size);
  groups.sort(
    (a, b) =>
      (sellerOrder.get(a.sellerId) ?? 0) - (sellerOrder.get(b.sellerId) ?? 0) ||
      Number(a.kind === 'digital') - Number(b.kind === 'digital'),
  );

  return {
    id: session.id,
    status: session.status,
    currency: 'USD',
    addressId: session.addressId,
    address: address ?? (session.addressSnapshot as AddressView | null),
    itemsSubtotalMinor: Number(session.itemsSubtotalMinor),
    shippingTotalMinor: Number(session.shippingTotalMinor),
    taxTotalMinor: Number(session.taxTotalMinor),
    taxStatus: tax.status,
    taxExempt: tax.exempt,
    discountTotalMinor: Number(session.discountTotalMinor),
    shippingDiscountTotalMinor: Number(session.shippingDiscountTotalMinor),
    pointsDiscountMinor: Number(session.pointsDiscountMinor),
    points,
    wallet,
    grandTotalMinor: Number(session.grandTotalMinor),
    paymentProvider,
    holdExpiresAt: session.holdExpiresAt?.toISOString() ?? null,
    cod,
    appliedCoupons,
    appliedSpendTiers,
    spendTierNudges,
    appliedDeals: deals.appliedDeals ?? [],
    dealNudges: deals.dealNudges ?? [],
    expiresAt: session.expiresAt.toISOString(),
    orderId: session.orderId,
    groups,
    lines: lineViews,
    needsDelivery: session.lines.some(isPhysical),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function toCheckoutPointsView(points: SessionPoints | null): CheckoutPointsView | null {
  if (!points) return null;
  return {
    balance: points.balance,
    requested: points.requested,
    applied: points.applied,
    maxUsable: points.maxUsable,
    minBalance: POINTS_MIN_BALANCE,
    step: POINTS_STEP,
    expiring: points.expiring,
  };
}

/**
 * `order_line.tax_minor` per line of a parcel; they add up to the parcel tax (plan/33 TX-T9).
 * With a Stripe calculation: the line's own tax plus a share of the shipping tax by the line's
 * gross amount. Without (fake provider, C10): the parcel tax split by gross line amount.
 * The last line takes the rounding remainder.
 */
export function parcelLineTaxes(parcel: {
  taxMinor: bigint;
  shippingTaxMinor: bigint;
  taxCalculationRef: string | null;
  lineTaxMinor: ReadonlyMap<string, bigint>;
  itemsMinor: bigint;
  lines: readonly { id: string; unitPriceMinor: bigint; qty: number }[];
}): bigint[] {
  const stripe = parcel.taxCalculationRef !== null;
  const spread = stripe ? parcel.shippingTaxMinor : parcel.taxMinor;
  const out: bigint[] = [];
  let used = 0n;
  parcel.lines.forEach((line, i) => {
    const own = stripe ? (parcel.lineTaxMinor.get(line.id) ?? 0n) : 0n;
    let tax: bigint;
    if (i === parcel.lines.length - 1) {
      tax = parcel.taxMinor - used;
    } else {
      const lineTotal = line.unitPriceMinor * BigInt(line.qty);
      const share = parcel.itemsMinor > 0n ? (lineTotal * spread) / parcel.itemsMinor : 0n;
      tax = own + share;
    }
    used += tax;
    out.push(tax);
  });
  return out;
}

/** A campaign line no longer gets the price or split the session was priced with. */
class DealChangedError extends Error {
  constructor() {
    super('Campaign price changed');
    this.name = 'DealChangedError';
  }
}

interface LineToPrice {
  id: string;
  offerId: string;
  sellerId: string;
  productId: string | undefined;
  qty: number;
  /** Price to keep when the offer is gone. */
  fallbackPriceMinor: bigint;
}

type CheckoutLinePrice = Pick<
  CheckoutLine,
  | 'unitPriceMinor'
  | 'listUnitPriceMinor'
  | 'onSale'
  | 'volumeBps'
  | 'campaignEntryId'
  | 'campaignPriceMinor'
  | 'campaignPlatformPartMinor'
  | 'campaignSellerPartMinor'
>;

interface PricedLine extends CheckoutLinePrice {
  lineId: string;
  offerId: string;
  campaignId: string | null;
  campaignIssue: CampaignRefusalReason | null;
  campaignUnitsLeft: number | null;
  campaignBuyerLimit: number | null;
  campaignBuyerBought: number;
}

/** The price columns of `checkout_line` (CM-T21: the own price plus the two campaign parts). */
function checkoutLinePrice(p: CheckoutLinePrice): CheckoutLinePrice {
  return {
    unitPriceMinor: p.unitPriceMinor,
    listUnitPriceMinor: p.listUnitPriceMinor,
    onSale: p.onSale,
    volumeBps: p.volumeBps,
    campaignEntryId: p.campaignEntryId,
    campaignPriceMinor: p.campaignPriceMinor,
    campaignPlatformPartMinor: p.campaignPlatformPartMinor,
    campaignSellerPartMinor: p.campaignSellerPartMinor,
  };
}

/** CM-T24: 409 with what the buyer needs to fix the line. */
function dealError(line: PricedLine, session?: CheckoutSessionView): AppError {
  const extra = {
    lineIds: [line.lineId],
    offerId: line.offerId,
    ...(session ? { session } : {}),
  };
  return line.campaignIssue === 'buyer_limit'
    ? new AppError('DEAL_LIMIT_REACHED', 409, {
        detail: 'Per-buyer deal limit reached',
        extra: { ...extra, limit: line.campaignBuyerLimit ?? 0, bought: line.campaignBuyerBought },
      })
    : new AppError('DEAL_SOLD_OUT', 409, {
        detail: 'Not enough units left at the deal price',
        extra: {
          ...extra,
          left: line.campaignIssue === 'insufficient_units' ? (line.campaignUnitsLeft ?? 0) : 0,
        },
      });
}

/** Row locks in one order everywhere: campaigns by id, then entries by id (plan/49 section 4.2a). */
async function lockCampaignEntries(
  tx: Prisma.TransactionClient,
  lines: readonly { campaignEntryId: string | null }[],
): Promise<void> {
  const entryIds = [...new Set(lines.flatMap((l) => l.campaignEntryId ?? []))].sort(byId);
  await tx.$queryRaw`
    SELECT "id" FROM "promotion"."platform_campaign"
    WHERE "id" IN (
      SELECT "campaign_id" FROM "promotion"."campaign_entry" WHERE "id" = ANY(${entryIds}::uuid[])
    )
    ORDER BY "id" FOR UPDATE`;
  await tx.$queryRaw`
    SELECT "id" FROM "promotion"."campaign_entry"
    WHERE "id" = ANY(${entryIds}::uuid[])
    ORDER BY "id" FOR UPDATE`;
}

class SessionAlreadyPlacedError extends Error {
  constructor(readonly orderId: string) {
    super('Session already placed');
    this.name = 'SessionAlreadyPlacedError';
  }
}

const PLACE_LOCK_TTL_SECONDS = 60;
const SESSION_LOCK_MAX_WAIT_ITERS = 300; // 300 * 200ms = 60s (matches lock TTL; L1)
const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

export async function releaseOwnedRedisLock(
  redis: { eval: (script: string, numkeys: number, ...args: string[]) => Promise<unknown> },
  key: string,
  token: string,
): Promise<boolean> {
  const res = await redis.eval(RELEASE_LOCK_LUA, 1, key, token);
  return Number(res) === 1;
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shippingPrices: ShippingPriceService,
    private readonly taxService: TaxService,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    private readonly audit: AuditService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly redis: RedisService,
    private readonly coupons: CouponService,
    @Optional() private readonly spendTiers?: SpendTierService,
    @Optional() private readonly bogoDeals?: BogoDealService,
    @Optional()
    @Inject(PAYMENT_PROVIDER_REGISTRY)
    private readonly paymentRegistry?: PaymentProviderRegistry,
    @Optional() taxInputs?: TaxInputsService,
    @Optional() fraud?: FraudService,
  ) {
    this.taxInputs = taxInputs ?? new TaxInputsService(prisma);
    this.fraud = fraud ?? new FraudService(prisma, new SecretBoxService(env));
  }

  private readonly taxInputs: TaxInputsService;
  private readonly fraud: FraudService;

  /**
   * plan/51 DG-T10: charges each digital part of a placed order and releases it (DG-T11). Never
   * throws: the order is placed. A capture without an answer is finished by the settle job; a
   * declined one is cancelled by the digital charge job (DG-T12). `true` when any part was tried.
   */
  private async chargeDigitalParts(
    parts: readonly { id: string; kind: PartKind }[],
    accountId: string,
  ): Promise<boolean> {
    const digital = parts.filter((p) => p.kind === 'digital');
    if (digital.length === 0) return false;
    const line = (obj: Record<string, unknown>, msg: string) => `${msg} ${JSON.stringify(obj)}`;
    const ctx = {
      prisma: this.prisma,
      provider: this.paymentProvider,
      ...(this.paymentRegistry ? { providers: this.paymentRegistry } : {}),
      logger: {
        info: (obj: Record<string, unknown>, msg: string) => this.logger.log(line(obj, msg)),
        warn: (obj: Record<string, unknown>, msg: string) => this.logger.warn(line(obj, msg)),
        error: (obj: Record<string, unknown>, msg: string) => this.logger.error(line(obj, msg)),
      },
    };
    for (const part of digital) {
      try {
        const outcome = await chargeDigitalPart(ctx, part.id, { type: 'buyer', accountId });
        if (outcome.status === 'failed') {
          this.logger.warn(`Digital part ${part.id} charge declined: ${outcome.code}`);
        }
      } catch (err: unknown) {
        this.logger.warn(
          `Digital part ${part.id} charge left to the settle job: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return true;
  }

  /**
   * plan/33 TX-T7: one tax parcel per seller part (`parts`, plan/51 DG-T1), lines at their amount
   * after codes, deals, tiers and points (plan/34 T8), shipping after shipping discounts. A digital
   * part has no shipping and no ship-from address: it is taxed where the buyer is.
   */
  private async taxInput(
    accountId: string,
    address: AddressView,
    lines: readonly Pick<
      CheckoutLine,
      'id' | 'sellerId' | 'kind' | 'productId' | 'qty' | 'unitPriceMinor'
    >[],
    parts: readonly CheckoutPart[],
    couponEval: Pick<SessionEvaluation, 'perLine' | 'perSellerShipping'>,
    shippingBySeller: ReadonlyMap<string, bigint>,
  ): Promise<{ input: TaxQuoteInput; exempt: CheckoutTaxExempt | null }> {
    const [codes, shipFrom, exempt] = await Promise.all([
      this.taxInputs.taxCodesFor(lines.map((l) => l.productId)),
      this.taxInputs.shipFromFor([...new Set(parts.map((p) => p.sellerId))]),
      this.taxInputs.exemptionFor(accountId),
    ]);
    const parcels: TaxParcelInput[] = parts.map((part) => {
      const physical = part.kind === 'physical';
      const shippingMinor = physical ? (shippingBySeller.get(part.sellerId) ?? 0n) : 0n;
      const shipDisc = physical ? couponEval.perSellerShipping.get(part.sellerId) : undefined;
      const shipDiscTotal =
        (shipDisc?.platformShippingDiscountMinor ?? 0n) +
        (shipDisc?.sellerShippingDiscountMinor ?? 0n);
      return {
        key: part.key,
        lines: lines
          .filter((l) => partOf(l) === part.key)
          .map((l) => {
            const gross = l.unitPriceMinor * BigInt(l.qty);
            const d = couponEval.perLine.get(l.id);
            const off = (d?.platformDiscountMinor ?? 0n) + (d?.sellerDiscountMinor ?? 0n);
            return {
              ref: l.id,
              amountMinor: gross > off ? gross - off : 0n,
              qty: l.qty,
              taxCode: codes.get(l.productId) ?? GENERAL_GOODS_TAX_CODE,
            };
          }),
        shippingMinor: shippingMinor > shipDiscTotal ? shippingMinor - shipDiscTotal : 0n,
        shipFrom: physical ? (shipFrom.get(part.sellerId) ?? null) : null,
      };
    });
    return { input: { address, exempt: exempt !== null, parcels }, exempt };
  }

  /**
   * Tax for a session view (plan/33 TX-T10): a failure becomes `taxStatus` (Place order stays off,
   * the buyer sees Try again) instead of an error, so the checkout page still loads.
   */
  private async quoteForView(
    session: Pick<CheckoutSession, 'accountId' | 'taxQuote'>,
    address: AddressView,
    lines: readonly Pick<
      CheckoutLine,
      'id' | 'sellerId' | 'kind' | 'productId' | 'qty' | 'unitPriceMinor'
    >[],
    parts: readonly CheckoutPart[],
    couponEval: Pick<SessionEvaluation, 'perLine' | 'perSellerShipping'>,
    shippingBySeller: ReadonlyMap<string, bigint>,
  ): Promise<{
    result: TaxQuoteResult | null;
    status: CheckoutTaxStatus;
    exempt: CheckoutTaxExempt | null;
  }> {
    const { input, exempt } = await this.taxInput(
      session.accountId,
      address,
      lines,
      parts,
      couponEval,
      shippingBySeller,
    );
    try {
      const result = await this.taxService.quote(input, {
        cached: parseStoredTaxQuote(session.taxQuote),
      });
      return { result, status: 'ok', exempt };
    } catch (err) {
      if (err instanceof AppError && err.code === 'TAX_UNAVAILABLE') {
        return { result: null, status: 'unavailable', exempt };
      }
      if (err instanceof AppError && err.code === 'TAX_ADDRESS_INVALID') {
        return { result: null, status: 'address_invalid', exempt };
      }
      throw err;
    }
  }

  /**
   * How many boxes each seller sends: from the units this session holds, or before the hold from
   * the stock of this moment. Physical lines only: a digital part has no box (plan/51 DG-T3).
   */
  private async boxCounts(
    session: Pick<CheckoutSession, 'id'> & { lines: CheckoutLine[] },
  ): Promise<ReadonlyMap<string, number>> {
    const lines = session.lines.filter(isPhysical);
    if (lines.length === 0) return new Map();
    const offerIds = lines.map((l) => l.offerId);
    const [held, stocks] = await Promise.all([
      this.prisma.stockReservation.findMany({
        where: { sessionId: session.id, status: { in: ['held', 'committed'] } },
        select: { offerId: true, stock: { select: { warehouseId: true } } },
      }),
      this.prisma.stock.findMany({
        where: { offerId: { in: offerIds } },
        select: {
          id: true,
          offerId: true,
          warehouseId: true,
          onHand: true,
          reserved: true,
          warehouse: { select: { isDefault: true } },
        },
      }),
    ]);
    if (held.length > 0) {
      const sellerOf = new Map(lines.map((l) => [l.offerId, l.sellerId]));
      const warehouses = new Map<string, Set<string>>();
      for (const h of held) {
        const sellerId = sellerOf.get(h.offerId);
        if (sellerId === undefined) continue;
        const own = warehouses.get(sellerId) ?? new Set<string>();
        warehouses.set(sellerId, own.add(h.stock.warehouseId));
      }
      return new Map([...warehouses].map(([sellerId, own]) => [sellerId, own.size]));
    }
    return new Map(
      [...planSellerBoxes(lines, stocks)].map(([sellerId, plan]) => [
        sellerId,
        plan.ok ? plan.boxes.length : 1,
      ]),
    );
  }

  private async enrichSessionView(
    session: CheckoutSession & { lines: CheckoutLine[] },
    address: AddressView | null = null,
    /** Pass the price this request already read, so one response never mixes two prices. */
    knownQuote?: ShippingQuote,
  ): Promise<CheckoutSessionView> {
    const offerIds = session.lines.map((l) => l.offerId);
    // plan/51 DG-T9: only physical items are shipped; a digital-only cart has no zone or fee.
    const physicalLines = session.lines.filter(isPhysical);
    const quote =
      address && physicalLines.length > 0
        ? (knownQuote ?? (await this.shippingPrices.quote(address, physicalLines)))
        : undefined;
    const shippingBySeller = new Map<string, bigint>();
    const fullShippingBySeller = new Map<string, bigint>();
    const shippingForItems = quote
      ? (discountedItemsBySeller: Map<string, bigint>): Map<string, bigint> => {
          for (const [sellerId, discountedItems] of discountedItemsBySeller.entries()) {
            const { feeMinor, fullFeeMinor } = quote.price(sellerId, discountedItems);
            shippingBySeller.set(sellerId, feeMinor);
            fullShippingBySeller.set(sellerId, fullFeeMinor);
          }
          return shippingBySeller;
        }
      : undefined;

    const sellerIds = [...new Set(session.lines.map((l) => l.sellerId))];
    const liveTiers = this.spendTiers ? await this.spendTiers.getLiveTiersForEval(sellerIds) : [];
    const liveDeals = this.bogoDeals ? await this.bogoDeals.getLiveDealsForEval(sellerIds) : [];
    const couponEvalLines = toCouponEvalLines(session.lines);
    const entryIds = session.lines
      .map((l) => l.campaignEntryId)
      .filter((id): id is string => id !== null);

    const [offers, couponEval, campaignEntries] = await Promise.all([
      this.prisma.offer.findMany({
        where: { id: { in: offerIds } },
        select: { id: true, handlingDays: true },
      }),
      this.coupons.evaluateForSession(
        couponEvalLines,
        session.id,
        shippingForItems,
        liveTiers,
        undefined,
        liveDeals,
      ),
      entryIds.length > 0
        ? this.prisma.campaignEntry.findMany({
            where: { id: { in: entryIds } },
            select: { id: true, campaign: { select: { name: true } } },
          })
        : Promise.resolve([]),
    ]);
    const departments = await loadProductDepartments(
      this.prisma,
      session.lines.map((l) => l.productId),
    );
    const campaignNames = new Map<string, string>(
      campaignEntries.map((e) => {
        const parsed = localizedTextSchema.safeParse(e.campaign.name);
        return [e.id, parsed.success ? (parsed.data.en ?? 'Campaign') : 'Campaign'] as const;
      }),
    );
    // Read the chips after the re-evaluation has saved the new claim amounts (C1a L5).
    const appliedCoupons = await this.coupons.getActiveClaims(session.id);
    const offerMap = new Map(offers.map((o) => [o.id, o.handlingDays]));

    // Group lines by seller part (plan/51 DG-T1)
    const parts = partsOf(session.lines);
    const sellerSubtotals = new Map<string, bigint>();
    const sellerOfferIds = new Map<string, string[]>();

    for (const line of session.lines) {
      const key = partOf(line);
      const cur = sellerSubtotals.get(key) ?? 0n;
      sellerSubtotals.set(key, cur + line.unitPriceMinor * BigInt(line.qty));

      let oList = sellerOfferIds.get(key);
      if (!oList) {
        oList = [];
        sellerOfferIds.set(key, oList);
      }
      oList.push(line.offerId);
    }

    const groupMeta = new Map<string, GroupMeta>();
    const boxCounts = await this.boxCounts(session);
    const quotedAt = new Date();

    let taxStatus: CheckoutTaxStatus = 'no_address';
    let taxExempt: CheckoutTaxExempt | null = null;
    let storedTax: StoredTaxQuote | null = null;
    if (address) {
      const taxed = await this.quoteForView(
        session,
        address,
        couponEvalLines,
        parts,
        couponEval,
        shippingBySeller,
      );
      taxStatus = taxed.status;
      taxExempt = taxed.exempt;
      storedTax = taxed.result?.stored ?? null;
      const taxQuotes = taxed.result?.parcels.map((p) => p.taxMinor) ?? [];

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        const sellerId = part.sellerId;
        const taxMinor = taxQuotes[i] ?? 0n;
        if (part.kind === 'digital') {
          // plan/51 DG-T3, DG-T9: no shipping, box or delivery day.
          groupMeta.set(part.key, {
            shippingMinor: 0,
            shippingDiscountMinor: 0,
            taxMinor: Number(taxMinor),
            handlingDays: 1,
            delivers: true,
            fullShippingMinor: 0,
            deliverBy: null,
            boxCount: 1,
          });
          continue;
        }
        const shipMinor = shippingBySeller.get(sellerId) ?? 0n;
        const shipDisc = couponEval.perSellerShipping.get(sellerId);
        const shipDiscTotal =
          (shipDisc?.platformShippingDiscountMinor ?? 0n) +
          (shipDisc?.sellerShippingDiscountMinor ?? 0n);
        const lineOffers = sellerOfferIds.get(part.key) ?? [];
        const handlingDays = Math.max(...lineOffers.map((oid) => offerMap.get(oid) ?? 1), 1);

        groupMeta.set(part.key, {
          shippingMinor: Number(shipMinor),
          shippingDiscountMinor: Number(shipDiscTotal),
          taxMinor: Number(taxMinor),
          handlingDays,
          delivers: quote?.zone.delivers ?? true,
          fullShippingMinor: Number(fullShippingBySeller.get(sellerId) ?? shipMinor),
          deliverBy: quote?.deliverBy(quotedAt, handlingDays) ?? null,
          boxCount: boxCounts.get(sellerId) ?? 1,
          way: quote?.zone.way ?? 'own_staff',
        });
      }
    } else {
      for (const part of parts) {
        const lineOffers = sellerOfferIds.get(part.key) ?? [];
        const physical = part.kind === 'physical';
        const handlingDays = physical
          ? Math.max(...lineOffers.map((oid) => offerMap.get(oid) ?? 1), 1)
          : 1;

        groupMeta.set(part.key, {
          shippingMinor: 0,
          shippingDiscountMinor: 0,
          taxMinor: 0,
          handlingDays,
          boxCount: physical ? (boxCounts.get(part.sellerId) ?? 1) : 1,
        });
      }
    }

    const combinedPerSellerDiscounts = partDiscounts(couponEval.perLine, session.lines);

    // M1: keep session-level totals in sync with live tier/coupon/group evaluation
    let nextItemsSubtotalMinor = 0n;
    let nextDiscountTotalMinor = 0n;
    let nextShippingTotalMinor = 0n;
    let nextShippingDiscountTotalMinor = 0n;
    let nextTaxTotalMinor = 0n;
    for (const [sellerId, sellerItems] of sellerSubtotals.entries()) {
      nextItemsSubtotalMinor += sellerItems;
      const disc = combinedPerSellerDiscounts.get(sellerId);
      nextDiscountTotalMinor +=
        (disc?.platformDiscountMinor ?? 0n) + (disc?.sellerDiscountMinor ?? 0n);
      const meta = groupMeta.get(sellerId);
      if (meta) {
        nextShippingTotalMinor += BigInt(meta.shippingMinor);
        nextShippingDiscountTotalMinor += BigInt(meta.shippingDiscountMinor);
        nextTaxTotalMinor += BigInt(meta.taxMinor);
      }
    }
    const nextPointsDiscountMinor = BigInt(couponEval.points?.applied ?? 0);
    const nextGrandTotalMinor =
      nextItemsSubtotalMinor -
      nextDiscountTotalMinor +
      nextShippingTotalMinor -
      nextShippingDiscountTotalMinor +
      nextTaxTotalMinor;

    // BG14a: only an open session follows live prices; a placed or expired one keeps its totals.
    // plan/33 TX-T10: while tax cannot be worked out the stored totals are left as they were.
    const taxQuoteChanged =
      storedTax !== null && JSON.stringify(storedTax) !== JSON.stringify(session.taxQuote);
    if (
      session.status === 'open' &&
      (taxStatus === 'ok' || taxStatus === 'no_address') &&
      (taxQuoteChanged ||
        session.itemsSubtotalMinor !== nextItemsSubtotalMinor ||
        session.discountTotalMinor !== nextDiscountTotalMinor ||
        session.shippingTotalMinor !== nextShippingTotalMinor ||
        session.shippingDiscountTotalMinor !== nextShippingDiscountTotalMinor ||
        session.taxTotalMinor !== nextTaxTotalMinor ||
        session.pointsDiscountMinor !== nextPointsDiscountMinor ||
        session.grandTotalMinor !== nextGrandTotalMinor)
    ) {
      session = await this.prisma.checkoutSession.update({
        where: { id: session.id },
        data: {
          itemsSubtotalMinor: nextItemsSubtotalMinor,
          discountTotalMinor: nextDiscountTotalMinor,
          pointsDiscountMinor: nextPointsDiscountMinor,
          shippingTotalMinor: nextShippingTotalMinor,
          shippingDiscountTotalMinor: nextShippingDiscountTotalMinor,
          taxTotalMinor: nextTaxTotalMinor,
          grandTotalMinor: nextGrandTotalMinor,
          ...(storedTax ? { taxQuote: storedTax } : {}),
        },
        include: { lines: { orderBy: { id: 'asc' } } },
      });
    }

    // plan/47 RT4: "Use wallet balance" pays first, up to the total after points.
    const walletBalanceMinor = await walletSpendable(this.prisma, session.accountId);
    if (session.status === 'open') {
      const nextWallet = session.walletUse
        ? minBig(walletBalanceMinor, session.grandTotalMinor)
        : 0n;
      if (nextWallet !== session.walletAppliedMinor) {
        session = await this.prisma.checkoutSession.update({
          where: { id: session.id },
          data: { walletAppliedMinor: nextWallet },
          include: { lines: { orderBy: { id: 'asc' } } },
        });
      }
    }
    const wallet: CheckoutWalletView | null =
      walletBalanceMinor > 0n || session.walletAppliedMinor > 0n
        ? {
            balanceMinor: Number(walletBalanceMinor),
            use: session.walletUse,
            appliedMinor: Number(session.walletAppliedMinor),
          }
        : null;

    const cod = await codStatus(
      this.prisma,
      session.accountId,
      session.grandTotalMinor,
      this.env.COD_MAX_ORDER_MINOR,
      boxCounts,
      quote?.zone.way ?? null,
      physicalLines.length < session.lines.length,
    );
    const appliedSpendTiers: AppliedSpendTierView[] = couponEval.appliedSpendTiers.map((t) => ({
      tierId: t.tierId,
      name: t.name,
      ownerType: t.ownerType,
      sellerId: t.sellerId,
      sellerName: t.sellerName,
      thresholdMinor: Number(t.thresholdMinor),
      saveMinor: Number(t.saveMinor),
      discountMinor: Number(t.discountMinor),
    }));
    const evalLines = couponEvalLines.map((l) => ({
      id: l.id,
      sellerId: l.sellerId,
      productId: l.productId,
      unitPriceMinor: l.unitPriceMinor,
      qty: l.qty,
      onSale: l.onSale,
    }));
    const spendTierNudges: SpendTierNudgeView[] = computeSpendTierNudges(
      evalLines,
      liveTiers,
      couponEval.perLineDeal,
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

    return toCheckoutSessionView(
      session,
      address,
      groupMeta,
      cod,
      appliedCoupons,
      combinedPerSellerDiscounts,
      appliedSpendTiers,
      spendTierNudges,
      sumByPart(session.lines, couponEval.perLineSpendTier),
      {
        appliedDeals: couponEval.appliedDeals.map(toAppliedDealView),
        dealNudges: computeDealNudges(evalLines, liveDeals, couponEval.appliedDeals).map(
          toDealNudgeView,
        ),
        perSellerDeal: sumByPart(session.lines, couponEval.perLineDeal),
        perLineDeal: couponEval.perLineDeal,
      },
      toCheckoutPointsView(couponEval.points),
      sumByPart(session.lines, couponEval.points?.perLine),
      this.paymentProvider.name,
      { status: taxStatus, exempt: taxExempt },
      wallet,
      campaignNames,
      departments,
    );
  }

  async createSession(accountId: string): Promise<CheckoutSessionView> {
    const cart = await this.prisma.cart.findFirst({
      where: { accountId, status: 'active' },
      include: {
        items: {
          // A fixed order, so a cent that rounding leaves over always goes to the same part.
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            alerts: {
              where: { resolvedAt: null },
            },
          },
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      throw new AppError('CART_EMPTY', 409, { detail: 'Cart is empty' });
    }

    if (cart.currency !== 'USD') {
      throw new AppError('CURRENCY_UNSUPPORTED', 422, { detail: 'Only USD is supported' });
    }

    // Check for blocking alerts or unacknowledged price increases
    const blockedItemIds: string[] = [];
    for (const item of cart.items) {
      const hasBlocking = item.alerts.some(
        (a) =>
          a.severity === 'blocking' ||
          (a.changeType === 'price_increased' && a.acknowledgedAt === null),
      );
      if (hasBlocking) {
        blockedItemIds.push(item.id);
      }
    }

    if (blockedItemIds.length > 0) {
      throw new AppError('CART_BLOCKED', 409, {
        detail: 'Cart contains unacknowledged price increases or blocking alerts',
        extra: { lineIds: blockedItemIds },
      });
    }

    // Fetch live productIds for variantIds
    const variantIds = cart.items.map((i) => i.variantId);
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true, productId: true, product: { select: { kind: true } } },
    });
    const variantProductMap = new Map(variants.map((v) => [v.id, v.productId]));
    const variantKindMap = new Map(variants.map((v) => [v.id, v.product.kind]));

    // plan/51 DG-P10: one copy of a file per order, and not again while the buyer's year runs.
    const fileItems = cart.items.filter((i) => variantKindMap.get(i.variantId) === 'digital_file');
    const tooManyCopies = fileItems.filter((i) => i.qty > 1).map((i) => i.id);
    if (tooManyCopies.length > 0) {
      throw new AppError('CART_BLOCKED', 409, {
        detail: 'A file can be bought once per order',
        extra: { lineIds: tooManyCopies },
      });
    }
    const owned = await ownedFileOffers(
      this.prisma,
      accountId,
      fileItems.map((i) => i.offerId),
    );
    const ownedItem = fileItems.find((i) => owned.has(i.offerId));
    if (ownedItem) {
      throw new AppError('DIGITAL_ALREADY_OWNED', 409, {
        detail: 'You already own this',
        extra: { lineIds: [ownedItem.id], offerId: ownedItem.offerId },
      });
    }

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 60 minutes

    const session = await this.prisma.$transaction(async (tx) => {
      // Single open session invariant per account via advisory transaction lock
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('checkout_session_account_' || ${accountId}));`;

      // Check for an existing open, unexpired session for the account
      const existingSession = await tx.checkoutSession.findFirst({
        where: {
          accountId,
          status: 'open',
          expiresAt: { gt: new Date() },
        },
        include: { lines: { orderBy: { id: 'asc' } } },
      });

      const offerIds = cart.items.map((i) => i.offerId);
      const liveOffers = await tx.offer.findMany({
        where: { id: { in: offerIds } },
      });
      const offerMap = new Map(liveOffers.map((o) => [o.id, o]));
      const now = new Date();

      const linePrices = await this.priceLines(
        tx,
        cart.items.map((item) => ({
          id: item.id,
          offerId: item.offerId,
          sellerId: item.sellerId,
          productId: variantProductMap.get(item.variantId),
          qty: item.qty,
          fallbackPriceMinor: item.addedPriceMinor,
        })),
        offerMap,
        // The open session of this buyer is reused or replaced below; its holds do not count.
        { accountId, excludeSessionId: existingSession?.id ?? null, now },
      );
      // CM-T24: some units are left at the deal price, but not enough for this line.
      const tooMany = [...linePrices.values()].find(dealNeedsLowerQty);
      if (tooMany) throw dealError(tooMany);

      let itemsSubtotalMinor = 0n;
      let campaignDiscountTotalMinor = 0n;
      for (const item of cart.items) {
        const r = linePrices.get(item.id)!;
        itemsSubtotalMinor += r.unitPriceMinor * BigInt(item.qty);
        campaignDiscountTotalMinor += r.campaignPlatformPartMinor + r.campaignSellerPartMinor;
      }

      if (existingSession) {
        // Compare lines, quantities, and which campaign sets the price
        const existingKey = existingSession.lines
          .map((l) => `${l.offerId}:${l.qty}:${l.unitPriceMinor}:${l.campaignEntryId ?? ''}`)
          .sort()
          .join('|');
        const currentKey = cart.items
          .map(
            (i) =>
              `${i.offerId}:${i.qty}:${i.addedPriceMinor}:${linePrices.get(i.id)?.campaignEntryId ?? ''}`,
          )
          .sort()
          .join('|');

        if (existingKey === currentKey) {
          // Reuse existing session
          return existingSession;
        }

        // Abandon old session and release any holds
        const held = await tx.stockReservation.findMany({
          where: { sessionId: existingSession.id, status: 'held' },
        });

        await returnHeldStock(tx, held, 'checkout_session_replaced');
        await releaseHeldKeys(tx, existingSession.id);
        await this.coupons.releaseClaims(tx, existingSession.id);
        await tx.campaignClaim.deleteMany({ where: { sessionId: existingSession.id } });

        if (held.length > 0) {
          await tx.stockReservation.updateMany({
            where: { sessionId: existingSession.id, status: 'held' },
            data: { status: 'released' },
          });
        }

        await tx.checkoutSession.update({
          where: { id: existingSession.id },
          data: { status: 'abandoned', holdExpiresAt: null },
        });
      }

      const created = await tx.checkoutSession.create({
        data: {
          accountId,
          status: 'open',
          currency: 'USD',
          itemsSubtotalMinor,
          discountTotalMinor: campaignDiscountTotalMinor,
          shippingTotalMinor: 0n,
          taxTotalMinor: 0n,
          grandTotalMinor:
            itemsSubtotalMinor > campaignDiscountTotalMinor
              ? itemsSubtotalMinor - campaignDiscountTotalMinor
              : 0n,
          expiresAt,
        },
      });

      for (const item of cart.items) {
        const snap = item.snapshot as Record<string, unknown>;
        const titleSnapshot = snap.productTitle ?? { en: 'Product' };
        const mediaKey = (snap.mediaStorageKey as string) ?? null;
        const sellerNameSnapshot = (snap.sellerName as string) ?? 'Seller';
        const productId = variantProductMap.get(item.variantId) ?? item.variantId;
        const r = linePrices.get(item.id)!;

        await tx.checkoutLine.create({
          data: {
            sessionId: created.id,
            cartItemId: item.id,
            offerId: item.offerId,
            sellerId: item.sellerId,
            variantId: item.variantId,
            productId,
            qty: item.qty,
            ...checkoutLinePrice(r),
            titleSnapshot: titleSnapshot as object,
            mediaKey,
            sellerNameSnapshot,
            kind: partKindOf(variantKindMap.get(item.variantId) ?? 'physical'),
          },
        });
      }

      return tx.checkoutSession.findUniqueOrThrow({
        where: { id: created.id },
        include: { lines: { orderBy: { id: 'asc' } } },
      });
    });

    let addressView: AddressView | null = null;
    if (session.addressId) {
      const addr = await this.prisma.address.findFirst({
        where: { id: session.addressId, deletedAt: null },
      });
      if (addr) addressView = toAddressView(addr);
    }

    return this.enrichSessionView(session, addressView);
  }

  async getSession(accountId: string, sessionId: string): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId },
      include: { lines: { orderBy: { id: 'asc' } } },
    });

    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Checkout session not found',
      });
    }

    let addressView: AddressView | null = null;
    if (session.addressId) {
      const addr = await this.prisma.address.findFirst({
        where: { id: session.addressId, deletedAt: null },
      });
      if (addr) addressView = toAddressView(addr);
    }

    return this.enrichSessionView(session, addressView);
  }

  async setAddress(
    accountId: string,
    sessionId: string,
    addressId: string,
  ): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: { orderBy: { id: 'asc' } } },
    });

    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }

    const address = await this.prisma.address.findFirst({
      where: { id: addressId, accountId, deletedAt: null },
    });

    if (!address) {
      throw new AppError('ADDRESS_NOT_FOUND', 404, { detail: 'Address not found' });
    }

    const addressView = toAddressView(address);

    await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: {
        addressId,
        addressSnapshot: addressView as Prisma.InputJsonObject,
      },
    });

    return this.recomputeAndGetSession(accountId, sessionId, addressView);
  }

  async applyCoupon(
    accountId: string,
    sessionId: string,
    input: ApplyCouponInput,
  ): Promise<CheckoutSessionView> {
    await this.coupons.applyCoupon(accountId, sessionId, input);
    return this.recomputeAndGetSession(accountId, sessionId);
  }

  /**
   * plan/47 RT4 (RT-P5): the buyer's "Use wallet balance" choice, kept on the open session. The
   * amount follows the balance and the total each time the session is read.
   */
  async setWallet(
    accountId: string,
    sessionId: string,
    input: SetCheckoutWalletInput,
  ): Promise<CheckoutSessionView> {
    const updated = await this.prisma.checkoutSession.updateMany({
      where: { id: sessionId, accountId, status: 'open' },
      data: { walletUse: input.use },
    });
    if (updated.count === 0) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }
    return this.recomputeAndGetSession(accountId, sessionId);
  }

  /**
   * LP4: the buyer's "Use points" choice, kept on the open session. 0 removes it. More than fits
   * the cart or balance is refused with the most that fits, so the buyer sees why.
   */
  async setPoints(
    accountId: string,
    sessionId: string,
    input: SetCheckoutPointsInput,
  ): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      select: { id: true, pointsRequested: true },
    });
    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }
    if (input.points > 0) {
      // Evaluate with the request to learn the limits on the current cart.
      await this.prisma.checkoutSession.update({
        where: { id: sessionId },
        data: { pointsRequested: input.points },
      });
      const view = await this.recomputeAndGetSession(accountId, sessionId);
      const points = view.points;
      if (!points || points.balance < POINTS_MIN_BALANCE || points.applied < input.points) {
        // Keep the earlier choice; the session totals follow it again.
        await this.prisma.checkoutSession.update({
          where: { id: sessionId },
          data: { pointsRequested: session.pointsRequested },
        });
        await this.recomputeAndGetSession(accountId, sessionId);
        const below = !points || points.balance < POINTS_MIN_BALANCE;
        throw new AppError(below ? 'POINTS_BELOW_MINIMUM' : 'POINTS_OVER_LIMIT', 422, {
          detail: below ? 'Points need a balance of 500' : 'More points than fit this order',
          extra: { maxUsable: points?.maxUsable ?? 0, balance: points?.balance ?? 0 },
        });
      }
      return view;
    }
    await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: { pointsRequested: 0 },
    });
    return this.recomputeAndGetSession(accountId, sessionId);
  }

  async removeCoupon(
    accountId: string,
    sessionId: string,
    code: string,
  ): Promise<CheckoutSessionView> {
    await this.coupons.removeCoupon(accountId, sessionId, code);
    return this.recomputeAndGetSession(accountId, sessionId);
  }

  private async recomputeAndGetSession(
    accountId: string,
    sessionId: string,
    knownAddress?: AddressView | null,
  ): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId },
      include: { lines: { orderBy: { id: 'asc' } } },
    });
    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Checkout session not found',
      });
    }

    let addressView: AddressView | null = knownAddress ?? null;
    if (!addressView && session.addressId) {
      const addr = await this.prisma.address.findFirst({
        where: { id: session.addressId, deletedAt: null },
      });
      if (addr) addressView = toAddressView(addr);
    }

    // plan/51 DG-T9: physical items only; a digital-only cart has no zone or fee.
    const physicalLines = session.lines.filter(isPhysical);
    const quote =
      addressView && physicalLines.length > 0
        ? await this.shippingPrices.quote(addressView, physicalLines)
        : undefined;
    const shippingBySeller = new Map<string, bigint>();
    const shippingForItems = quote
      ? (discountedItemsBySeller: Map<string, bigint>): Map<string, bigint> => {
          for (const [sellerId, discountedItems] of discountedItemsBySeller.entries()) {
            shippingBySeller.set(sellerId, quote.price(sellerId, discountedItems).feeMinor);
          }
          return shippingBySeller;
        }
      : undefined;

    const liveTiers = this.spendTiers
      ? await this.spendTiers.getLiveTiersForEval(session.lines.map((l) => l.sellerId))
      : [];
    const liveDeals = this.bogoDeals
      ? await this.bogoDeals.getLiveDealsForEval(session.lines.map((l) => l.sellerId))
      : [];
    const couponEvalLines = toCouponEvalLines(session.lines);
    const couponEval = await this.coupons.evaluateForSession(
      couponEvalLines,
      session.id,
      shippingForItems,
      liveTiers,
      undefined,
      liveDeals,
    );
    const sellerSubtotals = new Map<string, bigint>();
    let campaignDiscountTotalMinor = 0n;
    for (const line of session.lines) {
      const current = sellerSubtotals.get(line.sellerId) ?? 0n;
      sellerSubtotals.set(line.sellerId, current + line.unitPriceMinor * BigInt(line.qty));
      if (line.campaignEntryId) {
        campaignDiscountTotalMinor += line.campaignPlatformPartMinor + line.campaignSellerPartMinor;
      }
    }

    const itemsSubtotalMinor = Array.from(sellerSubtotals.values()).reduce((acc, s) => acc + s, 0n);
    const discountTotalMinor = couponEval.discountTotalMinor + campaignDiscountTotalMinor;
    const pointsDiscountMinor = BigInt(couponEval.points?.applied ?? 0);
    const shippingDiscountTotalMinor = couponEval.shippingDiscountTotalMinor;
    let shippingTotalMinor = 0n;
    let taxTotalMinor = 0n;

    let storedTax: StoredTaxQuote | null = null;
    if (addressView) {
      for (const sellerId of sellerSubtotals.keys()) {
        shippingTotalMinor += shippingBySeller.get(sellerId) ?? 0n;
      }
      const taxed = await this.quoteForView(
        session,
        addressView,
        couponEvalLines,
        partsOf(session.lines),
        couponEval,
        shippingBySeller,
      );
      // A failed quote keeps the last tax; the view below reports the status (TX-T10).
      taxTotalMinor = taxed.result?.totalMinor ?? session.taxTotalMinor;
      storedTax = taxed.result?.stored ?? null;
    }

    const grandTotalMinor =
      (itemsSubtotalMinor > discountTotalMinor ? itemsSubtotalMinor - discountTotalMinor : 0n) +
      (shippingTotalMinor > shippingDiscountTotalMinor
        ? shippingTotalMinor - shippingDiscountTotalMinor
        : 0n) +
      taxTotalMinor;

    const updated = await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: {
        itemsSubtotalMinor,
        discountTotalMinor,
        pointsDiscountMinor,
        shippingDiscountTotalMinor,
        shippingTotalMinor,
        taxTotalMinor,
        grandTotalMinor,
        ...(storedTax ? { taxQuote: storedTax } : {}),
      },
      include: { lines: { orderBy: { id: 'asc' } } },
    });

    return this.enrichSessionView(updated, addressView, quote);
  }

  /**
   * The one price rule of checkout: own, volume or campaign price per line (VP3, CM-T19 – T25).
   * Used at session start, at the hold and at placement.
   */
  private async priceLines(
    db: Prisma.TransactionClient,
    lines: readonly LineToPrice[],
    offerMap: ReadonlyMap<string, Offer>,
    opts: { accountId: string; excludeSessionId: string | null; now: Date },
  ): Promise<Map<string, PricedLine>> {
    const { now } = opts;
    // `db`, never `this.prisma`: inside a transaction that takes a second connection, and in a rush
    // every checkout then waits for one that never comes (RV-14).
    const withVolume = await priceWithVolume(
      db,
      lines.map((l) => {
        const offer = offerMap.get(l.offerId);
        return {
          id: l.id,
          sellerId: l.sellerId,
          productId: offer ? l.productId : undefined,
          qty: l.qty,
          listPriceMinor: offer ? offer.priceMinor : l.fallbackPriceMinor,
          salePriceMinor: offer ? activeSalePriceMinor(offer, now) : null,
        };
      }),
      now,
    );
    const ownPriceOf = (l: LineToPrice): bigint => {
      const offer = offerMap.get(l.offerId);
      return offer ? effectivePriceMinor(offer, now) : l.fallbackPriceMinor;
    };
    const facts = await loadCampaignPricingFacts(
      db,
      lines.map((l) => l.offerId),
      { buyerAccountId: opts.accountId, excludeSessionId: opts.excludeSessionId, now },
    );
    const resolved = resolveCampaignLines(
      lines.map((l) => {
        const volume = withVolume.get(l.id);
        return {
          id: l.id,
          offerId: l.offerId,
          qty: l.qty,
          ownPriceMinor: ownPriceOf(l),
          volumePriceMinor: volume && volume.volumeBps > 0 ? volume.unitPriceMinor : null,
        };
      }),
      facts,
      now,
    );

    const result = new Map<string, PricedLine>();
    for (const l of lines) {
      const volume = withVolume.get(l.id);
      const r = resolved.get(l.id);
      const deal = r?.winner === 'campaign' ? r : null;
      result.set(l.id, {
        lineId: l.id,
        offerId: l.offerId,
        unitPriceMinor: deal ? ownPriceOf(l) : (volume?.unitPriceMinor ?? l.fallbackPriceMinor),
        listUnitPriceMinor: offerMap.get(l.offerId)?.priceMinor ?? null,
        onSale: deal !== null || (volume?.onSale ?? false),
        volumeBps: deal ? 0 : (volume?.volumeBps ?? 0),
        campaignId: deal?.campaignId ?? null,
        campaignEntryId: deal?.campaignEntryId ?? null,
        campaignPriceMinor: deal?.effectiveUnitPriceMinor ?? null,
        campaignPlatformPartMinor: deal?.platformPartMinor ?? 0n,
        campaignSellerPartMinor: deal?.sellerPartMinor ?? 0n,
        campaignIssue: r?.refusalReason ?? null,
        campaignUnitsLeft: r?.unitsLeft ?? null,
        campaignBuyerLimit: r?.buyerLimit ?? null,
        campaignBuyerBought: r?.buyerBought ?? 0,
      });
    }
    return result;
  }

  /**
   * CM-T24, T25: the deal of a session line is gone. Saves the new prices, so the next attempt goes
   * on at the own price, and returns the 409 that tells the buyer once.
   */
  private async dealChanged(accountId: string, sessionId: string): Promise<AppError> {
    const session = await this.prisma.checkoutSession.findFirstOrThrow({
      where: { id: sessionId, accountId },
      include: { lines: { orderBy: { id: 'asc' } } },
    });
    const offers = await this.prisma.offer.findMany({
      where: { id: { in: session.lines.map((l) => l.offerId) } },
    });
    const fresh = await this.priceLines(
      this.prisma,
      session.lines.map((l) => ({ ...l, fallbackPriceMinor: l.unitPriceMinor })),
      new Map(offers.map((o) => [o.id, o])),
      { accountId, excludeSessionId: sessionId, now: new Date() },
    );
    const tooMany = [...fresh.values()].find(dealNeedsLowerQty);
    if (tooMany) return dealError(tooMany);
    await this.prisma.$transaction(
      [...fresh.values()].map((r) =>
        this.prisma.checkoutLine.update({ where: { id: r.lineId }, data: checkoutLinePrice(r) }),
      ),
    );
    const view = await this.recomputeAndGetSession(accountId, sessionId);
    const lost = session.lines.find(
      (l) => l.campaignEntryId !== null && fresh.get(l.id)?.campaignEntryId !== l.campaignEntryId,
    );
    const lostPrice = lost ? fresh.get(lost.id) : undefined;
    return lostPrice
      ? dealError(lostPrice, view)
      : new AppError('TOTAL_CHANGED', 409, {
          detail: 'Order total has changed. Please review before placing.',
          extra: { session: view },
        });
  }

  async holdStock(accountId: string, sessionId: string): Promise<HoldResponse> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: { orderBy: { id: 'asc' } } },
    });

    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }

    // If hold is live, calling again extends nothing and returns same expiry
    if (session.holdExpiresAt && session.holdExpiresAt > new Date()) {
      return { holdExpiresAt: session.holdExpiresAt.toISOString() };
    }

    // Recheck offer and seller status (C5)
    const offerIds = session.lines.map((l) => l.offerId);
    const liveOffers = await this.prisma.offer.findMany({
      where: { id: { in: offerIds } },
    });
    const offerMap = new Map(liveOffers.map((o) => [o.id, o]));

    const sellerIds = [...new Set(session.lines.map((l) => l.sellerId))];
    const liveSellers = await this.prisma.seller.findMany({
      where: { id: { in: sellerIds } },
    });
    const sellerMap = new Map(liveSellers.map((s) => [s.id, s]));

    const invalidLineIds: string[] = [];
    for (const line of session.lines) {
      const offer = offerMap.get(line.offerId);
      const seller = sellerMap.get(line.sellerId);
      if (
        !offer ||
        offer.deletedAt !== null ||
        offer.status !== 'active' ||
        offer.currency !== 'USD' ||
        !seller ||
        seller.deletedAt !== null ||
        seller.status !== 'approved'
      ) {
        invalidLineIds.push(line.id);
      }
    }

    if (invalidLineIds.length > 0) {
      throw new AppError('CART_BLOCKED', 409, {
        detail: 'Some items in the cart are no longer available or the seller is not active',
        extra: { lineIds: invalidLineIds },
      });
    }

    const holdTtlMinutes = this.env.CHECKOUT_HOLD_TTL_MINUTES;
    const expiresAt = new Date(Date.now() + holdTtlMinutes * 60 * 1000);

    // Hold allocation CAS + stock_reservation insert in a single transaction (C8)
    let liveHold: Date | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        // DG-T41: two hold calls of one session (a double click) run one after the other; the
        // second sees the first one's hold and returns it, instead of reserving the stock again.
        const [locked] = await tx.$queryRaw<{ hold_expires_at: Date | null }[]>`
          SELECT "hold_expires_at" FROM "orders"."checkout_session"
          WHERE "id" = ${sessionId}::uuid FOR UPDATE`;
        if (locked?.hold_expires_at && locked.hold_expires_at > new Date()) {
          liveHold = locked.hold_expires_at;
          return;
        }
        const oldHeld = await tx.stockReservation.findMany({
          where: { sessionId, status: 'held' },
        });
        // Lock every stock row this hold may touch, in id order, before changing any (OL-3):
        // two checkouts with the same items in a different order then wait instead of deadlocking.
        // Digital lines have no stock rows (plan/51 DG-T8).
        const physicalLines = session.lines.filter(isPhysical);
        const offerIds = [...new Set(physicalLines.map((l) => l.offerId))];
        const oldStockIds = [...new Set(oldHeld.map((r) => r.stockId))];
        await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "inventory"."stock"
        WHERE "offer_id" IN (${Prisma.join(
          offerIds.length > 0 ? offerIds.map((id) => Prisma.sql`${id}::uuid`) : [Prisma.sql`NULL`],
        )})
           OR "id" IN (${Prisma.join(
             oldStockIds.length > 0
               ? oldStockIds.map((id) => Prisma.sql`${id}::uuid`)
               : [Prisma.sql`NULL`],
           )})
        ORDER BY "id"
        FOR UPDATE`);

        // First release any older held reservations for this session if any
        await returnHeldStock(tx, oldHeld, 'checkout_rehold');
        if (oldHeld.length > 0) {
          await tx.stockReservation.deleteMany({
            where: { sessionId, status: 'held' },
          });
        }
        await releaseHeldKeys(tx, sessionId);

        const reservationsMade: { stockId: string; offerId: string; qty: number }[] = [];
        const shortLines: { offerId: string; available: number }[] = [];

        // One plan per seller: as few boxes as possible (plan/50 SH-P5, SH-T12).
        const plans = planSellerBoxes(
          physicalLines,
          await tx.stock.findMany({
            where: { offerId: { in: offerIds } },
            include: { warehouse: { select: { isDefault: true } } },
          }),
        );
        for (const plan of plans.values()) {
          if (!plan.ok) {
            shortLines.push(...plan.short);
            continue;
          }
          for (const item of plan.boxes.flatMap((b) => b.items)) {
            // The rows are locked above, so the units of the plan are still there.
            const count = await tx.$executeRaw`
              UPDATE "inventory"."stock"
              SET "reserved" = "reserved" + ${item.qty}
              WHERE "id" = ${item.stockId}::uuid AND ("on_hand" - "reserved") >= ${item.qty}
            `;
            if (count !== 1) throw new Error(`Stock row ${item.stockId} changed under its lock`);
            reservationsMade.push({ stockId: item.stockId, offerId: item.offerId, qty: item.qty });
          }
        }

        // plan/51 DG-T8: a key line holds free keys with the same expiry; a file is always there.
        const digitalLines = session.lines.filter((l) => !isPhysical(l));
        const kinds = await digitalKinds(
          tx,
          digitalLines.map((l) => l.offerId),
        );
        const keyQty = new Map<string, number>();
        for (const l of digitalLines) {
          if (kinds.get(l.offerId) !== 'digital_key') continue;
          keyQty.set(l.offerId, (keyQty.get(l.offerId) ?? 0) + l.qty);
        }
        for (const offerId of [...keyQty.keys()].sort(byId)) {
          const qty = keyQty.get(offerId) ?? 0;
          const took = await holdLicenseKeys(tx, { sessionId, offerId, qty, until: expiresAt });
          if (took < qty) shortLines.push({ offerId, available: took });
        }

        if (shortLines.length > 0) {
          throw new AppError('STOCK_UNAVAILABLE', 409, {
            detail: 'Some items in the cart are no longer available in the requested quantity',
            extra: { lines: shortLines },
          });
        }

        for (const res of reservationsMade) {
          await tx.stockReservation.create({
            data: {
              sessionId,
              stockId: res.stockId,
              offerId: res.offerId,
              qty: res.qty,
              status: 'held',
              expiresAt,
            },
          });
          await writeInventoryOutbox(tx, 'stock', 'stock.updated', res.stockId, {
            stockId: res.stockId,
            offerId: res.offerId,
            reason: 'checkout_reserved',
          });
        }

        await tx.checkoutSession.update({
          where: { id: sessionId },
          data: { holdExpiresAt: expiresAt },
        });
        await this.coupons.updateClaimExpiries(tx, sessionId, expiresAt);

        // CM-T22: units and budget of the campaign lines, under the campaign and entry locks.
        await tx.campaignClaim.deleteMany({ where: { sessionId } });
        const campaignLines = session.lines.filter(
          (l): l is typeof l & { campaignEntryId: string } => l.campaignEntryId !== null,
        );
        if (campaignLines.length > 0) {
          const now = new Date();
          await lockCampaignEntries(tx, campaignLines);
          const fresh = await this.priceLines(
            tx,
            campaignLines.map((l) => ({ ...l, fallbackPriceMinor: l.unitPriceMinor })),
            offerMap,
            { accountId, excludeSessionId: sessionId, now },
          );
          const tooMany = [...fresh.values()].find(dealNeedsLowerQty);
          if (tooMany) throw dealError(tooMany);
          for (const line of campaignLines) {
            const r = fresh.get(line.id);
            if (!r?.campaignId || r.campaignEntryId !== line.campaignEntryId) {
              throw new DealChangedError();
            }
            // The split can move (the budget ran out and the seller goes on alone); the price cannot.
            await tx.checkoutLine.update({ where: { id: line.id }, data: checkoutLinePrice(r) });
            await tx.campaignClaim.create({
              data: {
                campaignId: r.campaignId,
                entryId: line.campaignEntryId,
                sessionId,
                accountId,
                qty: line.qty,
                platformPartMinor: r.campaignPlatformPartMinor,
                expiresAt,
              },
            });
          }
        }
      });
    } catch (err) {
      if (err instanceof DealChangedError) throw await this.dealChanged(accountId, sessionId);
      throw err;
    }

    return { holdExpiresAt: (liveHold ?? expiresAt).toISOString() };
  }

  async placeOrder(
    accountId: string,
    sessionId: string,
    idempotencyKey: string,
    input: PlaceOrderInput,
    meta?: { ip?: string; correlationId?: string },
  ): Promise<{ order: OrderDetailView; isReplay: boolean }> {
    // 1) Redis SET NX pending lock to serialize concurrent attempts (C3, D3, L2)
    const lockKey = `checkout:place:${accountId}:${idempotencyKey}`;
    const lockToken = randomUUID();
    let acquired = await this.redis.client.set(
      lockKey,
      lockToken,
      'EX',
      PLACE_LOCK_TTL_SECONDS,
      'NX',
    );

    if (!acquired) {
      // Another request is in-flight; poll up to lock TTL for completion
      for (let i = 0; i < SESSION_LOCK_MAX_WAIT_ITERS; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const order = await this.prisma.order.findUnique({
          where: { idempotencyKey },
          include: {
            subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
            events: true,
          },
        });
        if (order) {
          if (order.accountId !== accountId) {
            throw new AppError('IDEMPOTENCY_CONFLICT', 409, {
              detail: 'Idempotency key already used by another account',
            });
          }
          return { order: toOrderDetailView(order), isReplay: true };
        }
        // If winner failed and released the lock, try acquiring the lock (D3)
        const retryAcquired = await this.redis.client.set(
          lockKey,
          lockToken,
          'EX',
          PLACE_LOCK_TTL_SECONDS,
          'NX',
        );
        if (retryAcquired) {
          acquired = retryAcquired;
          break;
        }
      }
      if (!acquired) {
        throw new AppError('IDEMPOTENCY_IN_PROGRESS', 409, {
          detail: 'Order placement in progress for this idempotency key',
        });
      }
    }

    let sessionLockKey: string | null = null;
    const sessionLockToken = randomUUID();
    let sessionLockAcquired: string | null = null;

    try {
      // 2) Replay check: if order exists with this idempotency key
      const existingOrder = await this.prisma.order.findUnique({
        where: { idempotencyKey },
        include: {
          subOrders: {
            include: { lines: { orderBy: { id: 'asc' } } },
          },
          events: true,
        },
      });

      if (existingOrder) {
        if (existingOrder.accountId !== accountId) {
          throw new AppError('IDEMPOTENCY_CONFLICT', 409, {
            detail: 'Idempotency key already used by another account',
          });
        }
        return { order: toOrderDetailView(existingOrder), isReplay: true };
      }

      // M2/L1/L2: Serialize step 6 + 7 per session with owner token and wait up to lock TTL.
      sessionLockKey = `checkout:place-session:${sessionId}`;
      sessionLockAcquired = await this.redis.client.set(
        sessionLockKey,
        sessionLockToken,
        'EX',
        PLACE_LOCK_TTL_SECONDS,
        'NX',
      );
      if (!sessionLockAcquired) {
        for (let i = 0; i < SESSION_LOCK_MAX_WAIT_ITERS; i++) {
          await new Promise((r) => setTimeout(r, 200));
          const placed = await this.prisma.order.findFirst({
            where: { checkoutSessionId: sessionId },
            include: {
              subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
              events: true,
            },
          });
          if (placed) {
            if (placed.accountId !== accountId) {
              throw new AppError('IDEMPOTENCY_CONFLICT', 409, {
                detail: 'Checkout session belongs to another account',
              });
            }
            return { order: toOrderDetailView(placed), isReplay: true };
          }
          const retrySess = await this.redis.client.set(
            sessionLockKey,
            sessionLockToken,
            'EX',
            PLACE_LOCK_TTL_SECONDS,
            'NX',
          );
          if (retrySess) {
            sessionLockAcquired = retrySess;
            break;
          }
        }
        if (!sessionLockAcquired) {
          throw new AppError('IDEMPOTENCY_IN_PROGRESS', 409, {
            detail: 'Order placement is already in progress for this checkout session',
          });
        }
      }

      // Check if session is already placed (e.g. from another tab with different idempotency key) (D2)
      const existingSession = await this.prisma.checkoutSession.findFirst({
        where: { id: sessionId, accountId },
        include: { lines: { orderBy: { id: 'asc' } } },
      });

      if (!existingSession) {
        throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
          detail: 'Checkout session not found',
        });
      }

      if (existingSession.status === 'placed' && existingSession.orderId) {
        const order = await this.prisma.order.findUnique({
          where: { id: existingSession.orderId },
          include: {
            subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
            events: true,
          },
        });
        if (order && order.accountId === accountId) {
          return { order: toOrderDetailView(order), isReplay: true };
        }
      }

      if (existingSession.status !== 'open') {
        throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
          detail: 'Open checkout session not found',
        });
      }

      const session = existingSession;

      if (!session.addressSnapshot || !session.addressId) {
        throw new AppError('VALIDATION_ERROR', 400, {
          detail: 'Shipping address is required before placing order',
        });
      }

      // 3) Hold check: missing or expired hold → 409 HOLD_EXPIRED
      if (!session.holdExpiresAt || session.holdExpiresAt <= new Date()) {
        throw new AppError('HOLD_EXPIRED', 409, {
          detail: 'Stock hold has expired. Please hold again.',
        });
      }

      // 4) Recheck offer and seller status (C5)
      const offerIds = session.lines.map((l) => l.offerId);
      const liveOffers = await this.prisma.offer.findMany({
        where: { id: { in: offerIds } },
      });
      const offerMap = new Map(liveOffers.map((o) => [o.id, o]));

      const sellerIds = [...new Set(session.lines.map((l) => l.sellerId))];
      const liveSellers = await this.prisma.seller.findMany({
        where: { id: { in: sellerIds } },
      });
      const sellerMap = new Map(liveSellers.map((s) => [s.id, s]));

      const invalidLineIds: string[] = [];
      for (const line of session.lines) {
        const offer = offerMap.get(line.offerId);
        const seller = sellerMap.get(line.sellerId);
        if (
          !offer ||
          offer.deletedAt !== null ||
          offer.status !== 'active' ||
          offer.currency !== 'USD' ||
          !seller ||
          seller.deletedAt !== null ||
          seller.status !== 'approved'
        ) {
          invalidLineIds.push(line.id);
        }
      }

      if (invalidLineIds.length > 0) {
        throw new AppError('CART_BLOCKED', 409, {
          detail: 'Some items in the cart are no longer available or the seller is not active',
          extra: { lineIds: invalidLineIds },
        });
      }

      // plan/50 SH-T10: before any pricing, because there is no fee for an address we do not serve.
      // plan/51 DG-T9: only physical items need a zone; the address of a digital-only order is its
      // billing address (DG-P9), and an address we do not serve blocks only the physical items.
      const addressView = addressViewSchema.parse(session.addressSnapshot);
      const physicalLines = session.lines.filter(isPhysical);
      const hasDigital = physicalLines.length < session.lines.length;
      const keyOfferIds = new Set(
        [
          ...(await digitalKinds(
            this.prisma,
            session.lines.filter((l) => !isPhysical(l)).map((l) => l.offerId),
          )),
        ]
          .filter(([, kind]) => kind === 'digital_key')
          .map(([offerId]) => offerId),
      );
      const quote =
        physicalLines.length > 0
          ? await this.shippingPrices.quote(addressView, physicalLines)
          : undefined;
      if (quote && !quote.zone.delivers) {
        throw new AppError('ZONE_NOT_SERVED', 409, {
          detail: 'Shopnetic does not deliver to this address',
          extra: {
            lineIds: physicalLines.map((l) => l.id),
            session: await this.enrichSessionView(session, addressView, quote),
          },
        });
      }

      // 5) Re-price lines with effectivePriceMinor (C1) and recompute discounts/shipping/tax
      const now = new Date();
      let freshItemsSubtotal = 0n;
      const sellerSubtotals = new Map<string, bigint>();
      const sellerLines = new Map<string, (typeof session.lines)[number][]>();
      const repricedLines: (typeof session.lines)[number][] = [];
      // C5 (VP5), CM-T6: live prices at placement; a change shows the old/new total banner.
      const linePrices = await this.priceLines(
        this.prisma,
        session.lines.map((l) => ({ ...l, fallbackPriceMinor: l.unitPriceMinor })),
        offerMap,
        { accountId, excludeSessionId: sessionId, now },
      );

      // Keyed by seller part (plan/51 DG-T1).
      for (const line of session.lines) {
        const r = linePrices.get(line.id)!;
        const lineTotal = r.unitPriceMinor * BigInt(line.qty);
        freshItemsSubtotal += lineTotal;

        const key = partOf(line);
        const currentSellerTotal = sellerSubtotals.get(key) ?? 0n;
        sellerSubtotals.set(key, currentSellerTotal + lineTotal);

        const repriced = {
          ...line,
          ...checkoutLinePrice(r),
        };
        repricedLines.push(repriced);

        let groupLines = sellerLines.get(key);
        if (!groupLines) {
          groupLines = [];
          sellerLines.set(key, groupLines);
        }
        groupLines.push(repriced);
      }

      const shippingBySeller = new Map<string, bigint>();
      const liveTiers = this.spendTiers
        ? await this.spendTiers.getLiveTiersForEval(
            repricedLines.map((l) => l.sellerId),
            now,
          )
        : [];
      const liveDeals = this.bogoDeals
        ? await this.bogoDeals.getLiveDealsForEval(
            repricedLines.map((l) => l.sellerId),
            now,
          )
        : [];
      const couponEvalLines = toCouponEvalLines(repricedLines);
      const couponEval = await this.coupons.evaluateForSession(
        couponEvalLines,
        sessionId,
        quote
          ? (discountedItemsBySeller: Map<string, bigint>): Map<string, bigint> => {
              for (const [sellerId, discountedItems] of discountedItemsBySeller.entries()) {
                shippingBySeller.set(sellerId, quote.price(sellerId, discountedItems).feeMinor);
              }
              return shippingBySeller;
            }
          : undefined,
        liveTiers,
        undefined,
        liveDeals,
      );
      const combinedPerSellerDiscounts = partDiscounts(couponEval.perLine, repricedLines);
      const pointsByPart = sumByPart(repricedLines, couponEval.points?.perLine);
      let totalCampaignDiscountMinor = 0n;
      for (const l of repricedLines) {
        if (l.campaignEntryId) {
          totalCampaignDiscountMinor += l.campaignPlatformPartMinor + l.campaignSellerPartMinor;
        }
      }
      const freshDiscountTotal = couponEval.discountTotalMinor + totalCampaignDiscountMinor;
      const freshPointsDiscount = BigInt(couponEval.points?.applied ?? 0);
      const freshShippingDiscountTotal = couponEval.shippingDiscountTotalMinor;

      let freshShippingTotal = 0n;
      const subOrderBreakdowns: {
        /** `partKey(sellerId, kind)` (plan/51 DG-T1). */
        key: string;
        kind: PartKind;
        sellerId: string;
        sellerName: string;
        itemsMinor: bigint;
        platformDiscountMinor: bigint;
        pointsDiscountMinor: bigint;
        sellerDiscountMinor: bigint;
        platformShippingDiscountMinor: bigint;
        sellerShippingDiscountMinor: bigint;
        shippingMinor: bigint;
        taxMinor: bigint;
        /** plan/33 TX-T9: provider's shipping tax, Stripe calculation id, items tax per line. */
        shippingTaxMinor: bigint;
        taxCalculationRef: string | null;
        lineTaxMinor: ReadonlyMap<string, bigint>;
        totalMinor: bigint;
        /** plan/47 RT4: the part paid with the buyer wallet; the card or cash pays the rest. */
        walletPaidMinor: bigint;
        cardMinor: bigint;
        handlingDays: number;
        lines: (typeof session.lines)[number][];
      }[] = [];

      for (const part of partsOf(repricedLines)) {
        const { key, kind, sellerId } = part;
        const itemsMinor = sellerSubtotals.get(key) ?? 0n;
        // plan/51 DG-T9: shipping and its discounts belong to the physical part only.
        const physical = kind === 'physical';
        const shippingMinor = physical ? (shippingBySeller.get(sellerId) ?? 0n) : 0n;
        freshShippingTotal += shippingMinor;
        const disc = combinedPerSellerDiscounts.get(key);
        const platformDiscountMinor = disc?.platformDiscountMinor ?? 0n;
        const sellerDiscountMinor = disc?.sellerDiscountMinor ?? 0n;
        const shipDisc = physical ? couponEval.perSellerShipping.get(sellerId) : undefined;
        const platformShippingDiscountMinor = shipDisc?.platformShippingDiscountMinor ?? 0n;
        const sellerShippingDiscountMinor = shipDisc?.sellerShippingDiscountMinor ?? 0n;

        const lines = sellerLines.get(key) ?? [];
        const sellerName = lines[0]?.sellerNameSnapshot ?? 'Seller';
        const handlingDays = physical
          ? Math.max(...lines.map((l) => offerMap.get(l.offerId)?.handlingDays ?? 1), 1)
          : 1;

        subOrderBreakdowns.push({
          key,
          kind,
          sellerId,
          sellerName,
          itemsMinor,
          platformDiscountMinor,
          pointsDiscountMinor: pointsByPart.get(key) ?? 0n,
          sellerDiscountMinor,
          platformShippingDiscountMinor,
          sellerShippingDiscountMinor,
          shippingMinor,
          taxMinor: 0n, // set next
          shippingTaxMinor: 0n,
          taxCalculationRef: null,
          lineTaxMinor: new Map(),
          totalMinor: 0n,
          walletPaidMinor: 0n,
          cardMinor: 0n,
          handlingDays,
          lines,
        });
      }

      // plan/33 TX-T8: same inputs reuse the session's calculation unless it ends within a day.
      // Outside any database transaction (TX-T6); a failure stops here with 503 / 422, no hold.
      const { input: taxQuoteInput, exempt: placedExempt } = await this.taxInput(
        accountId,
        addressView,
        couponEvalLines,
        subOrderBreakdowns,
        couponEval,
        shippingBySeller,
      );
      const taxed = await this.taxService.quote(taxQuoteInput, {
        cached: parseStoredTaxQuote(session.taxQuote),
        minRemainingMs: PLACEMENT_MIN_REMAINING_MS,
      });
      const lineTaxCodes = new Map(
        taxQuoteInput.parcels.flatMap((p) => p.lines.map((l) => [l.ref, l.taxCode] as const)),
      );

      // Snapshot changed_mind_returnable per line at placement (plan/47 RT-T4)
      const productIds = [...new Set(session.lines.map((l) => l.productId))];
      const categoryReturnableByProductId = new Map<string, boolean>();
      if (productIds.length > 0) {
        const products = await this.prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, categoryId: true },
        });
        const categoryIds = [...new Set(products.map((p) => p.categoryId))];
        const categoryChainById = new Map<string, { changedMindReturnable: boolean | null }[]>();
        for (const catId of categoryIds) {
          const rows = await this.prisma.$queryRawUnsafe<
            { changed_mind_returnable: boolean | null }[]
          >(
            `SELECT c.changed_mind_returnable
             FROM catalog.category c, catalog.category target
             WHERE target.id = $1::uuid
               AND target.path IS NOT NULL
               AND c.path IS NOT NULL
               AND c.path @> target.path
             ORDER BY nlevel(c.path) ASC`,
            catId,
          );
          if (rows.length > 0) {
            categoryChainById.set(
              catId,
              rows.map((r) => ({ changedMindReturnable: r.changed_mind_returnable })),
            );
          } else {
            const single = await this.prisma.category.findUnique({
              where: { id: catId },
              select: { changedMindReturnable: true },
            });
            categoryChainById.set(
              catId,
              single ? [{ changedMindReturnable: single.changedMindReturnable }] : [],
            );
          }
        }
        for (const prod of products) {
          const chain = categoryChainById.get(prod.categoryId) ?? [];
          categoryReturnableByProductId.set(
            prod.id,
            changedMindReturnable(chain, { changedMindReturnable: true }),
          );
        }
      }

      let freshTaxTotal = 0n;
      for (let i = 0; i < subOrderBreakdowns.length; i++) {
        const parcelTax = taxed.parcels[i];
        const tax = parcelTax?.taxMinor ?? 0n;
        const b = subOrderBreakdowns[i]!;
        b.taxMinor = tax;
        b.shippingTaxMinor = parcelTax?.shippingTaxMinor ?? 0n;
        b.taxCalculationRef = parcelTax?.calculationRef ?? null;
        b.lineTaxMinor = parcelTax?.lineTaxMinor ?? new Map();
        const discountedItems =
          b.itemsMinor > b.platformDiscountMinor + b.sellerDiscountMinor
            ? b.itemsMinor - b.platformDiscountMinor - b.sellerDiscountMinor
            : 0n;
        const shipDiscTotal = b.platformShippingDiscountMinor + b.sellerShippingDiscountMinor;
        const discountedShipping =
          b.shippingMinor > shipDiscTotal ? b.shippingMinor - shipDiscTotal : 0n;
        b.totalMinor = discountedItems + discountedShipping + tax;
        freshTaxTotal += tax;
      }

      const freshGrandTotal =
        (freshItemsSubtotal > freshDiscountTotal ? freshItemsSubtotal - freshDiscountTotal : 0n) +
        (freshShippingTotal > freshShippingDiscountTotal
          ? freshShippingTotal - freshShippingDiscountTotal
          : 0n) +
        freshTaxTotal;

      if (freshGrandTotal !== BigInt(input.expectedGrandTotalMinor)) {
        // Grand total changed! Update session and lines, then throw 409 TOTAL_CHANGED
        const updatedSession = await this.prisma.$transaction(async (tx) => {
          for (const line of repricedLines) {
            await tx.checkoutLine.update({
              where: { id: line.id },
              data: checkoutLinePrice(line),
            });
          }

          return tx.checkoutSession.update({
            where: { id: sessionId },
            data: {
              itemsSubtotalMinor: freshItemsSubtotal,
              discountTotalMinor: freshDiscountTotal,
              pointsDiscountMinor: freshPointsDiscount,
              shippingDiscountTotalMinor: freshShippingDiscountTotal,
              shippingTotalMinor: freshShippingTotal,
              taxTotalMinor: freshTaxTotal,
              grandTotalMinor: freshGrandTotal,
              ...(taxed.stored ? { taxQuote: taxed.stored } : {}),
            },
            include: { lines: { orderBy: { id: 'asc' } } },
          });
        });

        const enriched = await this.enrichSessionView(updatedSession, addressView, quote);

        throw new AppError('TOTAL_CHANGED', 409, {
          detail: 'Order total has changed. Please review before placing.',
          extra: { session: enriched },
        });
      }

      // plan/47 RT4 (RT-P5): wallet first, up to the total after points, split over the parcels by
      // their totals. A different amount than the buyer saw is a 409.
      const freshWalletApplied = session.walletUse
        ? minBig(await walletSpendable(this.prisma, accountId), freshGrandTotal)
        : 0n;
      if (freshWalletApplied !== session.walletAppliedMinor) {
        const updatedSession = await this.prisma.checkoutSession.update({
          where: { id: sessionId },
          data: { walletAppliedMinor: freshWalletApplied },
          include: { lines: { orderBy: { id: 'asc' } } },
        });
        throw new AppError('WALLET_CHANGED', 409, {
          detail: 'Your wallet balance changed. Please review before placing.',
          extra: { session: await this.enrichSessionView(updatedSession, addressView, quote) },
        });
      }
      const walletShares = allocateWallet(
        freshWalletApplied,
        subOrderBreakdowns.map((b) => ({ key: b.key, totalMinor: b.totalMinor })),
      );
      for (const b of subOrderBreakdowns) {
        b.walletPaidMinor = walletShares.get(b.key) ?? 0n;
        b.cardMinor = b.totalMinor - b.walletPaidMinor;
      }

      const paymentMethodType = input.paymentMethodType ?? 'card';
      const isCod = paymentMethodType === 'cod';
      if (isCod) {
        const cod = await codStatus(
          this.prisma,
          accountId,
          freshGrandTotal,
          this.env.COD_MAX_ORDER_MINOR,
          await this.boxCounts(session),
          quote?.zone.way ?? null,
          hasDigital,
        );
        if (cod !== 'available') {
          throw new AppError('COD_NOT_AVAILABLE', 409, {
            detail: `Cash on delivery is not available: ${cod}`,
            extra: { cod },
          });
        }
      }

      // 6) Authorize each sub-order via PaymentProvider; cash on delivery has no hold
      const authorizations: {
        subOrderId: string;
        key: string;
        sellerId: string;
        providerRef: string;
        amountMinor: bigint;
        authExpiresAt: Date;
      }[] = [];
      const createdRefsThisAttempt = new Set<string>();
      const requiresActionItems: {
        sellerId: string;
        kind: PartKind;
        clientSecret: string;
        providerRef: string;
      }[] = [];
      let firstDeclineCode: string | null = null;
      let pmRef = '';
      let usingSavedCard = false;
      let attachedCardDetails: AttachedCardDetails | null = null;
      let cardSavedInTx = false;
      // plan/55 FR-P3: one try per "Place order" that reaches the card provider.
      let cardTryId: string | null = null;
      let cardFingerprint: string | null = null;
      const cardRisks: CardRisk[] = [];
      const beginCardTry = async (): Promise<void> => {
        cardTryId = await this.fraud.beginCardTry({
          accountId,
          sessionId,
          ip: meta?.ip,
          fingerprint: cardFingerprint,
        });
      };

      // A card order paid wholly with the wallet needs no card (plan/47 RT4).
      const needsCard = !isCod && subOrderBreakdowns.some((b) => b.cardMinor > 0n);
      if (needsCard) {
        if (input.paymentMethodRef === undefined && input.savedCardId === undefined) {
          throw new AppError('PAYMENT_METHOD_REQUIRED', 422, {
            detail: 'A card is needed for the part the wallet does not pay',
          });
        }
        let customerRef: string | null = null;
        if (input.savedCardId) {
          const savedCard = await this.prisma.savedCard.findFirst({
            where: { id: input.savedCardId, accountId },
          });
          if (!savedCard) {
            throw new AppError('NOT_FOUND', 404, { detail: 'Saved card not found' });
          }
          if (isSavedCardExpired(savedCard.expMonth, savedCard.expYear)) {
            throw new AppError('SAVED_CARD_EXPIRED', 422, {
              detail: 'This saved card has expired. Please use another card.',
            });
          }
          usingSavedCard = true;
          pmRef = savedCard.providerPmRef;
          cardFingerprint = savedCard.fingerprint;
          await beginCardTry();
          if (this.paymentProvider instanceof StripePaymentProvider) {
            customerRef = await this.ensureStripeCustomer(accountId);
          }
        } else {
          pmRef = input.paymentMethodRef ?? '';
          await beginCardTry();
          if (this.paymentProvider instanceof StripePaymentProvider) {
            customerRef = await this.ensureStripeCustomer(accountId);
            try {
              attachedCardDetails = await this.paymentProvider.attachPaymentMethod(
                pmRef,
                customerRef,
              );
              cardFingerprint = attachedCardDetails?.fingerprint ?? null;
            } catch (err: unknown) {
              const declineCode = mapStripeDeclineError(err);
              if (declineCode === null) {
                // Transient error (network, 5xx, rate limit): rethrow without releasing stock (M1).
                throw err;
              }
              this.logger.warn(
                `Stripe attachPaymentMethod declined (${declineCode}): ${err instanceof Error ? err.message : String(err)}`,
              );
              await this.fraud.endCardTry(
                cardTryId,
                { result: 'declined', declineCode },
                await this.paymentProvider.cardFingerprint(pmRef),
              );
              await this.releaseHoldsInternal(sessionId);
              throw new AppError('PAYMENT_DECLINED', 402, {
                detail: 'Payment authorization declined',
                extra: { declineCode },
              });
            }
          }
        }

        const existingAuths = await this.prisma.checkoutAuthorization.findMany({
          where: { sessionId },
        });
        // One card hold per seller part (plan/51 DG-T10).
        const existingBySeller = new Map(
          existingAuths.map((a) => [partKey(a.sellerId, a.kind), a]),
        );
        const subOrderBySeller = new Map(subOrderBreakdowns.map((b) => [b.key, b]));

        // Cancel any open holds whose seller/amount/PM/provider no longer matches (SP-T10).
        for (const existing of existingAuths) {
          if (existing.status !== 'authorized' && existing.status !== 'requires_action') continue;
          const existingKey = partKey(existing.sellerId, existing.kind);
          const matching = subOrderBySeller.get(existingKey);
          const stillMatches =
            matching !== undefined &&
            existing.provider === this.paymentProvider.name &&
            existing.amountMinor === matching.cardMinor &&
            existing.paymentMethodRef === pmRef;
          if (!stillMatches) {
            await this.voidHold(existing.providerRef, existing.provider).catch(() => {});
            await this.prisma.checkoutAuthorization.update({
              where: { id: existing.id },
              data: { status: 'cancelled' },
            });
            existingBySeller.delete(existingKey);
          }
        }

        for (const subOrder of subOrderBreakdowns) {
          // Paid wholly with the wallet: no hold for this parcel.
          if (subOrder.cardMinor === 0n) continue;
          const tempSubOrderId = `sub_${subOrder.key}`;
          const existing = existingBySeller.get(subOrder.key);
          const authKey = {
            sessionId_sellerId_kind: {
              sessionId,
              sellerId: subOrder.sellerId,
              kind: subOrder.kind,
            },
          };
          const canReuse =
            existing !== undefined &&
            existing.provider === this.paymentProvider.name &&
            existing.amountMinor === subOrder.cardMinor &&
            existing.paymentMethodRef === pmRef &&
            (existing.status === 'authorized' || existing.status === 'requires_action');

          let authRes;
          try {
            authRes = canReuse
              ? await this.paymentProvider.getAuthorization(existing.providerRef)
              : await this.paymentProvider.authorize({
                  subOrderId: tempSubOrderId,
                  amountMinor: subOrder.cardMinor,
                  currency: 'USD',
                  customerRef,
                  paymentMethodRef: pmRef,
                  idempotencyKey: `${idempotencyKey}:${subOrder.key}:${subOrder.cardMinor}:${pmRef}`,
                  // plan/51 DG-P4: every card hold of a digital part asks the bank check.
                  ...(subOrder.kind === 'digital' ? { bankCheck: true } : {}),
                  metadata: {
                    checkoutSessionId: sessionId,
                    sellerId: subOrder.sellerId,
                    accountId,
                    ...(subOrder.kind === 'digital' ? { partKind: 'digital' } : {}),
                  },
                });
          } catch (err: unknown) {
            if (err instanceof StripeIdempotencyConflictError) {
              this.logger.warn(err.message);
              throw new AppError('IDEMPOTENCY_CONFLICT', 409, {
                detail: 'Payment idempotency conflict. Please try again.',
              });
            }
            throw err;
          }

          if (authRes.status !== 'requires_action' && authRes.risk) cardRisks.push(authRes.risk);
          if (!canReuse && authRes.status !== 'declined') {
            createdRefsThisAttempt.add(authRes.providerRef);
          }

          if (authRes.status === 'declined') {
            await this.prisma.checkoutAuthorization.upsert({
              where: authKey,
              create: {
                sessionId,
                sellerId: subOrder.sellerId,
                kind: subOrder.kind,
                provider: this.paymentProvider.name,
                providerRef: existing?.providerRef ?? `declined_${subOrder.key}`,
                amountMinor: subOrder.cardMinor,
                paymentMethodRef: pmRef,
                status: 'declined',
              },
              update: {
                status: 'declined',
                amountMinor: subOrder.cardMinor,
                paymentMethodRef: pmRef,
              },
            });
            firstDeclineCode = authRes.declineCode;
            break;
          }

          if (authRes.status === 'requires_action') {
            await this.prisma.checkoutAuthorization.upsert({
              where: authKey,
              create: {
                sessionId,
                sellerId: subOrder.sellerId,
                kind: subOrder.kind,
                provider: this.paymentProvider.name,
                providerRef: authRes.providerRef,
                amountMinor: subOrder.cardMinor,
                paymentMethodRef: pmRef,
                status: 'requires_action',
              },
              update: {
                provider: this.paymentProvider.name,
                providerRef: authRes.providerRef,
                amountMinor: subOrder.cardMinor,
                paymentMethodRef: pmRef,
                status: 'requires_action',
              },
            });
            requiresActionItems.push({
              sellerId: subOrder.sellerId,
              kind: subOrder.kind,
              clientSecret: authRes.clientSecret,
              providerRef: authRes.providerRef,
            });
            continue;
          }

          await this.prisma.checkoutAuthorization.upsert({
            where: authKey,
            create: {
              sessionId,
              sellerId: subOrder.sellerId,
              kind: subOrder.kind,
              provider: this.paymentProvider.name,
              providerRef: authRes.providerRef,
              amountMinor: subOrder.cardMinor,
              paymentMethodRef: pmRef,
              status: 'authorized',
            },
            update: {
              provider: this.paymentProvider.name,
              providerRef: authRes.providerRef,
              amountMinor: subOrder.cardMinor,
              paymentMethodRef: pmRef,
              status: 'authorized',
            },
          });

          authorizations.push({
            subOrderId: tempSubOrderId,
            key: subOrder.key,
            sellerId: subOrder.sellerId,
            providerRef: authRes.providerRef,
            amountMinor: subOrder.cardMinor,
            authExpiresAt: authRes.authExpiresAt,
          });
        }

        cardFingerprint = worstRisk(cardRisks, cardFingerprint)?.fingerprint ?? cardFingerprint;
        if (firstDeclineCode !== null) {
          // A saved card the provider no longer knows is not a refused card.
          const gone =
            firstDeclineCode === 'resource_missing' ||
            firstDeclineCode === 'payment_method_unavailable';
          await this.fraud.endCardTry(
            cardTryId,
            { result: gone ? 'error' : 'declined', declineCode: firstDeclineCode },
            cardFingerprint,
          );
          // M4: releaseHoldsInternal voids ALL open checkout_authorization rows (including prior 3DS passes).
          await this.releaseHoldsInternal(sessionId);
          for (const auth of authorizations) {
            await this.voidHold(auth.providerRef).catch(() => {});
          }
          for (const act of requiresActionItems) {
            await this.voidHold(act.providerRef).catch(() => {});
          }
          if (this.paymentProvider instanceof StripePaymentProvider && !usingSavedCard && pmRef) {
            await this.paymentProvider.detachPaymentMethod(pmRef).catch(() => {});
          }
          if (
            usingSavedCard &&
            input.savedCardId &&
            (firstDeclineCode === 'resource_missing' ||
              firstDeclineCode === 'payment_method_unavailable')
          ) {
            await this.prisma.savedCard
              .deleteMany({ where: { id: input.savedCardId, accountId } })
              .catch(() => {});
            throw new AppError('SAVED_CARD_UNAVAILABLE', 422, {
              detail: 'This saved card is no longer available. Please choose another card.',
            });
          }
          throw new AppError('PAYMENT_DECLINED', 402, {
            detail: 'Payment authorization declined',
            extra: { declineCode: firstDeclineCode },
          });
        }

        if (requiresActionItems.length > 0) {
          await this.fraud.endCardTry(cardTryId, { result: 'needs_action' }, cardFingerprint);
          throw new AppError('PAYMENT_ACTION_REQUIRED', 402, {
            detail: 'Additional card authentication is required',
            extra: {
              actions: requiresActionItems.map((a) => ({
                sellerId: a.sellerId,
                kind: a.kind,
                clientSecret: a.clientSecret,
              })),
            },
          });
        }
      }

      // 7) Execute atomic placement transaction
      const orderNumber = generateOrderNumber();
      const qtyByProduct = new Map<string, number>();
      for (const l of session.lines) {
        qtyByProduct.set(l.productId, (qtyByProduct.get(l.productId) ?? 0) + l.qty);
      }
      const digitalTotal = subOrderBreakdowns
        .filter((b) => b.kind === 'digital')
        .reduce((sum, b) => sum + b.totalMinor, 0n);
      const fraudCheck = await this.fraud.prepare({
        accountId,
        ip: meta?.ip,
        address: physicalLines.length > 0 ? addressView : null,
        grandTotalMinor: Number(freshGrandTotal),
        digitalTotalMinor: Number(digitalTotal),
        largestQty: Math.max(0, ...qtyByProduct.values()),
        card: worstRisk(cardRisks, cardFingerprint),
      });

      try {
        const order = await this.prisma.$transaction(async (tx) => {
          await this.fraud.lockAccount(tx, accountId);
          // Commit stock reservations atomically: held -> committed where expires_at > now() (C2)
          const committed = await tx.$queryRaw<
            { id: string; stock_id: string; qty: number; offer_id: string }[]
          >`
            UPDATE "inventory"."stock_reservation"
            SET "status" = 'committed'
            WHERE "session_id" = ${sessionId}::uuid
              AND "status" = 'held'
              AND "expires_at" > NOW()
            RETURNING "id", "stock_id", "qty", "offer_id"
          `;

          // Verify full coverage of required quantities per offer (physical; keys are checked when
          // they are sold below)
          const requiredByOffer = new Map<string, number>();
          for (const line of physicalLines) {
            requiredByOffer.set(line.offerId, (requiredByOffer.get(line.offerId) ?? 0) + line.qty);
          }
          const committedByOffer = new Map<string, number>();
          for (const c of committed) {
            committedByOffer.set(c.offer_id, (committedByOffer.get(c.offer_id) ?? 0) + c.qty);
          }

          for (const [offId, reqQty] of requiredByOffer.entries()) {
            const got = committedByOffer.get(offId) ?? 0;
            if (got < reqQty) {
              // Check if session was already placed concurrently by another tab/request (D2)
              const checkSession = await tx.checkoutSession.findUnique({
                where: { id: sessionId },
                select: { status: true, orderId: true },
              });
              if (checkSession?.status === 'placed' && checkSession.orderId) {
                throw new SessionAlreadyPlacedError(checkSession.orderId);
              }
              throw new AppError('HOLD_EXPIRED', 409, {
                detail: 'Stock hold has expired. Please hold again.',
              });
            }
          }

          // Decrement stock on_hand and reserved for committed rows, in stock id order (OL-3)
          for (const c of [...committed].sort((a, b) => byId(a.stock_id, b.stock_id))) {
            await tx.$executeRaw`
              UPDATE "inventory"."stock"
              SET "on_hand" = "on_hand" - ${c.qty},
                  "reserved" = GREATEST(0, "reserved" - ${c.qty})
              WHERE "id" = ${c.stock_id}::uuid
            `;
            await writeInventoryOutbox(tx, 'stock', 'stock.updated', c.stock_id, {
              stockId: c.stock_id,
              offerId: c.offer_id,
              reason: 'checkout_committed',
            });
          }

          // CM-T22, T24, T25: the same answer again, now under the campaign and entry locks.
          const orderCampaignLines = repricedLines.filter((l) => l.campaignEntryId !== null);
          const lockedCampaignEntryMap = new Map<
            string,
            { id: string; campaignId: string; dealQty: number | null; soldQty: number }
          >();
          if (orderCampaignLines.length > 0) {
            await lockCampaignEntries(tx, orderCampaignLines);
            const locked = await this.priceLines(
              tx,
              orderCampaignLines.map((l) => ({ ...l, fallbackPriceMinor: l.unitPriceMinor })),
              offerMap,
              { accountId, excludeSessionId: sessionId, now },
            );
            for (const line of orderCampaignLines) {
              const r = locked.get(line.id);
              if (
                r?.campaignEntryId !== line.campaignEntryId ||
                r.campaignPlatformPartMinor !== line.campaignPlatformPartMinor
              ) {
                throw new DealChangedError();
              }
            }
            const entries = await tx.campaignEntry.findMany({
              where: { id: { in: orderCampaignLines.flatMap((l) => l.campaignEntryId ?? []) } },
              select: { id: true, campaignId: true, dealQty: true, soldQty: true },
            });
            for (const e of entries) lockedCampaignEntryMap.set(e.id, e);
          }

          // Create Order
          const newOrder = await tx.order.create({
            data: {
              orderNumber,
              accountId,
              checkoutSessionId: sessionId,
              idempotencyKey,
              status: 'placed',
              paymentMethodType,
              currency: 'USD',
              itemsSubtotalMinor: freshItemsSubtotal,
              discountTotalMinor: freshDiscountTotal,
              pointsDiscountMinor: freshPointsDiscount,
              shippingDiscountTotalMinor: freshShippingDiscountTotal,
              shippingTotalMinor: freshShippingTotal,
              taxTotalMinor: freshTaxTotal,
              grandTotalMinor: freshGrandTotal,
              shippingAddress: addressView as Prisma.InputJsonObject,
              placedAt: new Date(),
            },
          });
          // plan/55: the check is part of the order; no order exists without one.
          const isHeld = await this.fraud.record(tx, newOrder.id, fraudCheck, {
            tryId: cardTryId,
            fingerprint: cardFingerprint,
            holdEndsAt: earliest(authorizations.map((a) => a.authExpiresAt)),
          });

          const sellerIds = subOrderBreakdowns.map((b) => b.sellerId);
          const sellers = await tx.seller.findMany({
            where: { id: { in: sellerIds } },
            select: {
              id: true,
              commissionOverrideBps: true,
              shop: {
                select: {
                  autoAcceptOrders: true,
                },
              },
            },
          });
          const sellerMap = new Map(sellers.map((s) => [s.id, s]));
          // Keyed by part (plan/51 DG-T1); deals keep one sub-order per seller (the physical one
          // when there is one: a deal's saving is already on its order lines).
          const subOrderIdBySeller = new Map<string, string>();
          const dealSubOrderBySeller = new Map<string, string>();
          const soldKeyOffers = new Set<string>();

          const affectedCampaignIdsForBudget = new Set<string>();
          const soldOutEntryIds: string[] = [];

          // Create SubOrders, Lines, and Authorizations
          for (const b of subOrderBreakdowns) {
            const sellerRecord = sellerMap.get(b.sellerId);
            // Never guess a commission rate: a missing seller fails the placement (and voids the hold).
            if (!sellerRecord)
              throw new Error(`Seller ${b.sellerId} not found while placing order`);
            const commissionBps =
              sellerRecord.commissionOverrideBps ?? this.env.COMMISSION_DEFAULT_BPS;
            // plan/51 DG-T3: a digital part waits "pending" for its release (DG3); no ship-by day.
            const physical = b.kind === 'physical';
            // plan/55 FR-T9: a waiting order is accepted when staff approve it.
            const autoAccept =
              physical && !isHeld && (sellerRecord.shop?.autoAcceptOrders ?? false);
            const subOrderStatus = autoAccept ? 'confirmed' : 'pending';
            const confirmedAt = autoAccept ? newOrder.placedAt : null;
            const shipByDate = physical ? shipBy(newOrder.placedAt, b.handlingDays) : null;
            const commBase =
              b.itemsMinor > b.sellerDiscountMinor ? b.itemsMinor - b.sellerDiscountMinor : 0n;
            const commMinor = commissionMinor(commBase, commissionBps);

            const subOrder = await tx.subOrder.create({
              data: {
                orderId: newOrder.id,
                sellerId: b.sellerId,
                sellerNameSnapshot: b.sellerName,
                status: subOrderStatus,
                confirmedAt,
                itemsSubtotalMinor: b.itemsMinor,
                platformDiscountMinor: b.platformDiscountMinor,
                pointsDiscountMinor: b.pointsDiscountMinor,
                sellerDiscountMinor: b.sellerDiscountMinor,
                platformShippingDiscountMinor: b.platformShippingDiscountMinor,
                sellerShippingDiscountMinor: b.sellerShippingDiscountMinor,
                shippingMinor: b.shippingMinor,
                taxMinor: b.taxMinor,
                shippingTaxMinor: b.shippingTaxMinor,
                taxCalculationRef: b.taxCalculationRef,
                taxExempt: placedExempt !== null,
                totalMinor: b.totalMinor,
                walletPaidMinor: b.walletPaidMinor,
                handlingDays: b.handlingDays,
                kind: b.kind,
                // plan/50 SH-T5: later zone edits never change a placed order. None for a digital
                // part (plan/51 DG-T3).
                ...(physical && quote
                  ? {
                      zoneId: quote.zone.id,
                      zoneName: quote.zone.name,
                      way: quote.zone.way,
                      weightG: quote.weightG(b.sellerId),
                      daysMin: quote.zone.daysMin,
                      daysMax: quote.zone.daysMax,
                    }
                  : {}),
                shipBy: shipByDate,
                commissionBps,
                commissionMinor: commMinor,
              },
            });
            subOrderIdBySeller.set(b.key, subOrder.id);
            if (physical || !dealSubOrderBySeller.has(b.sellerId)) {
              dealSubOrderBySeller.set(b.sellerId, subOrder.id);
            }

            if (autoAccept) {
              await tx.orderEvent.create({
                data: {
                  orderId: newOrder.id,
                  subOrderId: subOrder.id,
                  type: 'confirmed',
                  actorType: 'system',
                  payload: {
                    autoAccepted: true,
                    confirmedAt: newOrder.placedAt.toISOString(),
                  },
                },
              });
            }

            // Line tax includes its share of the shipping tax. Stripe Tax: its own line tax plus a
            // share of shipping tax by line amount (plan/33 TX-T9); fake provider: proportional
            // split as before (C10). Remainder to the last line either way.
            const lineTaxes = parcelLineTaxes(b);
            for (let i = 0; i < b.lines.length; i++) {
              const line = b.lines[i]!;
              const lineTotal = line.unitPriceMinor * BigInt(line.qty);
              const lineTax = lineTaxes[i] ?? 0n;

              // Update checkout_line unitPriceMinor if re-priced (C1, CM2a)
              await tx.checkoutLine.update({
                where: { id: line.id },
                data: checkoutLinePrice(line),
              });

              const lineDisc = couponEval.perLine.get(line.id);
              const createdOrderLine = await tx.orderLine.create({
                data: {
                  subOrderId: subOrder.id,
                  offerId: line.offerId,
                  variantId: line.variantId,
                  productId: line.productId,
                  titleSnapshot: line.titleSnapshot as object,
                  mediaKey: line.mediaKey,
                  qty: line.qty,
                  unitPriceMinor: line.unitPriceMinor,
                  listUnitPriceMinor: line.listUnitPriceMinor,
                  onSale: line.onSale,
                  lineTotalMinor: lineTotal,
                  taxMinor: lineTax,
                  taxCode: lineTaxCodes.get(line.id) ?? GENERAL_GOODS_TAX_CODE,
                  platformDiscountMinor:
                    (lineDisc?.platformDiscountMinor ?? 0n) + line.campaignPlatformPartMinor,
                  sellerDiscountMinor:
                    (lineDisc?.sellerDiscountMinor ?? 0n) + line.campaignSellerPartMinor,
                  dealDiscountMinor: couponEval.perLineDeal.get(line.id) ?? 0n,
                  volumeBps: line.volumeBps,
                  campaignEntryId: line.campaignEntryId,
                  campaignPlatformDiscountMinor: line.campaignPlatformPartMinor,
                  // plan/51: a digital item is refunded through its own rules (DG4), not returned.
                  changedMindReturnable:
                    physical &&
                    (categoryReturnableByProductId.get(line.productId) ?? true) &&
                    (offerMap.get(line.offerId)?.changedMindReturnable ?? true),
                },
              });

              // plan/51 DG-T8: the keys this session holds for the line are sold to it.
              if (!physical && keyOfferIds.has(line.offerId)) {
                const sold = await sellHeldKeys(tx, {
                  sessionId,
                  offerId: line.offerId,
                  qty: line.qty,
                  orderLineId: createdOrderLine.id,
                  now,
                });
                if (sold < line.qty) {
                  throw new AppError('HOLD_EXPIRED', 409, {
                    detail: 'Stock hold has expired. Please hold again.',
                  });
                }
                soldKeyOffers.add(line.offerId);
              }

              if (line.campaignEntryId) {
                const lockedEntry = lockedCampaignEntryMap.get(line.campaignEntryId);
                if (lockedEntry) {
                  await tx.campaignUse.create({
                    data: {
                      campaignId: lockedEntry.campaignId,
                      entryId: lockedEntry.id,
                      orderId: newOrder.id,
                      subOrderId: subOrder.id,
                      orderLineId: createdOrderLine.id,
                      accountId,
                      qty: line.qty,
                      platformPartMinor: line.campaignPlatformPartMinor,
                    },
                  });

                  const nextSoldQty = lockedEntry.soldQty + line.qty;
                  lockedEntry.soldQty = nextSoldQty;
                  const hitSoldOut =
                    lockedEntry.dealQty !== null && nextSoldQty >= lockedEntry.dealQty;
                  await tx.campaignEntry.update({
                    where: { id: lockedEntry.id },
                    data: {
                      soldQty: { increment: line.qty },
                      ...(hitSoldOut ? { status: 'sold_out', liveTo: now } : {}),
                    },
                  });
                  if (hitSoldOut) soldOutEntryIds.push(lockedEntry.id);

                  if (line.campaignPlatformPartMinor > 0n) {
                    // Raw on purpose: an order must not move `updated_at` (the admin's edit guard).
                    await tx.$executeRaw`
                      UPDATE "promotion"."platform_campaign"
                      SET "spent_minor" = "spent_minor" + ${line.campaignPlatformPartMinor}
                      WHERE "id" = ${lockedEntry.campaignId}::uuid
                    `;
                    affectedCampaignIdsForBudget.add(lockedEntry.campaignId);
                  }
                }
              }
            }

            // plan/50 SH-P5: one box per warehouse the units came from. No box for a digital part.
            if (physical) await ensureBoxes(tx, subOrder.id);

            const authInfo = authorizations.find((a) => a.key === b.key);
            if (authInfo) {
              await tx.paymentAuthorization.create({
                data: {
                  subOrderId: subOrder.id,
                  provider: this.paymentProvider.name,
                  providerRef: authInfo.providerRef,
                  amountMinor: authInfo.amountMinor,
                  currency: 'USD',
                  status: 'authorized',
                  authorizedAt: new Date(),
                  authExpiresAt: authInfo.authExpiresAt,
                  paymentMethodRef: input.paymentMethodRef ?? null,
                },
              });
            }
          }

          // A key offer whose last key was sold now shows "Out of stock" (DG-T28 rule).
          for (const offerId of [...soldKeyOffers].sort(byId)) {
            await refreshDigitalOfferStatus(tx, offerId);
          }

          for (const cid of affectedCampaignIdsForBudget) {
            await recomputeCampaignBudgetState(tx, cid, now);
          }
          await emitCampaignPriceChanged(tx, soldOutEntryIds);
          await noticeSoldOut(tx, soldOutEntryIds, now);
          await tx.campaignClaim.deleteMany({ where: { sessionId } });

          if (needsCard) {
            await tx.checkoutAuthorization.updateMany({
              where: { sessionId, status: 'authorized' },
              data: { status: 'used' },
            });
          }

          // Redeem applied coupons, spend tiers and deals atomically
          // (T11, ST8, BG6 lock order: coupons, then tiers, then deals; each by id)
          await this.coupons.redeemAtPlacement(tx, sessionId, newOrder.id, accountId, couponEval);
          if (this.spendTiers) {
            await this.spendTiers.recordAtPlacement(
              tx,
              newOrder.id,
              accountId,
              // Each part takes its own lines' share of a tier (plan/51 DG-T2).
              couponEval.appliedSpendTiers.map((t) => ({
                ...t,
                perSellerMinor: sumByPart(repricedLines, t.perLineMinor),
              })),
              subOrderIdBySeller,
              now,
            );
          }
          if (this.bogoDeals) {
            await this.bogoDeals.recordAtPlacement(
              tx,
              newOrder.id,
              accountId,
              couponEval.appliedDeals,
              dealSubOrderBySeller,
              now,
            );
          }

          // LP4: points last, under the points account lock (409 PROMOTION_CHANGED below).
          await spendPointsAtPlacement(
            tx,
            accountId,
            newOrder.id,
            subOrderBreakdowns.map((b) => ({
              subOrderId: subOrderIdBySeller.get(b.key) ?? '',
              points: Number(b.pointsDiscountMinor),
            })),
            now,
          );

          // plan/47 RT4: the wallet part, checked again under the wallet lock and reserved per
          // parcel until its paid moment.
          if (freshWalletApplied > 0n) {
            await lockWallet(tx, accountId);
            if ((await walletSpendable(tx, accountId)) < freshWalletApplied) {
              throw new WalletError('WALLET_CHANGED', 'Wallet balance changed during placement');
            }
            for (const b of subOrderBreakdowns) {
              await reserveParcelWallet(
                tx,
                subOrderIdBySeller.get(b.key) ?? '',
                accountId,
                b.walletPaidMinor,
              );
            }
          }

          // Update session: status placed, orderId
          await tx.checkoutSession.update({
            where: { id: sessionId },
            data: {
              status: 'placed',
              orderId: newOrder.id,
              itemsSubtotalMinor: freshItemsSubtotal,
              discountTotalMinor: freshDiscountTotal,
              pointsDiscountMinor: freshPointsDiscount,
              shippingDiscountTotalMinor: freshShippingDiscountTotal,
              shippingTotalMinor: freshShippingTotal,
              taxTotalMinor: freshTaxTotal,
              grandTotalMinor: freshGrandTotal,
              ...(taxed.stored ? { taxQuote: taxed.stored } : {}),
            },
          });

          // Delete purchased cart lines from buyer's active cart
          const cart = await tx.cart.findFirst({
            where: { accountId, status: 'active' },
          });

          if (cart) {
            await tx.cartItem.deleteMany({
              where: {
                cartId: cart.id,
                offerId: { in: offerIds },
              },
            });
          }

          // Append order_event
          await tx.orderEvent.create({
            data: {
              orderId: newOrder.id,
              type: 'placed',
              actorType: 'buyer',
              actorAccountId: accountId,
              payload: {
                orderNumber: newOrder.orderNumber,
                grandTotalMinor: Number(newOrder.grandTotalMinor),
                subOrdersCount: subOrderBreakdowns.length,
              },
            },
          });

          // Write to orders.outbox (C9: fail if buyer email missing, no hardcoded test fallback)
          const buyerAccount = await tx.account.findUnique({
            where: { id: accountId },
            select: { email: true, buyerStatus: true },
          });

          if (!buyerAccount?.email) {
            throw new AppError('NOT_FOUND', 404, { detail: 'Buyer email not found' });
          }

          await tx.orderOutbox.create({
            data: {
              aggregateType: 'order',
              aggregateId: newOrder.id,
              eventType: DomainEvent.ORDER_PLACED,
              payload: {
                orderId: newOrder.id,
                orderNumber: newOrder.orderNumber,
                accountId,
                email: buyerAccount.email,
                // plan/55 FR-T13: sellers are told when the check is done.
                ...(isHeld ? { onHold: true } : {}),
                paymentMethodType: newOrder.paymentMethodType,
                itemsSubtotalMinor: Number(newOrder.itemsSubtotalMinor),
                discountTotalMinor: Number(newOrder.discountTotalMinor),
                pointsDiscountMinor: Number(newOrder.pointsDiscountMinor),
                shippingDiscountTotalMinor: Number(newOrder.shippingDiscountTotalMinor),
                shippingTotalMinor: Number(newOrder.shippingTotalMinor),
                taxTotalMinor: Number(newOrder.taxTotalMinor),
                grandTotalMinor: Number(newOrder.grandTotalMinor),
                shippingAddress: addressView,
                lines: session.lines.map((l) => ({
                  offerId: l.offerId,
                  title: l.titleSnapshot,
                  qty: l.qty,
                  unitPriceMinor: Number(l.unitPriceMinor),
                  sellerName: l.sellerNameSnapshot,
                })),
                // plan/47 RT4: the confirmation email names the wallet part.
                walletPaidMinor: Number(
                  subOrderBreakdowns.reduce((sum, b) => sum + b.walletPaidMinor, 0n),
                ),
                parcels: subOrderBreakdowns.map((b) => ({
                  sellerName: b.sellerName,
                  totalMinor: Number(b.totalMinor),
                  walletPaidMinor: Number(b.walletPaidMinor),
                  discountMinor: Number(
                    b.platformDiscountMinor +
                      b.sellerDiscountMinor +
                      b.platformShippingDiscountMinor +
                      b.sellerShippingDiscountMinor,
                  ),
                })),
                spendTiers: couponEval.appliedSpendTiers.map((t) => ({
                  name: t.name,
                  ownerType: t.ownerType,
                  discountMinor: Number(t.discountMinor),
                })),
                deals: couponEval.appliedDeals.map((d) => ({
                  name: d.deal.name,
                  ownerType: d.deal.ownerType,
                  buyQty: d.deal.buyQty,
                  getQty: d.deal.getQty,
                  rewardKind: d.deal.rewardKind,
                  percentBps: d.deal.percentBps,
                  amountMinor: d.deal.amountMinor !== null ? Number(d.deal.amountMinor) : null,
                  sets: d.sets,
                  discountMinor: Number(d.discountMinor),
                })),
              },
            },
          });

          // SP-T14: Save card ONLY after order is placed inside the placement tx.
          if (
            !isCod &&
            !usingSavedCard &&
            input.saveCard &&
            attachedCardDetails &&
            this.paymentProvider instanceof StripePaymentProvider &&
            !isBuyerBlocked(buyerAccount.buyerStatus)
          ) {
            const savedCount = await tx.savedCard.count({ where: { accountId } });
            const duplicate = attachedCardDetails.fingerprint
              ? await tx.savedCard.findFirst({
                  where: { accountId, fingerprint: attachedCardDetails.fingerprint },
                  select: { id: true },
                })
              : null;
            if (savedCount < SAVED_CARD_LIMIT && !duplicate) {
              await tx.savedCard.create({
                data: {
                  accountId,
                  providerPmRef: attachedCardDetails.pmRef,
                  fingerprint: attachedCardDetails.fingerprint,
                  brand: attachedCardDetails.brand,
                  last4: attachedCardDetails.last4,
                  expMonth: attachedCardDetails.expMonth,
                  expYear: attachedCardDetails.expYear,
                },
              });
              cardSavedInTx = true;
            }
          }

          return tx.order.findUniqueOrThrow({
            where: { id: newOrder.id },
            include: {
              subOrders: {
                include: { lines: { orderBy: { id: 'asc' } } },
              },
              events: true,
            },
          });
        });

        await this.audit.record({
          actorAccountId: accountId,
          action: 'orders.order_placed',
          targetType: 'order',
          targetId: order.id,
          after: {
            orderNumber: order.orderNumber,
            grandTotalMinor: Number(order.grandTotalMinor),
            paymentMethodType: order.paymentMethodType,
          },
          ...(meta?.ip ? { ip: meta.ip } : {}),
          ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
        });

        // SP-T8 / SP-T14: detach non-saved (or duplicate/over-limit) PM after placement succeeds; never detach saved cards.
        if (
          !isCod &&
          !usingSavedCard &&
          !cardSavedInTx &&
          this.paymentProvider instanceof StripePaymentProvider &&
          pmRef
        ) {
          await this.paymentProvider.detachPaymentMethod(pmRef).catch((err) => {
            this.logger.warn(
              `Failed to detach payment method after placement: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        }

        // plan/51 DG-T10: the digital parts are charged and released right away.
        if (await this.chargeDigitalParts(order.subOrders, accountId)) {
          const fresh = await this.prisma.order.findUniqueOrThrow({
            where: { id: order.id },
            include: {
              subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
              events: true,
            },
          });
          return { order: toOrderDetailView(fresh), isReplay: false };
        }
        return { order: toOrderDetailView(order), isReplay: false };
      } catch (err) {
        this.logger.error(`Failed to place order tx: ${err}`);

        // Handle concurrent session placement by another tab (D2) before voiding anything
        if (err instanceof SessionAlreadyPlacedError) {
          for (const ref of createdRefsThisAttempt) {
            await this.voidHold(ref).catch(() => {});
          }
          const placedOrder = await this.prisma.order.findUnique({
            where: { id: err.orderId },
            include: {
              subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
              events: true,
            },
          });
          if (placedOrder && placedOrder.accountId === accountId) {
            return { order: toOrderDetailView(placedOrder), isReplay: true };
          }
        }

        // On P2002 conflict (concurrent place), check if order already exists (C3, D2)
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          for (const ref of createdRefsThisAttempt) {
            await this.voidHold(ref).catch(() => {});
          }
          const existing = await this.prisma.order.findFirst({
            where: {
              OR: [{ idempotencyKey }, { checkoutSessionId: sessionId }],
            },
            include: {
              subOrders: { include: { lines: { orderBy: { id: 'asc' } } } },
              events: true,
            },
          });
          if (existing && existing.accountId === accountId) {
            return { order: toOrderDetailView(existing), isReplay: true };
          }
        }

        // Void payment authorizations created/held by this attempt on failure (C12, L2)
        for (const auth of authorizations) {
          await this.voidHold(auth.providerRef).catch(() => {});
        }
        await this.prisma.checkoutAuthorization
          .updateMany({
            where: { sessionId, status: 'authorized' },
            data: { status: 'cancelled' },
          })
          .catch(() => {});

        // Coupon invalid at placement (T11): drop the invalid code, return 409 with fresh session
        if (err instanceof CouponInvalidError) {
          await this.coupons.dropInvalidClaim(sessionId, err.couponId);
          const freshSession = await this.recomputeAndGetSession(accountId, sessionId);
          throw new AppError('COUPON_INVALID', 409, {
            detail: err.message,
            extra: {
              couponCode: err.code,
              reason: err.reason,
              session: freshSession,
            },
          });
        }

        // CM-T24, T25: the deal changed between the check and the locks; nothing was counted.
        if (err instanceof DealChangedError) throw await this.dealChanged(accountId, sessionId);

        // plan/47 RT4: the wallet no longer covers its part (a cash-out or another order).
        if (err instanceof WalletError) {
          const freshSession = await this.recomputeAndGetSession(accountId, sessionId);
          throw new AppError('WALLET_CHANGED', 409, {
            detail: 'Your wallet balance changed. Please review before placing.',
            extra: { session: freshSession },
          });
        }

        // LP4: the points balance no longer covers the points (another order used them).
        if (err instanceof PointsError) {
          const freshSession = await this.recomputeAndGetSession(accountId, sessionId);
          throw new AppError('PROMOTION_CHANGED', 409, {
            detail: 'Your points balance changed. Please review before placing.',
            extra: { reason: 'points', session: freshSession },
          });
        }

        // Release remaining holds and detach new PM on tx failure
        await this.releaseHoldsInternal(sessionId).catch(() => {});
        if (
          !isCod &&
          !usingSavedCard &&
          this.paymentProvider instanceof StripePaymentProvider &&
          pmRef
        ) {
          await this.paymentProvider.detachPaymentMethod(pmRef).catch(() => {});
        }

        throw err;
      }
    } finally {
      // Clear Redis locks only if owned by this request (L2)
      if (sessionLockAcquired && sessionLockKey) {
        await releaseOwnedRedisLock(this.redis.client, sessionLockKey, sessionLockToken).catch(
          () => {},
        );
      }
      if (acquired) {
        await releaseOwnedRedisLock(this.redis.client, lockKey, lockToken).catch(() => {});
      }
    }
  }

  /** Ensures a Stripe Customer exists for this buyer account (plan/44 SP-T8, SP-T13). */
  private async ensureStripeCustomer(accountId: string): Promise<string> {
    const existing = await this.prisma.stripeCustomer.findUnique({
      where: { accountId },
      select: { customerRef: true },
    });
    if (existing) return existing.customerRef;

    if (!(this.paymentProvider instanceof StripePaymentProvider)) {
      throw new Error('StripePaymentProvider required for ensureStripeCustomer');
    }
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    if (!account?.email) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Buyer email not found' });
    }
    const customerRef = await this.paymentProvider.createCustomer(accountId, account.email);
    await this.prisma.stripeCustomer.upsert({
      where: { accountId },
      create: { accountId, customerRef },
      update: {},
    });
    return customerRef;
  }

  /** Gives back a hold of an order that was not placed. */
  private async voidHold(providerRef: string, providerName?: PaymentProviderName): Promise<void> {
    const provider =
      providerName && this.paymentRegistry
        ? this.paymentRegistry.for(providerName)
        : this.paymentProvider;
    await provider.void({ providerRef, idempotencyKey: `void:${providerRef}` });
  }

  async abandonSession(accountId: string, sessionId: string): Promise<void> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
    });

    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }

    await this.abandonSessionInternal(sessionId);
  }

  private async abandonSessionInternal(sessionId: string): Promise<void> {
    await this.releaseHoldsInternal(sessionId);

    await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: { status: 'abandoned' },
    });
  }

  private async releaseHoldsInternal(sessionId: string): Promise<void> {
    const openAuths = await this.prisma.checkoutAuthorization.findMany({
      where: { sessionId, status: { in: ['pending', 'requires_action', 'authorized'] } },
    });
    for (const auth of openAuths) {
      await this.voidHold(auth.providerRef, auth.provider).catch(() => {});
    }
    if (openAuths.length > 0) {
      await this.prisma.checkoutAuthorization.updateMany({
        where: { id: { in: openAuths.map((a) => a.id) } },
        data: { status: 'cancelled' },
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const held = await tx.stockReservation.findMany({
        where: { sessionId, status: 'held' },
      });

      await returnHeldStock(tx, held, 'checkout_released');
      await releaseHeldKeys(tx, sessionId);
      await this.coupons.releaseClaims(tx, sessionId);
      await tx.campaignClaim.deleteMany({ where: { sessionId } });

      if (held.length > 0) {
        await tx.stockReservation.updateMany({
          where: { sessionId, status: 'held' },
          data: { status: 'released' },
        });
      }

      await tx.checkoutSession.update({
        where: { id: sessionId },
        data: { holdExpiresAt: null },
      });
    });
  }
}
