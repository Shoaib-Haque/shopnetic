import { z } from 'zod';

/**
 * Buyer↔seller messaging contracts (plan/48-messaging.md, MS0).
 */

export const MESSAGE_BODY_MAX = 2000;
export const MESSAGE_MAX_ATTACHMENTS = 5;
export const MESSAGE_ATTACHMENT_MAX_BYTES_CONTRACT = 10 * 1024 * 1024;
export const SAVED_REPLY_TEXT_MAX = 500;
export const MAX_SAVED_REPLIES = 20;
export const RESTRICTION_REASON_MIN = 5;
export const RESTRICTION_REASON_MAX = 500;

export const threadKindSchema = z.enum(['pre_sale', 'order']);
export type ThreadKind = z.infer<typeof threadKindSchema>;

export const messageSenderKindSchema = z.enum(['buyer', 'seller', 'system']);
export type MessageSenderKind = z.infer<typeof messageSenderKindSchema>;

export const sellerReplyBucketSchema = z.enum([
  'within_1h',
  'within_few_hours',
  'within_day',
  'over_day',
]);
export type SellerReplyBucket = z.infer<typeof sellerReplyBucketSchema>;

export const messageAttachmentViewSchema = z.object({
  id: z.string().uuid(),
  storageKey: z.string(),
  mime: z.string(),
  bytes: z.number().int().min(0),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  originalName: z.string(),
  viewUrl: z.string(),
  createdAt: z.string(),
});
export type MessageAttachmentView = z.infer<typeof messageAttachmentViewSchema>;

export const messageProductCardSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  priceMinor: z.number().int().min(0).nullable(),
  currency: z.string().length(3).nullable(),
});
export type MessageProductCard = z.infer<typeof messageProductCardSchema>;

export const messageReturnRefSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  status: z.string(),
  /** Result per item, only on the "inspected" lines (MS-T17). */
  items: z
    .array(
      z.object({
        title: z.string(),
        qty: z.number().int(),
        inspection: z.enum(['resellable', 'damaged', 'rejected']).nullable(),
      }),
    )
    .optional(),
});
export type MessageReturnRef = z.infer<typeof messageReturnRefSchema>;

export const messageViewSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  senderKind: messageSenderKindSchema,
  senderAccountId: z.string().uuid().nullable(),
  body: z.string().nullable(),
  product: messageProductCardSchema.nullable(),
  returnRef: messageReturnRefSchema.nullable(),
  systemKind: z.string().nullable(),
  attachments: z.array(messageAttachmentViewSchema),
  createdAt: z.string(),
});
export type MessageView = z.infer<typeof messageViewSchema>;

export const threadListItemSchema = z.object({
  id: z.string().uuid(),
  kind: threadKindSchema,
  buyerAccountId: z.string().uuid(),
  sellerId: z.string().uuid(),
  subOrderId: z.string().uuid().nullable(),
  orderNumber: z.string().nullable(),
  /** Buyer sees shop name; seller sees buyer first name + last initial (pre-sale) or shipping name (order). */
  otherPartyName: z.string(),
  product: messageProductCardSchema.nullable(),
  lastMessageAt: z.string().nullable(),
  lastMessagePreview: z.string().nullable(),
  /** Set when the last message is a system line; the app shows its own text for it. */
  lastMessageSystemKind: z.string().nullable().optional(),
  /** Set when the last message has no text; the app shows its own words for it. */
  lastMessageContent: z.enum(['product', 'attachment']).nullable().optional(),
  unreadCount: z.number().int().min(0),
  buyerMuted: z.boolean(),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
  blockedBySeller: z.boolean().optional(),
  otherPartyLastReadMessageId: z.string().uuid().nullable().optional(),
  updatedAt: z.string(),
});
export type ThreadListItem = z.infer<typeof threadListItemSchema>;

export const THREAD_PAGE_SIZE = 20;

export const threadListQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(THREAD_PAGE_SIZE),
  kind: threadKindSchema.optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  q: z.string().trim().max(100).optional(),
});
export type ThreadListQuery = z.infer<typeof threadListQuerySchema>;

