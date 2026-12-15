import { z } from 'zod';
import { reportReasonCategorySchema } from './reviews.js';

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
  unreadCount: z.number().int().min(0),
  buyerMuted: z.boolean(),
  lockedAt: z.string().nullable(),
  lockedReason: z.string().nullable(),
  blockedBySeller: z.boolean().optional(),
  otherPartyLastReadMessageId: z.string().uuid().nullable().optional(),
  updatedAt: z.string(),
});
export type ThreadListItem = z.infer<typeof threadListItemSchema>;

export const threadListQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  kind: threadKindSchema.optional(),
  unreadOnly: z.coerce.boolean().optional(),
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

export const reportMessageBodySchema = z.object({
  messageId: z.string().uuid(),
  reasonCategory: reportReasonCategorySchema,
  evidenceText: z.string().trim().max(500).optional(),
});
export type ReportMessageBody = z.infer<typeof reportMessageBodySchema>;
