import { z } from 'zod';
import { reviewFitVoteSchema } from './wishlist.js';

/** Phase 15 / plan/35 limits and defaults. */
export const MAX_REVIEW_MEDIA = 4;
export const REVIEW_TITLE_MAX = 128;
export const REVIEW_BODY_MAX = 2000;
export const QA_TEXT_MAX = 1000;
export const DISPUTE_SELLER_SLA_HOURS = 72;
export const DISPUTE_MESSAGE_MAX = 2000;
export const MAX_EVIDENCE_KEYS = 4;

export const reviewStatusSchema = z.enum(['published', 'under_review', 'hidden', 'deleted']);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

export const reviewSortSchema = z.enum(['helpful', 'recent', 'rating_high', 'rating_low']);
export type ReviewSort = z.infer<typeof reviewSortSchema>;

export const reviewMediaSchema = z.object({
  id: z.string().uuid(),
  mediaType: z.enum(['image', 'video']),
  storageKey: z.string(),
  thumbnailKey: z.string().nullable(),
  url: z.string(),
  thumbnailUrl: z.string().nullable(),
  sortOrder: z.number().int(),
});
export type ReviewMediaDto = z.infer<typeof reviewMediaSchema>;

export const reviewItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable(),
  authorLabel: z.string(),
  isVerifiedPurchase: z.boolean(),
  rating: z.number().int().min(1).max(5),
  title: z.string(),
  body: z.string(),
  helpfulCount: z.number().int().min(0),
  unhelpfulCount: z.number().int().min(0),
  viewerVote: z.enum(['helpful', 'unhelpful']).nullable(),
  status: reviewStatusSchema,
  sellerResponse: z.string().nullable(),
  sellerRespondedAt: z.string().nullable(),
  media: z.array(reviewMediaSchema),
  editedAt: z.string().nullable(),
  createdAt: z.string(),
  /** plan/54 SR-T22: how it fitted this buyer. */
  fitVote: reviewFitVoteSchema.nullable().default(null),
});
export type ReviewItemDto = z.infer<typeof reviewItemSchema>;

export const ratingDistributionSchema = z.object({
  1: z.number().int().min(0),
  2: z.number().int().min(0),
  3: z.number().int().min(0),
  4: z.number().int().min(0),
  5: z.number().int().min(0),
});
export type RatingDistribution = z.infer<typeof ratingDistributionSchema>;

export const productReviewsResponseSchema = z.object({
  summary: z.object({
    ratingAvg: z.number().min(0).max(5),
    ratingCount: z.number().int().min(0),
    distribution: ratingDistributionSchema,
  }),
  items: z.array(reviewItemSchema),
  nextCursor: z.string().nullable(),
});
export type ProductReviewsResponse = z.infer<typeof productReviewsResponseSchema>;

export const reviewEligibilitySchema = z.object({
  eligible: z.boolean(),
  orderLineId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  existingReview: reviewItemSchema.nullable(),
  /** The product has a size table, so the form asks how it fits. */
  asksFit: z.boolean().default(false),
});
export type ReviewEligibility = z.infer<typeof reviewEligibilitySchema>;

export const createReviewInputSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().optional(),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().min(3).max(REVIEW_TITLE_MAX),
  body: z.string().trim().min(10).max(REVIEW_BODY_MAX),
  mediaKeys: z.array(z.string().min(1).max(512)).max(MAX_REVIEW_MEDIA).default([]),
  /** Optional; left out keeps the earlier answer, `null` removes it. */
  fitVote: reviewFitVoteSchema.nullable().optional(),
});
export type CreateReviewInput = z.infer<typeof createReviewInputSchema>;

export const updateReviewInputSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().min(3).max(REVIEW_TITLE_MAX),
  body: z.string().trim().min(10).max(REVIEW_BODY_MAX),
  mediaKeys: z.array(z.string().min(1).max(512)).max(MAX_REVIEW_MEDIA).default([]),
  /** Optional; left out keeps the earlier answer, `null` removes it. */
  fitVote: reviewFitVoteSchema.nullable().optional(),
});
export type UpdateReviewInput = z.infer<typeof updateReviewInputSchema>;

export const reviewVoteInputSchema = z.object({
  helpful: z.boolean(),
});
export type ReviewVoteInput = z.infer<typeof reviewVoteInputSchema>;

export const sellerReviewReplyInputSchema = z.object({
  response: z.string().trim().min(3).max(REVIEW_BODY_MAX),
});
export type SellerReviewReplyInput = z.infer<typeof sellerReviewReplyInputSchema>;

export const moderateReviewInputSchema = z.object({
  action: z.enum(['publish', 'hide']),
  note: z.string().trim().max(500).optional(),
});
export type ModerateReviewInput = z.infer<typeof moderateReviewInputSchema>;

export const qaAuthorTypeSchema = z.enum(['buyer', 'seller', 'staff']);
export const qaStatusSchema = z.enum(['published', 'under_review', 'hidden', 'deleted']);

