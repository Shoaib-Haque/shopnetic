import type { NextRequest } from 'next/server';
import { proxyDeliveryEstimateRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/50 SH-T11: delivery days to the buyer's default address. */
export async function GET(req: NextRequest) {
  return proxyDeliveryEstimateRequest(req);
}