export const threadListResponseSchema = z.object({
  items: z.array(threadListItemSchema),
  nextCursor: z.string().uuid().nullable(),
  totalUnread: z.number().int().min(0).default(0),
});
export type ThreadListResponse = z.infer<typeof threadListResponseSchema>;

export const sellerThreadTabSchema = z.enum(['all', 'unread', 'pre_sale', 'orders']);
export type SellerThreadTab = z.infer<typeof sellerThreadTabSchema>;

export const sellerThreadListQuerySchema = threadListQuerySchema.extend({
  tab: sellerThreadTabSchema.default('all'),
});
export type SellerThreadListQuery = z.infer<typeof sellerThreadListQuerySchema>;

export const messageListQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

export const messageListResponseSchema = z.object({
  items: z.array(messageViewSchema),
  nextCursor: z.string().uuid().nullable(),
  thread: threadListItemSchema.optional(),
});
export type MessageListResponse = z.infer<typeof messageListResponseSchema>;

export const messageUploadUrlBodySchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  contentType: z.string().trim().min(1).max(80),
});
export type MessageUploadUrlBody = z.infer<typeof messageUploadUrlBodySchema>;

export const startOrderThreadBodySchema = z.object({
  subOrderId: z.string().uuid(),
});
export type StartOrderThreadBody = z.infer<typeof startOrderThreadBodySchema>;

export const markThreadReadBodySchema = z.object({
  lastReadMessageId: z.string().uuid().optional(),
});
export type MarkThreadReadBody = z.infer<typeof markThreadReadBodySchema>;

export const startThreadBodySchema = z.union([
  z.object({
    sellerId: z.string().uuid(),
    productId: z.string().uuid().optional(),
  }),
  z.object({
    subOrderId: z.string().uuid(),
  }),
]);
export type StartThreadBody = z.infer<typeof startThreadBodySchema>;

export const sendMessageBodySchema = z
  .object({
    body: z
      .string()
      .trim()
      .max(MESSAGE_BODY_MAX)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    attachmentKeys: z
      .array(z.string().trim().min(1).max(512))
      .max(MESSAGE_MAX_ATTACHMENTS)
      .default([]),
  })
  .refine((v) => v.body !== undefined || v.attachmentKeys.length > 0, {
    message: 'Message must include text or at least one attachment',
    path: ['body'],
  });
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;

export const savedReplyBodySchema = z.object({
  text: z.string().trim().min(1).max(SAVED_REPLY_TEXT_MAX),
});
export type SavedReplyBody = z.infer<typeof savedReplyBodySchema>;

export const savedReplyUpdateBodySchema = z.object({
  text: z.string().trim().min(1).max(SAVED_REPLY_TEXT_MAX),
  expectedUpdatedAt: z.string().datetime(),
});
export type SavedReplyUpdateBody = z.infer<typeof savedReplyUpdateBodySchema>;

export const reorderSavedRepliesBodySchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(MAX_SAVED_REPLIES),
});
export type ReorderSavedRepliesBody = z.infer<typeof reorderSavedRepliesBodySchema>;

export const savedReplyDtoSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  text: z.string(),
  position: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SavedReplyDto = z.infer<typeof savedReplyDtoSchema>;

export const blockBuyerBodySchema = z.object({
  buyerAccountId: z.string().uuid(),
});
export type BlockBuyerBody = z.infer<typeof blockBuyerBodySchema>;

export const blockedBuyerItemSchema = z.object({
  id: z.string().uuid(),
  buyerAccountId: z.string().uuid(),
  buyerName: z.string(),
  createdAt: z.string(),
});
export type BlockedBuyerItem = z.infer<typeof blockedBuyerItemSchema>;

export const blockedBuyerListSchema = z.object({
  items: z.array(blockedBuyerItemSchema),
});
export type BlockedBuyerList = z.infer<typeof blockedBuyerListSchema>;

