import { type NextRequest, type NextResponse } from 'next/server';
import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyStreamWithBearer } from '@/features/admin-api/proxy-with-bearer';

/** plan/53 SD4: offers as CSV or Excel. A workbook is binary, so it cannot use the JSON proxy. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return proxyStreamWithBearer(
    `/admin/v1/offers/export${req.nextUrl.search}`,
    extractForwardHeaders(req.headers),
  );
}