export const createQuestionInputSchema = z.object({
  productId: z.string().uuid(),
  questionText: z.string().trim().min(5).max(QA_TEXT_MAX),
});
export type CreateQuestionInput = z.infer<typeof createQuestionInputSchema>;

export const createAnswerInputSchema = z.object({
  answerText: z.string().trim().min(2).max(QA_TEXT_MAX),
});
export type CreateAnswerInput = z.infer<typeof createAnswerInputSchema>;

export const productAnswerSchema = z.object({
  id: z.string().uuid(),
  authorType: qaAuthorTypeSchema,
  authorLabel: z.string(),
  isVerifiedPurchase: z.boolean(),
  answerText: z.string(),
  isAccepted: z.boolean(),
  upvotes: z.number().int().min(0),
  createdAt: z.string(),
  /** Only in the reply to the author: the text check held it, staff decide first. */
  held: z.boolean().optional(),
});
export type ProductAnswerDto = z.infer<typeof productAnswerSchema>;

export const productQuestionSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  authorLabel: z.string(),
  questionText: z.string(),
  upvotes: z.number().int().min(0),
  createdAt: z.string(),
  answers: z.array(productAnswerSchema),
  /** Only in the reply to the author: the text check held it, staff decide first. */
  held: z.boolean().optional(),
});
export type ProductQuestionDto = z.infer<typeof productQuestionSchema>;

/** A question or answer the text check held back, for the staff queue (plan/35). */
export const heldQaItemSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['question', 'answer']),
  text: z.string(),
  /** For an answer: the question it belongs to. */
  questionText: z.string().nullable(),
  authorType: qaAuthorTypeSchema,
  authorLabel: z.string(),
  productTitle: z.string(),
  /** True when the referenced product is soft-deleted or missing (RV-86, G12). */
  productDeleted: z.boolean().optional(),
  /** True when the referenced author account is soft-deleted, anonymized, or missing (RV-86, G12). */
  authorDeleted: z.boolean().optional(),
  flagReason: z.enum(['external_url', 'contact_info', 'prohibited_language']).nullable(),
  createdAt: z.string(),
});
export type HeldQaItem = z.infer<typeof heldQaItemSchema>;

export const heldQaListResponseSchema = z.object({
  data: z.array(heldQaItemSchema),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

export const reportTargetTypeSchema = z.enum(['product', 'seller', 'review', 'message']);
export const reportReasonCategorySchema = z.enum([
  'counterfeit',
  'misleading_specs',
  'offensive',
  'scam',
]);
export const reportStatusSchema = z.enum(['pending', 'investigating', 'actioned', 'dismissed']);
export const reportActionTakenSchema = z.enum([
  'listing_suppressed',
  'seller_warned',
  'review_hidden',
  'message_warned',
  'thread_locked',
  'sender_restricted',
  'none',
]);

export const createMisinformationReportInputSchema = z.object({
  targetType: reportTargetTypeSchema,
  targetId: z.string().uuid(),
  offerId: z.string().uuid().optional(),
  sellerId: z.string().uuid().optional(),
  reasonCategory: reportReasonCategorySchema,
  evidenceText: z.string().trim().min(10).max(REVIEW_BODY_MAX),
  evidenceKeys: z.array(z.string().min(1).max(512)).max(MAX_EVIDENCE_KEYS).default([]),
});
export type CreateMisinformationReportInput = z.infer<typeof createMisinformationReportInputSchema>;

export const resolveMisinformationReportInputSchema = z.object({
  status: z.enum(['investigating', 'actioned', 'dismissed']),
  actionTaken: reportActionTakenSchema.optional(),
  sellerId: z.string().uuid().optional(),
  restrictionDuration: z.enum(['7d', '30d', 'until_lifted']).optional(),
  resolutionNote: z.string().trim().min(3).max(500),
});
export type ResolveMisinformationReportInput = z.infer<
  typeof resolveMisinformationReportInputSchema
>;

export const adminDisputeMessageRowSchema = z.object({
  id: z.string(),
  senderRole: z.string(),
  body: z.string(),
});

/**
 * plan/47 RT5 (RT-T17): the return behind a `return_rejected` case: the lines with both sides'
 * notes and photos (buyer's request, seller's inspection).
 */
export const adminDisputeReturnSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  status: z.string(),
  reasonKind: z.string(),
  resolution: z.string(),
  lines: z.array(
    z.object({
      id: z.string().uuid(),
      title: z.string(),
      qty: z.number().int().min(1),
      reason: z.string(),
      note: z.string().nullable(),
      photos: z.array(z.string()),
      inspection: z.string().nullable(),
      inspectionNote: z.string().nullable(),
      inspectionPhotos: z.array(z.string()),
      /** Short signed links to view the photos above, same order (staff only). */
      photoUrls: z.array(z.string()).optional(),
      inspectionPhotoUrls: z.array(z.string()).optional(),
    }),
  ),
});
export type AdminDisputeReturn = z.infer<typeof adminDisputeReturnSchema>;

