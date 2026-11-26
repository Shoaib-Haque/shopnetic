import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRealtimeTicket, keepTicketFresh, ticketAuth } from './realtime-ticket.js';

const grant = { ticket: 't1', realtimeUrl: 'http://localhost:4001', renewWithin: 300 };
const ok = (data: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ data }), { status }));

afterEach(() => {
  vi.useRealTimers();
});

describe('fetchRealtimeTicket', () => {
  it('POSTs and returns the ticket, url and renew window', async () => {
    const f = ok({ ...grant, expiresIn: 60 });
    await expect(fetchRealtimeTicket('/api/x', f)).resolves.toEqual(grant);
    expect(f).toHaveBeenCalledWith('/api/x', { method: 'POST', cache: 'no-store' });
  });

  it('returns null when signed out, malformed or offline', async () => {
    await expect(fetchRealtimeTicket('/api/x', ok(grant, 401))).resolves.toBeNull();
    await expect(fetchRealtimeTicket('/api/x', ok({ token: 'access-jwt' }))).resolves.toBeNull();
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(fetchRealtimeTicket('/api/x', offline)).resolves.toBeNull();
  });
});

describe('ticketAuth', () => {
  it('hands socket.io a fresh ticket per connect, empty when there is none', async () => {
    const get = vi.fn().mockResolvedValueOnce(grant).mockResolvedValueOnce(null);
    const auth = ticketAuth(get);
    const first = await new Promise((resolve) => auth(resolve));
    const second = await new Promise((resolve) => auth(resolve));
    expect(first).toEqual({ token: 't1' });
    expect(second).toEqual({ token: '' });
  });
});

describe('keepTicketFresh', () => {
  it('renews at 80 % of the window while connected, and stops', async () => {
    vi.useFakeTimers();
    const socket = { connected: true, emit: vi.fn() };
    const get = vi.fn().mockResolvedValue({ ...grant, ticket: 't2' });
    const stop = keepTicketFresh(socket, get, 300);

    await vi.advanceTimersByTimeAsync(239_000);
    expect(socket.emit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(socket.emit).toHaveBeenCalledWith('auth:renew', 't2');

    socket.connected = false;
    await vi.advanceTimersByTimeAsync(240_000);
    expect(socket.emit).toHaveBeenCalledTimes(1);

    socket.connected = true;
    stop();
    await vi.advanceTimersByTimeAsync(240_000);
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when no new ticket can be had (signed out)', async () => {
    vi.useFakeTimers();
    const socket = { connected: true, emit: vi.fn() };
    keepTicketFresh(socket, vi.fn().mockResolvedValue(null), 300);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
