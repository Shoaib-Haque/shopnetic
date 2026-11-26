import type { NextResponse } from 'next/server';
import { z } from 'zod';
import { realtimeTicketSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { callAdminApi, type AdminApiResult } from '@/features/admin-api/bridge';
import { proxyWithBearer } from '@/features/admin-api/proxy-with-bearer';

const ticketEnvelopeSchema = z.object({ data: realtimeTicketSchema }).passthrough();

/**
 * Socket ticket for the admin bell (plan/15 section 3). The browser gets a 60 s `realtime` ticket
 * whose queue rooms follow the staff member's permissions; the staff access token stays in its
 * HttpOnly cookie.
 */
export function POST(): Promise<NextResponse> {
  return proxyWithBearer(async (accessToken) =>
    withRealtimeUrl(await callAdminApi('/realtime/ticket', { method: 'POST', accessToken })),
  );
}

function withRealtimeUrl(result: AdminApiResult): AdminApiResult {
  const parsed = ticketEnvelopeSchema.safeParse(result.body);
  if (result.status !== 200 || !parsed.success) return result;
  return {
    status: 200,
    body: { ...parsed.data, data: { ...parsed.data.data, realtimeUrl: serverEnv.REALTIME_URL } },
  };
}
