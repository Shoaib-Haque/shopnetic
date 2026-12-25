import { NextResponse } from 'next/server';
import { proxyStreamWithBearer } from '@/features/seller-api/proxy-with-bearer';

const VALID_REPORTS = new Set(['sales', 'products', 'traffic', 'money']);

export async function GET(
  req: Request,
  ctx: { params: Promise<{ report: string }> },
): Promise<NextResponse> {
  const { report } = await ctx.params;
  if (!VALID_REPORTS.has(report)) {
    return NextResponse.json(
      { error: { code: 'NOT_FOUND', message: 'Report not found', status: 404 } },
      { status: 404 },
    );
  }
  const search = new URL(req.url).search;
  return proxyStreamWithBearer(`/seller/v1/reports/${report}/export${search}`);
}
