import { basename } from 'node:path';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { DomainEvent } from '@shopnetic/events';
import { Prisma } from '@shopnetic/db';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import {
  MAX_SAVED_REPLIES,
  STAFF_WARNING_KINDS,
  blockBuyerBodySchema,
  isAnonymizedEmail,
  messageListQuerySchema,
  reorderSavedRepliesBodySchema,
  reportMessageBodySchema,
  savedReplyBodySchema,
  savedReplyUpdateBodySchema,
  sellerThreadListQuerySchema,
  sendMessageBodySchema,
  threadListQuerySchema,
  type BlockedBuyerList,
  type MessageListResponse,
  type MessageProductCard,
  type MessageReportResult,
  type MessageView,
  type SavedReplyDto,
  type StartThreadBody,
  type ThreadListItem,
  type ThreadListQuery,
  type ThreadListResponse,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { publicMediaUrl } from '../common/media-url.js';
import { screenUserText } from '../common/text-screening.js';
import { FORMER_CUSTOMER } from '../reviews/author-label.js';
import { throwZodValidation } from '../reviews/validation-helper.js';
import { API_ENV, rateLimitDisabled, type ApiEnv } from '../config/env.js';
import { lineTitle } from '../orders/line-title.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

const shippingNameSchema = z.object({ fullName: z.string().optional() }).passthrough();
const uuidSchema = z.string().uuid();

const MESSAGE_SEND_RATE_LIMIT = 20;
const MESSAGE_SEND_WINDOW_SECONDS = 60;
const ATTEMPTS_FLAG_THRESHOLD = 3;
const DAILY_PRE_SALE_THREAD_LIMIT = 10;
const MESSAGE_BELL_TYPES = {
  buyer: ['buyer.message_new'],
  seller: ['seller.message_new', 'seller.message_unanswered'],
} as const;

const threadInclude = {
  seller: {
    select: {
      id: true,
      accountId: true,
      legalName: true,
      shop: { select: { displayName: true } },
    },
  },
  subOrder: {
    select: {
      id: true,
      order: { select: { orderNumber: true, shippingAddress: true } },
    },
  },
} satisfies Prisma.MessageThreadInclude;

export type ThreadWithMeta = Prisma.MessageThreadGetPayload<{ include: typeof threadInclude }>;

export const messageInclude = {
  attachments: { orderBy: { createdAt: 'asc' } },
  returnRequest: {
    select: {
      id: true,
      returnNumber: true,
      status: true,
      lines: {
        orderBy: { id: 'asc' },
        select: { qty: true, inspection: true, orderLine: { select: { titleSnapshot: true } } },
      },
    },
  },
} satisfies Prisma.MessageInclude;

type MessageWithMeta = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

/** A staff warning is only for the warned side; the other side must not learn of it (MS-T9). */
function visibleTo(side: 'buyer' | 'seller'): Prisma.MessageWhereInput {
  const hidden = side === 'buyer' ? STAFF_WARNING_KINDS.seller : STAFF_WARNING_KINDS.buyer;
  return { OR: [{ systemKind: null }, { systemKind: { not: hidden } }] };
}

@Injectable()
export class MessagingService {
  /** In-memory fallback rate-limit window used when Redis is unavailable in unit/test runs. */
  private readonly fallbackRateWindows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @Optional() private readonly redis?: RedisService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  /** The actor's shop, after checking `seller:messages:reply` for it. Every seller call goes through here. */
  async resolveSellerId(actor: Actor): Promise<string> {
    const sellerId = await this.findSellerId(actor);
    assertCan(actor, Permission.SELLER_MESSAGES_REPLY, { sellerId });
    return sellerId;
  }

  private async findSellerId(actor: Actor): Promise<string> {
    const sellerGrant = actor.grants.find((g) => g.scopeType === 'seller' && g.scopeId);
    if (sellerGrant?.scopeId) {
      return sellerGrant.scopeId;
    }
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true },
    });
    if (!seller) {
      throw AppError.forbidden('FORBIDDEN', 'Seller scope required');
    }
    return seller.id;
  }

  private async hitSendRateLimit(accountId: string): Promise<void> {
    if (this.env && rateLimitDisabled(this.env)) return;

    const key = `rl:msg:send:${accountId}`;
    if (this.redis) {
      try {
        const hit = await this.redis.hitFixedWindow(key, MESSAGE_SEND_WINDOW_SECONDS);
        if (hit.count > MESSAGE_SEND_RATE_LIMIT) {
          throw AppError.rateLimited(hit.resetIn);
        }
        return;
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Fall through to in-memory window if Redis is not connected (e.g. unit/integration without Redis).
      }
    }

    const nowMs = Date.now();
    const existing = this.fallbackRateWindows.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      this.fallbackRateWindows.set(key, {
        count: 1,
        resetAt: nowMs + MESSAGE_SEND_WINDOW_SECONDS * 1000,
      });
      return;
    }
    existing.count += 1;
    if (existing.count > MESSAGE_SEND_RATE_LIMIT) {
      const resetIn = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
      throw AppError.rateLimited(resetIn);
    }
  }

  private extractShippingName(rawAddress: unknown): string {
    const parsed = shippingNameSchema.safeParse(rawAddress);
    const name = parsed.success ? parsed.data.fullName?.trim() : undefined;
    return name && name.length > 0 ? name : 'Customer';
  }

  private formatPreSaleBuyerName(fullName: string | null | undefined): string {
    const trimmed = fullName?.trim();
    if (!trimmed) return 'Customer';
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'Customer';
    if (parts.length === 1) return parts[0]!;
    const first = parts[0]!;
    const lastInitial = parts[parts.length - 1]!.slice(0, 1).toUpperCase();
    return `${first} ${lastInitial}.`;
  }

  async findThread(threadId: string): Promise<ThreadWithMeta | null> {
    return this.prisma.messageThread.findUnique({
      where: { id: threadId },
      include: threadInclude,
    });
  }

  async findThreads(
    args: Omit<Prisma.MessageThreadFindManyArgs, 'include' | 'select' | 'omit'>,
  ): Promise<ThreadWithMeta[]> {
    return this.prisma.messageThread.findMany({ ...args, include: threadInclude });
  }

  /** What a seller and staff see as the buyer's name; "Former customer" after anonymize (MS-P3). */
  async buyerDisplayName(
    thread: Pick<ThreadWithMeta, 'kind' | 'buyerAccountId' | 'subOrder'>,
  ): Promise<string> {
    if (thread.kind === 'pre_sale') return this.getBuyerPreSaleDisplayName(thread.buyerAccountId);
    return (await this.isFormerCustomer(thread.buyerAccountId))
      ? FORMER_CUSTOMER
      : this.extractShippingName(thread.subOrder?.order.shippingAddress);
  }

  private async isFormerCustomer(accountId: string): Promise<boolean> {
    const acct = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    return isAnonymizedEmail(acct?.email);
  }

  private async getBuyerPreSaleDisplayName(accountId: string): Promise<string> {
    if (await this.isFormerCustomer(accountId)) return FORMER_CUSTOMER;
    const addr = await this.prisma.address.findFirst({
      where: { accountId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      select: { fullName: true },
    });
    return this.formatPreSaleBuyerName(addr?.fullName);
  }

  /** The card shows the price of the seller in this conversation, not of the cheapest seller. */
  private async buildProductCard(
    productId: string | null,
    sellerId: string,
  ): Promise<MessageProductCard | null> {
    if (!productId) return null;
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        slug: true,
        titleI18n: true,
        variants: {
          where: { deletedAt: null },
          select: { id: true },
        },
      },
    });
    if (!product) return null;

    const variantIds = product.variants.map((v) => v.id);
    const [media, lowestOffer] = await Promise.all([
      this.prisma.mediaAsset.findFirst({
        where: { ownerType: 'product', ownerId: product.id, status: 'active' },
        orderBy: { position: 'asc' },
        select: { fileKey: true },
      }),
      variantIds.length > 0
        ? this.prisma.offer.findFirst({
            where: { sellerId, variantId: { in: variantIds }, status: 'active', deletedAt: null },
            orderBy: { priceMinor: 'asc' },
            select: { priceMinor: true, currency: true },
          })
        : Promise.resolve(null),
    ]);

    const rawTitle = product.titleI18n;
    const enTitle =
      typeof rawTitle === 'object' &&
      rawTitle !== null &&
      !Array.isArray(rawTitle) &&
      'en' in rawTitle &&
      typeof rawTitle.en === 'string'
        ? rawTitle.en
        : '';
    const title = enTitle || product.slug;

    const lowestPrice = lowestOffer ? Number(lowestOffer.priceMinor) : null;
    const currency = lowestOffer ? lowestOffer.currency : null;

    const imageUrl = media
      ? publicMediaUrl(this.env?.STORAGE_PUBLIC_BASE_URL ?? '', media.fileKey)
      : null;

    return {
      id: product.id,
      slug: product.slug,
      title,
      imageUrl,
      priceMinor: lowestPrice,
      currency,
    };
  }

  private async resolveOriginalSubOrder(subOrderId: string) {
    if (!uuidSchema.safeParse(subOrderId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Parcel not found' });
    }
    let currentId = subOrderId;
    const seen = new Set<string>();
    while (true) {
      if (seen.has(currentId)) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Parcel not found' });
      }
      seen.add(currentId);
      const sub = await this.prisma.subOrder.findUnique({
        where: { id: currentId },
        select: {
          id: true,
          sellerId: true,
          replacementOfReturnId: true,
          order: { select: { accountId: true } },
          replacementOf: { select: { subOrderId: true } },
        },
      });
      if (!sub) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Parcel not found' });
      }
      if (!sub.replacementOfReturnId || !sub.replacementOf?.subOrderId) {
        return sub;
      }
      currentId = sub.replacementOf.subOrderId;
    }
  }

  private async toThreadListItem(
    thread: ThreadWithMeta,
    side: 'buyer' | 'seller',
  ): Promise<ThreadListItem> {
    const lastReadId =
      side === 'buyer' ? thread.buyerLastReadMessageId : thread.sellerLastReadMessageId;

    const [latestMsg, unreadCount, preSaleBlock] = await Promise.all([
      this.prisma.message.findFirst({
        where: { threadId: thread.id, ...visibleTo(side) },
        orderBy: [{ id: 'desc' }],
        select: {
          body: true,
          systemKind: true,
          productId: true,
          _count: { select: { attachments: true } },
        },
      }),
      this.prisma.message.count({
        where: {
          threadId: thread.id,
          senderKind: { not: side },
          ...visibleTo(side),
          ...(lastReadId ? { id: { gt: lastReadId } } : {}),
        },
      }),
      thread.kind === 'pre_sale'
        ? this.prisma.messagingBlock.findUnique({
            where: {
              sellerId_buyerAccountId: {
                sellerId: thread.sellerId,
                buyerAccountId: thread.buyerAccountId,
              },
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    const otherPartyName =
      side === 'buyer'
        ? (thread.seller.shop?.displayName ?? thread.seller.legalName)
        : await this.buyerDisplayName(thread);

    const systemKind = latestMsg?.systemKind ?? null;
    const preview = latestMsg?.body ? latestMsg.body.slice(0, 120) : null;
    const content =
      !latestMsg || preview || systemKind
        ? null
        : latestMsg.productId
          ? 'product'
          : latestMsg._count.attachments > 0
            ? 'attachment'
            : null;

    return {
      id: thread.id,
      kind: thread.kind,
      buyerAccountId: thread.buyerAccountId,
      sellerId: thread.sellerId,
      subOrderId: thread.subOrderId,
      orderNumber: thread.subOrder?.order.orderNumber ?? null,
      otherPartyName,
      product: null,
      lastMessageAt: thread.lastMessageAt ? thread.lastMessageAt.toISOString() : null,
      lastMessagePreview: preview,
      lastMessageSystemKind: systemKind,
      lastMessageContent: content,
      unreadCount,
      buyerMuted: thread.buyerMuted,
      lockedAt: thread.lockedAt ? thread.lockedAt.toISOString() : null,
      // The reason is staff text (it can name the other side); only staff pages show it.
      lockedReason: null,
      ...(thread.kind === 'pre_sale' ? { blockedBySeller: Boolean(preSaleBlock) } : {}),
      otherPartyLastReadMessageId:
        side === 'buyer' ? thread.sellerLastReadMessageId : thread.buyerLastReadMessageId,
      updatedAt: thread.updatedAt.toISOString(),
    };
  }

  private async assertThreadMember(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
  ): Promise<ThreadWithMeta> {
    if (!uuidSchema.safeParse(threadId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
    }
    const thread = await this.prisma.messageThread.findUnique({
      where: { id: threadId },
      include: threadInclude,
    });
    if (!thread) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
    }
    if (side === 'buyer') {
      if (thread.buyerAccountId !== actor.accountId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
      }
    } else {
      const sellerId = await this.resolveSellerId(actor);
      if (thread.sellerId !== sellerId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
      }
    }
    return thread;
  }

  async startThread(
    side: 'buyer' | 'seller',
    actor: Actor,
    body: StartThreadBody,
  ): Promise<ThreadListItem> {
    if ('subOrderId' in body) {
      return this.startOrderThread(side, actor, body.subOrderId);
    }
    if (side === 'seller') {
      throw new AppError('SELLER_CANNOT_START', 403, {
        detail: 'Sellers can only start conversations about an order',
      });
    }
    return this.startPreSaleThread(actor.accountId, body.sellerId, body.productId);
  }

  private async assertNotRestricted(accountId: string, now = new Date()): Promise<void> {
    const active = await this.prisma.messagingRestriction.findFirst({
      where: { accountId, liftedAt: null, OR: [{ until: null }, { until: { gt: now } }] },
      select: { id: true },
    });
    if (active) {
      throw new AppError('MESSAGING_RESTRICTED', 403, {
        detail: "You can't send messages right now",
      });
    }
  }

  async startPreSaleThread(
    buyerAccountId: string,
    sellerId: string,
    productId?: string,
  ): Promise<ThreadListItem> {
    if (!uuidSchema.safeParse(sellerId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Seller not found' });
    }
    if (productId !== undefined && !uuidSchema.safeParse(productId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    }

    const seller = await this.prisma.seller.findFirst({
      where: { id: sellerId, status: 'approved', deletedAt: null },
      select: { id: true },
    });
    if (!seller) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Seller not found' });
    }

    if (productId) {
      const product = await this.prisma.product.findFirst({
        where: { id: productId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!product) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
      }
      const productVariants = await this.prisma.variant.findMany({
        where: { productId, deletedAt: null },
        select: { id: true },
      });
      const variantIds = productVariants.map((v) => v.id);
      const sellerOffer =
        variantIds.length > 0
          ? await this.prisma.offer.findFirst({
              where: {
                sellerId,
                status: 'active',
                deletedAt: null,
                variantId: { in: variantIds },
              },
              select: { id: true },
            })
          : null;
      if (!sellerOffer) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Seller does not offer this product' });
      }
    }

    // MS-D10: blocked buyer cannot start a pre-sale thread with this seller
    const block = await this.prisma.messagingBlock.findUnique({
      where: { sellerId_buyerAccountId: { sellerId, buyerAccountId } },
      select: { id: true },
    });
    if (block) {
      throw new AppError('BLOCKED', 409, { detail: "You can't message this seller" });
    }

    // Starting a conversation puts a card in front of the seller, so it is a message (MS-P9).
    await this.assertNotRestricted(buyerAccountId);

    const thread = await this.prisma.$transaction(async (tx) => {
      // One start at a time per buyer: the daily limit and the one-card rule need a steady count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('messaging_pre_sale_' || ${buyerAccountId}))`;

      let current = await tx.messageThread.findFirst({
        where: { kind: 'pre_sale', buyerAccountId, sellerId },
        include: threadInclude,
      });

      if (!current) {
        const now = new Date();
        const startOfUtcDay = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        const createdToday = await tx.messageThread.count({
          where: { kind: 'pre_sale', buyerAccountId, createdAt: { gte: startOfUtcDay } },
        });
        if (createdToday >= DAILY_PRE_SALE_THREAD_LIMIT) {
          throw new AppError('PRE_SALE_LIMIT', 429, {
            detail: 'Daily limit of 10 new pre-sale conversations reached',
          });
        }
        current = await tx.messageThread.create({
          data: { kind: 'pre_sale', buyerAccountId, sellerId },
          include: threadInclude,
        });
      }

      // A locked conversation can be opened and read, but gets nothing new.
      if (!productId || current.lockedAt) return current;

      const lastCard = await tx.message.findFirst({
        where: { threadId: current.id, productId: { not: null } },
        orderBy: [{ id: 'desc' }],
        select: { productId: true },
      });
      if (lastCard?.productId === productId) return current;

      const cardMsg = await tx.message.create({
        data: {
          threadId: current.id,
          senderKind: 'buyer',
          senderAccountId: buyerAccountId,
          productId,
          body: null,
        },
      });
      return tx.messageThread.update({
        where: { id: current.id },
        data: { lastMessageAt: cardMsg.createdAt, buyerLastReadMessageId: cardMsg.id },
        include: threadInclude,
      });
    });

    return this.toThreadListItem(thread, 'buyer');
  }

  async startOrderThread(
    side: 'buyer' | 'seller',
    actor: Actor,
    subOrderId: string,
  ): Promise<ThreadListItem> {
    const target = await this.resolveOriginalSubOrder(subOrderId);
    if (side === 'buyer') {
      if (target.order.accountId !== actor.accountId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Parcel not found' });
      }
    } else {
      const sellerId = await this.resolveSellerId(actor);
      if (target.sellerId !== sellerId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Parcel not found' });
      }
    }

    const existing = await this.prisma.messageThread.findUnique({
      where: { subOrderId: target.id },
      include: threadInclude,
    });
    if (existing) {
      return this.toThreadListItem(existing, side);
    }

    try {
      const created = await this.prisma.messageThread.create({
        data: {
          kind: 'order',
          buyerAccountId: target.order.accountId,
          sellerId: target.sellerId,
          subOrderId: target.id,
        },
        include: threadInclude,
      });
      return this.toThreadListItem(created, side);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.prisma.messageThread.findUniqueOrThrow({
          where: { subOrderId: target.id },
          include: threadInclude,
        });
        return this.toThreadListItem(raced, side);
      }
      throw err;
    }
  }

  /**
   * One page of conversations, newest first, plus the unread total of the whole inbox. Only the
   * page is read in full: the bell badge asks for this every minute, for inboxes of any size.
   */
  private async listThreads(
    side: 'buyer' | 'seller',
    ownerId: string,
    query: ThreadListQuery,
  ): Promise<ThreadListResponse> {
    const owner =
      side === 'buyer'
        ? Prisma.sql`t.buyer_account_id = ${ownerId}::uuid`
        : Prisma.sql`t.seller_id = ${ownerId}::uuid`;
    const lastRead =
      side === 'buyer'
        ? Prisma.sql`t.buyer_last_read_message_id`
        : Prisma.sql`t.seller_last_read_message_id`;
    const hiddenKind = side === 'buyer' ? STAFF_WARNING_KINDS.seller : STAFF_WARNING_KINDS.buyer;
    const unreadMessages = Prisma.sql`
      FROM messaging.message m
      WHERE m.thread_id = t.id
        AND m.sender_kind::text <> ${side}
        AND (m.system_kind IS NULL OR m.system_kind <> ${hiddenKind})
        AND (${lastRead} IS NULL OR m.id > ${lastRead})`;

    const [total] = await this.prisma.$queryRaw<Array<{ unread: number }>>(
      Prisma.sql`SELECT coalesce(sum((SELECT count(*) ${unreadMessages})), 0)::int AS unread
                 FROM messaging.thread t WHERE ${owner}`,
    );

    const filters: Prisma.Sql[] = [owner];
    if (query.kind) filters.push(Prisma.sql`t.kind::text = ${query.kind}`);
    if (query.unreadOnly) filters.push(Prisma.sql`EXISTS (SELECT 1 ${unreadMessages})`);
    if (query.q) {
      const ids = await this.searchSellerThreadIds(ownerId, query.q);
      if (ids.length === 0) return { items: [], nextCursor: null, totalUnread: total?.unread ?? 0 };
      filters.push(Prisma.sql`t.id = ANY(${ids}::uuid[])`);
    }
    // A conversation without messages has no last message time: it sorts by when it was opened.
    const sortKey = Prisma.sql`(coalesce(t.last_message_at, t.created_at), t.id)`;
    if (query.cursor) {
      filters.push(
        Prisma.sql`${sortKey} < (SELECT coalesce(c.last_message_at, c.created_at), c.id
                                 FROM messaging.thread c WHERE c.id = ${query.cursor}::uuid)`,
      );
    }

    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT t.id FROM messaging.thread t
                 WHERE ${Prisma.join(filters, ' AND ')}
                 ORDER BY coalesce(t.last_message_at, t.created_at) DESC, t.id DESC
                 LIMIT ${query.limit + 1}`,
    );
    const pageIds = rows.slice(0, query.limit).map((r) => r.id);
    const threads = await this.findThreads({ where: { id: { in: pageIds } } });
    const byId = new Map(threads.map((t) => [t.id, t]));
    const items = await Promise.all(
      pageIds.flatMap((id) => {
        const thread = byId.get(id);
        return thread ? [this.toThreadListItem(thread, side)] : [];
      }),
    );

    return {
      items,
      nextCursor: rows.length > query.limit ? (pageIds.at(-1) ?? null) : null,
      totalUnread: total?.unread ?? 0,
    };
  }

  /** Matches the order number or the buyer name exactly as the seller sees it (MS-P5). */
  private async searchSellerThreadIds(sellerId: string, q: string): Promise<string[]> {
    const threads = await this.prisma.messageThread.findMany({
      where: { sellerId },
      select: {
        id: true,
        kind: true,
        buyerAccountId: true,
        subOrder: { select: { order: { select: { orderNumber: true, shippingAddress: true } } } },
      },
    });
    const buyerIds = [...new Set(threads.map((t) => t.buyerAccountId))];
    const [accounts, addresses] = await Promise.all([
      this.prisma.account.findMany({
        where: { id: { in: buyerIds } },
        select: { id: true, email: true },
      }),
      this.prisma.address.findMany({
        where: { accountId: { in: buyerIds }, deletedAt: null },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        select: { accountId: true, fullName: true },
      }),
    ]);
    const former = new Set(accounts.filter((a) => isAnonymizedEmail(a.email)).map((a) => a.id));
    const addressName = new Map<string, string>();
    for (const a of addresses) {
      if (!addressName.has(a.accountId)) addressName.set(a.accountId, a.fullName);
    }

    const needle = q.toLowerCase();
    return threads
      .filter((t) => {
        const name = former.has(t.buyerAccountId)
          ? FORMER_CUSTOMER
          : t.kind === 'pre_sale'
            ? this.formatPreSaleBuyerName(addressName.get(t.buyerAccountId))
            : this.extractShippingName(t.subOrder?.order.shippingAddress);
        return (
          name.toLowerCase().includes(needle) ||
          (t.subOrder?.order.orderNumber.toLowerCase().includes(needle) ?? false)
        );
      })
      .map((t) => t.id);
  }

  async listBuyerThreads(buyerAccountId: string, rawQuery: unknown): Promise<ThreadListResponse> {
    const parsed = threadListQuerySchema.omit({ q: true }).safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid thread query');
    }
    return this.listThreads('buyer', buyerAccountId, parsed.data);
  }

  async listSellerThreads(actor: Actor, rawQuery: unknown): Promise<ThreadListResponse> {
    const sellerId = await this.resolveSellerId(actor);
    const parsed = sellerThreadListQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid thread query');
    }
    const { tab, ...query } = parsed.data;
    return this.listThreads('seller', sellerId, {
      ...query,
      ...(tab === 'orders' ? { kind: 'order' } : tab === 'pre_sale' ? { kind: 'pre_sale' } : {}),
      ...(tab === 'unread' ? { unreadOnly: true } : {}),
    });
  }

  async mapMessageView(msg: MessageWithMeta, sellerId: string): Promise<MessageView> {
    const [attachments, product] = await Promise.all([
      Promise.all(
        msg.attachments.map(async (att) => ({
          id: att.id,
          storageKey: att.storageKey,
          mime: att.mime,
          bytes: att.bytes,
          width: att.width,
          height: att.height,
          originalName: att.originalName,
          viewUrl: await this.storage.createViewUrl(
            att.storageKey,
            300,
            att.mime === 'application/pdf' ? att.originalName : undefined,
          ),
          createdAt: att.createdAt.toISOString(),
        })),
      ),
      this.buildProductCard(msg.productId, sellerId),
    ]);

    return {
      id: msg.id,
      threadId: msg.threadId,
      senderKind: msg.senderKind,
      senderAccountId: msg.senderAccountId,
      body: msg.body,
      product,
      returnRef: msg.returnRequest
        ? {
            id: msg.returnRequest.id,
            returnNumber: msg.returnRequest.returnNumber,
            status: msg.returnRequest.status,
            ...(msg.systemKind?.startsWith('return_inspected')
              ? {
                  items: msg.returnRequest.lines.map((l) => ({
                    title: lineTitle(l.orderLine.titleSnapshot),
                    qty: l.qty,
                    inspection: l.inspection,
                  })),
                }
              : {}),
          }
        : null,
      systemKind: msg.systemKind,
      attachments,
      createdAt: msg.createdAt.toISOString(),
    };
  }

  async listMessages(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    rawQuery: unknown,
  ): Promise<MessageListResponse> {
    const thread = await this.assertThreadMember(side, actor, threadId);
    const parsed = messageListQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid message query');
    }
    const query = parsed.data;

    const rows = await this.prisma.message.findMany({
      where: {
        threadId: thread.id,
        ...visibleTo(side),
        ...(query.cursor ? { id: { lt: query.cursor } } : {}),
      },
      include: messageInclude,
      orderBy: [{ id: 'desc' }],
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1]!.id : null;

    const [items, threadSummary] = await Promise.all([
      Promise.all(pageRows.map((m) => this.mapMessageView(m, thread.sellerId))),
      this.toThreadListItem(thread, side),
      this.refreshThreadMembersCache(thread),
    ]);

    return { items, nextCursor, thread: threadSummary };
  }

  /** Who gets live chat events for the shop: the owner and members who answer messages (SD5). */
  private async shopChatAccounts(
    db: Pick<Prisma.TransactionClient, 'sellerMember'>,
    thread: Pick<ThreadWithMeta, 'sellerId' | 'seller'>,
  ): Promise<string[]> {
    const members = await db.sellerMember.findMany({
      where: {
        sellerId: thread.sellerId,
        removedAt: null,
        permissions: { has: Permission.SELLER_MESSAGES_REPLY },
      },
      select: { accountId: true },
    });
    return [thread.seller.accountId, ...members.map((m) => m.accountId)];
  }

  private async refreshThreadMembersCache(thread: ThreadWithMeta): Promise<void> {
    if (!this.redis) return;
    const key = `messaging:thread:${thread.id}:members`;
    try {
      await this.redis.client.sadd(
        key,
        `buyer:${thread.buyerAccountId}`,
        ...(await this.shopChatAccounts(this.prisma, thread)).map((id) => `seller:${id}`),
      );
      await this.redis.client.expire(key, 3600);
    } catch {
      // Redis optional in unit/test runs; typing degrades silently.
    }
  }

  async createUploadUrl(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    fileName: string,
    contentType: string,
  ): Promise<UploadUrlResponse> {
    await this.assertThreadMember(side, actor, threadId);
    return this.storage.createMessageAttachmentUploadUrl(threadId, fileName, contentType);
  }

  async getAttachmentViewUrl(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    attachmentId: string,
  ): Promise<{ url: string; mime: string; originalName: string }> {
    await this.assertThreadMember(side, actor, threadId);
    if (!uuidSchema.safeParse(attachmentId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Attachment not found' });
    }
    const att = await this.prisma.messageAttachment.findFirst({
      where: { id: attachmentId, message: { threadId } },
    });
    if (!att) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Attachment not found' });
    }
    const url = await this.storage.createViewUrl(
      att.storageKey,
      300,
      att.mime === 'application/pdf' ? att.originalName : undefined,
    );
    return { url, mime: att.mime, originalName: att.originalName };
  }

  /**
   * Shared send pipeline for both buyer and seller (plan/48 MS-T7):
   * 1. membership (404)
   * 2. restriction (403 MESSAGING_RESTRICTED)
   * 3. lock (409 THREAD_LOCKED)
   * 4. block (pre-sale only; 409 BLOCKED)
   * 5. rate limit 20/min per sender (429 RATE_LIMITED)
   * 6. body length & shape (422 VALIDATION_ERROR)
   * 7. screening context 'message' (422 CONTACT_DETAILS_NOT_ALLOWED + blocked_attempt + flag at 3)
   * 8. attachments verified (own thread prefix, exist in storage)
   * 9. atomic transaction: message + attachments + thread.lastMessageAt + reply_stat
   */
  async sendMessage(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    rawBody: unknown,
  ): Promise<MessageView> {
    // 1. Membership (404)
    const thread = await this.assertThreadMember(side, actor, threadId);
    const now = new Date();

    // 2. Restriction (403 MESSAGING_RESTRICTED)
    await this.assertNotRestricted(actor.accountId, now);
    // plan/53 SD5: a limit on the shop's owner also stops its members.
    if (side === 'seller' && thread.seller.accountId !== actor.accountId) {
      await this.assertNotRestricted(thread.seller.accountId, now);
    }

    // 3. Lock (409 THREAD_LOCKED)
    if (thread.lockedAt !== null) {
      throw new AppError('THREAD_LOCKED', 409, {
        detail: 'This conversation is locked',
      });
    }

    // 4. Block (pre-sale only; order threads can never be blocked per MS-D10)
    if (thread.kind === 'pre_sale') {
      const block = await this.prisma.messagingBlock.findUnique({
        where: {
          sellerId_buyerAccountId: {
            sellerId: thread.sellerId,
            buyerAccountId: thread.buyerAccountId,
          },
        },
        select: { id: true },
      });
      if (block) {
        throw new AppError('BLOCKED', 409, { detail: "You can't message this seller" });
      }
    }

    // 5. Rate limit 20 / min per sender (429)
    await this.hitSendRateLimit(actor.accountId);

    // 6. Length & shape (422)
    const parsed = sendMessageBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid message');
    }
    const input = parsed.data;

    // 7. Screening with context 'message' (422 CONTACT_DETAILS_NOT_ALLOWED)
    if (input.body) {
      const screening = screenUserText(input.body, { context: 'message' });
      if (screening.flagged) {
        const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        await this.prisma.$transaction(async (tx) => {
          // One at a time per account, so parallel attempts are all counted and raise one report.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('messaging_attempts_' || ${actor.accountId}))`;
          await tx.messagingBlockedAttempt.create({
            data: {
              accountId: actor.accountId,
              threadId: thread.id,
              reason: screening.reason ?? 'contact_detail',
            },
          });

          const recentCount = await tx.messagingBlockedAttempt.count({
            where: {
              accountId: actor.accountId,
              createdAt: { gte: since24h },
            },
          });

          if (recentCount >= ATTEMPTS_FLAG_THRESHOLD) {
            const openReport = await tx.misinformationReport.findFirst({
              where: {
                targetType: 'message',
                targetId: actor.accountId,
                status: { in: ['pending', 'investigating'] },
              },
              select: { id: true },
            });
            if (!openReport) {
              const report = await tx.misinformationReport.create({
                data: {
                  reporterAccountId: actor.accountId,
                  targetType: 'message',
                  targetId: actor.accountId,
                  reasonCategory: 'scam',
                  evidenceText: 'message_attempts',
                  status: 'pending',
                },
              });
              await this.writeReportSubmitted(tx, report);
            }
          }
        });

        throw new AppError('CONTACT_DETAILS_NOT_ALLOWED', 422, {
          detail: 'Sharing contact details or links is not allowed',
        });
      }
    }

    // 8. Attachments (own uploads under messages/<threadId>/, exist in storage)
    const expectedPrefix = `messages/${thread.id}/`;
    const attachmentMeta: Array<{
      storageKey: string;
      mime: string;
      bytes: number;
      width: number | null;
      height: number | null;
      originalName: string;
    }> = [];

    for (const key of input.attachmentKeys) {
      if (!key.startsWith(expectedPrefix)) {
        throw AppError.validation(
          [{ field: 'attachmentKeys', rule: 'custom', message: 'errors.field.invalid' }],
          'Attachment does not belong to this thread',
        );
      }
      let buf: Buffer;
      try {
        buf = await this.storage.readFileBuffer(key);
      } catch {
        throw AppError.validation(
          [{ field: 'attachmentKeys', rule: 'custom', message: 'errors.field.not_found' }],
          'Uploaded attachment could not be found',
        );
      }
      // The upload handler checked the file already, but only for local storage: with S3 the
      // browser writes to the bucket itself, so the same checks and the re-encode run here.
      const file = await this.storage.finalizeMessageAttachment(key, buf);
      const rawName = basename(key).replace(/^\d+-[0-9a-f]+-/, '') || 'attachment';
      attachmentMeta.push({
        storageKey: key,
        mime: file.mime,
        bytes: file.bytes,
        width: file.width,
        height: file.height,
        originalName: rawName.slice(0, 200),
      });
    }

    // 9. Atomic transaction
    const created = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          threadId: thread.id,
          senderKind: side,
          senderAccountId: actor.accountId,
          body: input.body ?? null,
          ...(attachmentMeta.length > 0
            ? {
                attachments: {
                  create: attachmentMeta.map((a) => ({
                    storageKey: a.storageKey,
                    mime: a.mime,
                    bytes: a.bytes,
                    width: a.width,
                    height: a.height,
                    originalName: a.originalName,
                  })),
                },
              }
            : {}),
        },
        include: messageInclude,
      });

      await tx.messageThread.update({
        where: { id: thread.id },
        data: {
          lastMessageAt: msg.createdAt,
          ...(side === 'buyer'
            ? { buyerLastReadMessageId: msg.id }
            : { sellerLastReadMessageId: msg.id }),
        },
      });

      if (side === 'buyer') {
        const openTurn = await tx.messagingReplyStat.findFirst({
          where: { threadId: thread.id, sellerReplyAt: null },
          select: { id: true },
        });
        if (!openTurn) {
          await tx.messagingReplyStat.create({
            data: {
              threadId: thread.id,
              buyerMessageAt: msg.createdAt,
            },
          });
        }
      } else {
        const openTurn = await tx.messagingReplyStat.findFirst({
          where: { threadId: thread.id, sellerReplyAt: null },
          orderBy: { buyerMessageAt: 'asc' },
          select: { id: true },
        });
        if (openTurn) {
          await tx.messagingReplyStat.update({
            where: { id: openTurn.id },
            data: { sellerReplyAt: msg.createdAt },
          });
        }
      }

      await tx.outbox.create({
        data: {
          aggregateType: 'messaging_thread',
          aggregateId: thread.id,
          eventType: DomainEvent.MESSAGING_MESSAGE_SENT,
          payload: {
            threadId: thread.id,
            messageId: msg.id,
            recipientSide: side === 'buyer' ? 'seller' : 'buyer',
            buyerAccountId: thread.buyerAccountId,
            sellerAccountId: thread.seller.accountId,
            sellerAccountIds: await this.shopChatAccounts(tx, thread),
            sellerId: thread.sellerId,
          },
        },
      });

      return msg;
    });

    await this.refreshThreadMembersCache(thread);
    return this.mapMessageView(created, thread.sellerId);
  }

  async markThreadRead(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    lastReadMessageId?: string,
  ): Promise<{ lastReadMessageId: string | null }> {
    const thread = await this.assertThreadMember(side, actor, threadId);
    await this.refreshThreadMembersCache(thread);

    let targetId = lastReadMessageId;
    if (targetId) {
      const exists = await this.prisma.message.findFirst({
        where: { id: targetId, threadId: thread.id },
        select: { id: true },
      });
      if (!exists) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Message not found in thread' });
      }
    } else {
      const latest = await this.prisma.message.findFirst({
        where: { threadId: thread.id },
        orderBy: [{ id: 'desc' }],
        select: { id: true },
      });
      targetId = latest?.id;
    }

    const currentId =
      side === 'buyer' ? thread.buyerLastReadMessageId : thread.sellerLastReadMessageId;

    if (!targetId) {
      return { lastReadMessageId: currentId };
    }

    // Opening the conversation also clears its bell entries (plan/48 section 6, C1).
    await this.prisma.notification.updateMany({
      where: {
        accountId: actor.accountId,
        readAt: null,
        type: { in: [...MESSAGE_BELL_TYPES[side]] },
        payload: { path: ['threadId'], equals: thread.id },
      },
      data: { readAt: new Date() },
    });

    // Forward-only rule: never move last_read_message_id backwards
    if (currentId && targetId <= currentId) {
      return { lastReadMessageId: currentId };
    }

    const moved = await this.prisma.$transaction(async (tx) => {
      // Compared again in the update: two tabs can read at the same moment.
      const updated =
        side === 'buyer'
          ? await tx.messageThread.updateMany({
              where: {
                id: thread.id,
                OR: [
                  { buyerLastReadMessageId: null },
                  { buyerLastReadMessageId: { lt: targetId } },
                ],
              },
              data: { buyerLastReadMessageId: targetId },
            })
          : await tx.messageThread.updateMany({
              where: {
                id: thread.id,
                OR: [
                  { sellerLastReadMessageId: null },
                  { sellerLastReadMessageId: { lt: targetId } },
                ],
              },
              data: { sellerLastReadMessageId: targetId },
            });
      if (updated.count === 0) return false;

      await tx.outbox.create({
        data: {
          aggregateType: 'messaging_thread',
          aggregateId: thread.id,
          eventType: DomainEvent.MESSAGING_THREAD_READ,
          payload: {
            threadId: thread.id,
            lastReadMessageId: targetId,
            readerSide: side,
            buyerAccountId: thread.buyerAccountId,
            sellerAccountId: thread.seller.accountId,
            sellerAccountIds: await this.shopChatAccounts(tx, thread),
            sellerId: thread.sellerId,
          },
        },
      });
      return true;
    });

    if (!moved) {
      const latest = await this.findThread(thread.id);
      return {
        lastReadMessageId:
          (side === 'buyer' ? latest?.buyerLastReadMessageId : latest?.sellerLastReadMessageId) ??
          targetId,
      };
    }
    return { lastReadMessageId: targetId };
  }

  async toggleBuyerMute(
    buyerAccountId: string,
    threadId: string,
  ): Promise<{ buyerMuted: boolean }> {
    if (!uuidSchema.safeParse(threadId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
    }
    const thread = await this.prisma.messageThread.findUnique({
      where: { id: threadId },
      select: { id: true, buyerAccountId: true, buyerMuted: true },
    });
    if (!thread || thread.buyerAccountId !== buyerAccountId) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Thread not found' });
    }
    const updated = await this.prisma.messageThread.update({
      where: { id: thread.id },
      data: { buyerMuted: !thread.buyerMuted },
      select: { buyerMuted: true },
    });
    return updated;
  }

  // ── Saved replies (seller only, max 20, updated_at guard) ──────────────────

  private toSavedReplyDto(row: {
    id: string;
    sellerId: string;
    text: string;
    position: number;
    createdAt: Date;
    updatedAt: Date;
  }): SavedReplyDto {
    return {
      id: row.id,
      sellerId: row.sellerId,
      text: row.text,
      position: row.position,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listSavedReplies(actor: Actor): Promise<SavedReplyDto[]> {
    const sellerId = await this.resolveSellerId(actor);
    const rows = await this.prisma.messagingSavedReply.findMany({
      where: { sellerId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => this.toSavedReplyDto(r));
  }

  async createSavedReply(actor: Actor, rawBody: unknown): Promise<SavedReplyDto> {
    const sellerId = await this.resolveSellerId(actor);
    const parsed = savedReplyBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid saved reply');
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('messaging_saved_reply_' || ${sellerId}))`;
      const existing = await tx.messagingSavedReply.aggregate({
        where: { sellerId },
        _count: { _all: true },
        _max: { position: true },
      });
      if (existing._count._all >= MAX_SAVED_REPLIES) {
        throw AppError.validation(
          [{ field: 'text', rule: 'too_big', message: 'errors.field.too_big' }],
          `Maximum ${MAX_SAVED_REPLIES} saved replies allowed`,
        );
      }
      // After the last one: a count would repeat a position once something was deleted.
      return tx.messagingSavedReply.create({
        data: {
          sellerId,
          text: parsed.data.text,
          position: (existing._max.position ?? -1) + 1,
        },
      });
    });
    return this.toSavedReplyDto(created);
  }

  async updateSavedReply(actor: Actor, id: string, rawBody: unknown): Promise<SavedReplyDto> {
    const sellerId = await this.resolveSellerId(actor);
    if (!uuidSchema.safeParse(id).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Saved reply not found' });
    }
    const parsed = savedReplyUpdateBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid saved reply update');
    }

    const existing = await this.prisma.messagingSavedReply.findUnique({ where: { id } });
    if (!existing || existing.sellerId !== sellerId) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Saved reply not found' });
    }
    if (existing.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Saved reply was modified concurrently');
    }

    const updated = await this.prisma.messagingSavedReply.update({
      where: { id },
      data: { text: parsed.data.text },
    });
    return this.toSavedReplyDto(updated);
  }

  async deleteSavedReply(actor: Actor, id: string): Promise<{ deleted: true }> {
    const sellerId = await this.resolveSellerId(actor);
    if (!uuidSchema.safeParse(id).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Saved reply not found' });
    }
    const existing = await this.prisma.messagingSavedReply.findUnique({ where: { id } });
    if (!existing || existing.sellerId !== sellerId) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Saved reply not found' });
    }
    await this.prisma.messagingSavedReply.delete({ where: { id } });
    return { deleted: true };
  }

  async reorderSavedReplies(actor: Actor, rawBody: unknown): Promise<SavedReplyDto[]> {
    const sellerId = await this.resolveSellerId(actor);
    const parsed = reorderSavedRepliesBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid reorder payload');
    }

    const existing = await this.prisma.messagingSavedReply.findMany({
      where: { sellerId },
      select: { id: true },
    });
    const ownedIds = new Set(existing.map((r) => r.id));
    for (const id of parsed.data.orderedIds) {
      if (!ownedIds.has(id)) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Saved reply not found' });
      }
    }

    await this.prisma.$transaction(
      parsed.data.orderedIds.map((id, idx) =>
        this.prisma.messagingSavedReply.update({
          where: { id },
          data: { position: idx },
        }),
      ),
    );
    return this.listSavedReplies(actor);
  }

  // ── Pre-sale blocks (seller only, MS-D10) ────────────────────────────────

  async listBlocks(actor: Actor): Promise<BlockedBuyerList> {
    const sellerId = await this.resolveSellerId(actor);
    const rows = await this.prisma.messagingBlock.findMany({
      where: { sellerId },
      orderBy: { createdAt: 'desc' },
    });
    const items = await Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        buyerAccountId: r.buyerAccountId,
        buyerName: await this.getBuyerPreSaleDisplayName(r.buyerAccountId),
        createdAt: r.createdAt.toISOString(),
      })),
    );
    return { items };
  }

  async blockBuyer(actor: Actor, rawBody: unknown): Promise<{ blocked: true }> {
    const sellerId = await this.resolveSellerId(actor);
    const parsed = blockBuyerBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid block payload');
    }
    const { buyerAccountId } = parsed.data;
    const preSaleThread = await this.prisma.messageThread.findFirst({
      where: { kind: 'pre_sale', sellerId, buyerAccountId },
      select: { id: true },
    });
    if (!preSaleThread) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Pre-sale thread not found for buyer' });
    }
    await this.prisma.messagingBlock.upsert({
      where: { sellerId_buyerAccountId: { sellerId, buyerAccountId } },
      create: {
        sellerId,
        buyerAccountId,
        createdBy: actor.accountId,
      },
      update: {},
    });
    return { blocked: true };
  }

  async unblockBuyer(actor: Actor, buyerAccountId: string): Promise<{ blocked: false }> {
    const sellerId = await this.resolveSellerId(actor);
    if (!uuidSchema.safeParse(buyerAccountId).success) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Buyer not found' });
    }
    await this.prisma.messagingBlock.deleteMany({
      where: { sellerId, buyerAccountId },
    });
    return { blocked: false };
  }

  /** Tells staff pages that the reports queue has something new. */
  private async writeReportSubmitted(
    tx: Prisma.TransactionClient,
    report: { id: string; targetType: string; targetId: string; reasonCategory: string },
  ): Promise<void> {
    await tx.reviewOutbox.create({
      data: {
        aggregateType: 'misinformation_report',
        aggregateId: report.id,
        eventType: DomainEvent.REPORT_SUBMITTED,
        payload: {
          reportId: report.id,
          targetType: report.targetType,
          targetId: report.targetId,
          reasonCategory: report.reasonCategory,
        },
      },
    });
  }

  // ── Reports (MS-T10) ─────────────────────────────────────────────────────

  async reportMessage(
    side: 'buyer' | 'seller',
    actor: Actor,
    threadId: string,
    rawBody: unknown,
  ): Promise<MessageReportResult> {
    const thread = await this.assertThreadMember(side, actor, threadId);
    const parsed = reportMessageBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid report payload');
    }
    const { messageId, reasonCategory, evidenceText } = parsed.data;

    const msg = await this.prisma.message.findFirst({
      where: { id: messageId, threadId: thread.id },
      select: { id: true, senderKind: true },
    });
    if (!msg) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Message not found' });
    }
    if (msg.senderKind === 'system' || msg.senderKind === side) {
      throw AppError.validation(
        [{ field: 'messageId', rule: 'custom', message: 'errors.field.invalid' }],
        'Only messages received from the other party can be reported',
      );
    }

    const report = await this.prisma.$transaction(async (tx) => {
      // Reporting the same message again gives back the open report, also on a double click.
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "messaging"."message" WHERE "id" = ${msg.id}::uuid FOR UPDATE`,
      );
      const open = await tx.misinformationReport.findFirst({
        where: {
          reporterAccountId: actor.accountId,
          targetType: 'message',
          targetId: msg.id,
          status: { in: ['pending', 'investigating'] },
        },
      });
      if (open) return open;
      const created = await tx.misinformationReport.create({
        data: {
          reporterAccountId: actor.accountId,
          targetType: 'message',
          targetId: msg.id,
          reasonCategory,
          evidenceText: evidenceText ?? '',
          evidenceKeys: [],
          status: 'pending',
        },
      });
      await this.writeReportSubmitted(tx, created);
      return created;
    });

    return {
      id: report.id,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
    };
  }
}
