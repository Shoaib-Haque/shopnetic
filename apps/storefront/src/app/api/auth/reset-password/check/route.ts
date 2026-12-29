import { NextResponse } from 'next/server';
import { checkResetPasswordRequestSchema } from '@shopnetic/contracts';
import { callAuthApi } from '@/features/auth/api-bridge';

/** POST, so that the token is never in an address. */
export async function POST(req: Request): Promise<NextResponse> {
  const parsed = checkResetPasswordRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'PASSWORD_RESET_TOKEN_INVALID' } }, { status: 400 });
  }
  const result = await callAuthApi('/reset-password/check', {
    method: 'POST',
    json: parsed.data,
    forwardHeaders: req.headers,
  });
  return NextResponse.json(result.body, { status: result.status });
}
