import { clientIp } from '@shopnetic/http-client';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recoEventBatchSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import {
  VISITOR_COOKIE,
  VISITOR_HEADER,
  newVisitorToken,
  readVisitorToken,
  setVisitorCookie,
} from '@/features/reco/visitor-cookie';

/** A batch of 20 events is far below this; anything bigger is not ours. */
const MAX_BODY_BYTES = 16 * 1024;
/** The API's answer; `rotate` when this cookie belongs to another account (RC-T14). */
const rotateEnvelope = z.object({ data: z.object({ rotate: z.boolean() }) });

/**
 * plan/52 RC-T12: the browser's view, search and rail events. Always 202 to the browser (a beacon
 * cannot show anything); makes the `sn_vid` cookie on first use. The access token is passed when
 * present but never refreshed here: an expired one simply counts as this browser's guest visitor.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const accepted = NextResponse.json(null, {
    status: 202,
    headers: { 'Cache-Control': 'no-store' },
  });
  const text = await req.text().catch(() => '');
  if (text.length === 0 || text.length > MAX_BODY_BYTES) return accepted;
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    return accepted;
  }
  const parsed = recoEventBatchSchema.safeParse(json);
  if (!parsed.success) return accepted;

  const jar = await cookies();
  const existing = readVisitorToken(jar.get(VISITOR_COOKIE)?.value);
  const token = existing ?? newVisitorToken();
  if (!existing) setVisitorCookie(accepted, token);

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
    [VISITOR_HEADER]: token,
  };
  const access = jar.get(ACCESS_COOKIE)?.value;
  if (access) headers['authorization'] = `Bearer ${access}`;
  const ua = req.headers.get('user-agent');
  if (ua) headers['user-agent'] = ua;
  const ip = clientIp(req.headers);
  if (ip) headers['x-forwarded-for'] = ip;

  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/reco/v1/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed.data),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    const answer = rotateEnvelope.safeParse(await res.json().catch(() => null));
    // RC-T14: this cookie belongs to another account; start a fresh one.
    if (answer.success && answer.data.data.rotate) setVisitorCookie(accepted, newVisitorToken());
  } catch {
    // The API is down or slow: the events are lost, the page is not affected.
  }
  return accepted;
}
