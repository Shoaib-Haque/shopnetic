import { z } from 'zod';

/** plan/53 SD2 (SD-D4, SD-P7, SD-T18): limits shared by the seller form, the API and the DB. */
export const SHOP_POLICY_HANDLING_DAYS_MIN = 1;
export const SHOP_POLICY_HANDLING_DAYS_MAX = 5;
export const SHOP_POLICY_WARRANTY_MONTHS_MAX = 36;
export const SHOP_POLICY_RETURN_NOTE_MAX = 500;
export const SHOP_POLICY_OWN_TEXT_MAX = 2000;
export const SHOP_POLICY_HIDE_REASON_MIN = 5;
export const SHOP_POLICY_HIDE_REASON_MAX = 500;

export const shopPolicyWarrantySchema = z.enum(['none', 'months', 'manufacturer']);
export type ShopPolicyWarranty = z.infer<typeof shopPolicyWarrantySchema>;

/** Blank or whitespace-only text is stored as null (SD-T19); line breaks are kept. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform((v) => (v == null || v.trim() === '' ? null : v.trim()));

export const shopPolicyFieldsSchema = z
  .object({
    handlingDays: z
      .number()
      .int()
      .min(SHOP_POLICY_HANDLING_DAYS_MIN)
      .max(SHOP_POLICY_HANDLING_DAYS_MAX),
    warrantyKind: shopPolicyWarrantySchema,
    warrantyMonths: z.number().int().min(1).max(SHOP_POLICY_WARRANTY_MONTHS_MAX).nullable(),
    returnNote: optionalText(SHOP_POLICY_RETURN_NOTE_MAX),
    ownText: optionalText(SHOP_POLICY_OWN_TEXT_MAX),
  })
  .superRefine((v, ctx) => {
    if (v.warrantyKind === 'months' && v.warrantyMonths == null) {
      ctx.addIssue({ code: 'custom', path: ['warrantyMonths'], message: 'required' });
    }
    if (v.warrantyKind !== 'months' && v.warrantyMonths != null) {
      ctx.addIssue({ code: 'custom', path: ['warrantyMonths'], message: 'only_for_months' });
    }
  });
export type ShopPolicyFields = z.infer<typeof shopPolicyFieldsSchema>;

/** `PUT /seller/v1/me/policy`. `expectedVersion` is 0 when no policy is saved yet. */
export const updateShopPolicyRequestSchema = z.object({
  policy: shopPolicyFieldsSchema,
  expectedVersion: z.number().int().min(0),
});
export type UpdateShopPolicyRequest = z.infer<typeof updateShopPolicyRequestSchema>;

export const shopPolicySchema = z.object({
  version: z.number().int().positive(),
  handlingDays: z.number().int(),
  warrantyKind: shopPolicyWarrantySchema,
  warrantyMonths: z.number().int().nullable(),
  returnNote: z.string().nullable(),
  ownText: z.string().nullable(),
  /** SD-T20: staff hid the return note and own text of this version. */
  textHidden: z.object({ at: z.string(), reason: z.string() }).nullable(),
  /** When this version came into force. */
  since: z.string(),
});
export type ShopPolicy = z.infer<typeof shopPolicySchema>;

/** Seller and admin read: null until the first save. */
export const shopPolicyResponseSchema = z.object({ policy: shopPolicySchema.nullable() });
export type ShopPolicyResponse = z.infer<typeof shopPolicyResponseSchema>;

/** `POST /admin/v1/sellers/:id/policy/hide` and `/show`. */
export const shopPolicyHideRequestSchema = z.object({
  reason: z.string().trim().min(SHOP_POLICY_HIDE_REASON_MIN).max(SHOP_POLICY_HIDE_REASON_MAX),
  expectedVersion: z.number().int().positive(),
});
export type ShopPolicyHideRequest = z.infer<typeof shopPolicyHideRequestSchema>;

export const shopPolicyShowRequestSchema = z.object({
  expectedVersion: z.number().int().positive(),
});
export type ShopPolicyShowRequest = z.infer<typeof shopPolicyShowRequestSchema>;

/**
 * What buyers see (shop page, product page). Hidden text is left out by the API, never sent.
 */
export const storefrontShopPolicySchema = z.object({
  handlingDays: z.number().int(),
  warrantyKind: shopPolicyWarrantySchema,
  warrantyMonths: z.number().int().nullable(),
  returnNote: z.string().nullable(),
  ownText: z.string().nullable(),
  since: z.string(),
});
export type StorefrontShopPolicy = z.infer<typeof storefrontShopPolicySchema>;
