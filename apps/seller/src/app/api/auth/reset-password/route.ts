import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { resetPasswordRequestSchema } from '@shopnetic/contracts';
import { callAuthApi } from '@/features/auth/api-bridge';
import {
  SESSION_COOKIE,
  clearAccessCookie,
  clearSessionCookie,
} from '@/features/auth/session-cookie';

export async function POST(req: Request): Promise<NextResponse> {
  const parsed = resetPasswordRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR' } }, { status: 422 });
  }
  const result = await callAuthApi('/reset-password', {
    method: 'POST',
    json: { ...parsed.data, portal: 'seller' },
    forwardHeaders: req.headers,
  });
  if (result.status !== 204) return NextResponse.json(result.body, { status: result.status });

  // The reset ended every sign-in of the account. This browser may hold one of them, or one of
  // another account: either way the next step is to sign in with the new password.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await callAuthApi('/logout', { method: 'POST', refreshToken: token });
  const res = new NextResponse(null, { status: 204 });
  clearSessionCookie(res);
  clearAccessCookie(res);
  return res;
}
