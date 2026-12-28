import { z } from 'zod';

/** Who changed an order and why it was cancelled. Apart from `orders.ts`, which needs the boxes. */
export const actorTypeSchema = z.enum(['buyer', 'seller', 'staff', 'system']);
export type ActorType = z.infer<typeof actorTypeSchema>;

export const cancelReasonSchema = z.enum([
  'out_of_stock',
  'damaged',
  'wrong_price',
  'cannot_fulfil',
  'buyer_request',
  'changed_mind',
  'late',
  'hold_expired',
  'capture_failed',
  'carrier_lost',
  /** plan/55: the payment check could not confirm the order. */
  'fraud_check',
  'other',
]);
export type CancelReason = z.infer<typeof cancelReasonSchema>;
