import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { recoRailsQuerySchema } from '@shopnetic/contracts';
import { buyerAccess } from '@/features/reco/server/buyer-access';
import { fetchRecoRails } from '@/features/reco/server/fetch-rails';
import { VISITOR_COOKIE, readVisitorToken } from '@/features/reco/visitor-cookie';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** `?a=1&a=2` → `{ a: ['1', '2'] }`, single keys stay strings (the schema takes both). */
function queryOf(url: URL): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    out[key] = all.length > 1 ? all : (all[0] ?? '');
  }
  return out;
}

/**
 * plan/52 RC3: the personal rails (Recently viewed on a product page, the cart, order confirmation)
 * for the browser, with this browser's visitor cookie and the buyer's access token (refreshed when
 * it has run out, RC-T75). Always `{ data: { rails } }`; a bad
 * query or a failing API gives no rails, never an error (RC-T31).
 */
export async function GET(req: Request): Promise<NextResponse> {
  const parsed = recoRailsQuerySchema.safeParse(queryOf(new URL(req.url)));
  if (!parsed.success) return NextResponse.json({ data: { rails: [] } }, { headers: NO_STORE });
  const jar = await cookies();
  const access = await buyerAccess();
  const rails = await fetchRecoRails(parsed.data, {
    visitorToken: readVisitorToken(jar.get(VISITOR_COOKIE)?.value),
    accessToken: access.accessToken,
  });
  const res = NextResponse.json({ data: { rails } }, { headers: NO_STORE });
  access.apply(res);
  return res;
}
