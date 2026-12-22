import type { NextRequest } from 'next/server';
import { proxyDigitalRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/51 DG-T14: a 5-minute download link for one file. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ accessId: string; rootId: string }> },
) {
  const { accessId, rootId } = await context.params;
  return proxyDigitalRequest(
    `/${encodeURIComponent(accessId)}/files/${encodeURIComponent(rootId)}/link`,
    req,
    { method: 'POST' },
  );
}
