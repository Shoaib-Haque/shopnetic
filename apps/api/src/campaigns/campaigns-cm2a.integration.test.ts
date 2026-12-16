import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import {
  getPrismaClient,
  lowestRecentPriceMinor,
  recordOfferPrice,
  type PrismaClient,
} from '@shopnetic/db';
import {
  adjustPoints,
  buildInvoiceSnapshot,
  creditWalletForRefund,
  FakePaymentProvider,
  recomputeCampaignBudgetState,
  requestPickup,
  reverseCampaignUsesForSubOrder,
} from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AddressService } from '../identity/address.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { VariantService } from '../catalog/variant.service.js';
import { SellerService } from '../seller/seller.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { CartRevalidationService } from '../cart/cart-revalidation.service.js';
import { CartService } from '../cart/cart.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { StorefrontService } from '../catalog/storefront.service.js';
import type { SearchService } from '../search/search.service.js';
import { CampaignsService } from './campaigns.service.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { campaignEntrySelect, campaignLineView } from '../orders/campaign-line.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const testEnv: ApiEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  APP_VERSION: '0.0.0',
  DATABASE_URL: process.env['DATABASE_URL'] || 'postgresql://localhost:5433/test',
  REDIS_URL: process.env['REDIS_URL'] || 'redis://localhost:6380',
  JWT_ISSUER: 'https://shopnetic.local',
  JWT_ACCESS_TTL_SECONDS: 900,
  AUTH_REFRESH_TTL_DAYS: 30,
  AUTH_STAFF_REFRESH_TTL_HOURS: 8,
  REFRESH_ROTATION_GRACE_SECONDS: 15,
  VERIFICATION_TTL_HOURS: 24,
  PASSWORD_RESET_TTL_HOURS: 1,
  TOTP_ISSUER: 'Shopnetic',
  TOTP_WINDOW_STEPS: 1,
  APP_WEB_URL: 'http://localhost:3000',
  ADMIN_WEB_URL: 'http://localhost:3002',
  ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
  CORS_ALLOWED_ORIGINS: '',
  CORS_ALLOW_LAN_IN_DEV: false,
  PASSWORD_BREACH_CHECK: false,
  DEV_AUTH_RELAXED: false,
  DEV_RATE_LIMIT_DISABLED: false,
  DEV_RESPONSE_DELAY_MS: 0,
  DEV_RESPONSE_DELAY_ROUTES: '',
  DEV_FAULT_STATUS: 0,
  DEV_FAULT_ROUTES: '',
  DEV_FAULT_BODY: 'envelope',
  STORAGE_PROVIDER: 'local',
  STORAGE_BUCKET: 'media',
  STORAGE_REGION: 'us-east-1',
  STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  STORAGE_FORCE_PATH_STYLE: true,
  REKOGNITION_ENABLED: false,
  REKOGNITION_REGION: 'us-east-1',
  REKOGNITION_MIN_CONFIDENCE: 80,
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'shopnetic_master_key_dev',
  MEILISEARCH_INDEX_PRODUCTS: 'products',
  CART_LINE_QTY_CAP: 10,
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 1000,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

