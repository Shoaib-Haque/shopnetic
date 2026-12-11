import { z } from 'zod';

export const deliveryAttemptReasonSchema = z.enum([
  'nobody_home',
  'wrong_address',
  'refused',
  'unsafe',
  'damaged',
  'other',
]);
export type DeliveryAttemptReason = z.infer<typeof deliveryAttemptReasonSchema>;
