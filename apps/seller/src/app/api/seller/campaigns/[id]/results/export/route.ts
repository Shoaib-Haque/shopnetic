import { type NextResponse } from 'next/server';
import { proxyStreamWithBearer } from '@/features/seller-api/proxy-with-bearer';

/** plan/49 CM-T40: seller campaign results CSV export stream proxy. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await ctx.params;
  const search = new URL(req.url).search;
  return proxyStreamWithBearer(
    `/seller/v1/campaigns/${encodeURIComponent(id)}/results/export${search}`,
  );
}
