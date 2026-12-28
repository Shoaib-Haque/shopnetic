import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';

/** plan/54 SR-T12 / SR4: server-backed buyer wishlist contracts. */
export const wishlistAddSchema = z.object({
  productId: z.string().uuid(),
});
export type WishlistAddRequest = z.infer<typeof wishlistAddSchema>;

export const WISHLIST_MAX_ITEMS = 200;

/** What a guest saved on the device, sent once at sign-in. Newest first. */
export const wishlistMergeSchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(WISHLIST_MAX_ITEMS),
});
export type WishlistMergeRequest = z.infer<typeof wishlistMergeSchema>;

/** `overLimit`: products left out because the list is full. */
export const wishlistMergeResponseSchema = z.object({
  added: z.number().int().nonnegative(),
  overLimit: z.number().int().nonnegative(),
});
export type WishlistMergeResponse = z.infer<typeof wishlistMergeResponseSchema>;

export const wishlistItemDtoSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  slug: z.string().nullable(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  priceMinor: z.number().int().nonnegative().nullable(),
  /** The options cost different amounts; `priceMinor` is the lowest ("From …"). */
  priceFrom: z.boolean(),
  currency: z.string(),
  inStock: z.boolean(),
  removed: z.boolean().default(false),
  categoryPath: z.array(z.string()),
  /** Name of the top-level department, written on the tile (plan/54 SR-P4). */
  departmentName: localizedTextSchema.nullable().optional(),
  /** plan/54 SR-T3: colour staff gave the department; null = from its name. */
  departmentColorToken: z.string().nullable().optional(),
  /** plan/54 SR-P2: false for a photo with its own background. */
  imageIsCutout: z.boolean().nullable().optional(),
  createdAt: z.string(),
});
export type WishlistItemDto = z.infer<typeof wishlistItemDtoSchema>;

export const wishlistResponseSchema = z.object({
  items: z.array(wishlistItemDtoSchema),
  count: z.number().int().nonnegative(),
});
export type WishlistResponse = z.infer<typeof wishlistResponseSchema>;

export const wishlistEnvelopeSchema = z.object({ data: wishlistResponseSchema });
export const wishlistMergeEnvelopeSchema = z.object({ data: wishlistMergeResponseSchema });

/** plan/54 SR-T3: fixed contrast-safe aisle colour palette tokens. */
export const aisleColorTokenSchema = z.enum(['kitchen', 'home', 'tech', 'sport', 'style']);
export type AisleColorTokenDto = z.infer<typeof aisleColorTokenSchema>;

/** plan/54 SR-T22 / SRS: fit feedback enum on reviews. */
export const reviewFitVoteSchema = z.enum(['runs_small', 'true_to_size', 'runs_large']);
export type ReviewFitVote = z.infer<typeof reviewFitVoteSchema>;
