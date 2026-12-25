import { z } from 'zod';
import {
  sellerTeamActivitySchema,
  sellerTeamSchema,
  type SellerTeam,
  type SellerTeamActivity,
  type SellerTeamInviteRequest,
  type SellerTeamMemberUpdateRequest,
} from '@shopnetic/contracts';

export class TeamApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'TeamApiError';
  }
}

const errorSchema = z.object({ error: z.object({ code: z.string() }) });
export const teamEnvelopeSchema = z.object({ data: sellerTeamSchema });
const activityEnvelopeSchema = z.object({
  data: z.array(sellerTeamActivitySchema),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

async function request(path: string, method: string, body?: object): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`/api/seller${path}`, {
      method,
      cache: 'no-store',
      ...(body
        ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
  } catch {
    throw new TeamApiError('OFFLINE', 0);
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = errorSchema.safeParse(json);
    throw new TeamApiError(err.success ? err.data.error.code : 'INTERNAL', res.status);
  }
  return json;
}

/** Every team route answers with the whole team. */
async function teamCall(path: string, method: string, body?: object): Promise<SellerTeam> {
  const env = teamEnvelopeSchema.safeParse(await request(path, method, body));
  if (!env.success) throw new TeamApiError('INTERNAL', 500);
  return env.data.data;
}

export const fetchTeam = () => teamCall('/team', 'GET');
export const inviteMember = (body: SellerTeamInviteRequest) =>
  teamCall('/team/invites', 'POST', body);
export const resendInvite = (id: string) =>
  teamCall(`/team/invites/${encodeURIComponent(id)}/resend`, 'POST');
export const cancelInvite = (id: string) =>
  teamCall(`/team/invites/${encodeURIComponent(id)}`, 'DELETE');
export const updateMember = (id: string, body: SellerTeamMemberUpdateRequest) =>
  teamCall(`/team/members/${encodeURIComponent(id)}`, 'PATCH', body);
export const removeMember = (id: string) =>
  teamCall(`/team/members/${encodeURIComponent(id)}`, 'DELETE');

export interface TeamActivityPage {
  items: SellerTeamActivity[];
  nextCursor: string | null;
}

const EMPTY_PAGES_MAX = 5;

/** The API leaves hidden rows out, so a page can come back empty with more behind it (SD-T43). */
export async function fetchTeamActivity(from: string | null): Promise<TeamActivityPage> {
  let cursor = from;
  for (let page = 1; ; page++) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const env = activityEnvelopeSchema.safeParse(await request(`/team/activity${qs}`, 'GET'));
    if (!env.success) throw new TeamApiError('INTERNAL', 500);
    cursor = env.data.meta.nextCursor;
    if (env.data.data.length > 0 || cursor === null || page === EMPTY_PAGES_MAX) {
      return { items: env.data.data, nextCursor: cursor };
    }
  }
}

export async function acceptInvite(token: string): Promise<void> {
  await request('/team-invites/accept', 'POST', { token });
}

/** Message key under `team.errors`. */
export function teamErrorKey(err: unknown) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  if (!(err instanceof TeamApiError)) return 'generic';
  switch (err.code) {
    case 'OFFLINE':
      return 'offline';
    case 'CONFLICT':
      return 'changed';
    case 'TEAM_FULL':
      return 'full';
    case 'TEAM_ALREADY_MEMBER':
      return 'alreadyMember';
    case 'TEAM_MEMBER_NOT_FOUND':
      return 'gone';
    case 'VALIDATION_ERROR':
      return 'email';
    case 'SELLER_NOT_APPROVED':
      return 'notApproved';
    case 'RATE_LIMITED':
      return 'rateLimited';
    case 'UNAUTHENTICATED':
      return 'signedOut';
    default:
      return 'generic';
  }
}

export type TeamErrorKey = ReturnType<typeof teamErrorKey>;
