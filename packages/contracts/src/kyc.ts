import { z } from 'zod';

export const kycDocumentKindSchema = z.enum(['government_id', 'business_registration', 'tax_id']);
export type KycDocumentKind = z.infer<typeof kycDocumentKindSchema>;

export const kycDocumentStatusSchema = z.enum(['pending', 'verified', 'rejected_resubmit_needed']);
export type KycDocumentStatus = z.infer<typeof kycDocumentStatusSchema>;

export const kycStatusSchema = z.enum([
  'unsubmitted',
  'pending',
  'verified',
  'rejected_resubmit_needed',
]);
export type KycStatus = z.infer<typeof kycStatusSchema>;

export const kycDocumentSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  kind: kycDocumentKindSchema,
  fileKey: z.string(),
  status: kycDocumentStatusSchema,
  reviewedBy: z.string().uuid().nullable().optional(),
  rejectReason: z.string().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type KycDocument = z.infer<typeof kycDocumentSchema>;

export const kycUploadUrlRequestSchema = z.object({
  kind: kycDocumentKindSchema,
  fileName: z.string().trim().min(1).max(255),
  contentType: z
    .string()
    .trim()
    .regex(/^(image\/(jpeg|png|webp)|application\/pdf)$/, {
      message: 'Document must be an image (JPEG, PNG, WebP) or PDF file',
    }),
});
export type KycUploadUrlRequest = z.infer<typeof kycUploadUrlRequestSchema>;

export const kycUploadUrlResponseSchema = z.object({
  uploadUrl: z.string().url(),
  fileKey: z.string(),
});
export type KycUploadUrlResponse = z.infer<typeof kycUploadUrlResponseSchema>;

export const kycSubmitRequestSchema = z.object({
  kind: kycDocumentKindSchema,
  fileKey: z.string().trim().min(1),
});
export type KycSubmitRequest = z.infer<typeof kycSubmitRequestSchema>;

export const kycReviewRequestSchema = z
  .object({
    decision: z.enum(['verify', 'reject']),
    rejectReason: z.string().trim().max(500).optional(),
  })
  .refine(
    (data) => {
      if (data.decision === 'reject') {
        return Boolean(data.rejectReason && data.rejectReason.length >= 3);
      }
      return true;
    },
    {
      message: 'Rejection reason is required when rejecting a document (at least 3 characters)',
      path: ['rejectReason'],
    },
  );
export type KycReviewRequest = z.infer<typeof kycReviewRequestSchema>;

export const kycQueueItemSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerLegalName: z.string(),
  sellerShopName: z.string().nullable(),
  sellerCountry: z.string(),
  kind: kycDocumentKindSchema,
  fileKey: z.string(),
  status: kycDocumentStatusSchema,
  rejectReason: z.string().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type KycQueueItem = z.infer<typeof kycQueueItemSchema>;
