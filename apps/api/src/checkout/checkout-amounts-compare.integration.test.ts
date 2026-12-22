import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { adjustPoints, creditWalletForRefund, FakePaymentProvider } from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CheckoutService } from './checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { AddressService } from '../identity/address.service.js';
import { RedisService } from '../redis/redis.service.js';
import { loadApiEnv, type ApiEnv } from '../config/env.js';

/**
 * plan/51 DG2: old and new amounts over many random carts without digital items.
 *
 * Runs only when CHECKOUT_COMPARE_OUT names a file. The same seed gives the same sellers, products,
 * promotions and carts (fixed ids), so running this file with the old code on one copy of a
 * database and with the new code on another copy gives two files that must be equal. Every money
 * figure is kept: the session view, the order, seller parts, lines, holds, ledger entries, coupon,
 * tier and deal uses, points and wallet. Ids are replaced by labels; times are left out.
 * Runner: tmp/digital/dg2/compare/run.sh.
 */
const out = process.env['CHECKOUT_COMPARE_OUT'];
const hasDb = Boolean(process.env['DATABASE_URL']);
const CARTS = Number(process.env['CHECKOUT_COMPARE_CARTS'] ?? '300');
const SEED = Number(process.env['CHECKOUT_COMPARE_SEED'] ?? '51002');

/** mulberry32: small, fast, the same on every machine. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
/** Fields that differ between two runs by nature (random, time, text). */
const DROP = new Set([
  'id',
  'orderNumber',
  'idempotencyKey',
  'providerRef',
  'txid',
  'checkoutSessionId',
  'sessionId',
  'shippingAddress',
  'address',
  'titleSnapshot',
  'title',
  'mediaKey',
  'taxCalculationRef',
  'description',
  'message',
]);
/** Only the new code has these in the session view; the database rows keep their `kind`. */
const VIEW_ONLY_NEW = new Set(['kind', 'needsDelivery']);

