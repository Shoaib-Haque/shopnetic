import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { MessageView, ThreadListItem } from '@shopnetic/contracts';
import ordersMessages from '../../../messages/en/orders.json';
import { MessagesView } from './messages-view';

type SocketHandler = (payload?: unknown) => void;

const socketState = vi.hoisted(() => ({
  handlers: new Map<string, SocketHandler[]>(),
  emit: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (event: string, fn: SocketHandler) => {
      const arr = socketState.handlers.get(event) ?? [];
      arr.push(fn);
      socketState.handlers.set(event, arr);
    },
    emit: socketState.emit,
    disconnect: socketState.disconnect,
  }),
}));

vi.mock('@shopnetic/http-client', () => ({
  fetchRealtimeTicket: vi.fn().mockResolvedValue({
    realtimeUrl: 'http://localhost:4001',
    ticket: 't',
    renewWithin: 60,
  }),
  keepTicketFresh: vi.fn(() => () => {}),
  ticketAuth: vi.fn(() => ({})),
}));

function triggerSocket(event: string, payload?: unknown) {
  const list = socketState.handlers.get(event) ?? [];
  for (const fn of list) fn(payload);
}

const THREAD_ID = '0193a000-0000-7000-8000-000000000111';
const MSG1_ID = '0193a000-0000-7000-8000-000000000222';
const MSG2_ID = '0193a000-0000-7000-8000-000000000333';

const baseThread: ThreadListItem = {
  id: THREAD_ID,
  kind: 'pre_sale',
  buyerAccountId: '0193a000-0000-7000-8000-000000000001',
  sellerId: '0193a000-0000-7000-8000-000000000002',
  subOrderId: null,
  orderNumber: null,
  otherPartyName: 'Apex Shop',
  product: null,
  lastMessageAt: '2026-12-15T00:00:00.000Z',
  lastMessagePreview: 'Hi there',
  unreadCount: 0,
  buyerMuted: false,
  lockedAt: null,
  lockedReason: null,
  blockedBySeller: false,
  otherPartyLastReadMessageId: null,
  updatedAt: '2026-12-15T00:00:00.000Z',
};

const msg1: MessageView = {
  id: MSG1_ID,
  threadId: THREAD_ID,
  senderKind: 'buyer',
  senderAccountId: '0193a000-0000-7000-8000-000000000001',
  body: 'Hello seller',
  product: null,
  returnRef: null,
  systemKind: null,
  attachments: [],
  createdAt: '2026-12-15T00:00:00.000Z',
};

const msg2: MessageView = {
  ...msg1,
  id: MSG2_ID,
  body: 'Second question',
  createdAt: '2026-12-15T00:01:00.000Z',
};

describe('MS3 MessagesView realtime, typing, seen, polling toggle & dedup', () => {
  afterEach(() => {
    cleanup();
    socketState.handlers.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows typing indicator with 5s timeout, renders Seen on message.read, stops polling on connect, resumes on disconnect, and dedupes messages', async () => {
    let listCalls = 0;
    let msgCalls = 0;
    let currentItems: MessageView[] = [msg1];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/messages')) {
        msgCalls += 1;
        return new Response(
          JSON.stringify({
            data: { items: currentItems, nextCursor: null, thread: baseThread },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/messaging/threads')) {
        listCalls += 1;
        return new Response(
          JSON.stringify({
            data: { items: [baseThread], nextCursor: null, totalUnread: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });

    render(
      <NextIntlClientProvider locale="en" messages={ordersMessages}>
        <MessagesView locale="en" initialThreadId={THREAD_ID} />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Hello seller')).toBeTruthy();
    });
    expect(screen.queryByTestId('message-seen')).toBeNull();

    vi.useFakeTimers();

    // Connect socket -> polling stops (no periodic fetches over 30s)
    await act(async () => {
      triggerSocket('connect');
    });
    const msgCallsAfterConnect = msgCalls;
    const listCallsAfterConnect = listCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(msgCalls).toBe(msgCallsAfterConnect);
    expect(listCalls).toBe(listCallsAfterConnect);

    // message.typing shows typing indicator for 5s then clears
    await act(async () => {
      triggerSocket('message.typing', { threadId: THREAD_ID });
    });
    expect(screen.getByTestId('typing-indicator').textContent).toContain('typing');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(screen.queryByTestId('typing-indicator')).toBeNull();

    // message.read marks buyer's last message as Seen
    await act(async () => {
      triggerSocket('message.read', { threadId: THREAD_ID, lastReadMessageId: MSG1_ID });
    });
    expect(screen.getByTestId('message-seen').textContent).toBe('Seen');

    // Reconnect/refetch with duplicate msg1 + new msg2 produces 1 msg1 and 1 msg2
    currentItems = [msg2, msg1];
    await act(async () => {
      triggerSocket('message.new', { threadId: THREAD_ID, messageId: MSG2_ID });
      await Promise.resolve();
    });
    vi.useRealTimers();
    await waitFor(() => {
      expect(screen.getByText('Second question')).toBeTruthy();
    });
    expect(screen.getAllByText('Hello seller')).toHaveLength(1);

    // Disconnect -> 15s polling resumes
    vi.useFakeTimers();
    const beforeDisconnectCalls = msgCalls;
    await act(async () => {
      triggerSocket('disconnect');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    expect(msgCalls).toBeGreaterThan(beforeDisconnectCalls);
  });
});
