import type { NextRequest } from 'next/server';
import { proxyReviewsRequest } from '@/features/checkout/checkout-api-bridge';

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body: unknown = await req.json().catch(() => null);
  return proxyReviewsRequest(`/reviews/${encodeURIComponent(id)}`, req, { method: 'PATCH', body });
}
