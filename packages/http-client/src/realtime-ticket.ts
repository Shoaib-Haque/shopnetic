/**
 * Browser side of socket sign-in (plan/15 section 3). The BFF returns a 60 s ticket for one
 * namespace; the access token never reaches page JavaScript. Every (re)connect asks for a fresh
 * ticket, and a connected socket sends a new one before the gateway's renew deadline, so a logout
 * or a deactivated account closes the socket within `renewWithin` seconds.
 */
export interface RealtimeTicketGrant {
  ticket: string;
  realtimeUrl: string;
  /** Seconds within which the socket must send `auth:renew`. */
  renewWithin: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** POSTs to the app's own ticket route. `null`: signed out, offline or gateway not configured. */
export async function fetchRealtimeTicket(
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RealtimeTicketGrant | null> {
  try {
    const res = await fetchImpl(path, { method: 'POST', cache: 'no-store' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const data = isRecord(body) ? body['data'] : undefined;
    if (!isRecord(data)) return null;
    const { ticket, realtimeUrl, renewWithin } = data;
    if (typeof ticket !== 'string' || typeof realtimeUrl !== 'string') return null;
    if (typeof renewWithin !== 'number' || renewWithin <= 0) return null;
    return { ticket, realtimeUrl, renewWithin };
  } catch {
    return null;
  }
}

/** socket.io `auth` callback: each connect and reconnect gets its own fresh ticket. */
export function ticketAuth(
  getTicket: () => Promise<RealtimeTicketGrant | null>,
): (cb: (data: { token: string }) => void) => void {
  return (cb) => {
    void getTicket().then((grant) => cb({ token: grant?.ticket ?? '' }));
  };
}

export interface TicketSocket {
  connected: boolean;
  emit(event: string, ...args: unknown[]): unknown;
}

/**
 * Sends `auth:renew` with a new ticket at 80 % of the renew window. Returns a stop function.
 * When no ticket can be had (signed out), it stops renewing and the gateway closes the socket.
 */
export function keepTicketFresh(
  socket: TicketSocket,
  getTicket: () => Promise<RealtimeTicketGrant | null>,
  renewWithinSeconds: number,
): () => void {
  const every = Math.max(10, Math.floor(renewWithinSeconds * 0.8)) * 1000;
  const timer = setInterval(() => {
    if (!socket.connected) return;
    void getTicket().then((grant) => {
      if (grant) socket.emit('auth:renew', grant.ticket);
    });
  }, every);
  return () => clearInterval(timer);
}
