import { NextResponse } from 'next/server';
import { changePasswordRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: Request): Promise<NextResponse> {
  const parsed = changePasswordRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR' } }, { status: 422 });
  }
  return proxyBuyerApiRequest(`${serverEnv.API_BASE_URL}/identity/v1/auth/change-password`, req, {
    method: 'POST',
    body: { ...parsed.data, portal: 'storefront' },
  });
}
