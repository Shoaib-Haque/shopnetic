import type { NextRequest } from 'next/server';
import { proxyReviewsRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  return proxyReviewsRequest(`/eligibility${req.nextUrl.search}`, req, { method: 'GET' });
}
