import { type NextRequest, type NextResponse } from 'next/server';
import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyStreamWithBearer } from '@/features/admin-api/proxy-with-bearer';

/** plan/49 CM-T40: admin campaign results CSV export stream proxy. */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const search = req.nextUrl.search;
  return proxyStreamWithBearer(
    `/admin/v1/campaigns/${encodeURIComponent(id)}/results/export${search}`,
    extractForwardHeaders(req.headers),
  );
}