describe.skipIf(!out || !hasDb)('Checkout amounts: old and new code agree (plan/51 DG2)', () => {
  it(`places ${CARTS} random carts and writes every money figure`, async () => {
    const prisma: PrismaClient = getPrismaClient();
    const pr = prisma as PrismaService;
    const env: ApiEnv = {
      ...loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] }),
      PAYMENT_PROVIDER: 'fake',
      TAX_PROVIDER: 'fake',
      TAX_FAKE_RATE_BPS: 825,
      CHECKOUT_HOLD_TTL_MINUTES: 15,
      COMMISSION_DEFAULT_BPS: 1000,
    };
    const audit = new AuditService(pr);
    const shipping = new ShippingPriceService(pr);
    const provider = new FakePaymentProvider();
    provider.onModuleInit();
    const redis = new RedisService(env);
    await redis.onModuleInit();
    const addresses = new AddressService(pr, audit);
    const coupons = new CouponService(pr, audit, shipping);
    const checkout = new CheckoutService(
      pr,
      shipping,
      new TaxService(env),
      provider,
      audit,
      env,
      redis,
      coupons,
      new SpendTierService(pr, audit, coupons),
      new BogoDealService(pr, audit, coupons),
    );

    const rand = prng(SEED);
    const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
    const pick = <T>(xs: readonly T[]): T => {
      const x = xs[Math.floor(rand() * xs.length)];
      if (x === undefined) throw new Error('empty pick');
      return x;
    };
    const labels = new Map<string, string>();
    const uuid = (label: string): string => {
      const hex = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
      labels.set(id, label);
      return id;
    };
    const tag = `cmp${SEED}`;
    const now = Date.now();
    const window = {
      startsAt: new Date(now - 3_600_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    };

    // ---- Fixed setup -------------------------------------------------------------------------
    const category = await prisma.category.findFirstOrThrow({ orderBy: { createdAt: 'asc' } });
    const brand = await prisma.brand.findFirstOrThrow({ orderBy: { createdAt: 'asc' } });
    const adminAcc = await prisma.account.create({
      data: {
        id: uuid('staff'),
        email: `${tag}-staff@test.local`,
        plane: 'staff',
        status: 'active',
      },
    });
    const adminActor: Actor = {
      accountId: adminAcc.id,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.COUPON_MANAGE],
        },
      ],
    };

    type Offer = {
      offerId: string;
      variantId: string;
      productId: string;
      sellerId: string;
      price: bigint;
    };
    const offers: Offer[] = [];
    const sellerActors: Actor[] = [];
    const SELLERS = 4;
    for (let s = 0; s < SELLERS; s++) {
      const acc = await prisma.account.create({
        data: {
          id: uuid(`S${s}-acc`),
          email: `${tag}-seller${s}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
      });
      const seller = await prisma.seller.create({
        data: {
          id: uuid(`S${s}`),
          accountId: acc.id,
          legalName: `${tag} Seller ${s}`,
          country: 'US',
          status: 'approved',
          shop: {
            create: { id: uuid(`S${s}-shop`), slug: `${tag}-shop-${s}`, displayName: `Shop ${s}` },
          },
        },
      });
      sellerActors.push({
        accountId: acc.id,
        plane: 'marketplace',
        grants: [
          {
            role: Role.SELLER,
            scopeType: 'seller',
            scopeId: seller.id,
            permissions: [Permission.COUPON_SELLER_MANAGE],
          },
        ],
      });
      // Seller 3 has two warehouses, so some of its parts go in two boxes.
      const warehouses: string[] = [];
      for (let w = 0; w < (s === 3 ? 2 : 1); w++) {
        const wh = await prisma.warehouse.create({
          data: {
            id: uuid(`S${s}-W${w}`),
            sellerId: seller.id,
            name: `${tag}-wh-${s}-${w}`,
            isDefault: w === 0,
            address: { line1: `${w + 1} Dock`, city: 'Dallas', postalCode: '75001', country: 'US' },
          },
        });
        warehouses.push(wh.id);
      }
      for (let p = 0; p < 3; p++) {
        const price = BigInt(int(199, 7999));
        const product = await prisma.product.create({
          data: {
            id: uuid(`P${s}${p}`),
            titleI18n: { en: `${tag} product ${s}-${p}` },
            slug: `${tag}-p-${s}-${p}`,
            categoryId: category.id,
            brandId: brand.id,
            status: 'active',
          },
        });
        const variant = await prisma.variant.create({
          data: {
            id: uuid(`V${s}${p}`),
            productId: product.id,
            skuCode: `${tag}-sku-${s}-${p}`,
            comboSignature: 'default',
            status: 'active',
          },
        });
        const offer = await prisma.offer.create({
          data: {
            id: uuid(`O${s}${p}`),
            variantId: variant.id,
            sellerId: seller.id,
            priceMinor: price,
            currency: 'USD',
            status: 'active',
            handlingDays: int(1, 3),
          },
        });
        for (const [w, warehouseId] of warehouses.entries()) {
          // Seller 3: the second product sits only in the second warehouse.
          const onHand = s === 3 && p === 1 && w === 0 ? 0 : 5000;
          await prisma.stock.create({
            data: { id: uuid(`St${s}${p}${w}`), offerId: offer.id, warehouseId, onHand },
          });
        }
        offers.push({
          offerId: offer.id,
          variantId: variant.id,
          productId: product.id,
          sellerId: seller.id,
          price,
        });
      }
    }
    const sellerIds = [...new Set(offers.map((o) => o.sellerId))];
    const productOf = (s: number, p: number): Offer => {
      const o = offers[s * 3 + p];
      if (!o) throw new Error('no offer');
      return o;
    };

    // Seller 0: spend tier. Seller 1: buy 2 get 1 at half price. Seller 2: volume price.
    await prisma.spendTier.create({
      data: {
        id: uuid('T0'),
        ownerType: 'seller',
        sellerId: productOf(0, 0).sellerId,
        name: `${tag} tier`,
        startsAt: new Date(window.startsAt),
        endsAt: new Date(window.endsAt),
        steps: {
          create: [
            { id: uuid('T0a'), thresholdMinor: 3000n, saveMinor: 300n },
            { id: uuid('T0b'), thresholdMinor: 8000n, saveMinor: 1000n },
          ],
        },
      },
    });
    await prisma.bogoDeal.create({
      data: {
        id: uuid('D1'),
        ownerType: 'seller',
        sellerId: productOf(1, 0).sellerId,
        name: `${tag} deal`,
        buyQty: 2,
        getQty: 1,
        rewardKind: 'percent',
        percentBps: 5000,
        startsAt: new Date(window.startsAt),
        endsAt: new Date(window.endsAt),
        products: {
          create: [
            { id: uuid('D1a'), productId: productOf(1, 0).productId, role: 'buy' },
            { id: uuid('D1b'), productId: productOf(1, 0).productId, role: 'get' },
          ],
        },
      },
    });
    await prisma.volumePrice.create({
      data: {
        id: uuid('VP2'),
        sellerId: productOf(2, 1).sellerId,
        productId: productOf(2, 1).productId,
        steps: { create: [{ id: uuid('VP2a'), minQty: 2, percentBps: 1000 }] },
      },
    });

    const code = (x: string): string => `${x}${SEED}`.toUpperCase().slice(0, 16);
    const base = {
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 5,
      ...window,
    };
    const codes: string[] = [];
    const platform = [
      { name: 'Plat 10', kind: 'percent' as const, code: code('PTEN'), percentBps: 1000 },
      { name: 'Plat 5 off', kind: 'fixed' as const, code: code('PFIVE'), amountMinor: 500 },
      { name: 'Plat ship', kind: 'free_shipping' as const, code: code('PSHIP') },
    ];
    for (const c of platform) {
      const made = await coupons.createAdminCoupon(adminActor, {
        ...base,
        ownerType: 'platform',
        ...c,
      });
      labels.set(made.id, `C-${c.name}`);
      codes.push(c.code);
    }
    const shop = [
      { s: 0, name: 'Shop0 15', kind: 'percent' as const, code: code('SFIFT'), percentBps: 1500 },
      { s: 1, name: 'Shop1 3 off', kind: 'fixed' as const, code: code('STHREE'), amountMinor: 300 },
      { s: 2, name: 'Shop2 ship', kind: 'free_shipping' as const, code: code('SSHIP') },
    ];
    for (const { s, ...c } of shop) {
      const actor = sellerActors[s];
      if (!actor) throw new Error('no seller actor');
      const made = await coupons.createSellerCoupon(actor, { ...base, ownerType: 'seller', ...c });
      labels.set(made.id, `C-${c.name}`);
      codes.push(c.code);
    }

    // ---- What one cart writes ----------------------------------------------------------------
    const norm = (v: unknown, dropView: boolean): unknown => {
      if (typeof v === 'bigint') return Number(v);
      if (v instanceof Date) return undefined;
      if (typeof v === 'string') {
        if (ISO_RE.test(v)) return undefined;
        return v.replace(UUID_RE, (m) => labels.get(m.toLowerCase()) ?? 'U');
      }
      if (Array.isArray(v)) {
        return v
          .map((x) => norm(x, dropView))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      }
      if (v && typeof v === 'object') {
        const o: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
          if (DROP.has(k) || (dropView && VIEW_ONLY_NEW.has(k))) continue;
          const n = norm(x, dropView);
          if (n !== undefined) o[k] = n;
        }
        return o;
      }
      return v;
    };
    const errorOf = (e: unknown): string => {
      if (e && typeof e === 'object' && 'code' in e && typeof e.code === 'string') return e.code;
      if (e && typeof e === 'object' && 'getResponse' in e && typeof e.getResponse === 'function') {
        const r: unknown = e.getResponse();
        if (r && typeof r === 'object' && 'code' in r) return String(r.code);
      }
      return e instanceof Error ? e.name : 'error';
    };

    const results: unknown[] = [];
    for (let i = 0; i < CARTS; i++) {
      const label = `B${i}`;
      const acc = await prisma.account.create({
        data: {
          id: uuid(label),
          email: `${tag}-b${i}@test.local`,
          plane: 'marketplace',
          status: 'active',
          emailVerifiedAt: new Date(),
        },
      });
      const addr = await addresses.create(acc.id, {
        fullName: 'Compare Buyer',
        line1: '1 Test St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
        isDefault: true,
      });
      const points = rand() < 0.35 ? int(5, 40) * 100 : 0;
      if (points > 0) {
        await prisma.$transaction((tx) =>
          adjustPoints(tx, { accountId: acc.id, points, staffAccountId: adminAcc.id, reason: tag }),
        );
      }
      const wallet = rand() < 0.3 ? BigInt(int(1, 6000)) : 0n;
      if (wallet > 0n) {
        await prisma.$transaction((tx) =>
          creditWalletForRefund(tx, acc.id, uuid(`${label}-w`), wallet),
        );
      }
      const count = int(1, 5);
      const chosen = new Set<number>();
      while (chosen.size < count) chosen.add(int(0, offers.length - 1));
      const items = [...chosen].map((n) => {
        const o = offers[n];
        if (!o) throw new Error('no offer');
        return { o, qty: int(1, 4) };
      });
      await prisma.cart.create({
        data: {
          id: uuid(`${label}-cart`),
          accountId: acc.id,
          status: 'active',
          currency: 'USD',
          items: {
            create: items.map(({ o, qty }, k) => ({
              id: uuid(`${label}-ci${k}`),
              offerId: o.offerId,
              variantId: o.variantId,
              sellerId: o.sellerId,
              qty,
              addedPriceMinor: o.price,
              currency: 'USD',
              snapshot: { productTitle: { en: 'Compare item' }, sellerName: 'Compare Shop' },
            })),
          },
        },
      });
      const usedCodes = [...new Set(Array.from({ length: int(0, 2) }, () => pick(codes)))];
      const wantPoints = points > 0 ? int(5, Math.min(points / 100, 15)) * 100 : 0;
      const useWallet = wallet > 0n && rand() < 0.8;
      const cash = rand() < 0.25;

      const steps: unknown[] = [];
      const record = (step: string, value: unknown): void => {
        steps.push({ step, value });
      };
      let orderId: string | null = null;
      let sessionId: string | null = null;
      try {
        const opened = await checkout.createSession(acc.id);
        sessionId = opened.id;
        let view = await checkout.setAddress(acc.id, opened.id, addr.id);
        for (const c of usedCodes) {
          try {
            view = await checkout.applyCoupon(acc.id, opened.id, { code: c });
            record(`code ${c}`, 'ok');
          } catch (e) {
            record(`code ${c}`, errorOf(e));
          }
        }
        if (wantPoints > 0) {
          try {
            view = await checkout.setPoints(acc.id, opened.id, { points: wantPoints });
            record('points', 'ok');
          } catch (e) {
            record('points', errorOf(e));
          }
        }
        if (useWallet) {
          try {
            view = await checkout.setWallet(acc.id, opened.id, { use: true });
            record('wallet', 'ok');
          } catch (e) {
            record('wallet', errorOf(e));
          }
        }
        record('view', norm(view, true));
        await checkout.holdStock(acc.id, opened.id);
        const placed = await checkout.placeOrder(acc.id, opened.id, `idem-${tag}-${i}`, {
          paymentMethodType: cash ? 'cod' : 'card',
          ...(cash ? {} : { paymentMethodRef: 'pm_test' }),
          expectedGrandTotalMinor: view.grandTotalMinor,
        });
        orderId = placed.order.id;
        record('placed', norm(placed, true));
      } catch (e) {
        record('error', errorOf(e));
      }

      const db: Record<string, unknown> = {};
      const refIds: string[] = [];
      if (sessionId) {
        db['checkoutAuthorizations'] = await prisma.checkoutAuthorization.findMany({
          where: { sessionId },
        });
      }
      if (orderId) {
        const subs = await prisma.subOrder.findMany({ where: { orderId } });
        subs.forEach((x) => labels.set(x.id, `${label}-part-${labels.get(x.sellerId) ?? 'U'}`));
        const subIds = subs.map((x) => x.id);
        labels.set(orderId, `${label}-order`);
        refIds.push(orderId, ...subIds);
        db['order'] = await prisma.order.findUnique({ where: { id: orderId } });
        db['subOrders'] = subs;
        db['lines'] = await prisma.orderLine.findMany({ where: { subOrderId: { in: subIds } } });
        const holds = await prisma.paymentAuthorization.findMany({
          where: { subOrderId: { in: subIds } },
        });
        holds.forEach((h) => labels.set(h.id, `${labels.get(h.subOrderId) ?? 'U'}-hold`));
        refIds.push(...holds.map((h) => h.id));
        db['holds'] = holds;
        db['coupons'] = await prisma.couponRedemption.findMany({ where: { orderId } });
        db['tiers'] = await prisma.spendTierUse.findMany({ where: { orderId } });
        db['deals'] = await prisma.bogoDealUse.findMany({ where: { orderId } });
      }
      const pointsRows = await prisma.pointsEntry.findMany({
        where: { accountId: acc.id },
        select: { id: true, kind: true, points: true, remaining: true, subOrderId: true },
      });
      const walletRows = await prisma.walletEntry.findMany({
        where: { buyerAccountId: acc.id },
        select: { id: true, kind: true, amountMinor: true, refType: true, refId: true },
      });
      refIds.push(...pointsRows.map((x) => x.id), ...walletRows.map((x) => x.id));
      db['points'] = pointsRows;
      db['wallet'] = walletRows;
      const journals = await prisma.ledgerJournal.findMany({
        where: { refId: { in: refIds } },
        select: {
          type: true,
          refType: true,
          refId: true,
          entries: {
            select: { debitMinor: true, creditMinor: true, account: { select: { code: true } } },
          },
        },
      });
      db['ledger'] = journals;
      results.push({
        cart: i,
        items: items.map(({ o, qty }) => [labels.get(o.offerId), qty]),
        usedCodes,
        wantPoints,
        useWallet,
        cash,
        steps,
        db: norm(db, false),
      });
    }

    if (!out) throw new Error('no output file');
    writeFileSync(
      out,
      `${JSON.stringify({ seed: SEED, carts: CARTS, sellers: sellerIds.length, results }, null, 1)}\n`,
    );
    await redis.onModuleDestroy();
  }, 1_800_000);
});
