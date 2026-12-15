import type { NextRequest } from 'next/server';
import { proxyMessagingRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ id: string; attachmentId: string }> };

export async function GET(req: NextRequest, ctx: Context) {
  const { id, attachmentId } = await ctx.params;
  return proxyMessagingRequest(
    `/threads/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`,
    req,
    { method: 'GET' },
  );
}