export const restrictionDurationSchema = z.enum(['7d', '30d', 'until_lifted']);
export type RestrictionDuration = z.infer<typeof restrictionDurationSchema>;

export const createRestrictionBodySchema = z.object({
  accountId: z.string().uuid(),
  duration: restrictionDurationSchema,
  reason: z.string().trim().min(RESTRICTION_REASON_MIN).max(RESTRICTION_REASON_MAX),
});
export type CreateRestrictionBody = z.infer<typeof createRestrictionBodySchema>;

/** The report reasons that fit a message; the reason enum is shared with the other report types. */
export const MESSAGE_REPORT_REASONS = ['offensive', 'scam'] as const;
export type MessageReportReason = (typeof MESSAGE_REPORT_REASONS)[number];

export const reportMessageBodySchema = z.object({
  messageId: z.string().uuid(),
  reasonCategory: z.enum(MESSAGE_REPORT_REASONS),
  evidenceText: z.string().trim().max(500).optional(),
});
export type ReportMessageBody = z.infer<typeof reportMessageBodySchema>;

export const messageReportResultSchema = z.object({
  id: z.string(),
  status: z.string(),
  createdAt: z.string(),
});
export type MessageReportResult = z.infer<typeof messageReportResultSchema>;

// ── System lines (plan/48 MS4) ───────────────────────────────────────────

/** A staff warning is shown only to the side it is for; the body is the staff text. */
export const STAFF_WARNING_KINDS = {
  buyer: 'staff_warning_buyer',
  seller: 'staff_warning_seller',
} as const;

/** Return lines (MS-T17). Each has its own text in the apps; the database keeps no free text. */
export const RETURN_LINE_KINDS = [
  'return_requested',
  'return_cancelled',
  'return_inspected_accepted',
  'return_inspected_partial',
  'return_inspected_rejected',
  'return_replacement_sent',
  'return_replacement_unavailable',
  'return_replacement_failed',
  'return_escalated',
  'return_decided_refund',
  'return_decided_uphold',
  'return_sending_back',
  'return_sent_back',
  'return_refunded',
] as const;

export const SYSTEM_LINE_KINDS = [
  STAFF_WARNING_KINDS.buyer,
  STAFF_WARNING_KINDS.seller,
  ...RETURN_LINE_KINDS,
] as const;
export const systemLineKindSchema = z.enum(SYSTEM_LINE_KINDS);
export type SystemLineKind = z.infer<typeof systemLineKindSchema>;

/** The text key of a system line; a kind this build does not know gets the neutral `other` text. */
export function systemLineKey(kind: string | null | undefined): SystemLineKind | 'other' {
  const parsed = systemLineKindSchema.safeParse(kind);
  return parsed.success ? parsed.data : 'other';
}

// ── Staff (plan/48 MS-T9, MS-T20) ────────────────────────────────────────

const staffReasonSchema = z.string().trim().min(RESTRICTION_REASON_MIN).max(RESTRICTION_REASON_MAX);

export const adminThreadSearchQuerySchema = z.object({
  /** Buyer email, shop name or order number. Blank finds nothing. */
  q: z.string().trim().max(120).default(''),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminThreadSearchQuery = z.infer<typeof adminThreadSearchQuerySchema>;

/**
 * Opening a thread or a file is a POST: it writes an audit row, and the reason stays out of URLs
 * and access logs. The reason is required unless the thread has a report.
 */
export const adminThreadViewBodySchema = z.object({
  reason: staffReasonSchema.optional(),
  cursor: z.string().uuid().optional(),
});
export type AdminThreadViewBody = z.infer<typeof adminThreadViewBodySchema>;

export const adminThreadLockBodySchema = z.object({ reason: staffReasonSchema });
export type AdminThreadLockBody = z.infer<typeof adminThreadLockBodySchema>;

export const adminThreadWarnBodySchema = z.object({
  targetSide: z.enum(['buyer', 'seller']),
  reason: staffReasonSchema,
});
export type AdminThreadWarnBody = z.infer<typeof adminThreadWarnBodySchema>;

export const adminRestrictionLiftBodySchema = z.object({ reason: staffReasonSchema });
export type AdminRestrictionLiftBody = z.infer<typeof adminRestrictionLiftBodySchema>;

export const messagingRestrictionViewSchema = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid(),
  reason: z.string(),
  /** Null = until staff lift it. */
  until: z.string().nullable(),
  createdAt: z.string(),
});
export type MessagingRestrictionView = z.infer<typeof messagingRestrictionViewSchema>;

