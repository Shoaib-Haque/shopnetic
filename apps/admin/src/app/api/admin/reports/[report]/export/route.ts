import { NextResponse, type NextRequest } from 'next/server';
import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyStreamWithBearer } from '@/features/admin-api/proxy-with-bearer';

const ALLOWED_REPORTS = new Set([
  'sales',
  'sellers',
  'categories',
  'products',
  'operations',
  'money',
]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ report: string }> },
): Promise<NextResponse> {
  const { report } = await context.params;
  if (!ALLOWED_REPORTS.has(report)) {
    return NextResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
  }
  const search = req.nextUrl.search;
  return proxyStreamWithBearer(
    `/admin/v1/reports/${report}/export${search}`,
    extractForwardHeaders(req.headers),
  );
}
