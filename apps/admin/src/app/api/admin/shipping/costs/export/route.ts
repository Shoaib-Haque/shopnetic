import { type NextRequest, type NextResponse } from 'next/server';
import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyStreamWithBearer } from '@/features/admin-api/proxy-with-bearer';

/** plan/50 SH-T83: "Shipping costs by zone" as CSV. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return proxyStreamWithBearer(
    `/admin/v1/shipping/costs/export${req.nextUrl.search}`,
    extractForwardHeaders(req.headers),
  );
}
