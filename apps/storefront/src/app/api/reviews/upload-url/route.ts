import type { NextRequest } from 'next/server';
import { proxyReviewsRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  return proxyReviewsRequest('/upload-url', req, { method: 'POST', body });
}
