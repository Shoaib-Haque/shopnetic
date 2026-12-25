import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';
import { aisleColorTokenSchema } from './wishlist.js';

/**
 * The top-level department a product belongs to (plan/54 SR-P3, SR-P4): its colour and written name
 * on cart, checkout and order lines. `colorToken` is null until staff choose one.
 */
export const productDepartmentSchema = z.object({
  slug: z.string(),
  name: localizedTextSchema,
  colorToken: aisleColorTokenSchema.nullable(),
});
export type ProductDepartment = z.infer<typeof productDepartmentSchema>;
