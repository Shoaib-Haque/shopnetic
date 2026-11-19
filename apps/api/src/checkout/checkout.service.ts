import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  addressViewSchema,
  type AddressView,
  type CheckoutLineView,
  type CheckoutSessionView,
  type HoldResponse,
  type PlaceOrderInput,
  type SellerCheckoutGroup,
  type OrderDetailView,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { ShippingPolicyService } from '../shipping/shipping-policy.service.js';
import { TaxService } from '../tax/tax.service.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../payment/payment-provider.interface.js';
import { generateOrderNumber } from '../orders/order-number.js';
import { toAddressView } from '../identity/address.service.js';
import type { CheckoutLine, CheckoutSession, Prisma } from '@shopnetic/db';

export function toCheckoutSessionView(
  session: CheckoutSession & { lines: CheckoutLine[] },
  address: AddressView | null = null,
): CheckoutSessionView {
  // Group lines by seller
  const sellerMap = new Map<string, { sellerName: string; lines: CheckoutLineView[] }>();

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
      lineTotalMinor: Number(line.unitPriceMinor) * line.qty,
      title,
      mediaKey: line.mediaKey,
      sellerName: line.sellerNameSnapshot,
    };

    let group = sellerMap.get(line.sellerId);
    if (!group) {
      group = { sellerName: line.sellerNameSnapshot, lines: [] };
      sellerMap.set(line.sellerId, group);
    }
    group.lines.push(lv);

    return lv;
  });

  const groups: SellerCheckoutGroup[] = Array.from(sellerMap.entries()).map(([sellerId, group]) => {
    const itemsSubtotalMinor = group.lines.reduce((acc, l) => acc + l.lineTotalMinor, 0);
    // Rough allocation or proportional if session totals are distributed
    return {
      sellerId,
      sellerName: group.sellerName,
      itemsSubtotalMinor,
      shippingMinor: 0, // Computed in detail when address is set
      taxMinor: 0,
      totalMinor: itemsSubtotalMinor,
      handlingDays: 1,
      lines: group.lines,
    };
  });

  return {
    id: session.id,
    status: session.status,
    currency: 'USD',
    addressId: session.addressId,
    address: address ?? (session.addressSnapshot as AddressView | null),
    itemsSubtotalMinor: Number(session.itemsSubtotalMinor),
    shippingTotalMinor: Number(session.shippingTotalMinor),
    taxTotalMinor: Number(session.taxTotalMinor),
    grandTotalMinor: Number(session.grandTotalMinor),
    holdExpiresAt: session.holdExpiresAt?.toISOString() ?? null,
    expiresAt: session.expiresAt.toISOString(),
    orderId: session.orderId,
    groups,
    lines: lineViews,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shippingService: ShippingPolicyService,
    private readonly taxService: TaxService,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    private readonly audit: AuditService,
  ) {}

  async createSession(accountId: string): Promise<CheckoutSessionView> {
    const cart = await this.prisma.cart.findFirst({
      where: { accountId, status: 'active' },
      include: {
        items: {
          include: {
            alerts: true,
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
      select: { id: true, productId: true },
    });
    const variantProductMap = new Map(variants.map((v) => [v.id, v.productId]));

    // Check for an existing open, unexpired session for the account
    const existingSession = await this.prisma.checkoutSession.findFirst({
      where: {
        accountId,
        status: 'open',
        expiresAt: { gt: new Date() },
      },
      include: { lines: true },
    });

    if (existingSession) {
      // Compare lines and quantities
      const existingKey = existingSession.lines
        .map((l) => `${l.offerId}:${l.qty}:${l.unitPriceMinor}`)
        .sort()
        .join('|');
      const currentKey = cart.items
        .map((i) => `${i.offerId}:${i.qty}:${i.addedPriceMinor}`)
        .sort()
        .join('|');

      if (existingKey === currentKey) {
        // Reuse session
        return toCheckoutSessionView(existingSession);
      }

      // Abandon old session and release any holds
      await this.abandonSessionInternal(existingSession.id);
    }

    // Create a new session
    const itemsSubtotalMinor = cart.items.reduce(
      (acc, item) => acc + item.addedPriceMinor * BigInt(item.qty),
      0n,
    );

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 60 minutes

    const session = await this.prisma.$transaction(async (tx) => {
      const created = await tx.checkoutSession.create({
        data: {
          accountId,
          status: 'open',
          currency: 'USD',
          itemsSubtotalMinor,
          shippingTotalMinor: 0n,
          taxTotalMinor: 0n,
          grandTotalMinor: itemsSubtotalMinor,
          expiresAt,
        },
      });

      for (const item of cart.items) {
        const snap = item.snapshot as Record<string, unknown>;
        const titleSnapshot = snap.productTitle ?? { en: 'Product' };
        const mediaKey = (snap.mediaStorageKey as string) ?? null;
        const sellerNameSnapshot = (snap.sellerName as string) ?? 'Seller';
        const productId = variantProductMap.get(item.variantId) ?? item.variantId;

        await tx.checkoutLine.create({
          data: {
            sessionId: created.id,
            cartItemId: item.id,
            offerId: item.offerId,
            sellerId: item.sellerId,
            variantId: item.variantId,
            productId,
            qty: item.qty,
            unitPriceMinor: item.addedPriceMinor,
            titleSnapshot: titleSnapshot as object,
            mediaKey,
            sellerNameSnapshot,
          },
        });
      }

      return tx.checkoutSession.findUniqueOrThrow({
        where: { id: created.id },
        include: { lines: true },
      });
    });

    return toCheckoutSessionView(session);
  }

  async getSession(accountId: string, sessionId: string): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId },
      include: { lines: true },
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

    return toCheckoutSessionView(session, addressView);
  }

  async setAddress(
    accountId: string,
    sessionId: string,
    addressId: string,
  ): Promise<CheckoutSessionView> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: true },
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

    // Group lines by seller to compute shipping and tax
    const sellerSubtotals = new Map<string, bigint>();
    for (const line of session.lines) {
      const current = sellerSubtotals.get(line.sellerId) ?? 0n;
      sellerSubtotals.set(line.sellerId, current + line.unitPriceMinor * BigInt(line.qty));
    }

    let shippingTotalMinor = 0n;
    const subOrderQuotes: { itemsMinor: bigint; shippingMinor: bigint }[] = [];

    for (const [sellerId, itemsMinor] of sellerSubtotals.entries()) {
      const shipQuote = await this.shippingService.calculateShipping(sellerId, itemsMinor);
      shippingTotalMinor += shipQuote.shippingMinor;
      subOrderQuotes.push({
        itemsMinor,
        shippingMinor: shipQuote.shippingMinor,
      });
    }

    const taxQuotes = this.taxService.quote({
      address: addressView,
      subOrders: subOrderQuotes,
    });
    const taxTotalMinor = taxQuotes.reduce((acc, t) => acc + t, 0n);

    const itemsSubtotalMinor = Array.from(sellerSubtotals.values()).reduce((acc, s) => acc + s, 0n);
    const grandTotalMinor = itemsSubtotalMinor + shippingTotalMinor + taxTotalMinor;

    const updated = await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: {
        addressId,
        addressSnapshot: addressView as Prisma.InputJsonObject,
        itemsSubtotalMinor,
        shippingTotalMinor,
        taxTotalMinor,
        grandTotalMinor,
      },
      include: { lines: true },
    });

    return toCheckoutSessionView(updated, addressView);
  }

  async holdStock(accountId: string, sessionId: string): Promise<HoldResponse> {
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: true },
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

    const holdTtlMinutes = Number(process.env.CHECKOUT_HOLD_TTL_MINUTES ?? '15');
    const expiresAt = new Date(Date.now() + holdTtlMinutes * 60 * 1000);

    const reservationsMade: { stockId: string; qty: number }[] = [];
    const shortLines: { offerId: string; available: number }[] = [];

    // Attempt atomic holds per line
    for (const line of session.lines) {
      const stocks = await this.prisma.stock.findMany({
        where: { offerId: line.offerId },
        include: { warehouse: true },
      });

      // Sort: default warehouse first, then by createdAt ASC
      stocks.sort((a, b) => {
        if (a.warehouse.isDefault && !b.warehouse.isDefault) return -1;
        if (!a.warehouse.isDefault && b.warehouse.isDefault) return 1;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });

      let remaining = line.qty;
      let availableTotal = 0;

      for (const stock of stocks) {
        const available = Math.max(0, stock.onHand - stock.reserved);
        availableTotal += available;

        if (remaining > 0 && available > 0) {
          const allocate = Math.min(remaining, available);

          // Atomic CAS update on stock
          const count = await this.prisma.$executeRaw`
            UPDATE "inventory"."stock"
            SET "reserved" = "reserved" + ${allocate}
            WHERE "id" = ${stock.id}::uuid AND ("on_hand" - "reserved") >= ${allocate}
          `;

          if (count === 1) {
            remaining -= allocate;
            reservationsMade.push({ stockId: stock.id, qty: allocate });
          }
        }
      }

      if (remaining > 0) {
        shortLines.push({
          offerId: line.offerId,
          available: availableTotal,
        });
      }
    }

    if (shortLines.length > 0) {
      // Rollback allocations taken during this attempt
      for (const res of reservationsMade) {
        await this.prisma.$executeRaw`
          UPDATE "inventory"."stock"
          SET "reserved" = GREATEST(0, "reserved" - ${res.qty})
          WHERE "id" = ${res.stockId}::uuid
        `;
      }

      throw new AppError('STOCK_UNAVAILABLE', 409, {
        detail: 'Some items in the cart are no longer available in the requested quantity',
        extra: { lines: shortLines },
      });
    }

    // Persist reservations in inventory.stock_reservation
    await this.prisma.$transaction(async (tx) => {
      // First release any older held reservations for this session if any
      const oldHeld = await tx.stockReservation.findMany({
        where: { sessionId, status: 'held' },
      });
      for (const o of oldHeld) {
        await tx.$executeRaw`
          UPDATE "inventory"."stock"
          SET "reserved" = GREATEST(0, "reserved" - ${o.qty})
          WHERE "id" = ${o.stockId}::uuid
        `;
      }
      if (oldHeld.length > 0) {
        await tx.stockReservation.deleteMany({
          where: { sessionId, status: 'held' },
        });
      }

      for (const res of reservationsMade) {
        const stock = await tx.stock.findUniqueOrThrow({
          where: { id: res.stockId },
        });

        await tx.stockReservation.create({
          data: {
            sessionId,
            stockId: res.stockId,
            offerId: stock.offerId,
            qty: res.qty,
            status: 'held',
            expiresAt,
          },
        });
      }

      await tx.checkoutSession.update({
        where: { id: sessionId },
        data: { holdExpiresAt: expiresAt },
      });
    });

    return { holdExpiresAt: expiresAt.toISOString() };
  }

  async placeOrder(
    accountId: string,
    sessionId: string,
    idempotencyKey: string,
    input: PlaceOrderInput,
    meta?: { ip?: string; correlationId?: string },
  ): Promise<OrderDetailView> {
    // 1) Replay check: if order exists with this idempotency key
    const existingOrder = await this.prisma.order.findUnique({
      where: { idempotencyKey },
      include: {
        subOrders: {
          include: { lines: true },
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
      return this.toOrderDetailView(existingOrder);
    }

    // Find session
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: true },
    });

    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }

    if (!session.addressSnapshot || !session.addressId) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Shipping address is required before placing order',
      });
    }

    // 2) Hold check: missing or expired hold → 409 HOLD_EXPIRED
    if (!session.holdExpiresAt || session.holdExpiresAt <= new Date()) {
      throw new AppError('HOLD_EXPIRED', 409, {
        detail: 'Stock hold has expired. Please hold again.',
      });
    }

    // 3) Re-price the lines and recompute shipping/tax
    const offerIds = session.lines.map((l) => l.offerId);
    const liveOffers = await this.prisma.offer.findMany({
      where: { id: { in: offerIds } },
    });
    const offerPriceMap = new Map(liveOffers.map((o) => [o.id, o.priceMinor]));

    let freshItemsSubtotal = 0n;
    const sellerSubtotals = new Map<string, bigint>();
    const sellerLines = new Map<string, (typeof session.lines)[number][]>();

    for (const line of session.lines) {
      const livePrice = offerPriceMap.get(line.offerId) ?? line.unitPriceMinor;
      const lineTotal = livePrice * BigInt(line.qty);
      freshItemsSubtotal += lineTotal;

      const currentSellerTotal = sellerSubtotals.get(line.sellerId) ?? 0n;
      sellerSubtotals.set(line.sellerId, currentSellerTotal + lineTotal);

      let groupLines = sellerLines.get(line.sellerId);
      if (!groupLines) {
        groupLines = [];
        sellerLines.set(line.sellerId, groupLines);
      }
      groupLines.push({ ...line, unitPriceMinor: livePrice });
    }

    const addressView = addressViewSchema.parse(session.addressSnapshot);

    let freshShippingTotal = 0n;
    const subOrderBreakdowns: {
      sellerId: string;
      sellerName: string;
      itemsMinor: bigint;
      shippingMinor: bigint;
      taxMinor: bigint;
      totalMinor: bigint;
      handlingDays: number;
      lines: (typeof session.lines)[number][];
    }[] = [];

    const subOrderTaxInputs: { itemsMinor: bigint; shippingMinor: bigint }[] = [];

    for (const [sellerId, itemsMinor] of sellerSubtotals.entries()) {
      const shipQuote = await this.shippingService.calculateShipping(sellerId, itemsMinor);
      freshShippingTotal += shipQuote.shippingMinor;
      subOrderTaxInputs.push({
        itemsMinor,
        shippingMinor: shipQuote.shippingMinor,
      });

      const lines = sellerLines.get(sellerId) ?? [];
      const sellerName = lines[0]?.sellerNameSnapshot ?? 'Seller';

      subOrderBreakdowns.push({
        sellerId,
        sellerName,
        itemsMinor,
        shippingMinor: shipQuote.shippingMinor,
        taxMinor: 0n, // set next
        totalMinor: 0n,
        handlingDays: 1,
        lines,
      });
    }

    const taxQuotes = this.taxService.quote({
      address: addressView,
      subOrders: subOrderTaxInputs,
    });

    let freshTaxTotal = 0n;
    for (let i = 0; i < subOrderBreakdowns.length; i++) {
      const tax = taxQuotes[i] ?? 0n;
      const b = subOrderBreakdowns[i]!;
      b.taxMinor = tax;
      b.totalMinor = b.itemsMinor + b.shippingMinor + tax;
      freshTaxTotal += tax;
    }

    const freshGrandTotal = freshItemsSubtotal + freshShippingTotal + freshTaxTotal;

    if (freshGrandTotal !== BigInt(input.expectedGrandTotalMinor)) {
      // Grand total changed! Update session and throw 409 TOTAL_CHANGED
      const updatedSession = await this.prisma.checkoutSession.update({
        where: { id: sessionId },
        data: {
          itemsSubtotalMinor: freshItemsSubtotal,
          shippingTotalMinor: freshShippingTotal,
          taxTotalMinor: freshTaxTotal,
          grandTotalMinor: freshGrandTotal,
        },
        include: { lines: true },
      });

      throw new AppError('TOTAL_CHANGED', 409, {
        detail: 'Order total has changed. Please review before placing.',
        extra: { session: toCheckoutSessionView(updatedSession, addressView) },
      });
    }

    // 4) Authorize each sub-order via PaymentProvider
    const authorizations: {
      subOrderId: string;
      sellerId: string;
      providerRef: string;
      amountMinor: bigint;
      authExpiresAt: Date;
    }[] = [];

    for (const subOrder of subOrderBreakdowns) {
      const tempSubOrderId = `sub_${subOrder.sellerId}`;
      const authRes = await this.paymentProvider.authorize({
        subOrderId: tempSubOrderId,
        amountMinor: subOrder.totalMinor,
        currency: 'USD',
        paymentMethodRef: input.paymentMethodRef,
        idempotencyKey: `${idempotencyKey}:${subOrder.sellerId}`,
      });

      if (authRes.status === 'declined') {
        // Void any successful authorizations so far
        for (const auth of authorizations) {
          await this.paymentProvider.void(auth.providerRef);
        }

        // Release holds
        await this.releaseHoldsInternal(sessionId);

        // Keep session open, throw 402 PAYMENT_DECLINED
        throw new AppError('PAYMENT_DECLINED', 402, {
          detail: 'Payment authorization declined',
          extra: { declineCode: authRes.declineCode },
        });
      }

      authorizations.push({
        subOrderId: tempSubOrderId,
        sellerId: subOrder.sellerId,
        providerRef: authRes.providerRef,
        amountMinor: subOrder.totalMinor,
        authExpiresAt: authRes.authExpiresAt,
      });
    }

    // 5) Execute atomic placement transaction
    const orderNumber = generateOrderNumber();

    try {
      const order = await this.prisma.$transaction(async (tx) => {
        // Create Order
        const newOrder = await tx.order.create({
          data: {
            orderNumber,
            accountId,
            checkoutSessionId: sessionId,
            idempotencyKey,
            status: 'placed',
            currency: 'USD',
            itemsSubtotalMinor: freshItemsSubtotal,
            shippingTotalMinor: freshShippingTotal,
            taxTotalMinor: freshTaxTotal,
            grandTotalMinor: freshGrandTotal,
            shippingAddress: addressView as Prisma.InputJsonObject,
            placedAt: new Date(),
          },
        });

        // Create SubOrders, Lines, and Authorizations
        for (const b of subOrderBreakdowns) {
          const subOrder = await tx.subOrder.create({
            data: {
              orderId: newOrder.id,
              sellerId: b.sellerId,
              sellerNameSnapshot: b.sellerName,
              status: 'pending',
              itemsSubtotalMinor: b.itemsMinor,
              shippingMinor: b.shippingMinor,
              taxMinor: b.taxMinor,
              totalMinor: b.totalMinor,
              handlingDays: b.handlingDays,
            },
          });

          for (const line of b.lines) {
            const lineTotal = line.unitPriceMinor * BigInt(line.qty);
            const lineTax = b.itemsMinor > 0n ? (lineTotal * b.taxMinor) / b.itemsMinor : 0n;

            await tx.orderLine.create({
              data: {
                subOrderId: subOrder.id,
                offerId: line.offerId,
                variantId: line.variantId,
                productId: line.productId,
                titleSnapshot: line.titleSnapshot as object,
                mediaKey: line.mediaKey,
                qty: line.qty,
                unitPriceMinor: line.unitPriceMinor,
                lineTotalMinor: lineTotal,
                taxMinor: lineTax,
              },
            });
          }

          const authInfo = authorizations.find((a) => a.sellerId === b.sellerId);
          if (authInfo) {
            await tx.paymentAuthorization.create({
              data: {
                subOrderId: subOrder.id,
                provider: 'fake',
                providerRef: authInfo.providerRef,
                amountMinor: authInfo.amountMinor,
                currency: 'USD',
                status: 'authorized',
                authorizedAt: new Date(),
                authExpiresAt: authInfo.authExpiresAt,
              },
            });
          }
        }

        // Commit stock reservations: held -> committed, stock on_hand -= q, reserved -= q
        const reservations = await tx.stockReservation.findMany({
          where: { sessionId, status: 'held' },
        });

        for (const r of reservations) {
          await tx.stockReservation.update({
            where: { id: r.id },
            data: { status: 'committed' },
          });

          await tx.$executeRaw`
            UPDATE "inventory"."stock"
            SET "on_hand" = "on_hand" - ${r.qty},
                "reserved" = GREATEST(0, "reserved" - ${r.qty})
            WHERE "id" = ${r.stockId}::uuid
          `;
        }

        // Update session: status placed, orderId
        await tx.checkoutSession.update({
          where: { id: sessionId },
          data: {
            status: 'placed',
            orderId: newOrder.id,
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
            payload: {
              orderNumber: newOrder.orderNumber,
              grandTotalMinor: Number(newOrder.grandTotalMinor),
              subOrdersCount: subOrderBreakdowns.length,
            },
          },
        });

        // Write to orders.outbox
        const buyerAccount = await tx.account.findUnique({
          where: { id: accountId },
          select: { email: true },
        });

        await tx.orderOutbox.create({
          data: {
            aggregateType: 'order',
            aggregateId: newOrder.id,
            eventType: 'order.placed',
            payload: {
              orderId: newOrder.id,
              orderNumber: newOrder.orderNumber,
              accountId,
              email: buyerAccount?.email ?? 'buyer@shopnetic.test',
              itemsSubtotalMinor: Number(newOrder.itemsSubtotalMinor),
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
            },
          },
        });

        return tx.order.findUniqueOrThrow({
          where: { id: newOrder.id },
          include: {
            subOrders: {
              include: { lines: true },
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
        },
        ...(meta?.ip ? { ip: meta.ip } : {}),
        ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
      });

      return this.toOrderDetailView(order);
    } catch (err) {
      this.logger.error(`Failed to place order tx: ${err}`);

      // Void payment authorizations on failure
      for (const auth of authorizations) {
        await this.paymentProvider.void(auth.providerRef);
      }

      // Release holds
      await this.releaseHoldsInternal(sessionId);

      throw err;
    }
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
    const held = await this.prisma.stockReservation.findMany({
      where: { sessionId, status: 'held' },
    });

    for (const r of held) {
      await this.prisma.$executeRaw`
        UPDATE "inventory"."stock"
        SET "reserved" = GREATEST(0, "reserved" - ${r.qty})
        WHERE "id" = ${r.stockId}::uuid
      `;
    }

    if (held.length > 0) {
      await this.prisma.stockReservation.updateMany({
        where: { sessionId, status: 'held' },
        data: { status: 'released' },
      });
    }

    await this.prisma.checkoutSession.update({
      where: { id: sessionId },
      data: { holdExpiresAt: null },
    });
  }

  private toOrderDetailView(order: {
    id: string;
    orderNumber: string;
    status: 'placed';
    currency: string;
    itemsSubtotalMinor: bigint;
    shippingTotalMinor: bigint;
    taxTotalMinor: bigint;
    grandTotalMinor: bigint;
    shippingAddress: unknown;
    placedAt: Date;
    subOrders: {
      id: string;
      sellerId: string;
      sellerNameSnapshot: string;
      status: 'pending';
      itemsSubtotalMinor: bigint;
      shippingMinor: bigint;
      taxMinor: bigint;
      totalMinor: bigint;
      handlingDays: number;
      lines: {
        id: string;
        offerId: string;
        variantId: string;
        productId: string;
        titleSnapshot: unknown;
        mediaKey: string | null;
        qty: number;
        unitPriceMinor: bigint;
        lineTotalMinor: bigint;
        taxMinor: bigint;
      }[];
    }[];
    events: {
      id: string;
      subOrderId: string | null;
      type: string;
      payload: unknown;
      createdAt: Date;
    }[];
  }): OrderDetailView {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      currency: 'USD',
      itemsSubtotalMinor: Number(order.itemsSubtotalMinor),
      shippingTotalMinor: Number(order.shippingTotalMinor),
      taxTotalMinor: Number(order.taxTotalMinor),
      grandTotalMinor: Number(order.grandTotalMinor),
      shippingAddress: order.shippingAddress as AddressView,
      placedAt: order.placedAt.toISOString(),
      subOrders: order.subOrders.map((s) => ({
        id: s.id,
        sellerId: s.sellerId,
        sellerName: s.sellerNameSnapshot,
        status: s.status,
        itemsSubtotalMinor: Number(s.itemsSubtotalMinor),
        shippingMinor: Number(s.shippingMinor),
        taxMinor: Number(s.taxMinor),
        totalMinor: Number(s.totalMinor),
        handlingDays: s.handlingDays,
        lines: s.lines.map((l) => {
          const t = l.titleSnapshot as Record<string, unknown> | null;
          const title =
            typeof t === 'string' ? t : typeof t?.en === 'string' ? (t.en as string) : 'Product';
          return {
            id: l.id,
            offerId: l.offerId,
            variantId: l.variantId,
            productId: l.productId,
            title,
            mediaKey: l.mediaKey,
            qty: l.qty,
            unitPriceMinor: Number(l.unitPriceMinor),
            lineTotalMinor: Number(l.lineTotalMinor),
            taxMinor: Number(l.taxMinor),
          };
        }),
      })),
      events: order.events.map((e) => ({
        id: e.id,
        subOrderId: e.subOrderId,
        type: e.type,
        payload: e.payload as Record<string, unknown>,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }
}
