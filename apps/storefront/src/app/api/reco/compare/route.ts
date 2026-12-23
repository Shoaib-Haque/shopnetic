import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { recoCompareQuerySchema } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { fetchRecoCompare } from '@/features/reco/server/fetch-rails';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const EMPTY = { data: { products: [], attributes: [] } };

/**
 * plan/52 RC-T27: the compare table for the browser, with the buyer's token so the delivery row is
 * for their default address (a guest sees "varies"). Failures give an empty table, never an error.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const parsed = recoCompareQuerySchema.safeParse({
    productId: new URL(req.url).searchParams.get('productId') ?? undefined,
  });
  if (!parsed.success) return NextResponse.json(EMPTY, { headers: NO_STORE });
  const jar = await cookies();
  const table = await fetchRecoCompare(parsed.data.productId, {
    accessToken: jar.get(ACCESS_COOKIE)?.value ?? null,
  });
  return NextResponse.json(table ? { data: table } : EMPTY, { headers: NO_STORE });
}
