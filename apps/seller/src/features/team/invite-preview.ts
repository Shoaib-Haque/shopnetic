import 'server-only';
import { clientIp } from '@shopnetic/http-client';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  sellerTeamInvitePreviewSchema,
  sellerTeamInviteTokenRequestSchema,
  type SellerTeamInvitePreview,
} from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { inviteProblemOf, type InviteProblem } from './invite-state';

const okSchema = z.object({ data: sellerTeamInvitePreviewSchema });
const errorSchema = z.object({ error: z.object({ code: z.string() }) });

/** Reads the invite without signing in. The token goes in the body, so it is in no API log. */
export async function loadInvitePreview(
  token: string | undefined,
): Promise<{ preview: SellerTeamInvitePreview | null; problem: InviteProblem | null }> {
  const body = sellerTeamInviteTokenRequestSchema.safeParse({ token });
  if (!body.success) return { preview: null, problem: 'invalid' };

  // The API limits tries per visitor, not per portal server.
  const incoming = await headers();
  const ip = clientIp(incoming);
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/seller/v1/team-invites/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
      body: JSON.stringify(body.data),
      cache: 'no-store',
    });
    const json: unknown = await res.json().catch(() => null);
    const ok = okSchema.safeParse(json);
    if (res.ok && ok.success) return { preview: ok.data.data, problem: null };
    const err = errorSchema.safeParse(json);
    const problem = err.success ? inviteProblemOf(err.data.error.code) : null;
    return { preview: null, problem: problem ?? 'unavailable' };
  } catch {
    return { preview: null, problem: 'unavailable' };
  }
}
