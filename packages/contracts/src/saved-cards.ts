import { z } from 'zod';

/** Maximum saved cards per buyer account (plan/44 SP-T14). */
export const SAVED_CARD_LIMIT = 5;

export const savedCardViewSchema = z.object({
  id: z.string().uuid(),
  brand: z.string().min(1),
  last4: z.string().length(4),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2000).max(2100),
  expired: z.boolean(),
});
export type SavedCardView = z.infer<typeof savedCardViewSchema>;

export const savedCardListResponseSchema = z.object({
  cards: z.array(savedCardViewSchema),
  limit: z.number().int().positive(),
});
export type SavedCardListResponse = z.infer<typeof savedCardListResponseSchema>;

export const deleteSavedCardResponseSchema = z.object({
  deleted: z.literal(true),
  id: z.string().uuid(),
});
export type DeleteSavedCardResponse = z.infer<typeof deleteSavedCardResponseSchema>;