export const activeRestrictionSchema = z.object({
  active: messagingRestrictionViewSchema.nullable(),
});
export type ActiveRestriction = z.infer<typeof activeRestrictionSchema>;

/** A thread as staff see it: both parties, never any message text (opening it is audited). */
export const adminThreadSummarySchema = z.object({
  id: z.string().uuid(),
  kind: threadKindSchema,
  buyerAccountId: z.string().uuid(),
  buyerName: z.string(),
  buyerEmail: z.string().nullable(),
  sellerId: z.string().uuid(),
  sellerAccountId: z.string().uuid(),
  shopName: z.string(),
  orderNumber: z.string().nullable(),
  lastMessageAt: z.string().nullable(),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
});
export type AdminThreadSummary = z.infer<typeof adminThreadSummarySchema>;

export const adminThreadSearchResponseSchema = z.object({
  items: z.array(adminThreadSummarySchema),
  nextCursor: z.string().uuid().nullable(),
});
export type AdminThreadSearchResponse = z.infer<typeof adminThreadSearchResponseSchema>;

export const adminThreadDetailSchema = z.object({
  thread: adminThreadSummarySchema,
  /** Newest first. `viewUrl` is empty: staff open a file through its own audited call. */
  messages: z.array(messageViewSchema),
  nextCursor: z.string().uuid().nullable(),
  buyerRestriction: messagingRestrictionViewSchema.nullable(),
  sellerRestriction: messagingRestrictionViewSchema.nullable(),
  reportedMessageIds: z.array(z.string().uuid()),
});
export type AdminThreadDetail = z.infer<typeof adminThreadDetailSchema>;

export const adminAttachmentViewSchema = z.object({ url: z.string(), mime: z.string() });
export type AdminAttachmentView = z.infer<typeof adminAttachmentViewSchema>;

export const adminThreadLockStateSchema = z.object({
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
});
export type AdminThreadLockState = z.infer<typeof adminThreadLockStateSchema>;

/**
 * Joins a fresh newest page (oldest first) with the messages on screen, so a live update does not
 * throw away older pages the reader loaded. When the two do not touch, messages in between are
 * unknown: the fresh page wins and `keptOlder` is false.
 */
export function mergeLatestMessages(
  shown: readonly MessageView[],
  latest: readonly MessageView[],
): { messages: MessageView[]; keptOlder: boolean } {
  const first = latest[0];
  const last = latest.at(-1);
  if (!first || !last) return { messages: [...shown], keptOlder: shown.length > 0 };
  const latestIds = new Set(latest.map((m) => m.id));
  const touches = shown.some((m) => latestIds.has(m.id));
  // A message this reader just sent can be newer than an answer that was already on its way.
  const newer = touches ? shown.filter((m) => m.id > last.id) : [];
  const older = touches ? shown.filter((m) => m.id < first.id) : [];
  return { messages: [...older, ...latest, ...newer], keptOlder: older.length > 0 };
}

/** Puts a fresh first page of conversations in front of the further pages already on screen. */
export function mergeThreadPages(
  shown: readonly ThreadListItem[],
  firstPage: readonly ThreadListItem[],
): { threads: ThreadListItem[]; keptMore: boolean } {
  if (shown.length <= THREAD_PAGE_SIZE || firstPage.length < THREAD_PAGE_SIZE) {
    return { threads: [...firstPage], keptMore: false };
  }
  const fresh = new Set(firstPage.map((t) => t.id));
  const rest = shown.filter((t) => !fresh.has(t.id));
  return { threads: [...firstPage, ...rest], keptMore: rest.length > 0 };
}
