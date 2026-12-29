import { NextResponse } from 'next/server';
import { changePasswordRequestSchema } from '@shopnetic/contracts';
import { callAuthApi } from '@/features/auth/api-bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function POST(req: Request): Promise<NextResponse> {
  const parsed = changePasswordRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR' } }, { status: 422 });
  }
  return proxyWithBearer((accessToken) =>
    callAuthApi('/change-password', {
      method: 'POST',
      json: { ...parsed.data, portal: 'seller' },
      accessToken,
      forwardHeaders: req.headers,
    }),
  );
}
