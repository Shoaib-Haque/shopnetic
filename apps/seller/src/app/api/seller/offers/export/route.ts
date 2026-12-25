import { type NextResponse } from 'next/server';
import { proxyStreamWithBearer } from '@/features/seller-api/proxy-with-bearer';

/** plan/53 SD4: offers as CSV or Excel. A workbook is binary, so it cannot use the JSON proxy. */
export async function GET(req: Request): Promise<NextResponse> {
  return proxyStreamWithBearer(`/seller/v1/offers/export${new URL(req.url).search}`);
}
