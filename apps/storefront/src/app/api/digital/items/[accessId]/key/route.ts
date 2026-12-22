import type { NextRequest } from 'next/server';
import { proxyDigitalRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/51 DG-T13: shows the key. The answer is never cached (the proxy sets no-store). */
export async function POST(req: NextRequest, context: { params: Promise<{ accessId: string }> }) {
  const { accessId } = await context.params;
  return proxyDigitalRequest(`/${encodeURIComponent(accessId)}/key`, req, { method: 'POST' });
}
