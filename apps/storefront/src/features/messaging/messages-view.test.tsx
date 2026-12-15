import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ThreadListItem } from '@shopnetic/contracts';
import ordersMessages from '../../../messages/en/orders.json';
import { MessagesView } from './messages-view';

function renderView(initialThreadId?: string) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <MessagesView locale="en" initialThreadId={initialThreadId} />
    </NextIntlClientProvider>,
  );
}

const thread1: ThreadListItem = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'order',
  buyerAccountId: '22222222-2222-4222-8222-222222222222',
  sellerId: '33333333-3333-4333-8333-333333333333',
  subOrderId: '44444444-4444-4444-8444-444444444444',
  orderNumber: 'SN-261215-ABC123',
  otherPartyName: 'Apex Test Shop',
  product: null,
  lastMessageAt: '2026-12-15T09:00:00.000Z',
  lastMessagePreview: 'Hello!',
  unreadCount: 0,
  buyerMuted: false,
  lockedAt: null,
  lockedReason: null,
  updatedAt: '2026-12-15T09:00:00.000Z',
};

describe('MessagesView (storefront MS1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows skeleton, then error on 500, and recovers on retry', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: { code: 'INTERNAL' } }), { status: 500 });
        }
        return new Response(
          JSON.stringify({ data: { items: [thread1], nextCursor: null, totalUnread: 0 } }),
          { status: 200 },
        );
      }),
    );

    renderView();
    expect(screen.getByTestId('thread-list-skeleton')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId('thread-list-error')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.getByText('Apex Test Shop')).toBeTruthy();
    });
  });

  it('keeps typed text and chosen files on 500 and offline, and prevents double-click send', async () => {
    let sendCalls = 0;
    let uploads = 0;
    let failMode: '500' | 'offline' | 'ok' = '500';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/messaging/threads') && method === 'GET') {
          return new Response(
            JSON.stringify({ data: { items: [thread1], nextCursor: null, totalUnread: 0 } }),
            { status: 200 },
          );
        }
        if (url.includes('/messages') && method === 'GET') {
          return new Response(
            JSON.stringify({ data: { items: [], nextCursor: null, thread: thread1 } }),
            { status: 200 },
          );
        }
        if (url.includes('/upload-url')) {
          return new Response(
            JSON.stringify({
              data: {
                uploadUrl: 'https://cdn.test/upload',
                fileKey: `messages/${thread1.id}/photo.png`,
                publicUrl: '',
              },
            }),
            { status: 200 },
          );
        }
        if (url === 'https://cdn.test/upload') {
          uploads += 1;
          return new Response('', { status: 200 });
        }
        if (url.includes('/messages') && method === 'POST') {
          sendCalls += 1;
          if (failMode === '500') {
            return new Response(JSON.stringify({ error: { code: 'INTERNAL' } }), { status: 500 });
          }
          if (failMode === 'offline') {
            throw new TypeError('Failed to fetch');
          }
          return new Response(
            JSON.stringify({
              data: {
                id: '55555555-5555-4555-8555-555555555555',
                threadId: thread1.id,
                senderKind: 'buyer',
                senderAccountId: thread1.buyerAccountId,
                body: 'Keep this draft',
                product: null,
                returnRef: null,
                systemKind: null,
                attachments: [],
                createdAt: '2026-12-15T09:05:00.000Z',
              },
            }),
            { status: 201 },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    renderView(thread1.id);
    await waitFor(() => {
      expect(screen.getByLabelText('Message')).toBeTruthy();
    });

    const input = screen.getByLabelText('Message') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Keep this draft' } });

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(screen.getByText('photo.png')).toBeTruthy();

    // 500 error keeps text & file
    const sendBtn = screen.getByRole('button', { name: 'Send' });
    fireEvent.click(sendBtn);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
      expect((sendBtn as HTMLButtonElement).disabled).toBe(false);
    });
    expect(input.value).toBe('Keep this draft');
    expect(screen.getByText('photo.png')).toBeTruthy();

    // Offline error keeps text & file and shows offline guidance
    failMode = 'offline';
    fireEvent.click(sendBtn);
    await waitFor(() => {
      expect(sendCalls).toBe(2);
      expect(screen.getByRole('alert').textContent).toContain('offline');
    });
    expect(input.value).toBe('Keep this draft');
    expect(screen.getByText('photo.png')).toBeTruthy();

    // Double-click Send while in-flight issues only 1 POST
    failMode = 'ok';
    const beforeCalls = sendCalls;
    fireEvent.click(sendBtn);
    fireEvent.click(sendBtn);
    await waitFor(() => {
      expect(screen.getByText('Keep this draft')).toBeTruthy();
    });
    expect(sendCalls - beforeCalls).toBe(1);
    // Three tries, but the picture was stored by the first one.
    expect(uploads).toBe(1);
  });
});
