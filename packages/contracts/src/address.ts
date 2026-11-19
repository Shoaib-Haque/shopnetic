import { z } from 'zod';

export const US_STATES = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
] as const;

export type UsState = (typeof US_STATES)[number];

export const usStateSchema = z.enum(US_STATES);

export const ADDRESS_MAX_PER_ACCOUNT = 20;

export const POSTAL_CODE_US_REGEX = /^\d{5}(-\d{4})?$/;
export const PHONE_E164_REGEX = /^\+[1-9]\d{1,14}$/;

export const addressBaseSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(100),
  line2: z.string().trim().max(100).nullable().optional(),
  city: z.string().trim().min(1).max(60),
  state: usStateSchema,
  postalCode: z.string().trim().regex(POSTAL_CODE_US_REGEX, 'Invalid US postal code'),
  phone: z
    .string()
    .trim()
    .regex(PHONE_E164_REGEX, 'Phone must be in E.164 format (e.g. +14155552671)')
    .nullable()
    .optional(),
  country: z.literal('US').default('US'),
  isDefault: z.boolean().default(false),
});

export const createAddressSchema = addressBaseSchema;
export type CreateAddressInput = z.infer<typeof createAddressSchema>;

export const updateAddressSchema = addressBaseSchema.partial().extend({
  expectedUpdatedAt: z.string().datetime(),
});
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;

export const deleteAddressSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
});
export type DeleteAddressInput = z.infer<typeof deleteAddressSchema>;

export const addressViewSchema = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid(),
  fullName: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: usStateSchema,
  postalCode: z.string(),
  phone: z.string().nullable(),
  country: z.literal('US'),
  isDefault: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AddressView = z.infer<typeof addressViewSchema>;

export const addressListResponseSchema = z.object({
  data: z.array(addressViewSchema),
});
export type AddressListResponse = z.infer<typeof addressListResponseSchema>;
