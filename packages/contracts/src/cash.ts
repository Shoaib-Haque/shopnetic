import { z } from 'zod';
import { deliveryStaffSchema } from './delivery.js';
import { deliveryAttemptReasonSchema } from './orders.js';

/** Cash of delivery staff, its hand-in and the buyers without cash on delivery (plan/42 OL-6). */
export const CASH_NOTE_MIN = 3;
export const CASH_NOTE_MAX = 500;
/** $100,000.00: more in one hand-in is a typing error. */
export const CASH_RECEIVED_MAX = 10_000_000;
/** This many cash parcels not taken hide cash on delivery (OL-D24). */
export const COD_UNPAID_LIMIT = 2;

const minor = z.number().int().min(0);
const noteSchema = z.string().trim().min(CASH_NOTE_MIN).max(CASH_NOTE_MAX);

/** What one person has now, and the parcels it comes from (newest first, at most 100). */
export const CASH_PARCELS_MAX = 100;
export const cashSummarySchema = z.object({
  totalMinor: minor,
  parcelCount: minor,
  parcels: z.array(
    z.object({
      id: z.string().uuid(),
      orderNumber: z.string(),
      shopName: z.string(),
      amountMinor: minor,
      collectedAt: z.string().datetime(),
    }),
  ),
});
export type CashSummary = z.infer<typeof cashSummarySchema>;

export const cashHandinSchema = z.object({
  id: z.string().uuid(),
  expectedMinor: minor,
  receivedMinor: minor,
  /** Below 0: money was missing. */
  differenceMinor: z.number().int(),
  createdAt: z.string().datetime(),
});

/** The staff member's own view: the open cash and the last hand-ins, without the office's notes. */
export const myCashSchema = cashSummarySchema.extend({
  handins: z.array(cashHandinSchema),
});
export type MyCash = z.infer<typeof myCashSchema>;

export const cashHolderSchema = z.object({
  staff: deliveryStaffSchema,
  totalMinor: minor,
  parcelCount: minor,
  oldestAt: z.string().datetime(),
  /** Nobody confirms their own cash. */
  own: z.boolean(),
});
export type CashHolder = z.infer<typeof cashHolderSchema>;

export const adminCashHandinSchema = cashHandinSchema.extend({
  staff: deliveryStaffSchema,
  confirmedBy: deliveryStaffSchema,
  note: z.string().nullable(),
});
export type AdminCashHandin = z.infer<typeof adminCashHandinSchema>;

export const cashHandinListQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type CashHandinListQuery = z.infer<typeof cashHandinListQuerySchema>;

export const cashHandinListResponseSchema = z.object({
  data: z.array(adminCashHandinSchema),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

export const cashHandinRequestSchema = z
  .object({
    /** Chosen by the client: sent twice it is recorded once. */
    id: z.string().uuid(),
    staffAccountId: z.string().uuid(),
    /** What the screen showed; another amount is a 409. */
    expectedMinor: z.number().int().min(1),
    receivedMinor: minor.max(CASH_RECEIVED_MAX),
    note: noteSchema.optional(),
  })
  .strict()
  .refine((v) => v.receivedMinor === v.expectedMinor || v.note !== undefined, {
    path: ['note'],
    message: 'a different amount needs a note',
  });
export type CashHandinRequest = z.infer<typeof cashHandinRequestSchema>;

export const codBlockSchema = z.object({
  account: z.object({ id: z.string().uuid(), email: z.string() }),
  parcels: z.array(
    z.object({
      id: z.string().uuid(),
      orderNumber: z.string(),
      shopName: z.string(),
      reason: deliveryAttemptReasonSchema,
      amountMinor: minor,
      createdAt: z.string().datetime(),
    }),
  ),
});
export type CodBlock = z.infer<typeof codBlockSchema>;

export const clearCodBlockRequestSchema = z
  .object({
    /** The parcels the admin saw; a newer one is not cleared unseen. */
    parcelIds: z.array(z.string().uuid()).min(1).max(100),
    note: noteSchema,
  })
  .strict();
export type ClearCodBlockRequest = z.infer<typeof clearCodBlockRequestSchema>;