export const adminDisputeRowSchema = z.object({
  id: z.string(),
  caseNumber: z.string(),
  claimReason: z.string(),
  disputedAmountMinor: z.number(),
  status: z.string(),
  sellerDeadlineAt: z.string(),
  createdAt: z.string(),
  messages: z.array(adminDisputeMessageRowSchema),
  /** plan/47 RT5: set on `return_rejected` cases; no seller deadline applies to them. */
  returnCase: adminDisputeReturnSchema.nullable().optional(),
});
export type AdminDisputeRow = z.infer<typeof adminDisputeRowSchema>;

export const adminReportSellerOptionSchema = z.object({
  sellerId: z.string(),
  sellerName: z.string(),
});
export type AdminReportSellerOption = z.infer<typeof adminReportSellerOptionSchema>;

export const adminReportRowSchema = z.object({
  id: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  targetLabel: z.string().optional(),
  offerId: z.string().nullable().optional(),
  sellerId: z.string().nullable().optional(),
  reasonCategory: z.string(),
  evidenceText: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  sellerOptions: z.array(adminReportSellerOptionSchema).optional(),
  defaultSellerId: z.string().nullable().optional(),
  /** plan/48 MS-T10: the thread of a message report; null when it is gone (retention). */
  threadId: z.string().nullable().optional(),
  highlightMessageId: z.string().nullable().optional(),
  /** The row was made by the system after 3 blocked contact-detail tries, not by a user. */
  contactAttempts: z.boolean().optional(),
});
export type AdminReportRow = z.infer<typeof adminReportRowSchema>;

export const adminDisputesListResponseSchema = z.object({
  data: z.array(adminDisputeRowSchema),
});

export const adminReportsListResponseSchema = z.object({
  data: z.array(adminReportRowSchema),
});

/** Every reason a case can have (old cases keep theirs; `return_rejected`: plan/47 RT5). */
export const disputeClaimReasonSchema = z.enum([
  'not_received',
  'damaged',
  'materially_different',
  'unauthorized',
  'return_rejected',
]);
export type DisputeClaimReason = z.infer<typeof disputeClaimReasonSchema>;
/**
 * plan/47 RT-P3: what a buyer can open a new case for. Damaged or not as described items go
 * through "Return or replace items"; a rejected return is escalated from the return page.
 */
export const newDisputeClaimReasonSchema = z.enum(['not_received', 'materially_different']);
/**
 * plan/51 DG-T16: which new reason fits a part. A parcel: not received; a digital part (it is
 * released at once): faulty or not as described.
 */
export function disputeReasonFits(
  kind: 'physical' | 'digital',
  reason: z.infer<typeof newDisputeClaimReasonSchema>,
): boolean {
  return kind === 'digital' ? reason === 'materially_different' : reason === 'not_received';
}
export const disputeStatusSchema = z.enum([
  'opened',
  'seller_response_pending',
  'under_review',
  'resolved_refund',
  'resolved_denied',
  'withdrawn',
]);
export type DisputeStatus = z.infer<typeof disputeStatusSchema>;
/**
 * Why a parcel cannot get a dispute (409 DISPUTE_NOT_ALLOWED, field `reason`). Allowed: delivered
 * card parcel whose money is still held (owner decision 2026-11-26).
 */
export const disputeRefusalSchema = z.enum([
  'not_delivered',
  'not_card',
  'window_closed',
  'released',
  'open',
  'return_open',
]);
export type DisputeRefusal = z.infer<typeof disputeRefusalSchema>;
export const disputeSenderRoleSchema = z.enum(['buyer', 'seller', 'staff']);

export const createDisputeInputSchema = z.object({
  subOrderId: z.string().uuid(),
  claimReason: newDisputeClaimReasonSchema,
  message: z.string().trim().min(10).max(DISPUTE_MESSAGE_MAX),
  attachmentKeys: z.array(z.string().min(1).max(512)).max(MAX_EVIDENCE_KEYS).default([]),
});
export type CreateDisputeInput = z.infer<typeof createDisputeInputSchema>;

export const postDisputeMessageInputSchema = z.object({
  body: z.string().trim().min(2).max(DISPUTE_MESSAGE_MAX),
  attachmentKeys: z.array(z.string().min(1).max(512)).max(MAX_EVIDENCE_KEYS).default([]),
});
export type PostDisputeMessageInput = z.infer<typeof postDisputeMessageInputSchema>;

export const adjudicateDisputeInputSchema = z.object({
  decision: z.enum(['resolved_refund', 'resolved_denied']),
  resolutionSummary: z.string().trim().min(5).max(1000),
});
export type AdjudicateDisputeInput = z.infer<typeof adjudicateDisputeInputSchema>;
