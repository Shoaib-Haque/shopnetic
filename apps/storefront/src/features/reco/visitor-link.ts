import 'server-only';
import type { NextResponse } from 'next/server';
import { z } from 'zod';
import { serverEnv } from '@/config/server-env';
import {
  VISITOR_HEADER,
  newVisitorToken,
  readVisitorToken,
  setVisitorCookie,
} from './visitor-cookie';

const linkEnvelope = z.object({ data: z.object({ rotate: z.boolean() }) });

/**
 * plan/52 RC-T14, after sign-in: this browser's guest history becomes the account's. Best effort
 * (sign-in never fails because of it). A cookie of another account is replaced by a fresh one.
 */
export async function linkVisitorAfterSignIn(
  res: NextResponse,
  cookieValue: string | undefined,
  accessToken: string,
): Promise<void> {
  const token = readVisitorToken(cookieValue);
  if (!token) return;
  try {
    const upstream = await fetch(`${serverEnv.API_BASE_URL}/reco/v1/visitor/link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, [VISITOR_HEADER]: token },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    const answer = linkEnvelope.safeParse(await upstream.json().catch(() => null));
    if (answer.success && answer.data.data.rotate) setVisitorCookie(res, newVisitorToken());
  } catch {
    // Linked on the next event batch instead (the API links on first sight with a token).
  }
}