describe.skipIf(!hasDb)('Campaigns CM2a (integration)', () => {
  let prisma: PrismaClient;
  let couponService: CouponService;
  let checkoutService: CheckoutService;
  let addressService: AddressService;
  let cartService: CartService;
  let redisService: RedisService;
  let campaignsService: CampaignsService;
  let campaignEntriesService: CampaignEntriesService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-cm2a-${stamp}-${x}`;

  let adminActor: Actor;
  let categoryId = '';
  let seller1Id = '';
  let seller2Id = '';
  let wh1Id = '';
  let wh2Id = '';
  const cartOwner = (accountId: string) => ({ accountId, anonTokenHash: null });
  let offer1Id = '';
  let offer2Id = '';
  const createdAccounts: string[] = [];
  const createdOrders: string[] = [];
  const createdCampaigns: string[] = [];

  async function makeBuyer(name: string): Promise<{ accountId: string; addressId: string }> {
    const acc = await prisma.account.create({
      data: {
        email: `${tag(name)}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    createdAccounts.push(acc.id);
    const addr = await addressService.create(acc.id, {
      fullName: `Buyer ${name}`,
      line1: '100 Market St',
      city: 'San Francisco',
      state: 'CA',
      postalCode: '94105',
      country: 'US',
      phone: '+14155551234',
      isDefault: true,
    });
    return { accountId: acc.id, addressId: addr.id };
  }

  async function makeLiveCampaign(opts: {
    platformShareBps?: number;
    budgetMinor?: number | null;
    type?: 'event' | 'flash';
    allowSellerContinue?: boolean;
    endsInMs?: number;
  }): Promise<string> {
    const now = Date.now();
    const startsAt = new Date(now + 2 * HOUR);
    const endsAt = new Date(now + (opts.endsInMs ?? 12 * HOUR));
    const closesAt = new Date(now + HOUR);
    const c = await campaignsService.create(adminActor, {
      slug: `cm2a-${randomUUID().slice(0, 8)}`,
      type: opts.type ?? 'event',
      name: { en: `Campaign ${randomUUID().slice(0, 6)}` },
      description: { en: 'CM2a test' },
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      applicationsCloseAt: closesAt.toISOString(),
      minDiscountBps: 1000,
      platformShareBps: opts.platformShareBps ?? 3000,
      budgetMinor: opts.budgetMinor === undefined ? 100_000 : opts.budgetMinor,
      allowSellerContinue: opts.allowSellerContinue ?? true,
      categoryIds: [],
      bannerKey: null,
      bannerMobileKey: null,
    });
    createdCampaigns.push(c.id);
    await campaignsService.open(adminActor, c.id, { expectedUpdatedAt: c.updatedAt });
    await prisma.platformCampaign.update({
      where: { id: c.id },
      data: {
        status: 'live',
        startsAt: new Date(now - HOUR),
        applicationsCloseAt: new Date(now - HOUR),
      },
    });
    return c.id;
  }

  async function addLiveEntry(opts: {
    campaignId: string;
    offerId: string;
    sellerId: string;
    campaignPriceMinor: bigint;
    fundingBaseMinor: bigint;
    dealQty?: number | null;
    perBuyerLimit?: number | null;
    sellerContinue?: boolean;
  }): Promise<string> {
    const camp = await prisma.platformCampaign.findUniqueOrThrow({
      where: { id: opts.campaignId },
      select: { startsAt: true, endsAt: true },
    });
    const entry = await prisma.campaignEntry.create({
      data: {
        campaignId: opts.campaignId,
        startsAt: camp.startsAt,
        endsAt: camp.endsAt,
        offerId: opts.offerId,
        sellerId: opts.sellerId,
        campaignPriceMinor: opts.campaignPriceMinor,
        referencePriceMinor: opts.fundingBaseMinor,
        fundingBaseMinor: opts.fundingBaseMinor,
        liveFrom: new Date(Date.now() - 30 * 60_000),
        liveTo: null,
        dealQty: opts.dealQty ?? null,
        perBuyerLimit: opts.perBuyerLimit ?? null,
        sellerContinue: opts.sellerContinue ?? false,
        origin: 'applied',
        status: 'approved',
      },
    });
    return entry.id;
  }

  async function createOffer(
    sellerId: string,
    warehouseId: string,
    title: string,
    priceMinor: bigint,
    stockOnHand = 50,
  ): Promise<{ offerId: string; variantId: string; productId: string }> {
    const product = await prisma.product.create({
      data: {
        slug: `cm2a-${randomUUID()}`,
        titleI18n: { en: title },
        categoryId,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: `CM2A-${randomUUID().slice(0, 8)}`,
        comboSignature: 'default',
      },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId: variant.id,
        priceMinor,
        currency: 'USD',
        status: 'active',
        condition: 'new',
      },
    });
    await prisma.stock.create({
      data: {
        offerId: offer.id,
        warehouseId,
        onHand: stockOnHand,
        reserved: 0,
      },
    });
    await recordOfferPrice(prisma, offer.id);
    return { offerId: offer.id, variantId: variant.id, productId: product.id };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shippingPrices = new ShippingPriceService(prismaSvc);
    const paymentProvider = new FakePaymentProvider();
    redisService = new RedisService(testEnv);
    const buybox = new BuyboxService(prismaSvc);
    const offerService = new OfferService(prismaSvc, audit, buybox);
    const sellerService = new SellerService(prismaSvc, audit, buybox);
    couponService = new CouponService(prismaSvc, audit, shippingPrices);
    const spendTierService = new SpendTierService(prismaSvc, audit, couponService);
    const dealService = new BogoDealService(prismaSvc, audit, couponService);
    const cartReval = new CartRevalidationService(
      prismaSvc,
      offerService,
      sellerService,
      testEnv,
      spendTierService,
      dealService,
    );
    const variantService = new VariantService(prismaSvc, audit, buybox);
    cartService = new CartService(
      prismaSvc,
      offerService,
      sellerService,
      variantService,
      cartReval,
      new IdempotencyService(redisService),
      testEnv,
    );
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingPrices,
      new TaxService(testEnv),
      paymentProvider,
      audit,
      testEnv,
      redisService,
      couponService,
      spendTierService,
      dealService,
    );
    addressService = new AddressService(prismaSvc, audit);
    campaignsService = new CampaignsService(prismaSvc, audit);
    campaignEntriesService = new CampaignEntriesService(prismaSvc, audit, campaignsService);

    savedPrice = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: 0n, freeOverMinor: null },
    });

    const adminAcc = await prisma.account.create({
      data: { email: `${tag('admin')}@test.local`, plane: 'staff', status: 'active' },
    });
    createdAccounts.push(adminAcc.id);
    adminActor = {
      accountId: adminAcc.id,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.CAMPAIGN_MANAGE, Permission.COUPON_MANAGE],
        },
      ],
    };

    const cat = await prisma.category.create({
      data: { slug: `cm2a-cat-${stamp}`, nameI18n: { en: `CM2a Cat ${stamp}` } },
    });
    categoryId = cat.id;

    const makeSeller = async (n: string) => {
      const acc = await prisma.account.create({
        data: {
          email: `${tag(`s${n}`)}@test.local`,
          plane: 'marketplace',
          status: 'active',
          emailVerifiedAt: new Date(),
        },
      });
      createdAccounts.push(acc.id);
      const seller = await prisma.seller.create({
        data: {
          accountId: acc.id,
          legalName: `Seller ${n} LLC`,
          country: 'US',
          status: 'approved',
          commissionOverrideBps: 1000,
          shop: {
            create: {
              slug: tag(`shop-${n}`),
              displayName: `Shop ${n}`,
              autoAcceptOrders: true,
            },
          },
        },
      });
      const wh = await prisma.warehouse.create({
        data: {
          sellerId: seller.id,
          name: `WH ${n}`,
          isDefault: true,
          address: {
            line1: '100 Main St',
            city: 'San Francisco',
            state: 'CA',
            postalCode: '94105',
            country: 'US',
          },
        },
      });
      return { sellerId: seller.id, whId: wh.id };
    };

    const s1 = await makeSeller('1');
    const s2 = await makeSeller('2');
    seller1Id = s1.sellerId;
    seller2Id = s2.sellerId;
    wh1Id = s1.whId;
    wh2Id = s2.whId;

    const o1 = await createOffer(seller1Id, wh1Id, 'Campaign Jacket', 2000n, 100);
    offer1Id = o1.offerId;

    const o2 = await createOffer(seller1Id, wh1Id, 'Normal Scarf', 1000n, 100);
    offer2Id = o2.offerId;
  });

  afterAll(async () => {
    if (savedPrice) {
      await prisma.shippingZone.updateMany({
        where: { isRest: true },
        data: {
          baseFeeMinor: savedPrice.baseFeeMinor,
          freeOverMinor: savedPrice.freeOverMinor,
        },
      });
    }
    if (createdOrders.length > 0) {
      await prisma.campaignUse.deleteMany({ where: { orderId: { in: createdOrders } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrders } } });
    }
    if (createdCampaigns.length > 0) {
      await prisma.campaignClaim.deleteMany({ where: { campaignId: { in: createdCampaigns } } });
      await prisma.campaignUse.deleteMany({ where: { campaignId: { in: createdCampaigns } } });
      await prisma.campaignEntry.deleteMany({ where: { campaignId: { in: createdCampaigns } } });
      await prisma.platformCampaign.deleteMany({ where: { id: { in: createdCampaigns } } });
    }
    await redisService.onModuleDestroy();
  });

  it('section 3 example end-to-end: split $1.50/$3.50, paid $15.00, commission $1.65, ledger & invoice', async () => {
    const campaignId = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 100_000 });
    const entryId = await addLiveEntry({
      campaignId,
      offerId: offer1Id,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
    });

    const buyer = await makeBuyer('sec3');
    await cartService.addItem(cartOwner(buyer.accountId), { offerId: offer1Id, qty: 1 });
    const cartView = await cartService.getCart(cartOwner(buyer.accountId));
    expect(cartView.groups[0]?.items[0]?.campaignPriceMinor).toBe(1500);
    expect(cartView.groups[0]?.items[0]?.campaignEntryId).toBe(entryId);

    const session = await checkoutService.createSession(buyer.accountId);
    expect(session.itemsSubtotalMinor).toBe(2000);
    expect(session.discountTotalMinor).toBe(500);
    expect(session.lines[0]?.campaignPriceMinor).toBe(1500);
    expect(session.lines[0]?.campaignPlatformPartMinor).toBe(150);
    expect(session.lines[0]?.campaignSellerPartMinor).toBe(350);

    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.accountId, session.id);
    const ready = await checkoutService.getSession(buyer.accountId, session.id);
    const { order } = await checkoutService.placeOrder(buyer.accountId, session.id, randomUUID(), {
      expectedGrandTotalMinor: ready.grandTotalMinor,
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test_123',
    });
    createdOrders.push(order.id);

    const sub = order.subOrders[0]!;
    expect(sub.itemsSubtotalMinor).toBe(2000);
    expect(sub.platformDiscountMinor).toBe(150);
    expect(sub.sellerDiscountMinor).toBe(350);
    expect(sub.taxMinor).toBe(150); // 10% fake tax on $15.00
    expect(sub.totalMinor).toBe(1650);
    const dbSub = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub.id } });
    expect(dbSub.commissionMinor).toBe(165n); // 10% on $16.50 ($20 - $3.50)

    const line = sub.lines[0]!;
    expect(line.campaignEntryId).toBe(entryId);
    expect(line.campaignPlatformDiscountMinor).toBe(150);
    expect(line.platformDiscountMinor).toBe(150);
    expect(line.sellerDiscountMinor).toBe(350);

    const campAfter = await prisma.platformCampaign.findUniqueOrThrow({
      where: { id: campaignId },
    });
    expect(campAfter.spentMinor).toBe(150n);
    const entryAfter = await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entryId } });
    expect(entryAfter.soldQty).toBe(1);

    // The real pickup captures the card and posts the ledger: promotion $1.50, commission $1.65.
    const parcelCode = `P-${randomUUID().slice(0, 5).toUpperCase()}`;
    await prisma.subOrder.update({ where: { id: sub.id }, data: { status: 'packed' } });
    const { id: boxId } = await prisma.parcel.update({
      where: { subOrderId_boxNo: { subOrderId: sub.id, boxNo: 1 } },
      data: {
        status: 'packed',
        parcelCode,
        assignedTo: adminActor.accountId,
        assignedAt: new Date(),
      },
    });
    expect(
      await requestPickup(
        {
          prisma,
          provider: new FakePaymentProvider(),
          logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
        },
        boxId,
        { staffAccountId: adminActor.accountId, parcelCode },
      ),
    ).toEqual({ status: 'succeeded' });
    const ledger = await prisma.ledgerEntry.findMany({
      where: { journal: { refId: sub.id } },
      include: { account: true },
    });
    const posted = (code: string): bigint =>
      ledger
        .filter((e) => e.account.code === code)
        .reduce((sum, e) => sum + e.debitMinor + e.creditMinor, 0n);
    expect(posted('promotion_expense')).toBe(150n);
    expect(posted('commission_revenue')).toBe(165n);

    // Invoice snapshot shows $20.00 unit, $5.00 discount, $15.00 net
    const snap = await prisma.$transaction((tx) =>
      buildInvoiceSnapshot(tx, sub.id, 'SN-INV-2026-000001', new Date()),
    );
    expect(snap.lines[0]?.unitMinor).toBe(2000);
    expect(snap.lines[0]?.discountMinor).toBe(500);
    expect(snap.lines[0]?.netMinor).toBe(1500);
    expect(snap.lines[0]?.campaignName).toMatch(/^Campaign /);
    expect(snap.totals.totalMinor).toBe(1650);

    // Clean up campaign entry live window so subsequent tests can reuse offer1Id
    await prisma.campaignEntry.update({ where: { id: entryId }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: campaignId }, data: { status: 'ended' } });
  });

  it('mixed order: coupon without vs with alsoOnSale, points, wallet, and line tax', async () => {
    const { offerId: mixOfferId } = await createOffer(seller1Id, wh1Id, 'Mix Jacket', 2000n, 50);
    const campaignId = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 100_000 });
    const entryId = await addLiveEntry({
      campaignId,
      offerId: mixOfferId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
    });

    const codeNoSale = `NOSALE${stamp.slice(-5)}`;
    const codeSale = `ONSALE${stamp.slice(-5)}`;
    await couponService.createAdminCoupon(adminActor, {
      code: codeNoSale,
      name: 'No Sale 10%',
      ownerType: 'platform',
      kind: 'percent',
      percentBps: 1000,
      minSpendMinor: 0,
      maxPerBuyer: 1,
      appliesToSaleItems: false,
      isPublic: false,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + DAY).toISOString(),
    });
    await couponService.createAdminCoupon(adminActor, {
      code: codeSale,
      name: 'On Sale 10%',
      ownerType: 'platform',
      kind: 'percent',
      percentBps: 1000,
      minSpendMinor: 0,
      maxPerBuyer: 1,
      appliesToSaleItems: true,
      isPublic: false,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + DAY).toISOString(),
    });

    const buyer = await makeBuyer('mixed');
    await prisma.$transaction((tx) =>
      adjustPoints(tx, {
        accountId: buyer.accountId,
        points: 500,
        staffAccountId: adminActor.accountId,
        reason: 'itest',
      }),
    );
    await prisma.$transaction((tx) =>
      creditWalletForRefund(tx, buyer.accountId, randomUUID(), 500n),
    );

    await cartService.addItem(cartOwner(buyer.accountId), { offerId: mixOfferId, qty: 1 });
    await cartService.addItem(cartOwner(buyer.accountId), { offerId: offer2Id, qty: 1 });

    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);

    // Apply coupon WITHOUT alsoOnSale -> applies 10% ($1.00 = 100) only to Normal Scarf ($10.00)
    const afterNoSale = await checkoutService.applyCoupon(buyer.accountId, session.id, {
      code: codeNoSale,
    });
    expect(afterNoSale.discountTotalMinor).toBe(500 + 100);

    // Replace with coupon WITH alsoOnSale -> applies 10% to both $15.00 ($1.50 = 150) and $10.00 ($1.00 = 100)
    await checkoutService.removeCoupon(buyer.accountId, session.id, codeNoSale);
    const afterOnSale = await checkoutService.applyCoupon(buyer.accountId, session.id, {
      code: codeSale,
    });
    expect(afterOnSale.discountTotalMinor).toBe(500 + 250);

    await checkoutService.setPoints(buyer.accountId, session.id, { points: 500 });
    await checkoutService.setWallet(buyer.accountId, session.id, { use: true });
    await checkoutService.holdStock(buyer.accountId, session.id);
    const ready = await checkoutService.getSession(buyer.accountId, session.id);
    const { order } = await checkoutService.placeOrder(buyer.accountId, session.id, randomUUID(), {
      expectedGrandTotalMinor: ready.grandTotalMinor,
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test_123',
    });
    createdOrders.push(order.id);

    const sub = order.subOrders[0]!;
    const sumLineTax = sub.lines.reduce((s, l) => s + l.taxMinor, 0);
    expect(sumLineTax).toBe(sub.taxMinor);
    expect(order.pointsDiscountMinor).toBe(500);
    // A 10 % platform code and points on top: the campaign part alone is $1.50 + $3.50.
    const campaignLine = await prisma.orderLine.findFirstOrThrow({
      where: { subOrderId: sub.id, campaignEntryId: entryId },
      include: { campaignEntry: campaignEntrySelect },
    });
    expect(campaignLine.platformDiscountMinor).toBeGreaterThan(150n);
    expect(campaignLineView(campaignLine)).toMatchObject({
      campaignPlatformDiscountMinor: 150,
      campaignSellerDiscountMinor: 350,
    });
    expect(sub.walletPaidMinor).toBe(500);

    await prisma.campaignEntry.update({ where: { id: entryId }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: campaignId }, data: { status: 'ended' } });
  });

  it('real parallel races: last unit, last budget, and per-buyer limit', async () => {
    // Race 1: two buyers for the last unit (dealQty = 1)
    const { offerId: r1Offer } = await createOffer(seller1Id, wh1Id, 'Race1 Item', 2000n, 50);
    const camp1 = await makeLiveCampaign({
      type: 'flash',
      platformShareBps: 3000,
      budgetMinor: 50_000,
    });
    const entry1 = await addLiveEntry({
      campaignId: camp1,
      offerId: r1Offer,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      dealQty: 1,
    });
    const b1 = await makeBuyer('race1a');
    const b2 = await makeBuyer('race1b');
    await cartService.addItem(cartOwner(b1.accountId), { offerId: r1Offer, qty: 1 });
    await cartService.addItem(cartOwner(b2.accountId), { offerId: r1Offer, qty: 1 });
    const s1 = await checkoutService.createSession(b1.accountId);
    const s2 = await checkoutService.createSession(b2.accountId);
    const [r1, r2] = await Promise.allSettled([
      checkoutService.holdStock(b1.accountId, s1.id),
      checkoutService.holdStock(b2.accountId, s2.id),
    ]);
    const wins1 = [r1, r2].filter((r) => r.status === 'fulfilled');
    const fails1 = [r1, r2].filter((r) => r.status === 'rejected');
    expect(wins1).toHaveLength(1);
    expect(fails1).toHaveLength(1);
    await checkoutService.abandonSession(b1.accountId, s1.id).catch(() => {});
    await checkoutService.abandonSession(b2.accountId, s2.id).catch(() => {});
    await prisma.campaignEntry.update({ where: { id: entry1 }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: camp1 }, data: { status: 'ended' } });

    // Race 2: two buyers for last budget (budgetMinor = 200n, P = 150n each)
    const { offerId: r2Offer } = await createOffer(seller1Id, wh1Id, 'Race2 Item', 2000n, 50);
    const camp2 = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 200 });
    const entry2 = await addLiveEntry({
      campaignId: camp2,
      offerId: r2Offer,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      sellerContinue: false,
    });
    const b3 = await makeBuyer('race2a');
    const b4 = await makeBuyer('race2b');
    await cartService.addItem(cartOwner(b3.accountId), { offerId: r2Offer, qty: 1 });
    await cartService.addItem(cartOwner(b4.accountId), { offerId: r2Offer, qty: 1 });
    const s3 = await checkoutService.createSession(b3.accountId);
    const s4 = await checkoutService.createSession(b4.accountId);
    const [r3, r4] = await Promise.allSettled([
      checkoutService.holdStock(b3.accountId, s3.id),
      checkoutService.holdStock(b4.accountId, s4.id),
    ]);
    expect([r3, r4].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect([r3, r4].filter((r) => r.status === 'rejected')).toHaveLength(1);
    await checkoutService.abandonSession(b3.accountId, s3.id).catch(() => {});
    await checkoutService.abandonSession(b4.accountId, s4.id).catch(() => {});
    await prisma.campaignEntry.update({ where: { id: entry2 }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: camp2 }, data: { status: 'ended' } });

    // Race 3: one buyer with two sessions against perBuyerLimit = 2 (qty = 2 each)
    const r3Offer = await createOffer(seller1Id, wh1Id, 'Race3 Item', 2000n, 50);
    const camp3 = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 50_000 });
    const entry3 = await addLiveEntry({
      campaignId: camp3,
      offerId: r3Offer.offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      perBuyerLimit: 2,
    });
    const b5 = await makeBuyer('race3');
    await cartService.addItem(cartOwner(b5.accountId), { offerId: r3Offer.offerId, qty: 2 });
    const s5a = await checkoutService.createSession(b5.accountId);
    const s5b = await prisma.checkoutSession.create({
      data: {
        accountId: b5.accountId,
        status: 'open',
        currency: 'USD',
        itemsSubtotalMinor: 4000n,
        discountTotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 3000n,
        expiresAt: new Date(Date.now() + HOUR),
        lines: {
          create: {
            cartItemId: randomUUID(),
            offerId: r3Offer.offerId,
            sellerId: seller1Id,
            variantId: r3Offer.variantId,
            productId: r3Offer.productId,
            qty: 2,
            unitPriceMinor: 2000n,
            listUnitPriceMinor: 2000n,
            onSale: true,
            volumeBps: 0,
            campaignEntryId: entry3,
            campaignPriceMinor: 1500n,
            campaignPlatformPartMinor: 300n,
            campaignSellerPartMinor: 700n,
            titleSnapshot: { en: 'Campaign Jacket' },
            mediaKey: null,
            sellerNameSnapshot: 'Shop 1',
          },
        },
      },
    });
    const [r5a, r5b] = await Promise.allSettled([
      checkoutService.holdStock(b5.accountId, s5a.id),
      checkoutService.holdStock(b5.accountId, s5b.id),
    ]);
    expect([r5a, r5b].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect([r5a, r5b].filter((r) => r.status === 'rejected')).toHaveLength(1);
    await checkoutService.abandonSession(b5.accountId, s5a.id).catch(() => {});
    await checkoutService.abandonSession(b5.accountId, s5b.id).catch(() => {});
    await prisma.campaignEntry.update({ where: { id: entry3 }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: camp3 }, data: { status: 'ended' } });
  });

  it('units, holds, hold expiry, and double hold on same session', async () => {
    const { offerId: uOffer } = await createOffer(seller1Id, wh1Id, 'Units Item', 2000n, 50);
    const camp = await makeLiveCampaign({
      type: 'flash',
      platformShareBps: 3000,
      budgetMinor: 50_000,
    });
    const entryId = await addLiveEntry({
      campaignId: camp,
      offerId: uOffer,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      dealQty: 1,
    });

    // Cart of 3 with 1 left -> insufficient_units
    const b1 = await makeBuyer('units1');
    await cartService.addItem(cartOwner(b1.accountId), { offerId: uOffer, qty: 3 });
    const cart1 = await cartService.getCart(cartOwner(b1.accountId));
    const item1 = cart1.groups[0]!.items[0]!;
    expect(item1.campaignIssue).toBe('insufficient_units');
    expect(item1.campaignUnitsLeft).toBe(1);
    expect(cart1.canCheckout).toBe(false);
    await expect(checkoutService.createSession(b1.accountId)).rejects.toMatchObject({
      code: 'DEAL_SOLD_OUT',
      extra: { left: 1, lineIds: [item1.id] },
    });

    // Reduce to 1, hold twice on same session (must succeed!)
    await cartService.updateItemQty(cartOwner(b1.accountId), item1.id, {
      qty: 1,
      expectedUpdatedAt: item1.updatedAt,
    });
    const sess1 = await checkoutService.createSession(b1.accountId);
    await checkoutService.holdStock(b1.accountId, sess1.id);
    await checkoutService.holdStock(b1.accountId, sess1.id);

    // The buyer's own hold does not count against the same buyer.
    const cart1Held = await cartService.getCart(cartOwner(b1.accountId));
    expect(cart1Held.groups[0]!.items[0]!).toMatchObject({
      campaignIssue: null,
      unitPriceMinor: 1500,
      listUnitPriceMinor: 2000,
    });
    expect(cart1Held.canCheckout).toBe(true);

    // Another buyer sees unitsLeft = 0 (sold_out) while held
    const b2 = await makeBuyer('units2');
    await cartService.addItem(cartOwner(b2.accountId), { offerId: uOffer, qty: 1 });
    const cart2 = await cartService.getCart(cartOwner(b2.accountId));
    expect(cart2.groups[0]!.items[0]!.campaignIssue).toBe('sold_out');
    expect(cart2.canCheckout).toBe(true);

    // Expire hold -> units come back!
    await prisma.campaignClaim.updateMany({
      where: { sessionId: sess1.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const cart2After = await cartService.getCart(cartOwner(b2.accountId));
    expect(cart2After.groups[0]!.items[0]!.campaignIssue).toBeNull();
    expect(cart2After.groups[0]!.items[0]!.campaignPriceMinor).toBe(1500);

    await checkoutService.abandonSession(b1.accountId, sess1.id).catch(() => {});
    await prisma.campaignEntry.update({ where: { id: entryId }, data: { liveTo: new Date() } });
    await prisma.platformCampaign.update({ where: { id: camp }, data: { status: 'ended' } });
  });

  it('budget stop, continue at seller cost, admin raise budget, and cancellation reopen', async () => {
    const { offerId: bOffer1 } = await createOffer(seller1Id, wh1Id, 'Bud Stop', 2000n, 50);
    const { offerId: bOffer3 } = await createOffer(seller2Id, wh2Id, 'Bud Cont', 3000n, 50);
    const camp = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 150 });
    const entryStop = await addLiveEntry({
      campaignId: camp,
      offerId: bOffer1,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      sellerContinue: false,
    });
    const entryContinue = await addLiveEntry({
      campaignId: camp,
      offerId: bOffer3,
      sellerId: seller2Id,
      campaignPriceMinor: 2000n,
      fundingBaseMinor: 3000n,
      sellerContinue: true,
    });

    // Buyer 1 uses up the $1.50 budget on bOffer1
    const b1 = await makeBuyer('bud1');
    await cartService.addItem(cartOwner(b1.accountId), { offerId: bOffer1, qty: 1 });
    const s1 = await checkoutService.createSession(b1.accountId);
    await checkoutService.setAddress(b1.accountId, s1.id, b1.addressId);
    await checkoutService.holdStock(b1.accountId, s1.id);
    const ready1 = await checkoutService.getSession(b1.accountId, s1.id);
    const { order: order1 } = await checkoutService.placeOrder(b1.accountId, s1.id, randomUUID(), {
      expectedGrandTotalMinor: ready1.grandTotalMinor,
      paymentMethodType: 'cod',
    });
    createdOrders.push(order1.id);

    const campAfter = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } });
    expect(campAfter.spentMinor).toBe(150n);
    expect(campAfter.budgetUsedUpAt).not.toBeNull();

    // Buyer 2 checks bOffer1 (stopped -> goes back to normal price) and bOffer3 (continues at seller cost -> P=0, S=1000)
    const b2 = await makeBuyer('bud2');
    await cartService.addItem(cartOwner(b2.accountId), { offerId: bOffer1, qty: 1 });
    await cartService.addItem(cartOwner(b2.accountId), { offerId: bOffer3, qty: 1 });
    const cart2 = await cartService.getCart(cartOwner(b2.accountId));
    const allItems2 = cart2.groups.flatMap((g) => g.items);
    const o1Item = allItems2.find((i) => i.offerId === bOffer1)!;
    const o3Item = allItems2.find((i) => i.offerId === bOffer3)!;
    expect(o1Item.campaignEntryId).toBeNull();
    expect(o1Item.campaignPriceMinor).toBeNull();
    expect(o1Item.unitPriceMinor).toBe(2000);
    expect(o3Item.campaignIssue).toBeNull();
    expect(o3Item.campaignPriceMinor).toBe(2000);

    // Admin raises budget -> bOffer1 is on again!
    const campBeforeRaise = await campaignsService.get(camp);
    await campaignsService.update(adminActor, camp, {
      slug: campBeforeRaise.slug,
      type: campBeforeRaise.type,
      name: campBeforeRaise.name,
      description: campBeforeRaise.description ?? null,
      startsAt: campBeforeRaise.startsAt,
      endsAt: campBeforeRaise.endsAt,
      applicationsCloseAt: campBeforeRaise.applicationsCloseAt,
      minDiscountBps: campBeforeRaise.minDiscountBps,
      platformShareBps: campBeforeRaise.platformShareBps,
      budgetMinor: 500,
      allowSellerContinue: campBeforeRaise.allowSellerContinue,
      categoryIds: campBeforeRaise.categoryIds,
      bannerKey: null,
      bannerMobileKey: null,
      expectedUpdatedAt: campBeforeRaise.updatedAt,
    });
    const campRaised = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } });
    expect(campRaised.budgetUsedUpAt).toBeNull();
    const cart2Raised = await cartService.getCart(cartOwner(b2.accountId));
    expect(
      cart2Raised.groups.flatMap((g) => g.items).find((i) => i.offerId === bOffer1)!
        .campaignPriceMinor,
    ).toBe(1500);

    // Lower budget back to 150 via DB and verify cancellation of order1 makes unit fit again
    await prisma.platformCampaign.update({ where: { id: camp }, data: { budgetMinor: 150n } });
    await prisma.$transaction((tx) => recomputeCampaignBudgetState(tx, camp, new Date()));
    expect(
      (await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } })).budgetUsedUpAt,
    ).not.toBeNull();

    await prisma.subOrder.update({
      where: { id: order1.subOrders[0]!.id },
      data: { status: 'cancelled' },
    });
    await prisma.$transaction((tx) =>
      reverseCampaignUsesForSubOrder(tx, order1.subOrders[0]!.id, new Date()),
    );
    const campReversed = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } });
    expect(campReversed.spentMinor).toBe(0n);
    expect(campReversed.budgetUsedUpAt).toBeNull();

    await prisma.campaignEntry.updateMany({
      where: { id: { in: [entryStop, entryContinue] } },
      data: { liveTo: new Date() },
    });
    await prisma.platformCampaign.update({ where: { id: camp }, data: { status: 'ended' } });
  });

  it('cancellation of 1 of 2 parcels, double cancel idempotency, post-end cancel, sold_out reopen', async () => {
    const { offerId: cOffer1 } = await createOffer(seller1Id, wh1Id, 'Can1 Item', 2000n, 50);
    const { offerId: cOffer3 } = await createOffer(seller2Id, wh2Id, 'Can2 Item', 3000n, 50);
    const camp = await makeLiveCampaign({
      type: 'flash',
      platformShareBps: 3000,
      budgetMinor: 50_000,
    });
    const entry1 = await addLiveEntry({
      campaignId: camp,
      offerId: cOffer1,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      dealQty: 1,
    });
    const entry3 = await addLiveEntry({
      campaignId: camp,
      offerId: cOffer3,
      sellerId: seller2Id,
      campaignPriceMinor: 2000n,
      fundingBaseMinor: 3000n,
      dealQty: 2,
    });

    const b = await makeBuyer('cancel');
    await cartService.addItem(cartOwner(b.accountId), { offerId: cOffer1, qty: 1 });
    await cartService.addItem(cartOwner(b.accountId), { offerId: cOffer3, qty: 1 });
    const s = await checkoutService.createSession(b.accountId);
    await checkoutService.setAddress(b.accountId, s.id, b.addressId);
    await checkoutService.holdStock(b.accountId, s.id);
    const ready = await checkoutService.getSession(b.accountId, s.id);
    const { order } = await checkoutService.placeOrder(b.accountId, s.id, randomUUID(), {
      expectedGrandTotalMinor: ready.grandTotalMinor,
      paymentMethodType: 'cod',
    });
    createdOrders.push(order.id);

    const sub1 = order.subOrders.find((so) => so.sellerId === seller1Id)!;
    const sub2 = order.subOrders.find((so) => so.sellerId === seller2Id)!;

    // entry1 hit sold_out
    const e1SoldOut = await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entry1 } });
    expect(e1SoldOut.status).toBe('sold_out');
    expect(e1SoldOut.soldQty).toBe(1);

    // Cancel sub1 while live -> sold_out reopens, soldQty=0, spentMinor decremented by 150n, sub2 untouched
    await prisma.subOrder.update({ where: { id: sub1.id }, data: { status: 'cancelled' } });
    await prisma.$transaction((tx) => reverseCampaignUsesForSubOrder(tx, sub1.id, new Date()));
    const e1Reopened = await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entry1 } });
    expect(e1Reopened.status).toBe('approved');
    expect(e1Reopened.liveTo).toBeNull();
    expect(e1Reopened.soldQty).toBe(0);
    expect(
      (await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } })).spentMinor,
    ).toBe(300n);

    // Double cancel sub1 -> idempotent, no double give back!
    await prisma.$transaction((tx) => reverseCampaignUsesForSubOrder(tx, sub1.id, new Date()));
    expect((await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entry1 } })).soldQty).toBe(
      0,
    );
    expect(
      (await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } })).spentMinor,
    ).toBe(300n);

    // End campaign, then cancel sub2 -> only budget (300n) comes back, status stays ended / liveTo stays set
    await prisma.platformCampaign.update({ where: { id: camp }, data: { status: 'ended' } });
    await prisma.campaignEntry.update({ where: { id: entry3 }, data: { liveTo: new Date() } });
    await prisma.subOrder.update({ where: { id: sub2.id }, data: { status: 'cancelled' } });
    await prisma.$transaction((tx) => reverseCampaignUsesForSubOrder(tx, sub2.id, new Date()));
    expect(
      (await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } })).spentMinor,
    ).toBe(0n);
    expect(
      (await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entry3 } })).liveTo,
    ).not.toBeNull();

    await prisma.campaignEntry.update({ where: { id: entry1 }, data: { liveTo: new Date() } });
  });

  it('entry removed between hold and placement: TOTAL_CHANGED, nothing counted, then own price', async () => {
    const { offerId: mOffer } = await createOffer(seller1Id, wh1Id, 'Mid Item', 2000n, 50);
    const camp = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 50_000 });
    const entryId = await addLiveEntry({
      campaignId: camp,
      offerId: mOffer,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
    });
    const b = await makeBuyer('mid');
    await cartService.addItem(cartOwner(b.accountId), { offerId: mOffer, qty: 1 });
    const s = await checkoutService.createSession(b.accountId);
    await checkoutService.setAddress(b.accountId, s.id, b.addressId);
    await checkoutService.holdStock(b.accountId, s.id);
    const ready = await checkoutService.getSession(b.accountId, s.id);

    // Remove entry between hold and placement
    await campaignEntriesService.remove(adminActor, entryId, { reason: 'Removed in test' });
    await expect(
      checkoutService.placeOrder(b.accountId, s.id, randomUUID(), {
        expectedGrandTotalMinor: ready.grandTotalMinor,
        paymentMethodType: 'cod',
      }),
    ).rejects.toMatchObject({ code: 'TOTAL_CHANGED' });

    const campAfter = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: camp } });
    expect(campAfter.spentMinor).toBe(0n);
    expect((await prisma.campaignEntry.findUniqueOrThrow({ where: { id: entryId } })).soldQty).toBe(
      0,
    );

    // The new price was saved, so the buyer can place at the normal price.
    const again = await checkoutService.getSession(b.accountId, s.id);
    expect(again.lines[0]).toMatchObject({ campaignEntryId: null, unitPriceMinor: 2000 });
    const { order } = await checkoutService.placeOrder(b.accountId, s.id, randomUUID(), {
      expectedGrandTotalMinor: again.grandTotalMinor,
      paymentMethodType: 'cod',
    });
    createdOrders.push(order.id);
    expect(order.grandTotalMinor).toBe(2200);
    expect(await prisma.campaignUse.count({ where: { orderId: order.id } })).toBe(0);
    await prisma.platformCampaign.update({ where: { id: camp }, data: { status: 'ended' } });
  });

  async function ready(name: string, offers: { offerId: string; qty?: number }[]) {
    const b = await makeBuyer(name);
    for (const o of offers) {
      await cartService.addItem(cartOwner(b.accountId), { offerId: o.offerId, qty: o.qty ?? 1 });
    }
    const s = await checkoutService.createSession(b.accountId);
    await checkoutService.setAddress(b.accountId, s.id, b.addressId);
    const place = async (key: string = randomUUID()) => {
      const view = await checkoutService.getSession(b.accountId, s.id);
      const placed = await checkoutService.placeOrder(b.accountId, s.id, key, {
        expectedGrandTotalMinor: view.grandTotalMinor,
        paymentMethodType: 'cod',
      });
      createdOrders.push(placed.order.id);
      return placed.order;
    };
    return { ...b, session: s, hold: () => checkoutService.holdStock(b.accountId, s.id), place };
  }

  it('last unit held by someone else: told once, then the order goes on at the own price', async () => {
    const { offerId } = await createOffer(seller1Id, wh1Id, 'Last Unit', 2000n);
    const campaignId = await makeLiveCampaign({ type: 'flash' });
    await addLiveEntry({
      campaignId,
      offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      dealQty: 1,
    });
    const first = await ready('last-a', [{ offerId }]);
    const second = await ready('last-b', [{ offerId }]);
    await first.hold();
    await expect(second.hold()).rejects.toMatchObject({
      code: 'DEAL_SOLD_OUT',
      extra: { left: 0, session: { grandTotalMinor: 2200 } },
    });
    await second.hold();
    expect((await second.place()).grandTotalMinor).toBe(2200);

    // A buyer who starts now is not stopped either.
    const third = await ready('last-c', [{ offerId }]);
    expect(third.session.grandTotalMinor).toBe(2000);

    // Placing twice with one key counts once.
    const key = randomUUID();
    const order = await first.place(key);
    const replay = await checkoutService.placeOrder(first.accountId, first.session.id, key, {
      expectedGrandTotalMinor: order.grandTotalMinor,
      paymentMethodType: 'cod',
    });
    expect(replay.isReplay).toBe(true);
    const campaign = await prisma.platformCampaign.findUniqueOrThrow({
      where: { id: campaignId },
      include: { entries: true },
    });
    expect(campaign.spentMinor).toBe(150n);
    expect(campaign.entries[0]).toMatchObject({ soldQty: 1, status: 'sold_out' });
  });

  it('campaign ends before the hold: told once, and a new checkout has the own price', async () => {
    const { offerId } = await createOffer(seller1Id, wh1Id, 'Ends Early', 2000n);
    const campaignId = await makeLiveCampaign({});
    const entryId = await addLiveEntry({
      campaignId,
      offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
    });
    const a = await ready('ends-a', [{ offerId }]);
    const b = await ready('ends-b', [{ offerId }]);
    await campaignEntriesService.remove(adminActor, entryId, { reason: 'Removed in test' });

    await expect(a.hold()).rejects.toMatchObject({ code: 'DEAL_SOLD_OUT' });
    await a.hold();
    expect((await a.place()).grandTotalMinor).toBe(2200);

    const restarted = await checkoutService.createSession(b.accountId);
    expect(restarted.id).not.toBe(b.session.id);
    expect(restarted.lines[0]).toMatchObject({ campaignEntryId: null, unitPriceMinor: 2000 });
  });

  it('buyer limit: some left blocks with the numbers, none left goes on at the own price', async () => {
    const { offerId } = await createOffer(seller1Id, wh1Id, 'Limited', 2000n);
    const campaignId = await makeLiveCampaign({ type: 'flash' });
    await addLiveEntry({
      campaignId,
      offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      perBuyerLimit: 2,
    });
    const a = await ready('limit', [{ offerId }]);
    await a.hold();
    await a.place();

    await cartService.addItem(cartOwner(a.accountId), { offerId, qty: 2 });
    const cart = await cartService.getCart(cartOwner(a.accountId));
    const item = cart.groups[0]!.items[0]!;
    expect(item).toMatchObject({ campaignIssue: 'buyer_limit', campaignBuyerBought: 1 });
    expect(cart.canCheckout).toBe(false);
    await expect(checkoutService.createSession(a.accountId)).rejects.toMatchObject({
      code: 'DEAL_LIMIT_REACHED',
      extra: { limit: 2, bought: 1 },
    });

    await cartService.updateItemQty(cartOwner(a.accountId), item.id, {
      qty: 1,
      expectedUpdatedAt: item.updatedAt,
    });
    const second = await checkoutService.createSession(a.accountId);
    expect(second.grandTotalMinor).toBe(1500);
    await checkoutService.setAddress(a.accountId, second.id, a.addressId);
    await checkoutService.holdStock(a.accountId, second.id);
    const view = await checkoutService.getSession(a.accountId, second.id);
    const placed = await checkoutService.placeOrder(a.accountId, second.id, randomUUID(), {
      expectedGrandTotalMinor: view.grandTotalMinor,
      paymentMethodType: 'cod',
    });
    createdOrders.push(placed.order.id);

    await cartService.addItem(cartOwner(a.accountId), { offerId, qty: 1 });
    const used = await cartService.getCart(cartOwner(a.accountId));
    expect(used.canCheckout).toBe(true);
    expect((await checkoutService.createSession(a.accountId)).grandTotalMinor).toBe(2000);
  });

  it('last budget at once with "continue on my own": both keep the price, one is funded', async () => {
    const { offerId } = await createOffer(seller1Id, wh1Id, 'Continue Race', 2000n);
    const campaignId = await makeLiveCampaign({ budgetMinor: 200 });
    await addLiveEntry({
      campaignId,
      offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      sellerContinue: true,
    });
    const a = await ready('cont-a', [{ offerId }]);
    const b = await ready('cont-b', [{ offerId }]);
    await Promise.all([a.hold(), b.hold()]);
    const [oa, ob] = await Promise.all([a.place(), b.place()]);
    expect([oa.grandTotalMinor, ob.grandTotalMinor]).toEqual([1650, 1650]);
    const parts = [oa, ob].map((o) => [
      o.subOrders[0]!.platformDiscountMinor,
      o.subOrders[0]!.sellerDiscountMinor,
    ]);
    expect(parts.sort()).toEqual([
      [0, 500],
      [150, 350],
    ]);
    const c = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: campaignId } });
    expect(c.spentMinor).toBe(150n);
    expect(c.budgetUsedUpAt).not.toBeNull();
  });

  it('two items of one campaign in one order share the budget', async () => {
    const one = await createOffer(seller1Id, wh1Id, 'Share One', 2000n);
    const two = await createOffer(seller1Id, wh1Id, 'Share Two', 2000n);
    const campaignId = await makeLiveCampaign({ budgetMinor: 200 });
    for (const o of [one, two]) {
      await addLiveEntry({
        campaignId,
        offerId: o.offerId,
        sellerId: seller1Id,
        campaignPriceMinor: 1500n,
        fundingBaseMinor: 2000n,
      });
    }
    const a = await ready('share', [one, two]);
    expect(a.session.grandTotalMinor).toBe(3500);
    const cart = await cartService.getCart(cartOwner(a.accountId));
    expect(cart.subtotalMinor).toBe(3500);
    expect(cart.canCheckout).toBe(true);
    await a.hold();
    expect((await a.place()).grandTotalMinor).toBe(3850);
  });

  it('a delivered parcel gives no units or budget back', async () => {
    const { offerId } = await createOffer(seller1Id, wh1Id, 'Delivered', 2000n);
    const campaignId = await makeLiveCampaign({});
    await addLiveEntry({
      campaignId,
      offerId,
      sellerId: seller1Id,
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      dealQty: 5,
    });
    const a = await ready('delivered', [{ offerId, qty: 2 }]);
    await a.hold();
    const order = await a.place();
    const subOrderId = order.subOrders[0]!.id;
    await prisma.subOrder.update({
      where: { id: subOrderId },
      data: { status: 'returned', pickedUpAt: new Date(), deliveredAt: new Date() },
    });
    expect(await prisma.$transaction((tx) => reverseCampaignUsesForSubOrder(tx, subOrderId))).toBe(
      0,
    );
    const c = await prisma.platformCampaign.findUniqueOrThrow({
      where: { id: campaignId },
      include: { entries: true },
    });
    expect(c.spentMinor).toBe(300n);
    expect(c.entries[0]!.soldQty).toBe(2);
  });

  it('30-day rule (CM-T27): ended 10d ago counts, 31d ago ignored, never-on ignored', async () => {
    const now = new Date();
    const { offerId: histOffer } = await createOffer(
      seller1Id,
      (await prisma.warehouse.findFirstOrThrow({ where: { sellerId: seller1Id } })).id,
      'Hist Item',
      2000n,
      10,
    );

    // Campaign 1: ended 10 days ago at $15.00 -> counts!
    const c10 = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 10_000 });
    await prisma.platformCampaign.update({
      where: { id: c10 },
      data: {
        status: 'ended',
        startsAt: new Date(now.getTime() - 15 * DAY),
        applicationsCloseAt: new Date(now.getTime() - 15 * DAY),
        endsAt: new Date(now.getTime() - 10 * DAY),
      },
    });
    const camp10 = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: c10 } });
    await prisma.campaignEntry.create({
      data: {
        campaignId: c10,
        startsAt: camp10.startsAt,
        endsAt: camp10.endsAt,
        offerId: histOffer,
        sellerId: seller1Id,
        campaignPriceMinor: 1500n,
        referencePriceMinor: 2000n,
        liveFrom: new Date(now.getTime() - 15 * DAY),
        liveTo: new Date(now.getTime() - 10 * DAY),
        origin: 'applied',
        status: 'approved',
      },
    });

    // Campaign 2: ended 31 days ago at $10.00 -> ignored!
    const c31 = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 10_000 });
    await prisma.platformCampaign.update({
      where: { id: c31 },
      data: {
        status: 'ended',
        startsAt: new Date(now.getTime() - 35 * DAY),
        applicationsCloseAt: new Date(now.getTime() - 35 * DAY),
        endsAt: new Date(now.getTime() - 31 * DAY),
      },
    });
    const camp31 = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: c31 } });
    await prisma.campaignEntry.create({
      data: {
        campaignId: c31,
        startsAt: camp31.startsAt,
        endsAt: camp31.endsAt,
        offerId: histOffer,
        sellerId: seller1Id,
        campaignPriceMinor: 1000n,
        referencePriceMinor: 2000n,
        liveFrom: new Date(now.getTime() - 35 * DAY),
        liveTo: new Date(now.getTime() - 31 * DAY),
        origin: 'applied',
        status: 'approved',
      },
    });

    // Campaign 3: approved at $12.00 but never went on (liveFrom = null) -> ignored!
    const cNever = await makeLiveCampaign({ platformShareBps: 3000, budgetMinor: 10_000 });
    const campNever = await prisma.platformCampaign.findUniqueOrThrow({ where: { id: cNever } });
    await prisma.campaignEntry.create({
      data: {
        campaignId: cNever,
        startsAt: campNever.startsAt,
        endsAt: campNever.endsAt,
        offerId: histOffer,
        sellerId: seller1Id,
        campaignPriceMinor: 1200n,
        referencePriceMinor: 2000n,
        liveFrom: null,
        liveTo: null,
        origin: 'applied',
        status: 'approved',
      },
    });

    const lowest = await lowestRecentPriceMinor(prisma, histOffer, now);
    expect(lowest).toBe(1500n);
    // The campaign being checked is left out.
    expect(await lowestRecentPriceMinor(prisma, histOffer, now, c10)).toBe(2000n);
  });

  describe('CM2b: shown prices and upkeep', () => {
    const PRICE_EVENT = 'campaign.offer_price_changed';
    const priceEvents = (offerId: string) =>
      prisma.inventoryOutbox.count({ where: { aggregateId: offerId, eventType: PRICE_EVENT } });
    const soldOutNotices = async (campaignId: string) =>
      (
        await prisma.sellerOutbox.findMany({
          where: { eventType: 'campaign.seller_notice', aggregateId: campaignId },
        })
      ).filter((r) => JSON.stringify(r.payload).includes('"sold_out"')).length;

    /** The price of one offer on every screen that shows it before the cart. */
    async function shown(ids: { offerId: string; variantId: string; productId: string }) {
      const { slug } = await prisma.product.findUniqueOrThrow({ where: { id: ids.productId } });
      const shop = await prisma.shop.findFirstOrThrow({ where: { sellerId: seller1Id } });
      const storefront = new StorefrontService(
        prisma as PrismaService,
        testEnv,
        {} as SearchService,
      );
      const pdp = await storefront.getProductBySlug(slug);
      const variant = pdp.variants[0]!;
      const offer = variant.offers[0]!;
      const tile = (
        await storefront.getSellerBySlug(shop.slug, { page: 1, sort: 'newest' })
      ).products.find((p) => p.productId === ids.productId)!;
      const box = await new BuyboxService(prisma as PrismaService).recalculate(ids.variantId);
      const campaign = offer.campaign;
      return {
        pdp:
          campaign && !campaign.soldOut
            ? campaign.priceMinor
            : (offer.salePriceMinor ?? offer.priceMinor),
        pdpBuyBox: variant.buyBoxPriceMinor,
        pdpSoldOut: campaign?.soldOut ?? false,
        shop: tile.priceMinor,
        shopStruck: tile.listPriceMinor,
        shopSoldOut: tile.campaignSoldOut,
        buyBox: Number(box.winningPriceMinor),
      };
    }

    it('one price on the product page, shop page and buy box in every state', async () => {
      const base = { campaignPriceMinor: 1500n, fundingBaseMinor: 2000n, sellerId: seller1Id };
      const setup = async (
        opts: { dealQty?: number; sellerContinue?: boolean; budgetMinor?: number } = {},
      ) => {
        const ids = await createOffer(seller1Id, wh1Id, 'Shown Item', 2000n);
        const campaignId = await makeLiveCampaign({ budgetMinor: opts.budgetMinor ?? 100_000 });
        const entryId = await addLiveEntry({ ...base, ...opts, campaignId, offerId: ids.offerId });
        return { ids, campaignId, entryId };
      };
      const own = {
        pdp: 2000,
        pdpBuyBox: 2000,
        pdpSoldOut: false,
        shop: 2000,
        shopStruck: null,
        shopSoldOut: false,
        buyBox: 2000,
      };
      const deal = {
        ...own,
        pdp: 1500,
        pdpBuyBox: 1500,
        shop: 1500,
        shopStruck: 2000,
        buyBox: 1500,
      };

      const on = await setup();
      expect(await shown(on.ids)).toEqual(deal);

      // The own sale is struck through while the campaign is lower, and wins when it is lower.
      await prisma.offer.update({ where: { id: on.ids.offerId }, data: { salePriceMinor: 1800n } });
      expect(await shown(on.ids)).toEqual({ ...deal, shopStruck: 1800 });
      await prisma.offer.update({ where: { id: on.ids.offerId }, data: { salePriceMinor: 1400n } });
      expect(await shown(on.ids)).toEqual({
        ...own,
        pdp: 1400,
        pdpBuyBox: 1400,
        shop: 1400,
        shopStruck: 2000,
        buyBox: 1400,
      });

      const early = await setup();
      await prisma.platformCampaign.update({
        where: { id: early.campaignId },
        data: { status: 'scheduled' },
      });
      await prisma.campaignEntry.update({
        where: { id: early.entryId },
        data: { liveFrom: null },
      });
      expect(await shown(early.ids)).toEqual(own);

      // Stopped (ended, removed, budget gone): `live_to` alone must turn the price off.
      const stopped = await setup();
      await prisma.campaignEntry.update({
        where: { id: stopped.entryId },
        data: { liveTo: new Date() },
      });
      expect(await shown(stopped.ids)).toEqual(own);

      const gone = await setup({ dealQty: 1 });
      await prisma.campaignEntry.update({
        where: { id: gone.entryId },
        data: { soldQty: 1, status: 'sold_out', liveTo: new Date() },
      });
      expect(await shown(gone.ids)).toEqual({ ...own, pdpSoldOut: true, shopSoldOut: true });

      for (const sellerContinue of [true, false]) {
        const broke = await setup({ sellerContinue, budgetMinor: 1000 });
        await prisma.platformCampaign.update({
          where: { id: broke.campaignId },
          data: { spentMinor: 1000n },
        });
        await prisma.$transaction((tx) => recomputeCampaignBudgetState(tx, broke.campaignId));
        expect(await shown(broke.ids)).toEqual(sellerContinue ? deal : own);
        expect(await priceEvents(broke.ids.offerId)).toBe(sellerContinue ? 0 : 1);
      }
    });

    it('the last unit held by a buyer: live pages say sold out, the stored buy box waits', async () => {
      const ids = await createOffer(seller1Id, wh1Id, 'Held Item', 2000n);
      const campaignId = await makeLiveCampaign({});
      const entryId = await addLiveEntry({
        campaignId,
        offerId: ids.offerId,
        sellerId: seller1Id,
        campaignPriceMinor: 1500n,
        fundingBaseMinor: 2000n,
        dealQty: 1,
      });
      const b = await makeBuyer('held-shown');
      await cartService.addItem(cartOwner(b.accountId), { offerId: ids.offerId, qty: 1 });
      const s = await checkoutService.createSession(b.accountId);
      await checkoutService.setAddress(b.accountId, s.id, b.addressId);
      await checkoutService.holdStock(b.accountId, s.id);
      expect(await shown(ids)).toMatchObject({
        pdp: 2000,
        pdpSoldOut: true,
        shop: 2000,
        shopSoldOut: true,
        buyBox: 1500,
      });
      await prisma.campaignClaim.updateMany({
        where: { entryId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(await shown(ids)).toMatchObject({ pdp: 1500, shop: 1500, buyBox: 1500 });
    });

    it('sold out, on again and sold out: an event each time, one notice a day, no edit clash', async () => {
      const ids = await createOffer(seller1Id, wh1Id, 'Again Item', 2000n);
      const campaignId = await makeLiveCampaign({});
      const entryId = await addLiveEntry({
        campaignId,
        offerId: ids.offerId,
        sellerId: seller1Id,
        campaignPriceMinor: 1500n,
        fundingBaseMinor: 2000n,
        dealQty: 1,
      });
      const { updatedAt } = await prisma.platformCampaign.findUniqueOrThrow({
        where: { id: campaignId },
      });
      const buy = async (name: string): Promise<string> => {
        const b = await makeBuyer(name);
        await cartService.addItem(cartOwner(b.accountId), { offerId: ids.offerId, qty: 1 });
        const s = await checkoutService.createSession(b.accountId);
        await checkoutService.setAddress(b.accountId, s.id, b.addressId);
        await checkoutService.holdStock(b.accountId, s.id);
        const ready = await checkoutService.getSession(b.accountId, s.id);
        const { order } = await checkoutService.placeOrder(b.accountId, s.id, randomUUID(), {
          expectedGrandTotalMinor: ready.grandTotalMinor,
          paymentMethodType: 'cod',
        });
        createdOrders.push(order.id);
        return order.subOrders[0]!.id;
      };
      const cancel = async (subOrderId: string) => {
        await prisma.subOrder.update({ where: { id: subOrderId }, data: { status: 'cancelled' } });
        await prisma.$transaction((tx) =>
          reverseCampaignUsesForSubOrder(tx, subOrderId, new Date()),
        );
      };

      const first = await buy('again-1');
      expect(await priceEvents(ids.offerId)).toBe(1);
      expect(await soldOutNotices(campaignId)).toBe(1);
      await cancel(first);
      expect(await priceEvents(ids.offerId)).toBe(2);
      const second = await buy('again-2');
      expect(await priceEvents(ids.offerId)).toBe(3);
      expect(await soldOutNotices(campaignId)).toBe(1);
      // The admin's open edit form stays valid while orders come in.
      expect(
        (await prisma.platformCampaign.findUniqueOrThrow({ where: { id: campaignId } })).updatedAt,
      ).toEqual(updatedAt);

      // The next day it is news again.
      await cancel(second);
      await prisma.campaignEntry.update({
        where: { id: entryId },
        data: { soldOutNoticeAt: new Date(Date.now() - DAY) },
      });
      await buy('again-3');
      expect(await soldOutNotices(campaignId)).toBe(2);
    });

    it('remove, cancel and budget changes write one event each; a rolled back change writes none', async () => {
      const ids = await createOffer(seller1Id, wh1Id, 'Off Item', 2000n);
      const other = await createOffer(seller2Id, wh2Id, 'Off Item 2', 2000n);
      const campaignId = await makeLiveCampaign({ budgetMinor: 1000 });
      const entry = { campaignId, campaignPriceMinor: 1500n, fundingBaseMinor: 2000n };
      const entryId = await addLiveEntry({ ...entry, offerId: ids.offerId, sellerId: seller1Id });
      await addLiveEntry({ ...entry, offerId: other.offerId, sellerId: seller2Id });
      await prisma.platformCampaign.update({
        where: { id: campaignId },
        data: { spentMinor: 1000n },
      });

      await expect(
        prisma.$transaction(async (tx) => {
          await recomputeCampaignBudgetState(tx, campaignId);
          throw new Error('crash');
        }),
      ).rejects.toThrow('crash');
      expect(await priceEvents(ids.offerId)).toBe(0);

      await prisma.$transaction((tx) => recomputeCampaignBudgetState(tx, campaignId));
      expect(await priceEvents(ids.offerId)).toBe(1);
      await prisma.platformCampaign.update({
        where: { id: campaignId },
        data: { budgetMinor: 50_000n },
      });
      await prisma.$transaction((tx) => recomputeCampaignBudgetState(tx, campaignId));
      expect(await priceEvents(ids.offerId)).toBe(2);

      await campaignEntriesService.remove(adminActor, entryId, { reason: 'Wrong product' });
      expect(await priceEvents(ids.offerId)).toBe(3);
      expect(await priceEvents(other.offerId)).toBe(2);

      await campaignsService.cancel(adminActor, campaignId, { reason: 'Called off' });
      // Already off: no second event for the removed one.
      expect(await priceEvents(ids.offerId)).toBe(3);
      expect(await priceEvents(other.offerId)).toBe(3);
    });
  });
});
